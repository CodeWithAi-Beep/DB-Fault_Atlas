# Downloads the WebView2 SDK from NuGet once and copies the three files the app needs into desktop\lib.
# Run this on a machine with internet access. The result can be copied to offline machines with the build.

$ErrorActionPreference = 'Stop'
$version = '1.0.4191.47'
$desktop = $PSScriptRoot
$lib = Join-Path $desktop 'lib'
$work = Join-Path $env:TEMP "webview2-sdk-$version"
$package = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg"

New-Item -ItemType Directory -Force -Path $lib | Out-Null
if (Test-Path $work) { Remove-Item -Recurse -Force $work }
New-Item -ItemType Directory -Path $work | Out-Null

$zip = Join-Path $work 'package.zip'
Invoke-WebRequest -Uri $package -OutFile $zip -UseBasicParsing
Expand-Archive -Path $zip -DestinationPath (Join-Path $work 'x')

$source = Join-Path $work 'x'
Copy-Item (Join-Path $source 'lib\net462\Microsoft.Web.WebView2.Core.dll') $lib -Force
Copy-Item (Join-Path $source 'lib\net462\Microsoft.Web.WebView2.WinForms.dll') $lib -Force
Copy-Item (Join-Path $source 'build\native\x64\WebView2Loader.dll') $lib -Force
Remove-Item -Recurse -Force $work
Write-Output "WebView2 SDK $version copied to $lib"
