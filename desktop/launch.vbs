Option Explicit
Dim fso, shell, scriptDir, launcherPath, nodeExe, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
launcherPath = fso.BuildPath(scriptDir, "launcher.js")
If fso.FileExists("C:\Program Files\nodejs\node.exe") Then
  nodeExe = """C:\Program Files\nodejs\node.exe"""
Else
  nodeExe = "node.exe"
End If
cmd = nodeExe & " """ & launcherPath & """"
shell.Run cmd, 0, False
