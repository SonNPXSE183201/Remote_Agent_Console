# Allows the daemon port only from Tailscale devices (100.64.0.0/10). Needs administrator.
# Usage: powershell -ExecutionPolicy Bypass -File scripts\firewall-tailscale.ps1   (from an admin shell)
$name = "Remote Agent Console (Tailscale)"
if (Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue) {
  Set-NetFirewallRule -DisplayName $name -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8787 -RemoteAddress 100.64.0.0/10
} else {
  New-NetFirewallRule -DisplayName $name -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8787 -RemoteAddress 100.64.0.0/10 | Out-Null
}
Get-NetFirewallRule -DisplayName $name | ForEach-Object {
  "Done: port " + ($_ | Get-NetFirewallPortFilter).LocalPort + ", allowed from " + ($_ | Get-NetFirewallAddressFilter).RemoteAddress
}
Read-Host "Press Enter to close"
