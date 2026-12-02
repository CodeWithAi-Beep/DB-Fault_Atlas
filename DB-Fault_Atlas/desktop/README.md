# Fault Atlas for Windows

A small Windows app that runs Fault Atlas in its own window. It works fully offline.

## For users: install

1. Unzip `FaultAtlas-3.0.0-windows.zip` anywhere (for example, your Downloads folder).
2. Right-click `Install-FaultAtlas.ps1` and choose **Run with PowerShell**.
   The install is per user and needs no administrator rights.
3. Open **Fault Atlas** from the Start menu or the Desktop shortcut.

To remove it, use **Settings → Apps → Fault Atlas → Uninstall**, or run `Uninstall-FaultAtlas.ps1`.
Your journal and window settings are kept in `%LOCALAPPDATA%\FaultAtlas`. Pass `-RemoveData` to the uninstaller to delete them too.

Requirements: Windows 10 or 11 with the Microsoft Edge WebView2 Runtime. Windows 11 includes it. On older Windows, install it from Microsoft's WebView2 page.

## For developers: build

Requirements: Windows with .NET Framework 4.8 (included in Windows 10 and 11). No SDK is needed.

```powershell
cd desktop
.\Get-WebView2Sdk.ps1   # once, needs internet; fills desktop\lib
.\build.ps1             # writes desktop\dist\FaultAtlas and the package
```

Compile errors from `csc.exe` are printed by `build.ps1`. The host is written in C# 5 syntax to match that compiler.

## What the app does

- Shows the web app from the `web` folder inside a WebView2 window. Nothing is loaded from the internet, and links to other sites are blocked.
- Saves reports through a native Save dialog (**Ctrl+S** or the **Save report** button).
- Remembers the window size and position.
- Runs one copy at a time: starting it again brings the open window to the front.
- Set the environment variable `FAULTATLAS_DEV=1` to enable the context menu and developer tools.

## Files

| Path | Purpose |
|------|---------|
| `FaultAtlas.cs` | The Windows host (WinForms + WebView2) |
| `app.manifest` | High-DPI and Windows version settings |
| `build.ps1` | Compiles the app and assembles the package |
| `Get-WebView2Sdk.ps1` | Downloads the WebView2 files from NuGet |
| `installer/` | Per-user install and uninstall scripts |
