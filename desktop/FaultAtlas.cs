// Fault Atlas desktop host.
// A small WinForms window that shows the bundled web app inside WebView2 (the Edge engine
// that ships with Windows 11). The web files are served from a local virtual host, so no
// network access is needed and nothing is loaded from the internet.
// Written in C# 5 syntax so the Windows .NET Framework 4.8 compiler (csc.exe) can build it
// without installing the .NET SDK.

using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace FaultAtlas
{
    internal static class Program
    {
        private const string AppTitle = "Fault Atlas";
        private const string MutexName = @"Local\FaultAtlas.SingleInstance";

        [STAThread]
        private static void Main()
        {
            bool createdNew;
            using (Mutex mutex = new Mutex(true, MutexName, out createdNew))
            {
                if (!createdNew)
                {
                    // Already running: bring the existing window forward instead of opening a second copy.
                    NativeMethods.ActivateExistingWindow(AppTitle);
                    return;
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new MainForm());
            }
        }
    }

    internal static class NativeMethods
    {
        private const int SwRestore = 9;

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr FindWindow(string className, string windowName);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        public static void ActivateExistingWindow(string title)
        {
            IntPtr handle = FindWindow(null, title);
            if (handle == IntPtr.Zero) return;
            ShowWindow(handle, SwRestore);
            SetForegroundWindow(handle);
        }
    }

    internal sealed class MainForm : Form
    {
        private const string HostName = "faultatlas.app";
        private const string StartPage = "index.html";
        private const string DevModeVariable = "FAULTATLAS_DEV";
        private const string DataFolderName = "FaultAtlas";
        private const string WebView2FolderName = "WebView2";
        private const string StateFileName = "window.json";
        private const string IconFileName = "FaultAtlas.ico";
        private const string WebFolderName = "web";
        private const int DefaultWidth = 1280;
        private const int DefaultHeight = 820;
        private const int MinWidth = 900;
        private const int MinHeight = 600;
        private const int MaxReportCharacters = 2000000;
        private const string TypeKey = "type";
        private const string SaveFileType = "save-file";

        private static readonly Color PaperColor = Color.FromArgb(243, 239, 230);

        private readonly WebView2 webView = new WebView2();
        private readonly JavaScriptSerializer serializer = new JavaScriptSerializer();
        private readonly string webRoot;
        private readonly string dataRoot;
        private readonly string statePath;
        private readonly bool devMode;

        public MainForm()
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            webRoot = Path.Combine(baseDir, WebFolderName);
            dataRoot = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), DataFolderName);
            statePath = Path.Combine(dataRoot, StateFileName);
            devMode = Environment.GetEnvironmentVariable(DevModeVariable) == "1";

            Text = "Fault Atlas";
            BackColor = PaperColor;
            MinimumSize = new Size(MinWidth, MinHeight);

            string iconPath = Path.Combine(baseDir, IconFileName);
            if (File.Exists(iconPath)) Icon = new Icon(iconPath);

            ApplyWindowState();

            webView.Dock = DockStyle.Fill;
            webView.DefaultBackgroundColor = PaperColor;
            Controls.Add(webView);

            Load += async (sender, args) => await InitializeWebViewAsync();
            FormClosing += (sender, args) => SaveWindowState();
        }

        /* ---------- WebView2 startup ---------- */

        private async Task InitializeWebViewAsync()
        {
            try
            {
                if (!Directory.Exists(webRoot))
                {
                    throw new DirectoryNotFoundException("The web folder is missing: " + webRoot);
                }

                Directory.CreateDirectory(dataRoot);
                webView.CreationProperties = new CoreWebView2CreationProperties
                {
                    UserDataFolder = Path.Combine(dataRoot, WebView2FolderName)
                };

                await webView.EnsureCoreWebView2Async(null);
                CoreWebView2 core = webView.CoreWebView2;

                ConfigureSettings(core.Settings);
                core.SetVirtualHostNameToFolderMapping(HostName, webRoot, CoreWebView2HostResourceAccessKind.Allow);
                core.WebMessageReceived += OnWebMessage;
                core.NavigationStarting += OnNavigationStarting;
                core.NewWindowRequested += OnNewWindowRequested;

                webView.Source = new Uri("https://" + HostName + "/" + StartPage);
            }
            catch (Exception ex)
            {
                ShowStartupError(ex);
            }
        }

        private void ConfigureSettings(CoreWebView2Settings settings)
        {
            // Quiet, app-like window: no browser context menu, status bar or dev tools for end users.
            settings.AreDefaultContextMenusEnabled = devMode;
            settings.AreDevToolsEnabled = devMode;
            settings.IsStatusBarEnabled = false;
            settings.IsZoomControlEnabled = true;
        }

        // Only the bundled app may load. Any other link is blocked, so the app stays offline and self-contained.
        private void OnNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            string allowedPrefix = "https://" + HostName + "/";
            if (!e.Uri.StartsWith(allowedPrefix, StringComparison.OrdinalIgnoreCase))
            {
                e.Cancel = true;
            }
        }

        private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
        }

        /* ---------- messages from the web app ---------- */

        private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string raw = e.TryGetWebMessageAsString();
            if (string.IsNullOrEmpty(raw)) return;

            Dictionary<string, object> message;
            try
            {
                message = serializer.Deserialize<Dictionary<string, object>>(raw);
            }
            catch (Exception ex)
            {
                Reply("error", "Malformed message: " + ex.Message);
                return;
            }

            object type;
            if (!message.TryGetValue(TypeKey, out type) || !SaveFileType.Equals(type as string)) return;

            object fileName;
            object content;
            message.TryGetValue("fileName", out fileName);
            message.TryGetValue("content", out content);
            SaveReport(Convert.ToString(fileName), Convert.ToString(content));
        }

        private void SaveReport(string suggestedName, string content)
        {
            if (content.Length > MaxReportCharacters)
            {
                Reply("error", "The report is too large to save.");
                return;
            }

            using (SaveFileDialog dialog = new SaveFileDialog())
            {
                dialog.Title = "Save Fault Atlas report";
                dialog.Filter = "Markdown (*.md)|*.md|Text (*.txt)|*.txt";
                dialog.FileName = SafeFileName(suggestedName);
                dialog.InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
                dialog.OverwritePrompt = true;

                if (dialog.ShowDialog(this) != DialogResult.OK)
                {
                    Reply("cancelled", string.Empty);
                    return;
                }

                try
                {
                    File.WriteAllText(dialog.FileName, content, new UTF8Encoding(false));
                    Reply("saved", dialog.FileName);
                }
                catch (IOException ex)
                {
                    Reply("error", ex.Message);
                }
                catch (UnauthorizedAccessException ex)
                {
                    Reply("error", ex.Message);
                }
            }
        }

        private static string SafeFileName(string name)
        {
            string fallback = "fault-atlas-report.md";
            if (string.IsNullOrEmpty(name)) return fallback;
            char[] invalid = Path.GetInvalidFileNameChars();
            string cleaned = Path.GetFileName(name);
            foreach (char c in invalid) cleaned = cleaned.Replace(c.ToString(), string.Empty);
            return string.IsNullOrEmpty(cleaned) ? fallback : cleaned;
        }

        private void Reply(string type, string text)
        {
            if (webView.CoreWebView2 == null) return;
            var reply = new Dictionary<string, string> { { TypeKey, type }, { "message", text ?? string.Empty } };
            webView.CoreWebView2.PostWebMessageAsString(serializer.Serialize(reply));
        }

        /* ---------- window size and position ---------- */

        private void ApplyWindowState()
        {
            Size = new Size(DefaultWidth, DefaultHeight);
            StartPosition = FormStartPosition.CenterScreen;

            if (!File.Exists(statePath)) return;
            try
            {
                var state = serializer.Deserialize<Dictionary<string, object>>(File.ReadAllText(statePath));
                var bounds = new Rectangle(
                    Convert.ToInt32(state["x"]), Convert.ToInt32(state["y"]),
                    Convert.ToInt32(state["width"]), Convert.ToInt32(state["height"]));

                if (!IsVisibleOnAnyScreen(bounds)) return;

                StartPosition = FormStartPosition.Manual;
                Bounds = bounds;
                if (Convert.ToBoolean(state["maximized"])) WindowState = FormWindowState.Maximized;
            }
            catch (Exception)
            {
                // The saved window position is a convenience only. If it is corrupt or from an
                // old layout, the defaults above are used.
            }
        }

        private static bool IsVisibleOnAnyScreen(Rectangle bounds)
        {
            foreach (Screen screen in Screen.AllScreens)
            {
                if (screen.WorkingArea.IntersectsWith(bounds)) return true;
            }
            return false;
        }

        private void SaveWindowState()
        {
            try
            {
                Directory.CreateDirectory(dataRoot);
                Rectangle bounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                var state = new Dictionary<string, object>
                {
                    { "x", bounds.X }, { "y", bounds.Y }, { "width", bounds.Width }, { "height", bounds.Height },
                    { "maximized", WindowState == FormWindowState.Maximized }
                };
                File.WriteAllText(statePath, serializer.Serialize(state), new UTF8Encoding(false));
            }
            catch (IOException)
            {
                // Not saving the window position is harmless; the app still closes normally.
            }
            catch (UnauthorizedAccessException)
            {
                // Same as above: the position is optional.
            }
        }

        /* ---------- errors ---------- */

        private void ShowStartupError(Exception ex)
        {
            string hint = ex.Message.IndexOf("WebView2", StringComparison.OrdinalIgnoreCase) >= 0
                ? "Microsoft Edge WebView2 Runtime is required. It is included with Windows 11 and recent Windows 10 updates. Install it from Microsoft's offline installer, then start Fault Atlas again."
                : "Fault Atlas could not start its window.";

            string details = devMode ? Environment.NewLine + Environment.NewLine + ex : Environment.NewLine + Environment.NewLine + ex.Message;
            MessageBox.Show(this, hint + details, "Fault Atlas", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }
}
