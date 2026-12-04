Set fso = CreateObject("Scripting.FileSystemObject")
panelDir = fso.GetParentFolderName(WScript.ScriptFullName)
psScript = fso.BuildPath(panelDir, "abrir-panel.ps1")
extraArgs = ""
If WScript.Arguments.Count > 0 Then
  For i = 0 To WScript.Arguments.Count - 1
    extraArgs = extraArgs & " " & WScript.Arguments(i)
  Next
End If
Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = fso.GetParentFolderName(panelDir)
WshShell.Run "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & psScript & """" & extraArgs, 0, False
