# Team rules (read first)

Project: **Remote Agent Console**. A daemon on the user's Windows PC runs the real interactive CLIs (Claude Code, Codex, Antigravity `agy`) in persistent PTYs. A web app (later mobile) lets the user assign tasks, chat, view the terminal, approve commands, browse project files read-only, switch project folders and switch accounts when quota runs out, from anywhere via Tailscale. Subscriptions only (no paid API): always drive the real interactive CLI, never `-p`/SDK for user work.

Monorepo `D:\Remote` (npm workspaces, Node 24, TypeScript, ESM, Windows):
- `packages/shared/src/index.ts`: **API contract** (types + REST/WS spec). Read-only for workers.
- `packages/daemon/src/context.ts`: **internal service interfaces**. Read-only for workers.
- `packages/daemon/src/{server,main,config}.ts`: orchestrator-owned.
- `packages/daemon/src/<module>/`: one worker per module.
- `apps/web/`: web app (Vite + React 19 + TS + xterm.js). `src/api/client.ts` is orchestrator-owned.

## Rules
1. Edit **only** files inside the directory you own (listed in your brief). If you need a contract change, do not make it: write the request under "CONTRACT REQUESTS" in your final report. Optional extra helpers inside your own folder are fine.
2. Do not run `git commit` or `git checkout`. The orchestrator commits.
3. Dependencies are already installed. Network may be unavailable, so do not add packages. If a package is truly needed, list it in your report.
4. Do **not** start real Claude/Codex/Agy interactive sessions or send prompts: that uses the user's quota. Allowed: `--version`, `--help`, `agy conversations list`, reading files under `~/.claude`, `~/.codex`, `~/.gemini`. Test PTY logic with fake CLIs (node scripts) instead.
5. Never print or copy secrets (auth.json, tokens, credentials) into code, tests, fixtures or logs. Mask emails (`s***@domain.com`).
6. Windows paths: use `node:path` (win32 behaviour), handle drive letters, case-insensitive comparisons, both `\` and `/`.
7. Tests: vitest, files `*.test.ts` next to the code. They must run offline and fast (`npm test -w @rac/daemon`). Keep `npx tsc -p packages/daemon/tsconfig.json --noEmit` (or `npm run typecheck -w @rac/web`) clean.
8. The UI language is **Vietnamese**. Code identifiers and comments are in English.
9. Finish with a short report: what you built, files, how it was tested (commands and results), known limits, CONTRACT REQUESTS.
