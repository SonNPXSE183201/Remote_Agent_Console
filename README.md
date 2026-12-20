# Remote Agent Console

Use Claude Code, Codex and Antigravity (`agy`) on your home Windows PC from anywhere, through a web app (mobile coming later). You get the same experience as sitting at the machine: assign tasks, follow the chat, open the real terminal, approve commands, view project files, switch folders, and switch accounts when you run out of quota while continuing the same session.

The app drives the **real interactive CLIs** with the accounts you are already logged into, so usage is billed to your normal subscriptions. It does not use a paid API.

## Architecture

```
Phone / laptop browser ──Tailscale (WireGuard)──▶ Home PC
                                                   daemon (Node) :8787
                                                   ├─ PTY: claude / codex / agy (keep running when you disconnect)
                                                   ├─ Session index: ~/.claude, ~/.codex, agy
                                                   ├─ Projects & files (read-only, folder allow-list only)
                                                   └─ Accounts: separate profiles, shared session history
```

| Folder | Contents |
|---|---|
| `packages/shared` | API contract (types, REST/WS) |
| `packages/daemon` | Daemon: Fastify + WebSocket + node-pty |
| `apps/web` | Web app: React + Vite + xterm.js, Apple HIG UI from Figma |
| `docs/` | Team rules and per-module briefs |

## Install on the home PC

Requirements: Node ≥ 22, git, and the CLIs you use (`claude`, `codex`, `agy`), already logged in. Only the agents you use need to be logged in.

```powershell
cd D:\Remote
npm install
npm run build
npm start              # prints a link like: http://127.0.0.1:8787/#token=...
```

Open that link on the PC to try it. The token is saved in the browser.

### Remote access with Tailscale

1. Install Tailscale on the PC (https://tailscale.com/download/windows) and log in.
2. Install Tailscale on your phone/laptop with the **same account**.
3. Restart the daemon. By default it listens on `127.0.0.1` **and** the PC's Tailscale address (`100.x.y.z`). It never exposes a port to the Internet.
4. On your phone, open `http://100.x.y.z:8787/#token=<token>`. The token is in `%APPDATA%\RemoteAgentConsole\config.json`.

### Start with Windows and stay awake

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-startup.ps1
```

This registers a scheduled task that starts the daemon at logon and turns off sleep while the PC is plugged in. To undo: `scripts\uninstall-startup.ps1`.

## Configuration

`%APPDATA%\RemoteAgentConsole\config.json`:

| Key | Meaning |
|---|---|
| `host` | Listen addresses, comma-separated. `tailscale` = the Tailscale address. Default `127.0.0.1,tailscale` |
| `port` | Default `8787` |
| `token` | Access token. Delete it and restart to issue a new one (revokes old devices) |
| `allowedRoots` | Folders agents may work in. Managed from the app with "Mở thư mục khác…" |

Extra accounts (e.g. Claude Personal next to Claude Work) live in `%APPDATA%\RemoteAgentConsole\profiles`. They share session history through junctions, so `--resume` works after you switch accounts.

## Development

```powershell
npm run dev:daemon     # daemon :8787 (tsx watch)
npm run dev:web        # Vite :5173, calls the daemon on :8787
npm test               # vitest across the whole monorepo
npm run typecheck
```

## Security

- Every request needs the token. The WebSocket also checks the token.
- Listens only on localhost and Tailscale, never `0.0.0.0`.
- Agents only work in allow-listed folders. The file viewer is read-only and blocks `..`, symlinks and junctions that escape the folder.
- Secrets (auth.json, credentials) are never sent to the client. Emails are masked.

## Two-factor sign-in (MFA)

Accounts page → **Security · Two-factor** → **Enable MFA**: scan the QR code with Microsoft Authenticator (or any TOTP app) and enter the 6-digit code.
Once enabled, a new browser needs the pairing code **and** a current 6-digit code; it is then trusted for 30 days.
Trusted devices can be signed out from the same panel. Codes work once, and 5 wrong codes lock sign-in for 5 minutes.

Lost the phone? On the home PC run `npm run mfa:reset` and restart the daemon: MFA turns off and every trusted device is forgotten.

## Tailscale firewall rule

So that the phone can reach the daemon over Tailscale only, run once in an **administrator** PowerShell:

```powershell
New-NetFirewallRule -DisplayName "Remote Agent Console (Tailscale)" -Direction Inbound -Protocol TCP -LocalPort 8787 -RemoteAddress 100.64.0.0/10 -Action Allow
```
