# Removes Fault Atlas for the current user: app files, shortcuts and the Settings > Apps entry.
# Your saved journal and window settings in %LOCALAPPDATA%\FaultAtlas are kept unless you pass -RemoveData.

[CmdletBinding()]
param(
    [switch]$RemoveData
)

$ErrorActionPreference = 'Stop'
$target = Join-Path $env:LOCALAPPDATA 'Programs\Fault Atlas'
$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\FaultAtlas'

$running = Get-Process -Name 'FaultAtlas' -ErrorAction SilentlyContinue
if ($running) { $running | Stop-Process -Force; Start-Sleep -Milliseconds 500 }

Remove-Item (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Fault Atlas.lnk') -ErrorAction SilentlyContinue
Remove-Item (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Fault Atlas.lnk') -ErrorAction SilentlyContinue
if (Test-Path $target) { Remove-Item -Recurse -Force $target }
if (Test-Path $uninstallKey) { Remove-Item -Recurse -Force $uninstallKey }

if ($RemoveData) {
    $dataFolder = Join-Path $env:LOCALAPPDATA 'FaultAtlas'
    if (Test-Path $dataFolder) { Remove-Item -Recurse -Force $dataFolder }
}

Write-Output 'Fault Atlas has been removed.'
