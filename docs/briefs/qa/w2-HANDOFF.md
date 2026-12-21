# W2 — Session chat, composer and model picker

## Changes

- `packages/shared/src/index.ts` adds the message cursor, chat subscription events, model metadata and optional launch model.
- `packages/daemon/src/index/{chat,claude,codex,lines,models,routes,service}.ts` reads the native JSONL files, tracks models, and serves model IDs at `GET /api/models/:agent`. A direct file watch plus a 1.2 s stat fallback follows the selected session. The cursor advances at newline boundaries. Reconnects replay missing rows in batches, including updates to previously pending tools. The versioned summary cache refreshes on the next daemon start.
- `packages/daemon/src/server.ts` wires one authenticated chat subscription per socket and releases it on close. `packages/daemon/src/pty/{launch,routes}.ts` validates model IDs and adds the launch flags.
- `apps/web/src/api/client.ts`, `apps/web/src/state/store.ts` and `apps/web/src/sessions/useDetail.ts` handle wake probes, reconnects, cursor replay and message updates by stable ID. Chat frames skip the global overview refresh.
- `apps/web/src/sessions/{Detail,Messages,Sessions,ModelPicker}.tsx`, `composer.ts` and `sessions.css` keep resumed conversations in place, show the last recorded model, send model commands, preserve scroll position, and adapt the composer and chat to small screens. The input is uncontrolled and preserves edits during a pending send. The live header waits for transcript confirmation of model changes.
- Tests live in `packages/daemon/src/index/index.test.ts`, `packages/daemon/src/pty/index.test.ts` and `apps/web/src/sessions/composer.test.ts`.

## Verification

- `npm.cmd run typecheck -w @rac/shared` passed. `npx.cmd tsc -p packages/shared/tsconfig.json --emitDeclarationOnly` refreshed the ignored shared declaration consumed by both workspaces.
- `npm.cmd run typecheck -w @rac/daemon` and `npm.cmd run typecheck -w @rac/web` passed.
- `npm.cmd test -w @rac/daemon` passed 83 tests in 6 files, including split UTF-8 and CRLF, a 270-message backlog, pending results, truncation, in-memory Fastify WS subscription isolation, model parsing, fake CLI resume, model flags and a model command. A Windows node-pty cleanup helper printed `AttachConsole failed`. The suite exited 0, including the PTY shutdown assertions.
- `npm.cmd test -w @rac/web` passed 61 tests in 13 files after the parallel Files changes landed. This includes composition guards and idempotent chat replay. Test TEMP and TMP pointed to `D:\Remote\sandbox`.
- Used Vite's `createServer` on 127.0.0.1 port 5186 with `rac.mock` and fresh Playwright Chromium contexts. At 390×844, document width was 390, composer controls measured 44 px high, and the textarea grew from 24 to 338 px before scrolling. A simulated 457 px visual viewport kept the composer above the keyboard. Checked mobile newline and send, long code containment, pinned and scrolled-up updates, “Tin mới ↓”, wake cursor replay, resume with both turns at the same URL, the running model command and a new launch with opus. At 1440×900, document width was 1440. Checked composition Enter, Shift+Enter and desktop Enter. Closed the contexts and stopped the isolated Vite process. Automatic approval review rejected cleanup of the ignored `sandbox/w2-vite` cache with “approval request failed”, so it remains.
- No real agent CLI was run. Port 8787 and the web and daemon builds were untouched.

## Known limits

- Claude and Codex updates are visible when the CLI writes complete JSONL records. An external terminal has no daemon PTY, so the header infers running or waiting from recent native activity and expires the hint after five minutes. A linked PTY takes precedence.
- Agy retains its existing summary and Terminal fallback, with only “Mặc định”. Codex options depend on the local non-secret models cache. Real CLI acceptance of `/model <id>` and the system iOS keyboard were not tested. The user can check interactive prompts in Terminal.
- The changes have not been deployed to the live phone session.

## CONTRACT REQUESTS

Resolved by W3 in `apps/web/src/Projects.tsx`. The dialog imports W2's `ModelPicker`, resets its value on agent change and sends `model || undefined` with `startPty`. Verified via the mock launch request. No outstanding requests.
