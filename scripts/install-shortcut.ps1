# Creates (or updates) the desktop shortcut that runs start.ps1 with no console window. Setup.cmd does the same.
#   -Name     another name, in any language
#   -Desktop  another folder instead of the desktop
# A file with this name that is not a dashboard shortcut is left alone (exit code 1).
# Keep this file ASCII: Windows PowerShell 5.1 reads BOM-less scripts in the ANSI code page.
param([string]$Name = 'Claude Dashboard', [string]$Desktop = [Environment]::GetFolderPath('Desktop'))
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\common.ps1"

$lnk = Join-Path $Desktop "$Name.lnk"
if (Save-DashLink $lnk) { "shortcut: $lnk"; exit 0 }
"not changed, this is another program's shortcut: $lnk"
exit 1
