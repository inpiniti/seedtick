Option Explicit

Dim fso, shell, scriptDir, agentBoardRoot, watchdogScript, psExe, cmd, exitCode
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
agentBoardRoot = fso.GetParentFolderName(scriptDir)
watchdogScript = fso.BuildPath(scriptDir, "start-daemon-watchdog.ps1")
psExe = shell.ExpandEnvironmentStrings("%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe")

shell.CurrentDirectory = agentBoardRoot

' WindowStyle 0 (SW_HIDE) prevents any console window flash on Windows Task Scheduler triggers.
' bWaitOnReturn = True keeps wscript.exe alive while the watchdog runs so MultipleInstances=IgnoreNew works.
cmd = """" & psExe & """ -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & watchdogScript & """"
exitCode = shell.Run(cmd, 0, True)
WScript.Quit exitCode
