# Brief: Unified session index (owner: Claude subagent, Sonnet)
Read `docs/TEAM.md`, `packages/shared/src/index.ts`, `packages/daemon/src/context.ts` first.
You own `packages/daemon/src/index/` only. Implement `createSessionIndex(config, bus)` → `SessionIndexService`, and `registerSessionRoutes` for `GET /api/sessions` and `GET /api/sessions/:id`.

Goal: one list of sessions across all three CLIs, built **read-only** from their native files. Never modify them.

## Sources (inspect real files on this machine, read-only, to learn exact formats; never copy real content into fixtures — write synthetic fixtures)
- **Claude Code**: `~/.claude/projects/<encoded-cwd>/<sessionId>.jsonl` (also check `CLAUDE_CONFIG_DIR` profiles, which are junctioned to the same dir).
  - Lines have `type` (user/assistant/summary/system…), `sessionId`, `cwd`, `timestamp`, `gitBranch`, `message.content` (string or array of text / tool_use / tool_result blocks), `isSidechain`, `parentUuid`.
  - Title: first real user text (skip lines whose text starts with `<command-`, `<local-command`, `Caveat:`, or tool results) or a `summary` line.
- **Codex**: `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`.
  - The first line is `session_meta` (payload: id, cwd, timestamp, originator, git…).
  - Then `response_item` (payload.type message with role and content[] input_text/output_text, function_call {name, arguments}, function_call_output {output}, custom_tool_call…) and `event_msg` lines.
  - Skip the injected environment-context / AGENTS.md user messages (they start with `<environment_context>` / `<user_instructions>` / `# AGENTS.md`).
- **Antigravity (agy)**:
  - `agy conversations list` prints `ID SIZE MODIFIED STATUS TITLE`. Parse it (cache 30 s, timeout 15 s, run with execFile).
  - For cwd and messages, investigate `~/.gemini/antigravity-cli/` (e.g. `conversation_summaries.db` is SQLite: open it **read-only** with the built-in `node:sqlite` `DatabaseSync(path, {readOnly:true})`; `brain/<id>/`; `conversations/`) and `~/.gemini/projects.json`.
  - Implement what is reliably available. If messages are not readable, return title-only detail with one system message explaining "Xem lịch sử đầy đủ trong Terminal".

## Requirements
- `start()`: initial scan + incremental updates.
  - Watch the source dirs (`fs.watch` recursive works on Windows), or poll every 3 s; debounce.
  - Keep summaries in memory. Persist a cache to `<dataDir>/index-cache.json` keyed by file path + mtime + size, so restarts are fast.
  - Only parse what is needed for summaries: stream lines and stop early when possible. Cap to the newest 3000 sessions overall.
  - Must not block: the user has hundreds of large sessions, total GBs. The first scan should finish in a few seconds using the cache. Measure and report.
- On changes, broadcast `{type:"session", session}` via bus.
- `list(filter)`:
  - `projectPath` match is case-insensitive and normalized, and includes subfolders.
  - `agent`, `status`, `q` (title/path contains, case-insensitive). Sort by `updatedAt` desc. Default limit 200.
- `detail(id, {before, limit=80})`: parse the file into `ChatMessage[]` (newest page last, `hasMore`, `before` paging by message id).
  - Map tool calls to `ToolCall` with a compact `input` (Bash command, file path, apply_patch file list) and truncated `output` (≤ 4 KB).
  - Put unified diffs in `diff` when an edit tool has old/new strings or a patch.
  - Merge tool_result into its tool_use.
- **Delegation detection** (`parentSessionId`): a codex/agy session whose start time is within the run window of a Claude Bash tool_use containing `codex exec` / `codex ` / `agy ` in the same cwd (or the cwd given via `-C`/`--cd`) gets that Claude session as its parent. Same idea for Codex sessions that call `claude -p`. Unit-test it.
- `setLive(id, live)`: merge live state (status, ptyId, live=true), broadcast; `null` → live=false, status "done".
- `findNewSession(agent, cwd, since)`: newest session for agent with matching cwd and start ≥ since − 5 s. For agy, re-run the list.
- Status for non-live sessions: "done". Mark "error" if the last assistant/tool event is an error, if cheaply knowable.

## Tests
Synthetic fixtures for Claude/Codex (and agy list output parsing) in `index/fixtures/`. Cover:
- title extraction;
- message mapping including tool calls and diffs;
- paging;
- project filtering with Windows path variants;
- delegation linking;
- cache reuse.

Also add a non-test script `index/bench.ts` (run with `npx tsx`) that scans the real dirs and prints counts and timings only (no content). Run it once and report the numbers.

Run `npm test -w @rac/daemon` and the daemon typecheck. Report per TEAM.md.
