Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
scriptPath = fso.BuildPath(fso.GetParentFolderName(WScript.ScriptFullName), "approve_next.bat")
shell.Run Chr(34) & scriptPath & Chr(34), 0, False
