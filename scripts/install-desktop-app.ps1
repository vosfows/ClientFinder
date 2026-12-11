$ErrorActionPreference = 'Stop'

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$VbsPath = Join-Path $ProjectRoot 'desktop\launch.vbs'
$IconPath = Join-Path $ProjectRoot 'assets\ph-client-finder.ico'

if (-not (Test-Path $IconPath)) {
  Write-Host 'Generating PH Client Finder app icon...'
  & node (Join-Path $ProjectRoot 'scripts\build-icon.js')
}

$WshShell = New-Object -ComObject WScript.Shell
$DesktopDir = $WshShell.SpecialFolders.Item('Desktop')
$ProgramsDir = $WshShell.SpecialFolders.Item('Programs')

$Targets = @(
  (Join-Path $DesktopDir 'PH Client Finder.lnk'),
  (Join-Path $ProgramsDir 'PH Client Finder.lnk')
)

foreach ($ShortcutPath in $Targets) {
  $Shortcut = $WshShell.CreateShortcut($ShortcutPath)
  $Shortcut.TargetPath = "$env:SystemRoot\System32\wscript.exe"
  $Shortcut.Arguments = "//nologo `"$VbsPath`""
  $Shortcut.WorkingDirectory = $ProjectRoot
  $Shortcut.IconLocation = "$IconPath,0"
  $Shortcut.Description = 'PH Client Finder — Local SMB Web Dev Lead Engine'
  $Shortcut.WindowStyle = 7
  $Shortcut.Save()
  Write-Host "Created shortcut: $ShortcutPath"
}

Write-Host 'Done! You can now launch PH Client Finder from your Desktop or Start Menu.'
