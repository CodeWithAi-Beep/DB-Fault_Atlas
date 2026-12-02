# Installing Fault Atlas

Fault Atlas runs on Windows as an app, and on Android, iPhone, and any computer as a web app. Choose the section for your device.

Fault Atlas works offline after it is installed. It needs internet only for the first download, and to fetch Google Fonts on first use.

---

## Windows (10 or 11)

You need the source code, which you can get in one of two ways.

**Option A: download from GitHub**

1. Open the Fault Atlas repository on GitHub.
2. Select **Code → Download ZIP**.
3. Right-click the downloaded ZIP and choose **Extract All**.

**Option B: clone with Git**

```powershell
git clone <repository-address>
```

Then open PowerShell in the folder that contains `Setup-FaultAtlas.ps1`.

**Install (one command)**

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Setup-FaultAtlas.ps1
```

The script:

1. Downloads the WebView2 SDK once, if it is missing. This needs internet access.
2. Builds the app with the .NET Framework compiler that ships with Windows. No Visual Studio is needed.
3. Installs it for your user only. No administrator rights are needed.
4. Adds **Fault Atlas** to the Start menu and the Desktop.
5. Starts the app.

Options: `-NoDesktopShortcut` skips the Desktop icon, and `-NoLaunch` does not open the app after installing.

**Requirements:** Windows 10 or 11. The Microsoft Edge WebView2 Runtime is included in Windows 11. On older Windows, install it from Microsoft's WebView2 page.

**Uninstall:** Settings → Apps → Fault Atlas → Uninstall. Your journal is kept in `%LOCALAPPDATA%\FaultAtlas` unless you run the uninstaller with `-RemoveData`.

**Installing a prebuilt package:** the build also writes `desktop\dist\FaultAtlas-3.0.0-windows.zip`. Unzip it and run `Install-FaultAtlas.ps1` with PowerShell. That needs no build step.

---

## Android (latest versions)

Fault Atlas installs on Android as a web app. It opens full screen, has its own icon, and works offline. It is the same app as the desktop version, and it works on current Android releases with Chrome, Edge, or Samsung Internet.

1. Open the Fault Atlas web address in **Chrome** (or Edge or Samsung Internet).
2. Wait for the page to load fully. This first load stores the app and the PostgreSQL manual for offline use, about 8 MB.
3. Tap the **⋮** menu, then **Install app** or **Add to Home screen**.
4. Open **Fault Atlas** from your home screen.

Once installed, it works without a connection.

Note: an installed web app updates the next time you open it online.

---

## iPhone and iPad

1. Open the Fault Atlas web address in **Safari**.
2. Tap the **Share** button, then **Add to Home Screen**.

---

## Any computer with a browser

Open `index.html` by double-clicking it. Nothing needs to be installed or served.

To install it from Chrome or Edge, you need the web address (below), because installing requires `https://` or `localhost`.

---

## Publishing the web address (for the whole team)

Publishing gives everyone one address that works on Android, iPhone, and computers.

**GitHub Pages (free):**

1. Push the repository to GitHub. The app must be at the top level of the repository, or in a folder named `docs`. GitHub Pages does not serve other folders.
2. In the repository, select **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, select `main`, and select `/ (root)` or `/docs`.
4. Select **Save**. After a minute GitHub shows the address, in the form `https://<account>.github.io/<repository>/`.

Share that address. Anyone can open it in a browser and install it as described above.

---

## Android APK (not included)

This repository does not contain an Android APK file. The app installs from the browser as described above, which needs no Google Play account or signing key.

A Play Store APK would be a Trusted Web Activity wrapper around the published address. It needs the Java Development Kit, the Android SDK, a signing key, and a Google Play developer account. Those cannot be set up from this repository alone.

---

## For developers: rebuilding

- **Windows app:** `desktop\build.ps1` (or `Setup-FaultAtlas.ps1`).
- **Web app:** nothing to build. Edit the files and reload.
- **Offline cache:** when you change any file that the app loads, increase `CACHE_VERSION` in `sw.js`. Otherwise installed copies keep the old version.
- **PostgreSQL manual:** `tools\import-postgres-docs.ps1` (needs internet, about 15 minutes).
- **Field incidents:** `tools\build-incidents.ps1` after changing files in `data\incidents`.

## Troubleshooting

| Problem | What to do |
|---|---|
| Setup says scripts are disabled | Run it with `-ExecutionPolicy Bypass`, as shown above. |
| "Could not fetch the WebView2 SDK" | Check your internet connection and try again. |
| Windows says the app is unknown or blocked | Choose **More info → Run anyway**. The app is not code-signed yet. |
| Android does not offer Install | Use Chrome, load the page completely once, then open the menu again. |
| The app shows an old version | Close all Fault Atlas tabs, reopen the address, and reload once. |
