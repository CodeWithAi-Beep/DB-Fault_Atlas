# Validates field-contributed incidents and writes js/incidents.js for the app.
# Usage (from the project folder):
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\build-incidents.ps1
# Files in data\incidents whose names start with an underscore (such as _template.json) are skipped.
# Nothing is written when any record fails validation.
param(
    [string]$Root = (Split-Path -Parent $PSScriptRoot),
    [string]$Source = (Join-Path (Split-Path -Parent $PSScriptRoot) 'data\incidents'),
    [string]$Target = (Join-Path (Split-Path -Parent $PSScriptRoot) 'js\incidents.js')
)
$ErrorActionPreference = 'Stop'

$SEVERITIES = @('Critical', 'High', 'Medium')
$RISKS = @('Safe', 'Caution', 'DBA approval')
$CATEGORIES = @('Performance', 'Availability', 'Backup', 'Security', 'Replication', 'Locking', 'Storage', 'Configuration')
$ID_PATTERN = '^field-[a-z0-9-]+$'
$REQUIRED_TEXT = @('id', 'engine', 'title', 'severity', 'category', 'versions', 'summary', 'mechanism', 'escalate', 'contributor', 'source')

function Test-Text($value) {
    return ($value -is [string]) -and ($value.Trim().Length -gt 0)
}

function Test-TextList($value) {
    $items = @($value)
    if ($items.Count -eq 0) { return $false }
    return @($items | Where-Object { -not (Test-Text $_) }).Count -eq 0
}

function Get-EngineIds {
    $source = Get-Content -Raw -Encoding utf8 (Join-Path $Root 'js\engines.js')
    return @([regex]::Matches($source, "id: '([a-z0-9-]+)'") | ForEach-Object { $_.Groups[1].Value })
}

function Get-RecordErrors($record, [string]$where, [string[]]$engineIds, $seen) {
    $errors = New-Object System.Collections.Generic.List[string]
    foreach ($field in $REQUIRED_TEXT) {
        if (-not (Test-Text $record.$field)) { $errors.Add("${where}: '$field' is required") }
    }
    if ((Test-Text $record.id) -and ($record.id -notmatch $ID_PATTERN)) {
        $errors.Add("${where}: id must start with 'field-' and use lowercase letters, digits and hyphens")
    } elseif ((Test-Text $record.id) -and $seen.ContainsKey($record.id)) {
        $errors.Add("${where}: duplicate id '$($record.id)'")
    } elseif (Test-Text $record.id) {
        $seen[$record.id] = $true
    }
    if ((Test-Text $record.engine) -and ($engineIds -notcontains $record.engine)) {
        $errors.Add("${where}: unknown engine '$($record.engine)'")
    }
    if ((Test-Text $record.severity) -and ($SEVERITIES -notcontains $record.severity)) {
        $errors.Add("${where}: severity must be one of $($SEVERITIES -join ', ')")
    }
    if ((Test-Text $record.category) -and ($CATEGORIES -notcontains $record.category)) {
        $errors.Add("${where}: category must be one of $($CATEGORIES -join ', ')")
    }
    foreach ($field in 'symptoms', 'causes') {
        if (-not (Test-TextList $record.$field)) { $errors.Add("${where}: '$field' needs at least one entry") }
    }
    $checks = @($record.checks)
    if ($checks.Count -eq 0) { $errors.Add("${where}: at least one check is required") }
    foreach ($check in $checks) {
        if (-not (Test-Text $check.title)) { $errors.Add("${where}: every check needs a title") }
    }
    $fixes = @($record.fixes)
    if ($fixes.Count -eq 0) { $errors.Add("${where}: at least one fix option is required") }
    foreach ($fix in $fixes) {
        if ($RISKS -notcontains $fix.risk) { $errors.Add("${where}: fix risk must be one of $($RISKS -join ', ')") }
        if (-not (Test-Text $fix.title)) { $errors.Add("${where}: every fix needs a title") }
        if (-not (Test-TextList $fix.steps)) { $errors.Add("${where}: every fix needs at least one step") }
    }
    return , $errors.ToArray()
}

function ConvertTo-Issue($record) {
    $check = @($record.checks | ForEach-Object {
        $item = [ordered]@{ title = $_.title; type = 'Check' }
        if (Test-Text $_.code) { $item.code = $_.code }
        $item
    })
    $fixes = @($record.fixes | ForEach-Object {
        $item = [ordered]@{ risk = $_.risk; title = $_.title; steps = @($_.steps) }
        if (Test-Text $_.code) { $item.code = $_.code }
        $item
    })
    return [ordered]@{
        id = $record.id
        title = $record.title
        engines = @($record.engine)
        category = $record.category
        severity = $record.severity
        summary = $record.summary
        mechanism = $record.mechanism
        symptoms = @($record.symptoms)
        errors = @($record.errors | Where-Object { Test-Text $_ })
        tags = @($record.engine, $record.category.ToLower())
        causes = @($record.causes)
        checks = [ordered]@{ ($record.engine) = $check }
        fixes = $fixes
        escalate = $record.escalate
        versions = $record.versions
        source = $record.source
        contributor = $record.contributor
        field = $true
    }
}

$engineIds = Get-EngineIds
$files = @(Get-ChildItem -Path $Source -Filter '*.json' | Where-Object { $_.Name -notlike '_*' })
$records = New-Object System.Collections.Generic.List[object]
$problems = New-Object System.Collections.Generic.List[string]
$seen = @{}

foreach ($file in $files) {
    $items = @(Get-Content -Raw -Encoding utf8 $file.FullName | ConvertFrom-Json)
    for ($index = 0; $index -lt $items.Count; $index++) {
        $where = "$($file.Name)#$($index + 1)"
        $recordErrors = Get-RecordErrors $items[$index] $where $engineIds $seen
        if ($recordErrors.Count -gt 0) { $recordErrors | ForEach-Object { $problems.Add($_) } }
        else { $records.Add($items[$index]) }
    }
}

if ($problems.Count -gt 0) {
    $problems | ForEach-Object { Write-Error $_ -ErrorAction Continue }
    Write-Output ("{0} problem(s). Nothing was written." -f $problems.Count)
    exit 1
}

$issues = @($records | ForEach-Object { ConvertTo-Issue $_ })
$json = ConvertTo-Json -InputObject $issues -Depth 10
$stamp = Get-Date -Format 'yyyy-MM-dd'
$content = "/* Field-contributed issues. GENERATED by tools/build-incidents.ps1 on $stamp from data/incidents. Do not edit by hand. */`n(function (global) {`n  'use strict';`n  const DBT = global.DBT;`n  DBT.addIssues($json);`n})(typeof window !== 'undefined' ? window : globalThis);`n"
[IO.File]::WriteAllText($Target, $content, [Text.UTF8Encoding]::new($false))
Write-Output ("{0} contributed incident(s) written to {1}" -f $issues.Count, $Target)
