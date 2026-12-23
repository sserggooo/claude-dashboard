# The tray icon: the percentage of the fullest 5-hour window. Started by the server when the icon is switched on in the
# page. It only asks our own server (http://127.0.0.1:<port>/api/tray); it knows no sign-in and calls nobody else.
# A click opens the dashboard, the menu can remove the icon. Ends by itself when it is switched off or the server is gone.
# Input via environment (never argv): DASH_PORT.
# Keep this file ASCII: Windows PowerShell 5.1 reads BOM-less scripts in the ANSI code page. The words come from the server.
$ErrorActionPreference = 'Stop'
$port = [int]$env:DASH_PORT
$url = "http://127.0.0.1:$port/"

$first = $false
$mutex = New-Object Threading.Mutex($true, "Local\claude-dashboard-tray-$port", [ref]$first)
if (-not $first) { exit 0 }

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace Dash -Name Icons -MemberDefinition '[DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr h);'

# No proxy: this never leaves the computer.
function Invoke-Dash([string]$Path, [string]$Body) {
  $request = [Net.WebRequest]::Create("$url$Path")
  $request.Proxy = $null
  $request.Timeout = 3000
  $request.ReadWriteTimeout = 3000
  if ($Body) {
    $request.Method = 'POST'
    $request.ContentType = 'application/json'
    $request.Headers.Add('X-Dash', '1')
    $bytes = [Text.Encoding]::UTF8.GetBytes($Body)
    $stream = $request.GetRequestStream()
    try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Close() }
  }
  $response = $request.GetResponse()
  try { (New-Object IO.StreamReader($response.GetResponseStream(), [Text.Encoding]::UTF8)).ReadToEnd() | ConvertFrom-Json } finally { $response.Close() }
}

$icon = New-Object Windows.Forms.NotifyIcon
$script:handle = [IntPtr]::Zero
$script:drawn = ''
function Set-Number($Pct, [string]$Level) {
  $text = if ($null -eq $Pct) { '-' } elseif ($Pct -ge 100) { '!!' } else { [string]$Pct }
  if ($script:drawn -eq "$text|$Level") { return }
  $script:drawn = "$text|$Level"
  $size = [Math]::Max(16, [Windows.Forms.SystemInformation]::SmallIconSize.Width)
  $bitmap = New-Object Drawing.Bitmap $size, $size
  $g = [Drawing.Graphics]::FromImage($bitmap)
  try {
    $g.SmoothingMode = 'AntiAlias'
    $g.TextRenderingHint = 'AntiAliasGridFit'
    $back, $ink = switch ($Level) { 'critical' { '#dc3c3d', '#ffffff' } 'warning' { '#fbb315', '#0b0b0b' } default { '#0b6f60', '#ffffff' } }
    $g.Clear([Drawing.ColorTranslator]::FromHtml($back))
    $font = New-Object Drawing.Font 'Segoe UI', ($size * 0.68), ([Drawing.FontStyle]::Bold), ([Drawing.GraphicsUnit]::Pixel)
    $brush = New-Object Drawing.SolidBrush ([Drawing.ColorTranslator]::FromHtml($ink))
    $format = New-Object Drawing.StringFormat ([Drawing.StringFormat]::GenericTypographic)
    $format.Alignment = 'Center'
    $format.LineAlignment = 'Center'
    $g.DrawString($text, $font, $brush, (New-Object Drawing.RectangleF 0, 0, $size, $size), $format)
    $font.Dispose(); $brush.Dispose(); $format.Dispose()
  } finally { $g.Dispose() }
  $old = $script:handle
  $script:handle = $bitmap.GetHicon()
  $icon.Icon = [Drawing.Icon]::FromHandle($script:handle)
  $bitmap.Dispose()
  if ($old -ne [IntPtr]::Zero) { [void][Dash.Icons]::DestroyIcon($old) }
}
function Open-Dash { try { Start-Process -FilePath 'msedge' -ArgumentList "--app=$url", '--window-size=1320,900' } catch { Start-Process $url } }
function Stop-Tray { $timer.Stop(); $icon.Visible = $false; [Windows.Forms.Application]::ExitThread() }

$menu = New-Object Windows.Forms.ContextMenuStrip
$openItem = $menu.Items.Add('Claude Dashboard')
$openItem.add_Click({ Open-Dash })
$hideItem = $menu.Items.Add('x')
$hideItem.add_Click({ try { [void](Invoke-Dash 'api/settings' '{"tray":false}') } catch { }; Stop-Tray })
$icon.ContextMenuStrip = $menu
$icon.add_MouseClick({ if ($_.Button -eq 'Left') { Open-Dash } })

$script:missed = 0
function Update-Tray {
  try { $a = Invoke-Dash 'api/tray' } catch {
    # a restart of the server takes a few seconds; three misses in a row = it was stopped
    if (++$script:missed -ge 3) { Stop-Tray }
    return
  }
  $script:missed = 0
  if (-not $a.on) { Stop-Tray; return }
  $openItem.Text = $a.open
  $hideItem.Text = $a.hide
  $icon.Text = [string]$a.hint
  Set-Number $a.pct $a.level
  $icon.Visible = $true
}
$timer = New-Object Windows.Forms.Timer
$timer.Interval = 10000
$timer.add_Tick({ Update-Tray })
$timer.Start()
Update-Tray
try { if ($timer.Enabled) { [Windows.Forms.Application]::Run() } } finally {
  $icon.Dispose()
  if ($script:handle -ne [IntPtr]::Zero) { [void][Dash.Icons]::DestroyIcon($script:handle) }
  $mutex.ReleaseMutex()
}
