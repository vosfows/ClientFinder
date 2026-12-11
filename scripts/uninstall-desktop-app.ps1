$ErrorActionPreference = 'Stop'

$WshShell = New-Object -ComObject WScript.Shell
$DesktopDir = $WshShell.SpecialFolders.Item('Desktop')
$ProgramsDir = $WshShell.SpecialFolders.Item('Programs')

$Targets = @(
  (Join-Path $DesktopDir 'PH Client Finder.lnk'),
  (Join-Path $ProgramsDir 'PH Client Finder.lnk')
)

foreach ($ShortcutPath in $Targets) {
  if (Test-Path $ShortcutPath) {
    Remove-Item -Force -Path $ShortcutPath
    Write-Host "Removed shortcut: $ShortcutPath"
  } else {
    Write-Host "Not present: $ShortcutPath"
  }
}

Write-Host 'Desktop & Start Menu shortcuts removed. Your leads database in data/ was kept untouched.'
