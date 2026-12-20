# Brief: Accounts module (owner: Codex gpt-6-luna)
Read `docs/TEAM.md`, `packages/shared/src/index.ts`, `packages/daemon/src/context.ts` first.
You own `packages/daemon/src/accounts/` only. Implement `createAccountsService(config, bus)` → `AccountsService`, and `registerAccountRoutes` for `GET /api/agents`, `GET/POST /api/accounts`, `PATCH /api/accounts/:id`. `POST /api/accounts/:id/login` must call `ctx.pty.login(id)`.

## Requirements
- `agents()`: detect `claude`, `codex`, `agy` with `where.exe` (Windows). Prefer `.exe`, otherwise `.cmd`. Read versions via `--version` (timeout 5 s). Cache 60 s.
- Profiles. Store them in `<config.dataDir>/accounts.json`: `{agent, profile, priority, configDir}`.
  - The **default** profile of each installed agent always exists and uses the CLI's normal location:
    - claude `~/.claude` (env none), codex `~/.codex` (env none), agy default (env none).
  - Extra profiles:
    - claude → dir `<dataDir>/profiles/claude/<profile>`, env `CLAUDE_CONFIG_DIR=<dir>`.
    - codex → `<dataDir>/profiles/codex/<profile>`, env `CODEX_HOME=<dir>`.
    - agy: one profile only for now (agy has no documented config-dir env). `create("agy", …)` → 400 with a clear message.
  - **Session continuity across accounts (critical):** when creating a claude/codex profile, create directory junctions so all profiles share history:
    - `<dir>/projects` → `~/.claude/projects` for claude.
    - `<dir>/sessions` → `~/.codex/sessions` for codex.
    - Use `fs.symlinkSync(target, path, "junction")`. Also copy (do not link) `settings.json` / `config.toml` if they exist, so preferences carry over. Never copy credential files.
- `loggedIn` + masked `email` + `plan` (best effort, read-only, never log raw secrets):
  - claude: `~/.claude.json` (default profile) or `<dir>/.claude.json`, key `oauthAccount.emailAddress`, plus org/plan fields if present. Logged in if `.credentials.json` exists in the config dir or oauthAccount exists.
  - codex: `<CODEX_HOME>/auth.json`. Logged in if present with tokens. Email/plan from the `id_token` JWT payload (base64url decode the middle part only; claims like `email`, `https://api.openai.com/auth`.`chatgpt_plan_type`).
  - agy: run `agy usage` (timeout 10 s) and parse whatever it prints for account/email/quota. If not logged in, it says so.
- `usagePct` (best effort):
  - codex: the newest file in `<CODEX_HOME>/sessions/**/rollout-*.jsonl` has `token_count` events with `rate_limits.primary.used_percent` and `resets_at`/`resets_in_seconds`. Read only the tail of the newest few files.
  - agy: from `agy usage`.
  - claude: leave undefined unless you find a reliable local source.
  - Cache 30 s.
- `markExhausted(id, resetsAt?)`: persist `quotaExhausted=true` until resetsAt (default +5 h), then broadcast `{type:"account"}`.
- `defaultFor` / `nextAvailable`: by ascending priority, loggedIn, not exhausted.
- `launchSpec(accountId|undefined, agent)`: returns `{command: binPath, args: [], env}` for the account (default if undefined). Throw a 400-style error if the agent is not installed.
- `label`: "Claude · Work" style (Agent display names: Claude, Codex, Agy; profile capitalized; default profile → "Mặc định").

## Tests
Unit tests with temp dirs and fixture files (fake `.claude.json`, fake `auth.json` with a fake unsigned JWT, fake rollout jsonl, fake `agy usage` output parser). Cover junction creation on Windows (skip if it fails due to permissions, but junctions normally need no admin), priority ordering and markExhausted expiry. Run `npm test -w @rac/daemon` and the daemon typecheck. Report per TEAM.md.
