# Packs vscode-ext/ into a .vsix and installs it into VS Code and VSCodium (whichever are present: installed for this
# user, for everybody, or found in PATH). Exit code: 0 installed, 1 an editor refused it, 2 no editor found.
# Run again after changing vscode-ext/. Open editor windows pick it up after "Developer: Reload Window"
# or the next start. Keep this file ASCII: Windows PowerShell 5.1 reads BOM-less scripts in the ANSI code page.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
. "$PSScriptRoot\common.ps1"

$editors = @(Find-DashEditors)
if ($editors.Count -eq 0) {
  'No editor found: VS Code or VSCodium is not installed on this computer. Nothing was changed.'
  exit 2
}

$src = Join-Path (Split-Path $PSScriptRoot -Parent) 'vscode-ext'
$pkg = Get-Content -LiteralPath (Join-Path $src 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$id = "$($pkg.publisher).$($pkg.name)"
$vsix = Join-Path $env:TEMP "$id-$($pkg.version).vsix"

$manifest = @"
<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata>
    <Identity Language="en-US" Id="$($pkg.name)" Version="$($pkg.version)" Publisher="$($pkg.publisher)" />
    <DisplayName>Dashboard: show session terminal</DisplayName>
    <Description xml:space="preserve">Local helper for the dashboard.</Description>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="$($pkg.engines.vscode)" />
    </Properties>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code" />
  </Installation>
  <Dependencies />
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
  </Assets>
</PackageManifest>
"@
$types = @"
<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json" />
  <Default Extension=".js" ContentType="application/javascript" />
  <Default Extension=".vsixmanifest" ContentType="text/xml" />
</Types>
"@

if (Test-Path -LiteralPath $vsix) { Remove-Item -LiteralPath $vsix -Force }
$zip = [System.IO.Compression.ZipFile]::Open($vsix, 'Create')
try {
  function Add-Text($name, $text) {
    $e = $zip.CreateEntry($name)
    $w = New-Object System.IO.StreamWriter($e.Open(), (New-Object System.Text.UTF8Encoding($false)))
    $w.Write($text); $w.Close()
  }
  Add-Text 'extension.vsixmanifest' $manifest
  Add-Text '[Content_Types].xml' $types
  foreach ($f in 'package.json', 'extension.js', 'request.js') {
    [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, (Join-Path $src $f), "extension/$f")
  }
} finally { $zip.Dispose() }

# The editor CLIs print deprecation warnings on stderr: judge them by exit code, not by stderr.
$ErrorActionPreference = 'Continue'
$failed = 0
foreach ($e in $editors) {
  # PowerShell itself puts the outer quotes around the whole line
  $out = & cmd.exe /d /c "`"$($e.Cli)`" --install-extension `"$vsix`" --force 2>&1"
  if ($LASTEXITCODE -eq 0) { "installed into $($e.Name): $($e.Cli)" } else { $failed++; "FAILED in $($e.Name): $($e.Cli)"; $out }
}
Remove-Item -LiteralPath $vsix -Force
exit $(if ($failed) { 1 } else { 0 })
