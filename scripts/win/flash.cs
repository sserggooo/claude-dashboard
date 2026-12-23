// Blinks the taskbar button of the dashboard window, if it is open. The window itself is left alone: it stays minimized,
// closed or behind other windows, exactly as the user put it (checked in test/rules.test.mjs).
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;

public static class DashFlash {
  static readonly string[] Browsers = { "msedge", "chrome", "firefox", "brave", "opera", "vivaldi" };
  [StructLayout(LayoutKind.Sequential)] struct FlashInfo { public uint Size; public IntPtr Window; public uint Flags; public uint Count; public uint Timeout; }
  [DllImport("user32.dll")] static extern bool FlashWindowEx(ref FlashInfo f);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();

  // marker = text in the title of the page
  public static string Run(string marker) {
    if (marker.Length == 0) return "not open";
    foreach (var w in DashWin.Windows()) {
      if (w.Title.IndexOf(marker, StringComparison.Ordinal) < 0 || !IsBrowser(w.Pid)) continue;
      if (w.Handle == GetForegroundWindow()) return "in front"; // the user is looking at it
      // Three blinks, then the button keeps its colour until the window is opened. 2 = taskbar button only
      var f = new FlashInfo { Window = w.Handle, Flags = 2, Count = 3 };
      f.Size = (uint)Marshal.SizeOf(f);
      FlashWindowEx(ref f);
      return "flashed";
    }
    return "not open";
  }
  static bool IsBrowser(int pid) {
    try { using (Process p = Process.GetProcessById(pid)) return Array.IndexOf(Browsers, p.ProcessName.ToLowerInvariant()) >= 0; } catch (Exception) { return false; }
  }
}
