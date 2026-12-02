// Fault Atlas one-file installer.
// FaultAtlas-Setup.exe embeds the release package (FaultAtlas.payload.zip) and runs its
// Install-FaultAtlas.ps1 for the current Windows user. No administrator rights are needed.
// Double-click to install. Silent install with no prompts: FaultAtlas-Setup.exe /S
// Written in C# 5 so it builds with the .NET Framework compiler that ships with Windows.
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Windows.Forms;

internal static class SetupLauncher
{
    private const string PayloadName = "FaultAtlas.payload.zip";
    private const string InstallScriptName = "Install-FaultAtlas.ps1";
    private const string AppExeName = "FaultAtlas.exe";
    private const string Caption = "Fault Atlas Setup";
    private const int MaxMessageLength = 1200;

    [STAThread]
    private static int Main(string[] args)
    {
        bool silent = HasArgument(args, "/S") || HasArgument(args, "/silent");
        Application.EnableVisualStyles();

        if (!silent && !ConfirmInstall())
        {
            return 0;
        }

        string workFolder = Path.Combine(Path.GetTempPath(), "FaultAtlasSetup-" + Guid.NewGuid().ToString("N"));
        try
        {
            string output;
            int exitCode = InstallPackage(workFolder, out output);
            if (exitCode != 0)
            {
                ReportFailure("The installer stopped with code " + exitCode + ".\n\n" + output, silent);
                return exitCode;
            }

            if (!silent)
            {
                OfferLaunch();
            }
            return 0;
        }
        catch (Exception ex)
        {
            ReportFailure(ex.Message, silent);
            return 1;
        }
        finally
        {
            DeleteWorkFolder(workFolder);
        }
    }

    private static bool HasArgument(string[] args, string name)
    {
        foreach (string arg in args)
        {
            if (string.Equals(arg, name, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }
        return false;
    }

    private static bool ConfirmInstall()
    {
        DialogResult result = MessageBox.Show(
            "This installs Fault Atlas for your Windows account only. No administrator rights are needed.\n\nInstall now?",
            Caption,
            MessageBoxButtons.YesNo,
            MessageBoxIcon.Question);
        return result == DialogResult.Yes;
    }

    private static int InstallPackage(string workFolder, out string output)
    {
        Directory.CreateDirectory(workFolder);
        string zipPath = Path.Combine(workFolder, PayloadName);
        ExtractEmbeddedPayload(zipPath);

        ZipFile.ExtractToDirectory(zipPath, workFolder);
        File.Delete(zipPath);

        return RunInstallScript(Path.Combine(workFolder, InstallScriptName), out output);
    }

    private static void ExtractEmbeddedPayload(string zipPath)
    {
        using (Stream payload = Assembly.GetExecutingAssembly().GetManifestResourceStream(PayloadName))
        {
            if (payload == null)
            {
                throw new InvalidOperationException("The installer package is damaged. Download Fault Atlas again.");
            }

            using (FileStream file = File.Create(zipPath))
            {
                payload.CopyTo(file);
            }
        }
    }

    private static int RunInstallScript(string scriptPath, out string output)
    {
        var text = new StringBuilder();
        var sync = new object();
        DataReceivedEventHandler collect = delegate(object sender, DataReceivedEventArgs e)
        {
            if (e.Data == null)
            {
                return;
            }
            lock (sync)
            {
                text.AppendLine(e.Data);
            }
        };

        var info = new ProcessStartInfo
        {
            FileName = "powershell.exe",
            Arguments = "-NoProfile -ExecutionPolicy Bypass -File \"" + scriptPath + "\"",
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };

        using (var process = new Process { StartInfo = info })
        {
            process.OutputDataReceived += collect;
            process.ErrorDataReceived += collect;
            process.Start();
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
            process.WaitForExit();

            lock (sync)
            {
                output = text.ToString();
            }
            return process.ExitCode;
        }
    }

    private static void OfferLaunch()
    {
        string appPath = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Programs", "Fault Atlas", AppExeName);

        DialogResult result = MessageBox.Show(
            "Fault Atlas is installed. Open it now?",
            Caption,
            MessageBoxButtons.YesNo,
            MessageBoxIcon.Information);

        if (result == DialogResult.Yes && File.Exists(appPath))
        {
            Process.Start(appPath);
        }
    }

    private static void ReportFailure(string detail, bool silent)
    {
        if (silent)
        {
            return;
        }

        string shown = detail.Trim();
        if (shown.Length > MaxMessageLength)
        {
            shown = shown.Substring(shown.Length - MaxMessageLength);
        }

        MessageBox.Show(
            "Fault Atlas could not be installed.\n\n" + shown + "\n\nCheck your internet connection and try again. See INSTALL.md for help.",
            Caption,
            MessageBoxButtons.OK,
            MessageBoxIcon.Error);
    }

    private static void DeleteWorkFolder(string workFolder)
    {
        // Cleanup of the temporary copy is best effort; a leftover folder in %TEMP% is harmless.
        try
        {
            if (Directory.Exists(workFolder))
            {
                Directory.Delete(workFolder, true);
            }
        }
        catch (IOException)
        {
        }
        catch (UnauthorizedAccessException)
        {
        }
    }
}
