# Stops the dashboard server of this folder: only the process whose PID the server wrote to .data/server.pid, and only
# while that process still is a dashboard server (Windows gives old PIDs to new programs).
#   -Wait  keep the message on the screen for a moment (Stop.cmd)
#   -Lang  en or uk; default: the language of the page, else of Windows
# Keep this file ASCII: Windows PowerShell 5.1 reads BOM-less scripts in the ANSI code page.
param([switch]$Wait, [string]$Lang)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\scripts\common.ps1"
Import-DashTexts $Lang

$message = T 'stopNotRunning'
$serverPid = Get-DashPid
if ($serverPid) {
  $folder = Get-ServerFolder $serverPid
  # folder unknown: ours only when it also serves our port (an old pid may belong to a server of another copy by now)
  $ours = if ($folder) { Test-SameFolder $folder $PSScriptRoot } else { $null -ne $folder -and (Get-PortOwner (Get-DashPort)) -eq $serverPid }
  $denied = $false
  if ($ours) {
    try { Stop-Process -Id $serverPid -Confirm:$false; $message = T 'stopDone' } catch { $denied = $true; $message = T 'stopDenied' }
  }
  if (-not $denied) { Remove-Item -LiteralPath (Join-Path (Get-DashData) 'server.pid') -Confirm:$false }
}
Write-Host $message
if ($Wait) { Start-Sleep -Seconds 3 }
