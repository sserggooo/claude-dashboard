# Shared by start.ps1, stop.ps1, setup.ps1 and the installers (dot-sourced). Defines functions only, does nothing by itself.
# The words live in setup-texts.json (en / uk). A private lang.local.json (see server/local-lang.mjs) comes first.
# Keep this file ASCII: Windows PowerShell 5.1 reads BOM-less scripts in the ANSI code page.
$DashRoot = Split-Path $PSScriptRoot -Parent
$DashNeedNode = 24
$DashPowerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$DashTexts = $null
$DashEnglish = $null
$DashLocal = $false

# ---------- words ----------
# The language: asked for, else the private one of this copy, else the one saved in the page, else the language of Windows, else English.
function Import-DashTexts([string]$Lang) {
  # A console shows every letter anyway; output that goes to a file or another program is UTF-8.
  if ([Console]::IsOutputRedirected) { try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false) } catch { } }
  $all = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'setup-texts.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $script:DashEnglish = $all.en
  if (-not $Lang) {
    try {
      $own = Get-Content -LiteralPath (Join-Path $DashRoot 'lang.local.json') -Raw -Encoding UTF8 -ErrorAction Stop | ConvertFrom-Json
      if ($own.code -and $own.setup) { $script:DashTexts = $own.setup; $script:DashLang = $own.code; $script:DashLocal = $true; return }
    } catch { }
    try { $Lang = (Get-Content -LiteralPath (Join-Path (Get-DashData) 'settings.json') -Raw -Encoding UTF8 -ErrorAction Stop | ConvertFrom-Json).lang } catch { }
  }
  if (-not $Lang) { $Lang = (Get-UICulture).TwoLetterISOLanguageName }
  if (@('en', 'uk') -notcontains $Lang) { $Lang = 'en' }
  $script:DashTexts = $all.$Lang
  $script:DashLang = $Lang
}
# T 'key' value0 value1: the text with {0} and {1} filled in.
function T([string]$Key) {
  $text = $script:DashTexts.$Key
  if (-not $text) { $text = $script:DashEnglish.$Key }
  if (-not $text) { throw "No text for '$Key' ($script:DashLang)" }
  $text -f $args
}

# ---------- server ----------
function Get-DashData { if ($env:DASH_DATA) { $env:DASH_DATA } else { Join-Path $DashRoot '.data' } }

function Get-DashConfig {
  $file = if ($env:DASH_CONFIG) { $env:DASH_CONFIG } else { Join-Path $DashRoot 'config.json' }
  if (-not (Test-Path -LiteralPath $file)) { return $null }
  Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json # throws on a broken file
}

function Get-DashPort {
  if ($env:DASH_PORT) { return [int]$env:DASH_PORT }
  # the server decides what a valid port is (scripts/port.mjs): both must look at the same one
  $file = if ($env:DASH_CONFIG) { $env:DASH_CONFIG } else { Join-Path $DashRoot 'config.json' }
  $node = Find-Program 'node' | Select-Object -First 1
  $own = 0
  if ($node -and (Test-Path -LiteralPath $file)) { try { $own = [int](& $node (Join-Path $PSScriptRoot 'port.mjs') $file) } catch { } }
  if ($own -gt 0) { $own } else { 4317 }
}

# Does a Claude Dashboard answer on this port? No proxy: this never leaves the computer.
function Test-Dashboard([int]$Port) {
  try {
    $request = [Net.WebRequest]::Create("http://127.0.0.1:$Port/")
    $request.Proxy = $null
    $request.Timeout = 2000
    $request.ReadWriteTimeout = 2000
    $response = $request.GetResponse()
    try { (New-Object IO.StreamReader($response.GetResponseStream())).ReadToEnd() -match 'Claude Dashboard' } finally { $response.Close() }
  } catch { $false }
}

# The process that listens on 127.0.0.1:<port>, or 0. netstat answers in milliseconds, Get-NetTCPConnection in seconds.
function Get-PortOwner([int]$Port) {
  foreach ($line in & (Join-Path $env:SystemRoot 'System32\netstat.exe') -ano -p TCP) {
    if ($line -match "^\s*TCP\s+(127\.0\.0\.1|0\.0\.0\.0):$Port\s+0\.0\.0\.0:0\s.*?(\d+)\s*$") { return [int]$Matches[2] }
  }
  0
}

# The pid that the server of this folder wrote down, or 0.
function Get-DashPid {
  try { [int](Get-Content -LiteralPath (Join-Path (Get-DashData) 'server.pid') -Raw -ErrorAction Stop) } catch { 0 }
}

# One spelling per folder: links (a moved Downloads, a junction) are followed.
function Get-RealFolder([string]$Folder) {
  $node = Find-Program 'node' | Select-Object -First 1
  $real = $null
  if ($node) { try { $real = [string](& $node -p "require('fs').realpathSync.native(process.argv[1])" $Folder) } catch { } }
  if ($real) { $real } else { $Folder }
}
function Test-SameFolder([string]$A, [string]$B) { $A -eq $B -or (Get-RealFolder $A) -eq (Get-RealFolder $B) }

# The folder a dashboard server runs from; '' when its command line does not tell: started by hand as "node
# server/server.mjs", a version before 1.1, or as administrator (then Windows hides the command line).
# $null when the process is not a dashboard server at all.
function Get-ServerFolder([int]$ProcessId) {
  $p = Get-CimInstance Win32_Process -Filter "ProcessId=$ProcessId" -Property Name, CommandLine -ErrorAction SilentlyContinue
  if (-not $p -or $p.Name -ne 'node.exe') { return $null }
  if (-not $p.CommandLine) { return '' }
  if ($p.CommandLine -match '"?([A-Za-z]:\\[^"]*|\\\\[^"]*)\\server\\server\.mjs"?\s*$') {
    $folder = $Matches[1]
    # an unquoted command line starts with the path of node itself
    if ($folder -match '^.*node(\.exe)?\s+([A-Za-z]:\\.*)$') { $folder = $Matches[2] }
    return $folder
  }
  if ($p.CommandLine -match 'server[\\/]server\.mjs"?\s*$') { return '' }
  $null
}

# ---------- programs ----------
# Every match in PATH, first one first. Not Get-Command: for a missing program it reads all PowerShell modules, 5 s and more.
function Find-Program([string]$Name) {
  foreach ($dir in $env:Path -split ';') {
    $dir = [Environment]::ExpandEnvironmentVariables($dir.Trim().Trim('"'))
    if (-not $dir) { continue }
    foreach ($ext in '.exe', '.cmd', '.bat') {
      try { $file = [IO.Path]::Combine($dir, "$Name$ext") } catch { break } # a broken entry in PATH
      if ([IO.File]::Exists($file)) { $file }
    }
  }
}

# The first one in PATH that is new enough (an old one may stand before it), else the first one.
function Get-DashNode {
  $first = $null
  foreach ($node in @(Find-Program 'node')) {
    $version = ([string](& $node --version)).Trim()
    $ok = $version -match '^v(\d+)\.' -and [int]$Matches[1] -ge $DashNeedNode
    $found = [pscustomobject]@{ Path = $node; Version = $version; Ok = $ok }
    if ($ok) { return $found }
    if (-not $first) { $first = $found }
  }
  if ($first) { return $first }
  [pscustomobject]@{ Path = $null; Version = $null; Ok = $false }
}

# VS Code and VSCodium: installed for this user, for everybody, or anywhere in PATH. One entry per editor.
function Find-DashEditors {
  $found = @()
  foreach ($base in $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Programs' }), $env:ProgramFiles, $env:ProgramW6432, ${env:ProgramFiles(x86)}) {
    if (-not $base) { continue }
    $found += Join-Path $base 'Microsoft VS Code\bin\code.cmd'
    $found += Join-Path $base 'VSCodium\bin\codium.cmd'
  }
  # only the .cmd launchers: Code.exe itself would open a window
  $found += @('code', 'codium' | ForEach-Object { Find-Program $_ } | Where-Object { $_ -like '*.cmd' })
  $seen = @{}
  foreach ($cli in $found) {
    if (-not (Test-Path -LiteralPath $cli)) { continue }
    $key = [IO.Path]::GetFullPath($cli).ToLowerInvariant()
    if ($seen[$key]) { continue }
    $seen[$key] = $true
    [pscustomobject]@{ Name = $(if ($key.EndsWith('codium.cmd')) { 'VSCodium' } else { 'VS Code' }); Cli = $cli }
  }
}

# ---------- shortcuts ----------
# IShellLinkW and not WScript.Shell: that one turns letters outside the ANSI code page into "?".
function Import-DashLink {
  if ('DashLink' -as [type]) { return }
  Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
public static class DashLink {
  [ComImport, Guid("00021401-0000-0000-C000-000000000046")] class ShellLink { }
  [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellLinkW {
    void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder s, int max, IntPtr data, uint flags);
    void GetIDList(out IntPtr list);
    void SetIDList(IntPtr list);
    void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder s, int max);
    void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string s);
    void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder s, int max);
    void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string s);
    void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder s, int max);
    void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string s);
    void GetHotkey(out short key);
    void SetHotkey(short key);
    void GetShowCmd(out int cmd);
    void SetShowCmd(int cmd);
    void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder s, int max, out int index);
    void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string s, int index);
    void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string s, uint reserved);
    void Resolve(IntPtr window, uint flags);
    void SetPath([MarshalAs(UnmanagedType.LPWStr)] string s);
  }
  public static void Save(string file, string target, string arguments, string folder, string icon, int iconIndex) {
    var link = (IShellLinkW)new ShellLink();
    link.SetPath(target);
    link.SetArguments(arguments);
    link.SetWorkingDirectory(folder);
    link.SetIconLocation(icon, iconIndex);
    link.SetShowCmd(7); // minimized: the console window never covers anything
    ((IPersistFile)link).Save(file, true);
  }
  // { target, arguments }
  public static string[] Read(string file) {
    var link = (IShellLinkW)new ShellLink();
    ((IPersistFile)link).Load(file, 0);
    var target = new StringBuilder(1024);
    var arguments = new StringBuilder(4096);
    link.GetPath(target, target.Capacity, IntPtr.Zero, 0);
    link.GetArguments(arguments, arguments.Capacity);
    return new[] { target.ToString(), arguments.ToString() };
  }
}
'@
}

function Get-LinkArguments([switch]$Autostart) {
  $line = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $DashRoot 'start.ps1')`""
  if ($Autostart) { "$line -NoBrowser -Quiet" } else { $line }
}

# Who made this .lnk: 'none' (no file), 'mine' (starts this folder), 'copy' (starts a dashboard in another folder),
# 'foreign' (anything else: never overwritten, never removed).
function Get-LinkOwner([string]$File, [switch]$Autostart) {
  if (-not (Test-Path -LiteralPath $File)) { return 'none' }
  Import-DashLink
  try { $target, $arguments = [DashLink]::Read($File) } catch { return 'foreign' }
  if ([IO.Path]::GetFileName($target) -ne 'powershell.exe') { return 'foreign' }
  if ($arguments -eq (Get-LinkArguments -Autostart:$Autostart)) { return 'mine' }
  $tail = if ($Autostart) { ' -NoBrowser -Quiet' } else { '' }
  if ($arguments -match "^-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"[^`"]+\\start\.ps1`"$tail$") { 'copy' } else { 'foreign' }
}

# The dashboard folder that a shortcut starts, for 'mine' and 'copy'.
function Get-LinkFolder([string]$File) {
  Import-DashLink
  if ([DashLink]::Read($File)[1] -match '-File "(.+)\\start\.ps1"') { $Matches[1] }
}

# Writes the shortcut unless a foreign file has the name. Returns $true when it is written.
function Save-DashLink([string]$File, [switch]$Autostart) {
  if ((Get-LinkOwner $File -Autostart:$Autostart) -eq 'foreign') { return $false }
  Import-DashLink
  [DashLink]::Save($File, $DashPowerShell, (Get-LinkArguments -Autostart:$Autostart), $DashRoot, "$env:SystemRoot\System32\shell32.dll", 13)
  $true
}
