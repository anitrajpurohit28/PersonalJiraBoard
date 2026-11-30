using System;
using System.Reflection;
using System.Windows.Forms;

namespace PersonalTaskBoard.Windows;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        var logFile = MainForm.CreateLogPath();
        var assembly = typeof(Program).Assembly;
        var version = assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion
            ?? assembly.GetName().Version?.ToString();
        MainForm.AppendLog(logFile, $"[windows] Starting Personal Jira Board {version} from {Environment.ProcessPath}.");
        // The shell identifies the process before the first window is shown.
        try { TaskbarIdentity.SetProcessIdentity(); }
        catch (Exception error) { MainForm.AppendLog(logFile, $"[windows] Taskbar process identity failed: {error.Message}"); }
        ApplicationConfiguration.Initialize();
        try { Application.Run(new MainForm(logFile, Array.Exists(args, argument => argument == "--setup"))); }
        catch (OperationCanceledException) { }
        catch (Exception error)
        {
            MainForm.AppendLog(logFile, $"[windows] Startup failed: {error.Message}");
            MessageBox.Show(error.Message, "Personal Jira Board could not start", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
}
