# Generates the web app icons (icons\icon-192.png and icons\icon-512.png) with the same "FA" tile as the Windows app.
# Usage (from the project folder): powershell -NoProfile -ExecutionPolicy Bypass -File tools\make-icons.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$outDir = Join-Path $root 'icons'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

function New-Icon([int]$size, [string]$path) {
    $bitmap = New-Object System.Drawing.Bitmap $size, $size
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.SmoothingMode = 'AntiAlias'
    $graphics.TextRenderingHint = 'AntiAliasGridFit'
    $graphics.Clear([System.Drawing.Color]::FromArgb(243, 239, 230))
    $inset = [int]($size * 0.06)
    $circle = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(228, 87, 46))
    $graphics.FillEllipse($circle, $inset, $inset, $size - 2 * $inset, $size - 2 * $inset)
    $font = New-Object System.Drawing.Font 'Georgia', ([float]($size * 0.34)), ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
    $textBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
    $format = New-Object System.Drawing.StringFormat
    $format.Alignment = 'Center'
    $format.LineAlignment = 'Center'
    $graphics.DrawString('FA', $font, $textBrush, (New-Object System.Drawing.RectangleF 0, 0, $size, $size), $format)
    $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    $graphics.Dispose()
    $bitmap.Dispose()
}

New-Icon 192 (Join-Path $outDir 'icon-192.png')
New-Icon 512 (Join-Path $outDir 'icon-512.png')
Write-Output "Wrote icons to $outDir"
