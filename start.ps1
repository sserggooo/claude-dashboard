# Starts the dashboard server (if it is not running) and opens the page in its own window (Edge), or in the default
# browser when Edge is missing. No configuration is needed; config.json is optional (see config.example.json).
#   -NoBrowser  only start the server
#   -Quiet      messages only in the console, no message box
#   -Lang       en or uk for the messages; default: the language of the page, else of Windows
# Exit code: 0 the dashboard of this folder is running, 1 it is not, 3 another copy of the dashboard has the port (it is opened).
# Keep this file ASCII: Windows PowerShell 5.1 reads BOM-less scripts in the ANSI code page.
param([switch]$NoBrowser, [switch]$Quiet, [string]$Lang)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\scripts\common.ps1"
Import-DashTexts $Lang

# The desktop shortcut runs without a console: say it in a message box too (closes itself after a minute).
function Show-Message([string]$text) {
  Write-Host $text
  if (-not $Quiet) { [void](New-Object -ComObject WScript.Shell).Popup($text, 60, 'Claude Dashboard', 48) }
}

function Open-Page {
  if ($NoBrowser) { return }
  try { Start-Process -FilePath 'msedge' -ArgumentList "--app=$url", '--window-size=1320,900' } catch { Start-Process $url }
}

try { [void](Get-DashConfig) } catch { Write-Host (T 'startBadConfig') }
$port = Get-DashPort
$url = "http://127.0.0.1:$port/"

$started = $null
if (Test-Dashboard $port) { Open-Page } else { # it runs already: the window first, the checks after
  $node = Get-DashNode
  if (-not $node.Path) { Show-Message (T 'startNoNode' $DashNeedNode); exit 1 }
  if (-not $node.Ok) { Show-Message (T 'startOldNode' $node.Version $DashNeedNode); exit 1 }
  # Not Start-Process: it reads [ ] in a folder name as a pattern. The full path of the server also tells other copies
  # which folder this one runs from.
  $info = New-Object Diagnostics.ProcessStartInfo
  $info.FileName = $node.Path
  $info.Arguments = "`"$(Join-Path $PSScriptRoot 'server\server.mjs')`""
  $info.WorkingDirectory = $PSScriptRoot
  $info.WindowStyle = 'Hidden'
  $info.UseShellExecute = $true
  $started = [Diagnostics.Process]::Start($info)
  $up = $false
  for ($until = (Get-Date).AddSeconds(20); -not $up -and (Get-Date) -lt $until;) {
    $gone = $started.HasExited
    $up = Test-Dashboard $port
    if ($gone) { break } # it gave up; the page can still be there when somebody else started it a moment ago
    if (-not $up) { Start-Sleep -Milliseconds 200 }
  }
  if (-not $up) {
    if (Get-PortOwner $port) { Show-Message (T 'startPort' $port ($port + 1)) } else { Show-Message (T 'startError' $port) }
    exit 1
  }
  Open-Page
}

# Is it the server of this folder? If not, say so: otherwise a new version looks installed while the old one is on the screen.
$other = $null
if (-not $started -or $started.HasExited) {
  $owner = Get-PortOwner $port
  if ($owner -and $owner -ne (Get-DashPid)) {
    $folder = Get-ServerFolder $owner
    if (-not $folder -or -not (Test-SameFolder $folder $PSScriptRoot)) { $other = if ($folder) { $folder } else { T 'otherUnknown' } }
  }
}

Write-Host (T 'running' $url)
if ($other) { Show-Message (T 'startOther' $other); exit 3 }
exit 0
