# Installs Fault Atlas for the current user only (no administrator rights needed).
# Copies the app to %LOCALAPPDATA%\Programs\Fault Atlas, adds Start menu and Desktop shortcuts,
# and registers the app in Windows Settings > Apps so it can be uninstalled from there.

[CmdletBinding()]
param(
    [switch]$NoDesktopShortcut
)

$ErrorActionPreference = 'Stop'
$source = $PSScriptRoot
$target = Join-Path $env:LOCALAPPDATA 'Programs\Fault Atlas'
$exeName = 'FaultAtlas.exe'
$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\FaultAtlas'

if (-not (Test-Path (Join-Path $source $exeName))) {
    throw "$exeName not found next to this script. Run the installer from the extracted package folder."
}

# Check the WebView2 runtime (included with Windows 11 and recent Windows 10 updates)
$webViewKey = 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
if (-not (Test-Path $webViewKey)) {
    Write-Warning 'Microsoft Edge WebView2 Runtime was not detected. Fault Atlas needs it. It is included with Windows 11; on older Windows install it from Microsoft''s WebView2 offline installer.'
}

# Copy the package, replacing an older install
if (Test-Path $target) {
    $running = Get-Process -Name 'FaultAtlas' -ErrorAction SilentlyContinue
    if ($running) { $running | Stop-Process -Force; Start-Sleep -Milliseconds 500 }
    Remove-Item -Recurse -Force $target
}
New-Item -ItemType Directory -Path $target | Out-Null
Copy-Item (Join-Path $source '*') $target -Recurse -Force

# Remove installer scripts from the installed copy; keep the uninstaller
Get-ChildItem $target -Filter 'Install-FaultAtlas.ps1' | Remove-Item -Force

$shell = New-Object -ComObject WScript.Shell
function New-Shortcut([string]$path) {
    $link = $shell.CreateShortcut($path)
    $link.TargetPath = Join-Path $target $exeName
    $link.WorkingDirectory = $target
    $link.IconLocation = Join-Path $target 'FaultAtlas.ico'
    $link.Description = 'Fault Atlas: database troubleshooting'
    $link.Save()
}

$startMenu = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
New-Shortcut (Join-Path $startMenu 'Fault Atlas.lnk')
if (-not $NoDesktopShortcut) {
    New-Shortcut (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Fault Atlas.lnk')
}

# Register for Settings > Apps (per user)
New-Item -Path $uninstallKey -Force | Out-Null
$uninstallCommand = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "' + (Join-Path $target 'Uninstall-FaultAtlas.ps1') + '"'
$values = @{
    DisplayName     = 'Fault Atlas'
    DisplayIcon     = Join-Path $target 'FaultAtlas.ico'
    DisplayVersion  = '3.0.0'
    Publisher       = 'Fault Atlas'
    InstallLocation = $target
    UninstallString = $uninstallCommand
    NoModify        = 1
    NoRepair        = 1
}
foreach ($name in $values.Keys) {
    New-ItemProperty -Path $uninstallKey -Name $name -Value $values[$name] -PropertyType $(if ($values[$name] -is [int]) { 'DWord' } else { 'String' }) -Force | Out-Null
}

Write-Output "Fault Atlas installed to $target"
Write-Output 'Start it from the Start menu or the Desktop shortcut.'
