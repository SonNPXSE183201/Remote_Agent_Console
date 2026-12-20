Unregister-ScheduledTask -TaskName "RemoteAgentConsole" -Confirm:$false
Write-Host "Removed scheduled task. (Power settings unchanged; restore with: powercfg /change standby-timeout-ac 30)"
