# Imports the PostgreSQL reference documentation into js/reference-postgres.js for offline use.
# Copyright The PostgreSQL Global Development Group. The notice is kept in the generated file.
# Run while online, from the project folder:
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\import-postgres-docs.ps1
# Options:
#   -Limit N     stop after N pages (testing)
#   -DelayMs N   pause between requests (default 400 ms, to be polite to the server)
#   -MaxPages N  safety cap on the crawl (default 5000)
# The crawl starts at the documentation index and follows relative links between manual pages only.
param(
    [string]$BaseUrl = 'https://www.postgresql.org/docs/current/',
    [string]$Target = (Join-Path (Split-Path -Parent $PSScriptRoot) 'js\reference-postgres.js'),
    [int]$DelayMs = 400,
    [int]$Limit = 0,
    [int]$MaxPages = 5000
)
$ErrorActionPreference = 'Stop'

$USER_AGENT = 'FaultAtlas-docs-import/1.0'
$BLOCK_PATTERN = '<(h[1-4]|p|pre|li)(\s[^>]*)?>(.*?)</\1>'
$COPYRIGHT = 'Copyright (c) The PostgreSQL Global Development Group. The PostgreSQL documentation is distributed under the terms of the PostgreSQL License; the copyright notice must be kept with every copy.'

$MAX_ATTEMPTS = 3
$RETRY_PAUSE_MS = 2000

# Reads the raw bytes and decodes them as UTF-8. Invoke-WebRequest would otherwise guess Latin-1 and garble characters.
function Get-Page([string]$Url) {
    for ($attempt = 1; $attempt -le $MAX_ATTEMPTS; $attempt++) {
        try {
            $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -Headers @{ 'User-Agent' = $USER_AGENT } -TimeoutSec 90
            return [Text.Encoding]::UTF8.GetString($response.RawContentStream.ToArray())
        } catch {
            if ($attempt -eq $MAX_ATTEMPTS) { throw }
            Start-Sleep -Milliseconds $RETRY_PAUSE_MS
        }
    }
}

function ConvertTo-Text([string]$Fragment, [bool]$KeepLines) {
    $text = [regex]::Replace($Fragment, '<br\s*/?>', "`n")
    $text = [regex]::Replace($text, '<[^>]+>', '')
    $text = [System.Net.WebUtility]::HtmlDecode($text)
    if ($KeepLines) { return $text.Trim("`r", "`n") }
    return ([regex]::Replace($text, '\s+', ' ')).Trim()
}

function Get-PageTitle([string]$Html) {
    $match = [regex]::Match($Html, '<title>(.*?)</title>', 'Singleline,IgnoreCase')
    if (-not $match.Success) { return '' }
    return ConvertTo-Text $match.Groups[1].Value $false
}

function Get-PageBlocks([string]$Html) {
    $bodyStart = $Html.IndexOf('<body', [StringComparison]::OrdinalIgnoreCase)
    $body = if ($bodyStart -ge 0) { $Html.Substring($bodyStart) } else { $Html }
    $body = [regex]::Replace($body, '<(script|style)[^>]*>.*?</\1>', '', 'Singleline,IgnoreCase')
    $firstHeading = [regex]::Match($body, '<h[12][\s>]', 'IgnoreCase')
    if ($firstHeading.Success) { $body = $body.Substring($firstHeading.Index) }
    $footer = $body.IndexOf('class="navfooter"')
    if ($footer -gt 0) { $body = $body.Substring(0, $footer) }
    $blocks = New-Object System.Collections.Generic.List[object]
    foreach ($match in [regex]::Matches($body, $BLOCK_PATTERN, 'Singleline,IgnoreCase')) {
        $tag = $match.Groups[1].Value.ToLowerInvariant()
        $inner = $match.Groups[3].Value
        if ($tag -eq 'li' -and $inner -match '<p[\s>]') { continue }
        $text = ConvertTo-Text $inner ($tag -eq 'pre')
        if ($text.Length -eq 0) { continue }
        $blocks.Add(@($tag, $text))
    }
    return , $blocks.ToArray()
}

function Get-ManualLinks([string]$Html) {
    $links = [regex]::Matches($Html, 'href="([^"/#?:]+\.html)"') | ForEach-Object { $_.Groups[1].Value }
    return @($links | Where-Object { $_ -ne 'index.html' } | Sort-Object -Unique)
}

function ConvertTo-JsonString([string]$Value) {
    $builder = New-Object System.Text.StringBuilder
    [void]$builder.Append('"')
    foreach ($char in $Value.ToCharArray()) {
        switch ([int]$char) {
            34 { [void]$builder.Append('\"') }
            92 { [void]$builder.Append('\\') }
            10 { [void]$builder.Append('\n') }
            13 { }
            9 { [void]$builder.Append('\t') }
            default {
                if ([int]$char -lt 32) { [void]$builder.AppendFormat('\u{0:x4}', [int]$char) }
                else { [void]$builder.Append($char) }
            }
        }
    }
    [void]$builder.Append('"')
    return $builder.ToString()
}

$indexHtml = Get-Page ($BaseUrl + 'index.html')
$version = [regex]::Match($indexHtml, 'PostgreSQL (\d+)\.\d+ Documentation').Groups[1].Value
if (-not $version) { $version = 'current' }

$queue = New-Object System.Collections.Generic.Queue[string]
$seen = @{ 'index.html' = $true }
foreach ($link in Get-ManualLinks $indexHtml) { if (-not $seen.ContainsKey($link)) { $seen[$link] = $true; $queue.Enqueue($link) } }

$pageJson = New-Object System.Collections.Generic.List[string]
$failed = New-Object System.Collections.Generic.List[string]
$totalBlocks = 0
while ($queue.Count -gt 0) {
    if (($Limit -gt 0 -and $pageJson.Count -ge $Limit) -or $pageJson.Count -ge $MaxPages) { break }
    $file = $queue.Dequeue()
    try {
        $html = Get-Page ($BaseUrl + $file)
        foreach ($link in Get-ManualLinks $html) {
            if (-not $seen.ContainsKey($link)) { $seen[$link] = $true; $queue.Enqueue($link) }
        }
        $blocks = Get-PageBlocks $html
        $title = Get-PageTitle $html
        $blockJson = @($blocks | ForEach-Object { '[' + (ConvertTo-JsonString $_[0]) + ',' + (ConvertTo-JsonString $_[1]) + ']' })
        $pageJson.Add('{"file":' + (ConvertTo-JsonString $file) + ',"title":' + (ConvertTo-JsonString $title) + ',"blocks":[' + ($blockJson -join ',') + ']}')
        $totalBlocks += $blocks.Count
        Write-Output ("[{0}] {1}: {2} block(s), {3} queued" -f $pageJson.Count, $file, $blocks.Count, $queue.Count)
    } catch {
        $failed.Add($file)
        Write-Warning ("{0}: {1}" -f $file, $_.Exception.Message)
    }
    Start-Sleep -Milliseconds $DelayMs
}

$retrieved = Get-Date -Format 'yyyy-MM-dd'
$header = '/* PostgreSQL reference documentation (version ' + $version + ') for offline reading. ' + $COPYRIGHT + ' Retrieved ' + $retrieved + '. GENERATED by tools/import-postgres-docs.ps1; do not edit by hand. */'
$meta = '{"engine":"postgres","name":"PostgreSQL","version":' + (ConvertTo-JsonString $version) + ',"copyright":' + (ConvertTo-JsonString $COPYRIGHT) + ',"retrieved":' + (ConvertTo-JsonString $retrieved) + ',"pageCount":' + $pageJson.Count + ',"pages":[' + ($pageJson -join ',') + ']}'
$content = $header + "`n(function (global) {`n  'use strict';`n  const DBT = global.DBT;`n  DBT.addReference(" + $meta + ');' + "`n})(typeof window !== 'undefined' ? window : globalThis);`n"
[IO.File]::WriteAllText($Target, $content, [Text.UTF8Encoding]::new($false))
Write-Output ("Wrote {0} page(s), {1} block(s) to {2}. Failed: {3}. Still queued: {4}." -f $pageJson.Count, $totalBlocks, $Target, $failed.Count, $queue.Count)
if ($failed.Count -gt 0) { Write-Output ('Failed pages: ' + ($failed -join ', ')) }
