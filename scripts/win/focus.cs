// "Open window": brings the window of one Claude Code session to the front and gives it the keyboard.
// How: walk up the parent processes (claude -> shell -> editor / terminal) to the first one that owns windows; if it owns
// several (VS Code windows share one process), pick the one whose title names the deepest folder of the session. In VS Code
// and VSCodium the dashboard extension (vscode-ext/) also opens the exact terminal tab.
// Answer: "ok|<process>|terminal|<title>" (in front; terminal or noterm), "raised|..." (only put on top) or "none".
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

public static class DashFocus {
  static readonly string[] Stop = { "explorer.exe", "svchost.exe", "services.exe", "wininit.exe", "winlogon.exe", "system" };
  static readonly string[] Editors = { "code.exe", "vscodium.exe", "cursor.exe" };

  public static string Run(string pidText, string cwd) {
    int pid;
    if (!int.TryParse(pidText, out pid)) return "none";
    var parents = Snapshot();
    var all = DashWin.Windows();
    var chain = new List<int>();
    var wins = new List<DashWin.Window>();
    string owner = null;
    for (int i = 0; i < 12 && parents.ContainsKey(pid); i++) {
      Entry e = parents[pid];
      if (Array.IndexOf(Stop, e.Name.ToLowerInvariant()) >= 0) break;
      chain.Add(pid);
      wins = all.FindAll(delegate (DashWin.Window w) { return w.Pid == pid; });
      if (wins.Count > 0) { owner = e.Name; break; }
      if (e.Parent == pid) break;
      pid = e.Parent;
    }
    if (owner == null) return "none";

    string home = Environment.GetEnvironmentVariable("USERPROFILE") ?? "";
    var titles = wins.ConvertAll(delegate (DashWin.Window w) { return w.Title; }).ToArray();
    string request = Array.IndexOf(Editors, owner.ToLowerInvariant()) >= 0 ? AskEditor(home, chain) : null;
    // The window comes up at once when it is clear which one; the editor may need a moment to answer.
    int at = wins.Count == 1 ? 0 : Match(titles, cwd, home, null);
    bool front = at >= 0 && Activate(wins[at].Handle);
    string workspace = request == null ? null : EditorAnswer(home, request);
    int better = string.IsNullOrEmpty(workspace) ? -1 : Match(titles, cwd, home, workspace);
    if (better < 0) better = Math.Max(at, 0); // no title fits: the front one
    if (better != at) { at = better; front = Activate(wins[at].Handle); }
    return (front ? "ok" : "raised") + "|" + owner + "|" + (workspace == null ? "noterm" : "terminal") + "|" + wins[at].Title;
  }

  // ---------- which window ----------
  // Titles (front window first), working folder, home folder, workspace name from the editor -> index of the title, or -1.
  // Editors write "file - folder - program".
  public static int Match(string[] titles, string cwd, string home, string workspace) {
    // folder names, deepest first: C:\a\shop\wt-new -> wt-new, shop, a. "Users" and the user name say nothing.
    string path = cwd.Replace('/', '\\').TrimEnd('\\'), own = home.Replace('/', '\\').TrimEnd('\\');
    if (own.Length > 0 && (path + "\\").StartsWith(own + "\\", StringComparison.OrdinalIgnoreCase)) path = path.Substring(own.Length);
    var names = new List<string>();
    foreach (string part in path.Split('\\')) if (part.Length > 0 && !part.EndsWith(":")) names.Insert(0, part);
    if (!string.IsNullOrEmpty(workspace)) names.Insert(0, workspace);
    // the folder stands right before the program name; only then look at the other parts (an open file, a terminal title)
    foreach (bool anywhere in new[] { false, true }) {
      foreach (string name in names) {
        string want = " - " + Plain(name) + " - ";
        for (int i = 0; i < titles.Length; i++) {
          string title = " - " + Plain(titles[i]) + " - ";
          int found = title.LastIndexOf(want, StringComparison.OrdinalIgnoreCase);
          if (found < 0) continue;
          string rest = title.Substring(found + want.Length); // "program - ", a single part
          if (anywhere || (rest.Length > 0 && rest.IndexOf(" - ", StringComparison.Ordinal) == rest.Length - 3)) return i;
        }
      }
    }
    return -1;
  }
  static string Plain(string s) { return s.Replace(" \u2013 ", " - ").Replace(" \u2014 ", " - ").Trim(); }

  // ---------- the terminal tab ----------
  // The extension in every editor window reads focus.json; the one with a terminal of these processes answers with its workspace.
  static string AskEditor(string home, List<int> chain) {
    string id = Guid.NewGuid().ToString("N");
    try {
      string dir = Directory.CreateDirectory(Path.Combine(home, ".claude-dash")).FullName;
      File.WriteAllText(Path.Combine(dir, "focus.json"),
        "{\"id\":\"" + id + "\",\"at\":" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + ",\"pids\":[" + string.Join(",", chain) + "]}");
      return id;
    } catch (Exception) { return null; }
  }
  // The workspace name ("" = the window has none), or null when no editor answered.
  static string EditorAnswer(string home, string id) {
    string file = Path.Combine(home, ".claude-dash", "focus-ack.json");
    for (int i = 0; i < 75; i++) {
      Thread.Sleep(20);
      try {
        string text = File.ReadAllText(file);
        if (text.IndexOf("\"id\":\"" + id + "\"", StringComparison.Ordinal) < 0) continue;
        Match m = Regex.Match(text, "\"workspace\":\"((?:[^\"\\\\]|\\\\.)*)\"");
        if (m.Success) return Regex.Unescape(m.Groups[1].Value);
      } catch (Exception) { } // being written: next turn
    }
    return null;
  }

  // ---------- Windows ----------
  sealed class Entry { public int Parent; public string Name; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct ProcessEntry {
    public uint Size, Usage, Pid; public IntPtr Heap; public uint Module, Threads, Parent; public int Priority; public uint Flags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Name;
  }
  [DllImport("kernel32.dll")] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr snapshot, ref ProcessEntry e);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr snapshot, ref ProcessEntry e);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  static Dictionary<int, Entry> Snapshot() {
    var found = new Dictionary<int, Entry>();
    IntPtr snapshot = CreateToolhelp32Snapshot(2, 0); // 2 = processes
    if (snapshot == new IntPtr(-1)) return found;
    var e = new ProcessEntry();
    e.Size = (uint)Marshal.SizeOf(e);
    for (bool more = Process32FirstW(snapshot, ref e); more; more = Process32NextW(snapshot, ref e)) found[(int)e.Pid] = new Entry { Parent = (int)e.Parent, Name = e.Name };
    CloseHandle(snapshot);
    return found;
  }

  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] static extern bool FlashWindow(IntPtr h, bool invert);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  static bool Activate(IntPtr h) {
    if (GetForegroundWindow() == h) return true;
    if (IsIconic(h)) ShowWindowAsync(h, 9); // restore; "async": a busy editor must not hold us up
    // Windows lets a background process take the foreground only right after input: a harmless Alt tap.
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    SetForegroundWindow(h);
    for (int i = 0; i < 50; i++) {
      if (GetForegroundWindow() == h) return true;
      Thread.Sleep(10);
    }
    // Fallback: at least put it above everything and flash it in the taskbar. 0x4043 = no size, no move, show, do not wait
    SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x4043);
    SetWindowPos(h, new IntPtr(-2), 0, 0, 0, 0, 0x4043);
    FlashWindow(h, true);
    return false;
  }
}
