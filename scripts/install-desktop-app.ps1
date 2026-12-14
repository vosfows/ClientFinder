$ErrorActionPreference = 'Stop'

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$VbsPath = Join-Path $ProjectRoot 'desktop\launch.vbs'
$IconPath = Join-Path $ProjectRoot 'assets\ph-client-finder-radar.ico'

Write-Host 'Generating PH Client Finder app icon...'
& node (Join-Path $ProjectRoot 'scripts\build-icon.js')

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
  Write-Host "Updated shortcut: $ShortcutPath"
}

# Notify Windows Explorer to refresh Desktop & Start Menu icon cache immediately
try {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class PhcfShellNotify {
  [DllImport("shell32.dll", CharSet = CharSet.Auto, SetLastError = true)]
  public static extern void SHChangeNotify(int wEventId, int uFlags, IntPtr dwItem1, IntPtr dwItem2);
}
"@ -ErrorAction SilentlyContinue
  [PhcfShellNotify]::SHChangeNotify(0x08000000, 0x0000, [IntPtr]::Zero, [IntPtr]::Zero)
} catch {
  # ignore if Shell32 notify unavailable
}

try {
  & "$env:SystemRoot\System32\ie4uinit.exe" -show 2>$null
} catch {
  # ignore
}

Write-Host 'Done! Your Desktop and Start Menu icon is now updated.'
