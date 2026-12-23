// The Windows side of the dashboard as one small program. PowerShell needs seconds for the same work on a busy laptop:
// it starts slowly and compiled its C# part anew on every call. server/win-helper.mjs compiles these files once with the
// compiler that is part of Windows (.NET Framework, so C# 5) into .data/bin/. Without that compiler, or when the
// program is blocked, scripts/dash-win.ps1 runs the same code inside PowerShell.
//   argument  focus | flash | processes | toast. Everything else comes through the environment, never argv.
//   answer    one or more lines, UTF-8. Exit code 2: unknown command or a failure.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class DashWin {
  public static int Main(string[] args) {
    string answer;
    try { answer = Run(args.Length > 0 ? args[0] : ""); } catch (Exception) { return 2; }
    if (answer == null) return 2;
    byte[] bytes = new UTF8Encoding(false).GetBytes(answer + "\n");
    using (var output = Console.OpenStandardOutput()) output.Write(bytes, 0, bytes.Length);
    return 0;
  }
  public static string Run(string command) {
    switch (command) {
      case "focus": return DashFocus.Run(Env("DASH_PID"), Env("DASH_CWD"));
      case "flash": return DashFlash.Run(Env("DASH_MARKER"));
      case "processes": return Processes(Env("DASH_PIDS"));
#if TOAST
      case "toast": return DashToast.Run(Env("DASH_TITLE"), Env("DASH_BODY"), Env("DASH_URL"));
#endif
      default: return null;
    }
  }
  static string Env(string name) { return Environment.GetEnvironmentVariable(name) ?? ""; }

  // "pid,start time in ms (0 = Windows does not tell),name" for every pid that is alive.
  static string Processes(string pids) {
    var lines = new List<string>();
    foreach (string text in pids.Split(',')) {
      int pid;
      if (!int.TryParse(text, out pid)) continue;
      try {
        using (Process p = Process.GetProcessById(pid)) {
          long at = 0;
          try { at = new DateTimeOffset(p.StartTime).ToUnixTimeMilliseconds(); } catch (Exception) { }
          lines.Add(pid + "," + at + "," + p.ProcessName);
        }
      } catch (Exception) { } // gone
    }
    return string.Join("\n", lines);
  }

  // ---------- windows ----------
  delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);

  public sealed class Window { public IntPtr Handle; public int Pid; public string Title; }
  // Visible, titled, unowned top-level windows, front first.
  public static List<Window> Windows() {
    var list = new List<Window>();
    EnumWindows(delegate (IntPtr h, IntPtr p) {
      if (!IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return true; // 4 = owner
      var title = new StringBuilder(512);
      GetWindowText(h, title, 512);
      if (title.Length == 0) return true;
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      list.Add(new Window { Handle = h, Pid = (int)pid, Title = title.ToString() });
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
