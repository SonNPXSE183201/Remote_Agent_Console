# Common rules (Remote Agent Console UI QA round, 2026-12-21)

Repo: D:\Remote (npm workspaces; apps/web = Vite/React 19 Vietnamese UI; packages/daemon = Fastify daemon serving apps/web/dist and the API). Read README.md, docs/HUONG_DAN.md and docs/briefs/*.md for context.

Three Codex workers run IN PARALLEL in the same working tree. Only edit the files you own (listed in your brief). If you truly need a change in a file you don't own, write it under "CONTRACT REQUESTS" in your handoff instead of editing.

Hard rules:
- Write only inside D:\Remote. Never read, print or copy secrets: auth.json, .credentials.json, tokens, %APPDATA%\RemoteAgentConsole\config.json token, mfa.json. Mask emails.
- Do NOT launch real claude/codex/agy CLIs (quota). Use fixtures/fake PTYs.
- Do NOT stop/restart the live daemon on port 8787, and do NOT run `npm run build` for web or daemon (it would overwrite the dist the user's phone is using). Verify with `npm.cmd run typecheck -w <pkg>`, `npm.cmd test -w <pkg>`, and if you need a browser check use `npx.cmd vite build --outDir <temp dir outside dist>` or the dev server on another port (e.g. `npm.cmd run dev -w @rac/web -- --port 5180`) and/or an isolated daemon via `npx.cmd tsx packages/daemon/src/main.ts` with env RAC_PORT=8799 (check config.ts for real env names), RAC_DATA_DIR=<temp dir>, RAC_TOKEN=test-token. Stop every process you start.
- Dependencies already installed: `mammoth` (daemon) and `pdfjs-dist` (web). Don't add other deps unless essential; network may be blocked.
- Target devices: iPhone (Safari, 390x844) and desktop Chrome 1440+. Apple HIG look, existing tokens in apps/web/src/styles/tokens.css. Touch targets >= 44px on mobile. No document-wide horizontal overflow at 390px.
- Keep Vietnamese UI copy natural and short.
- Finish by writing a handoff file docs/briefs/qa/<your-id>-HANDOFF.md: what you changed (files), how you verified (commands + results), known limits, CONTRACT REQUESTS.
