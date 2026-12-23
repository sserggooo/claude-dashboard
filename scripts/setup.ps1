# The setup wizard behind Setup.cmd: checks Node.js, Claude Code and Git, offers a desktop shortcut, a start together with
# Windows and the editor helper, then starts the dashboard. Needs no administrator rights and can be run again any time.
#   -Lang       en or uk: no language question
#   -Yes        take the suggested answer everywhere, ask nothing (never installs Node.js: that needs a real "yes")
#   -CheckOnly  only report what is there, change nothing. Exit code 1 when something needed is missing
#   -NoBrowser  start the server without opening the page
#   -Desktop, -Startup  other folders instead of the real ones (tests)
#   -AllowTemp  work from a temporary folder (tests)
# All words are in setup-texts.json. Answers are digits on purpose: on a Cyrillic keyboard layout the keys Y and N give
# letters that mean the opposite.
# Keep this file ASCII: Windows PowerShell 5.1 reads BOM-less scripts in the ANSI code page.
param(
  [ValidateSet('', 'en', 'uk')][string]$Lang = '',
  [switch]$Yes, [switch]$CheckOnly, [switch]$NoBrowser,
  [string]$Desktop = [Environment]::GetFolderPath('Desktop'),
  [string]$Startup = [Environment]::GetFolderPath('Startup'),
  [switch]$AllowTemp
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\common.ps1"
Import-DashTexts $Lang
$ask = -not ($Yes -or $CheckOnly)
$steps = 7
$step = 0

# ---------- console ----------
function Write-Step([string]$text) {
  $script:step++
  Write-Host ''
  Write-Host "$script:step/$steps  $text" -ForegroundColor Cyan
}
# The first line starts with the mark, the next ones with spaces; lines break between words, not in the middle of one.
function Write-Marked([string]$mark, [string]$text, [ConsoleColor]$color) {
  $width = 100000 # not a console: one line per message
  if (-not [Console]::IsOutputRedirected) { try { $width = [Math]::Max(40, [Console]::WindowWidth - 1) } catch { } }
  $line = $mark
  $empty = $true
  foreach ($word in $text -split '\s+') {
    if (-not $empty -and "$line $word".Length -gt $width) {
      Write-Host $line -ForegroundColor $color
      $line = ' ' * $mark.Length
      $empty = $true
    }
    $line += $(if ($empty) { $word } else { " $word" })
    $empty = $false
  }
  Write-Host $line -ForegroundColor $color
}
function Write-Good([string]$text) { Write-Marked '  [OK] ' $text Green }
function Write-Note([string]$text) { Write-Marked '  [!]  ' $text Yellow }
function Write-Info([string]$text) { Write-Marked '       ' $text Gray }

# Asks until the answer is one of the allowed digits; Enter takes the default.
function Read-Choice([string]$prompt, [string[]]$allowed, [string]$default, [string]$again) {
  while ($true) {
    Write-Host "  ${prompt}: " -NoNewline
    $answer = Read-Host
    if ($null -eq $answer -or -not $answer.Trim()) { return $default }
    if ($allowed -contains $answer.Trim()) { return $answer.Trim() }
    Write-Note $again
  }
}
function Read-YesNo([string]$question, [bool]$default) {
  if (-not $ask) { return $default }
  Write-Marked '  ' $question White
  (Read-Choice (T 'yesNo' $(if ($default) { 1 } else { 2 })) @('1', '2') $(if ($default) { '1' } else { '2' }) (T 'badAnswer')) -eq '1'
}
# Saves a shortcut and says how it went. A failure is a note: the rest of the setup goes on.
function Save-Link([string]$File, [string]$Done, [string]$Foreign, [switch]$Autostart) {
  try {
    if (Save-DashLink $File -Autostart:$Autostart) { Write-Good (T $Done); return $true }
    Write-Note (T $Foreign $File)
  } catch { Write-Note (T 'linkFailed' $_.Exception.Message) }
  $false
}
function Exit-Setup([int]$code) {
  if ($ask) { Write-Host ''; Write-Host "  $(T 'close') " -NoNewline; [void](Read-Host) }
  exit $code
}

# ---------- checks ----------
# Explorer opens a ZIP by unpacking only what is needed into a temporary folder; archivers do the same.
function Test-TempFolder([string]$folder) {
  if ($folder -match '\\(Temp\d+_[^\\]+\.zip|[^\\]+\.zip\.[0-9a-f]{3}|7zO[^\\]*|Rar\$[^\\]*)(\\|$)') { return $true }
  if ($AllowTemp) { return $false }
  foreach ($t in $env:TEMP, $env:TMP, [IO.Path]::GetTempPath(), $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Temp' })) {
    if ($t -and "$folder\".StartsWith($t.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { return $true }
  }
  $false
}
# An installer changes PATH only for programs started later: read it again for this one.
function Update-Path {
  $parts = @([Environment]::GetEnvironmentVariable('Path', 'Machine'), [Environment]::GetEnvironmentVariable('Path', 'User'), $env:Path)
  $env:Path = ($parts | Where-Object { $_ }) -join ';'
}
# Profiles with a sign-in file. The file is never opened: only its presence counts.
function Get-ProfileCount {
  $dir = $env:DASH_HOME
  if (-not $dir) { try { $dir = (Get-DashConfig).home } catch { } }
  if (-not $dir) { $dir = $env:USERPROFILE }
  @(Get-ChildItem -LiteralPath $dir -Directory -Force -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match '^\.claude(-.+)?$' -and (Test-Path -LiteralPath (Join-Path $_.FullName '.credentials.json')) }).Count
}
function Test-Claude {
  [bool](Find-Program 'claude') -or (Test-Path -LiteralPath (Join-Path $env:USERPROFILE '.local\bin\claude.exe'))
}

# ---------- wizard ----------
try {
  Write-Host ''
  Write-Host "  $(T 'title')" -ForegroundColor White
  Write-Host ''
  if ($ask -and -not $Lang -and -not $DashLocal) {
    $codes = @('en', 'uk')
    $now = [string]([array]::IndexOf($codes, $DashLang) + 1)
    $Lang = $codes[[int](Read-Choice (T 'language' $now) @('1', '2') $now (T 'badLanguage')) - 1]
    Import-DashTexts $Lang
    Write-Host ''
  }

  $missing = @('start.ps1', 'stop.ps1', 'server\server.mjs', 'public\index.html' | Where-Object { -not (Test-Path -LiteralPath (Join-Path $DashRoot $_)) })
  $temp = Test-TempFolder $DashRoot
  if ($missing -or $temp) {
    Write-Note $(if ($temp) { T 'inTemp' $DashRoot } else { T 'broken' ($missing -join ', ') })
    Write-Note (T 'unpack')
    Exit-Setup 1
  }
  foreach ($line in (T $(if ($CheckOnly) { 'introCheck' } else { 'intro' })) -split "`n") { Write-Host "  $line" }

  # Files unpacked from a downloaded ZIP keep its "from the internet" mark, and Windows would ask before every start.
  if (-not $CheckOnly) { Get-ChildItem -LiteralPath $DashRoot -Recurse -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue }

  Write-Step (T 'stepNode')
  $node = Get-DashNode
  if (-not $node.Ok) {
    Write-Note $(if ($node.Path) { T 'nodeOld' $node.Version $DashNeedNode } else { T 'nodeMissing' $DashNeedNode })
    $winget = Find-Program 'winget' | Select-Object -First 1
    if ($ask -and $winget -and (Read-YesNo (T 'nodeAsk') $true)) {
      Write-Info (T 'nodeInstalling')
      & $winget install --id OpenJS.NodeJS.LTS -e --source winget # not piped: winget may ask something itself
      Update-Path
      $node = Get-DashNode
      if (-not $node.Ok) { Write-Note (T 'nodeFailed') }
    }
  }
  if ($node.Ok) { Write-Good (T 'nodeOk' $node.Version) } else {
    Write-Info (T 'nodeManual')
    if (-not $CheckOnly) { Exit-Setup 1 }
  }

  Write-Step (T 'stepClaude')
  $profiles = Get-ProfileCount
  if ($profiles) { Write-Good (T 'claudeOk' $profiles) }
  elseif (Test-Claude) { Write-Note (T 'claudeNoLogin') }
  else { Write-Note (T 'claudeMissing') }

  Write-Step (T 'stepGit')
  if (Find-Program 'git') { Write-Good (T 'gitOk') } else { Write-Info (T 'gitMissing') }

  Write-Step (T 'stepShortcut')
  # A desktop or startup folder on a lost network drive has no path at all.
  $lnk = if ($Desktop -and (Test-Path -LiteralPath $Desktop)) { Join-Path $Desktop 'Claude Dashboard.lnk' }
  $auto = if ($Startup -and (Test-Path -LiteralPath $Startup)) { Join-Path $Startup 'Claude Dashboard.lnk' }
  $owner = if ($auto) { Get-LinkOwner $auto -Autostart } else { 'none' }
  # Shortcuts to another copy: remember its folder before they are changed.
  $old = $null
  if ($lnk -and (Get-LinkOwner $lnk) -eq 'copy') { $old = Get-LinkFolder $lnk } elseif ($owner -eq 'copy') { $old = Get-LinkFolder $auto }
  if (-not $lnk) {
    $hasShortcut = $false
    Write-Note (T 'folderMissing' 'Desktop')
  } elseif ($CheckOnly) {
    $hasShortcut = (Get-LinkOwner $lnk) -eq 'mine'
    Write-Info (T $(if ($hasShortcut) { 'shortcutYes' } else { 'shortcutNo' }))
  } elseif (Read-YesNo (T 'shortcutAsk') $true) {
    $hasShortcut = Save-Link $lnk 'shortcutDone' 'shortcutForeign'
  } else {
    $hasShortcut = (Get-LinkOwner $lnk) -eq 'mine'
    Write-Info (T $(if ($hasShortcut) { 'shortcutYes' } else { 'shortcutSkipped' }))
  }

  Write-Step (T 'stepAutostart')
  if (-not $auto) { Write-Note (T 'folderMissing' 'Startup') }
  elseif ($CheckOnly) {
    if ($owner -eq 'copy') { Write-Note (T 'autostartOther' (Get-LinkFolder $auto)) }
    elseif ($owner -eq 'foreign') { Write-Note (T 'autostartForeign' $auto) }
    else { Write-Info (T $(if ($owner -eq 'mine') { 'autostartOn' } else { 'autostartOff' })) }
  } elseif (Read-YesNo (T 'autostartAsk') (@('mine', 'copy') -contains $owner)) { # off by default; on when it was switched on before, also from another folder
    [void](Save-Link $auto 'autostartOn' 'autostartForeign' -Autostart)
  } elseif ($owner -eq 'mine' -or ($owner -eq 'copy' -and -not (Test-Path -LiteralPath (Join-Path (Get-LinkFolder $auto) 'start.ps1')))) {
    Remove-Item -LiteralPath $auto -Confirm:$false
    Write-Good (T 'autostartRemoved')
  } elseif ($owner -eq 'none') { Write-Info (T 'autostartOff') }
  elseif ($owner -eq 'copy') { Write-Note (T 'autostartOther' (Get-LinkFolder $auto)) } else { Write-Note (T 'autostartForeign' $auto) }

  Write-Step (T 'stepEditor')
  $names = @(Find-DashEditors | ForEach-Object { $_.Name } | Select-Object -Unique) -join ', '
  if (-not $names) { Write-Info (T 'editorNone') }
  elseif ($CheckOnly) { Write-Info (T 'editorFound' $names) }
  elseif (Read-YesNo (T 'editorAsk' $names) $true) {
    $out = & "$PSScriptRoot\install-ext.ps1"
    if ($LASTEXITCODE -eq 0) { Write-Good (T 'editorDone' $names) } else {
      Write-Note (T 'editorFailed')
      $out | ForEach-Object { Write-Info $_ }
    }
  } else { Write-Info (T 'editorSkipped') }

  Write-Step (T 'stepStart')
  $port = Get-DashPort
  $url = "http://127.0.0.1:$port/"
  if ($CheckOnly) {
    if (Test-Dashboard $port) { Write-Good (T 'running' $url) } else { Write-Info (T 'notRunning') }
    Write-Host ''
    if ($node.Ok) { Write-Good (T 'checkOk'); exit 0 }
    Write-Note (T 'checkBad'); exit 1
  }
  Write-Info (T 'starting')
  & "$DashRoot\start.ps1" -Quiet -NoBrowser:$NoBrowser -Lang $DashLang
  $started = $LASTEXITCODE
  if ($started -eq 1) { Write-Note (T 'startFailed'); Exit-Setup 1 }
  # The page speaks the language chosen here. Only the dashboard of this folder, and only after a real choice.
  if ($started -eq 0 -and $Lang) {
    try {
      [void](Invoke-RestMethod -Method Post -Uri "$($url)api/settings" -Headers @{ 'X-Dash' = '1' } -ContentType 'application/json' -Body "{`"lang`":`"$Lang`"}" -TimeoutSec 10)
    } catch { } # it can be switched in the page too
  }

  Write-Host ''
  Write-Host "  $(T 'summary')" -ForegroundColor White
  Write-Info (T 'summaryOpen' (T $(if ($hasShortcut) { 'viaShortcut' } else { 'viaStart' })))
  Write-Info (T 'summaryStop')
  Write-Info (T 'summaryAgain')
  Write-Info (T 'summaryKeep')
  if (-not $profiles) { Write-Note (T 'summaryClaude') }
  if ($old -and (Test-Path -LiteralPath (Join-Path $old '.data\tokens.json')) -and -not (Test-SameFolder $old $DashRoot)) { Write-Note (T 'oldCopy' $old) }
  Exit-Setup 0
} catch {
  Write-Host ''
  Write-Note (T 'failed' $_.Exception.Message)
  Exit-Setup 1
}
