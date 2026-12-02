# One-step setup for Fault Atlas on Windows, run from the folder you cloned or unzipped.
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\Setup-FaultAtlas.ps1
# It fetches the WebView2 SDK files if they are missing, builds the app, installs it for the current user
# (no administrator rights needed), creates Start menu and Desktop shortcuts, and starts Fault Atlas.
[CmdletBinding()]
param(
    [switch]$NoDesktopShortcut,
    [switch]$NoLaunch
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$desktop = Join-Path $root 'desktop'
$lib = Join-Path $desktop 'lib'
$dist = Join-Path $desktop 'dist\FaultAtlas'
$requiredLib = @('Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll')

if ($env:OS -ne 'Windows_NT') { throw 'Fault Atlas for Windows needs Windows 10 or 11.' }
if ($PSVersionTable.PSVersion.Major -lt 5) { throw 'PowerShell 5.1 or later is required (included with Windows 10 and 11).' }

$missing = @($requiredLib | Where-Object { -not (Test-Path (Join-Path $lib $_)) })
if ($missing.Count -gt 0) {
    Write-Output 'Fetching the WebView2 SDK (needs internet, once)...'
    & (Join-Path $desktop 'Get-WebView2Sdk.ps1')
    if ($LASTEXITCODE -ne 0) { throw 'Could not fetch the WebView2 SDK. Check your internet connection and try again.' }
}

Write-Output 'Building Fault Atlas...'
& (Join-Path $desktop 'build.ps1')
if (-not (Test-Path (Join-Path $dist 'FaultAtlas.exe'))) { throw 'Build did not produce FaultAtlas.exe. See the messages above.' }

Write-Output 'Installing for the current user...'
$installArgs = @()
if ($NoDesktopShortcut) { $installArgs += '-NoDesktopShortcut' }
& (Join-Path $dist 'Install-FaultAtlas.ps1') @installArgs

if (-not $NoLaunch) {
    Start-Process -FilePath (Join-Path $env:LOCALAPPDATA 'Programs\Fault Atlas\FaultAtlas.exe')
}
Write-Output 'Done. Open Fault Atlas from the Start menu. To remove it, use Settings > Apps.'
