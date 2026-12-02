# Builds the Fault Atlas Windows app into desktop\dist\FaultAtlas.
# Uses only tools that ship with Windows: the .NET Framework 4.8 compiler (csc.exe) and PowerShell.
# WebView2 SDK files are taken from desktop\lib, which Get-WebView2Sdk.ps1 fills.

[CmdletBinding()]
param(
    [string]$Configuration = 'Release'
)

$ErrorActionPreference = 'Stop'
$desktop = $PSScriptRoot
$root = Split-Path -Parent $desktop
$lib = Join-Path $desktop 'lib'
$dist = Join-Path $desktop 'dist\FaultAtlas'
$web = Join-Path $dist 'web'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'

if (-not (Test-Path $csc)) { throw "C# compiler not found at $csc. This build needs Windows .NET Framework 4.8." }
foreach ($file in @('Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll')) {
    if (-not (Test-Path (Join-Path $lib $file))) { throw "Missing $file in $lib. Run Get-WebView2Sdk.ps1 first." }
}

# Fresh output folder
if (Test-Path $dist) { Remove-Item -Recurse -Force $dist }
New-Item -ItemType Directory -Path $dist | Out-Null

# Icon: a simple orange "FA" tile, generated so no image file needs to be kept in source control
Add-Type -AssemblyName System.Drawing
$bitmap = New-Object System.Drawing.Bitmap 64, 64
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.SmoothingMode = 'AntiAlias'
$graphics.Clear([System.Drawing.Color]::FromArgb(243, 239, 230))
$brush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(228, 87, 46))
$graphics.FillEllipse($brush, 4, 4, 56, 56)
$font = New-Object System.Drawing.Font 'Georgia', 22, ([System.Drawing.FontStyle]::Bold)
$textBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
$format = New-Object System.Drawing.StringFormat
$format.Alignment = 'Center'; $format.LineAlignment = 'Center'
$graphics.DrawString('FA', $font, $textBrush, (New-Object System.Drawing.RectangleF 0, 0, 64, 64), $format)
$iconHandle = $bitmap.GetHicon()
$icon = [System.Drawing.Icon]::FromHandle($iconHandle)
$iconPath = Join-Path $dist 'FaultAtlas.ico'
$stream = [System.IO.File]::Create($iconPath)
$icon.Save($stream)
$stream.Close()
$graphics.Dispose(); $bitmap.Dispose()

# Compile (C# 5 syntax, WinForms + WebView2)
$sources = Join-Path $desktop 'FaultAtlas.cs'
$exe = Join-Path $dist 'FaultAtlas.exe'
$refs = @(
    'System.Windows.Forms.dll', 'System.Drawing.dll', 'System.Web.Extensions.dll',
    (Join-Path $lib 'Microsoft.Web.WebView2.Core.dll'),
    (Join-Path $lib 'Microsoft.Web.WebView2.WinForms.dll')
)
$referenceArg = '/reference:' + ($refs -join ';')
$cscArgs = @(
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+',
    "/out:$exe",
    "/win32manifest:$(Join-Path $desktop 'app.manifest')",
    "/win32icon:$iconPath",
    $referenceArg,
    $sources
)
& $csc @cscArgs | ForEach-Object { Write-Host $_ }
if ($LASTEXITCODE -ne 0) { throw "Compile failed with exit code $LASTEXITCODE (see compiler messages above)" }

# Runtime files next to the exe
Copy-Item (Join-Path $lib 'Microsoft.Web.WebView2.Core.dll'), (Join-Path $lib 'Microsoft.Web.WebView2.WinForms.dll'), (Join-Path $lib 'WebView2Loader.dll') -Destination $dist

# Web app: only what the browser needs (no desktop folder, docs or tests)
New-Item -ItemType Directory -Path $web | Out-Null
Copy-Item (Join-Path $root 'index.html') $web
Copy-Item (Join-Path $root 'css') $web -Recurse
Copy-Item (Join-Path $root 'js') $web -Recurse

# Installer scripts travel with the build
Copy-Item (Join-Path $desktop 'installer\*.ps1') $dist

$size = [math]::Round(((Get-ChildItem $dist -Recurse -File | Measure-Object Length -Sum).Sum) / 1MB, 2)
# Release zip: the package contents at the top level, ready to unzip and run Install-FaultAtlas.ps1
$zip = Join-Path $desktop 'dist\FaultAtlas-3.0.0-windows.zip'
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path (Join-Path $dist '*') -DestinationPath $zip

# One-file installer: FaultAtlas-Setup.exe embeds the release zip and runs its Install-FaultAtlas.ps1
$setupExe = Join-Path $desktop 'dist\FaultAtlas-Setup.exe'
$setupSource = Join-Path $desktop 'setup\SetupLauncher.cs'
$setupArgs = @(
    '/nologo', '/target:winexe', '/platform:anycpu', '/optimize+',
    "/out:$setupExe",
    "/win32icon:$iconPath",
    '/reference:System.Windows.Forms.dll',
    '/reference:System.IO.Compression.FileSystem.dll',
    "/resource:$zip,FaultAtlas.payload.zip",
    $setupSource
)
& $csc @setupArgs | ForEach-Object { Write-Host $_ }
if ($LASTEXITCODE -ne 0) { throw "Setup compile failed with exit code $LASTEXITCODE (see compiler messages above)" }

Write-Output "Built $exe"
Write-Output "Package size: $size MB"
Write-Output "Release zip: $zip"
Write-Output "One-file installer: $setupExe"
