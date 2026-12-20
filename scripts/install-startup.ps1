# Registers the Remote Agent Console daemon to start at logon (current user, no admin needed)
# and keeps the PC awake while plugged in. Usage: powershell -ExecutionPolicy Bypass -File scripts\install-startup.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node).Source
$main = Join-Path $root "packages\daemon\dist\main.js"
if (-not (Test-Path $main)) { Write-Host "Building..."; Push-Location $root; npm run build; Pop-Location }
$log = Join-Path $env:APPDATA "RemoteAgentConsole\daemon.log"
New-Item -ItemType Directory -Force (Split-Path $log) | Out-Null
# wscript runs start-hidden.vbs, which starts the daemon with no terminal window.
$vbs = Join-Path $PSScriptRoot "start-hidden.vbs"
$action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "//B //Nologo `"$vbs`"" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName "RemoteAgentConsole" -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Host "Registered scheduled task 'RemoteAgentConsole'."
# Never sleep on AC power (display may still turn off).
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0
Write-Host "Sleep on AC disabled. Start now with: Start-ScheduledTask RemoteAgentConsole"
