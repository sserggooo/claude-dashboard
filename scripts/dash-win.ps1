# The slow way to run scripts/win/*.cs, used only when the program could not be compiled or is blocked
# (server/win-helper.mjs). Input via environment (never argv): DASH_COMMAND = focus or flash, and what that command needs.
# Keep this file ASCII: Windows PowerShell 5.1 reads BOM-less scripts in the ANSI code page.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
Add-Type -LiteralPath (Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'win') -Filter *.cs | ForEach-Object { $_.FullName })
[DashWin]::Run($env:DASH_COMMAND)
