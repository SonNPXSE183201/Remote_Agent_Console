' Starts the Remote Agent Console daemon with no visible window.
' Used by the "RemoteAgentConsole" scheduled task (see install-startup.ps1).
' Waits for the daemon to exit so the task shows as Running and restarts on failure.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
logDir = sh.ExpandEnvironmentStrings("%APPDATA%") & "\RemoteAgentConsole"
If Not fso.FolderExists(logDir) Then fso.CreateFolder(logDir)
sh.CurrentDirectory = root
cmd = "cmd.exe /c node """ & root & "\packages\daemon\dist\main.js"" >> """ & logDir & "\daemon.log"" 2>&1"
WScript.Quit sh.Run(cmd, 0, True)
