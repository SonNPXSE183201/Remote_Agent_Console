# Brief: PTY module (owner: Codex gpt-6.2-sol)
Read `docs/TEAM.md`, `packages/shared/src/index.ts`, `packages/daemon/src/context.ts`, `packages/daemon/src/server.ts` first.
You own `packages/daemon/src/pty/` only. Implement `createPtyService(config, bus, {accounts, index, projects})` returning `PtyService`, and `registerPtyRoutes(app, ctx)` for the REST routes `/api/pty*` and `/api/approvals*` in the contract. The WebSocket hub is already in server.ts. It calls `ctx.pty.write/resize/scrollback`.

## Requirements
- Use `node-pty` (installed, verified working on this machine). Spawn with `cwd = projectPath`, `name: "xterm-256color"`, env = `process.env` merged with `launchSpec.env`, plus `FORCE_COLOR=1`. `accounts.launchSpec(accountId, agent)` returns `{command, args, env}`. If `command` ends with `.cmd`/`.bat`, spawn via `cmd.exe /d /s /c`.
- Reject `projectPath` unless `projects.isAllowed(projectPath)` (HTTP 403).
- Append agent-specific args:
  - Resume: claude `--resume <id>`, codex `resume <id>` (subcommand goes first), agy `--conversation <id>`.
  - Effort: codex `-c model_reasoning_effort=<e>`, agy `--effort <e>`, claude ignore.
- Output: keep a ring-buffer scrollback per PTY (~512 KB). Broadcast `{type:"output"}` batched every ~16 ms via `bus.broadcast`. Broadcast `{type:"pty"}` on create and status change, and `{type:"pty-exit"}` on exit.
- `message(text)`: if the PTY is still booting, wait until it is ready (first quiet period ≥ 800 ms after output, max 20 s). Then type with bracketed paste (`\x1b[200~` + text + `\x1b[201~`), wait ~120 ms, then send `\r`. The initial `prompt` in StartSessionRequest uses the same path.
- `interrupt`: send `\x1b` (Esc) for claude/codex/agy. A second call within 1.5 s sends `\x03`.
- `stop`: send `\x03` twice, then kill after 3 s.
- Status detection from a plain-text tail of recent output (strip ANSI) with pluggable per-agent heuristics in `pty/detect.ts`:
  - `running`: output in the last ~1.5 s, or a spinner / "esc to interrupt" visible.
  - `waiting`: quiet and the input box is visible.
  - `approval`: permission prompt visible. Examples: Claude "Do you want to proceed?" / "Do you want to make this edit" with numbered options "1. Yes" …; Codex "Allow command?", "Would you like to run the following command?", "Approve" with options like "y/a/n" or numbered; agy similar "Allow"/"Approve". Create an `ApprovalRequest` with `summary` = the command/edit line and `options` (key to send + Vietnamese label; map Yes→"Cho phép 1 lần", "don't ask again"/always→"Luôn cho phép", No→"Từ chối"). Broadcast it, and resolve it when the prompt disappears.
  - `quota`: "usage limit", "limit reached", "rate limit", "quota". Call `accounts.markExhausted(accountId)`.
  - Keep heuristics data-driven (regex tables), well commented and unit-tested with captured sample strings.
- Session linking: after spawn, poll `index.findNewSession(agent, cwd, startedAt)` every 2 s for 60 s (or use `resumeNativeId`). Then set `PtyInfo.sessionId` and call `index.setLive(sessionId, {ptyId, status, accountId})` on every status change, and `setLive(id, null)` on exit.
- `switchAccount(ptyId, accountId)`:
  - The new account must be the same agent.
  - Stop the old PTY, then start a new PTY with the same cwd, `resumeNativeId` = the linked native id, and the new account.
  - Keep the same `ptyId`, so clients stay subscribed. Write a visible notice line into the scrollback.
- `login(accountId)`: start a PTY in the user's home dir. Run claude with no args (the CLI shows its login flow when not logged in) or with `/login`; codex `login`; agy `login`. Return PtyInfo.
- Route validation: 400 on bad input, 404 on unknown ptyId.

## Tests (offline, no real CLIs)
- Create `pty/fixtures/fake-cli.mjs`: a node script that behaves like an agent TUI. It prints a banner, echoes typed lines, and prints an approval prompt or a quota message on command.
- Make launchSpec injectable in tests (fake AccountsService).
- Cover: start → output broadcast → message typing → approval detection and resolve key → quota detection → switch account keeps ptyId and passes resume args → stop.
- Include detect tests with realistic sample screens for all three agents.

Run `npm test -w @rac/daemon` and `npx tsc -p packages/daemon/tsconfig.json --noEmit`. Report per TEAM.md.
