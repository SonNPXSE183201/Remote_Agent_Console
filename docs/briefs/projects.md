# Brief: Projects & files module (owner: Claude subagent, Sonnet)
Read `docs/TEAM.md`, `packages/shared/src/index.ts`, `packages/daemon/src/context.ts` first.
You own `packages/daemon/src/projects/` only. Implement `createProjectsService(config, bus)` → `ProjectsService`, and `registerProjectRoutes` for `/api/projects*` and `/api/fs/*` in the contract.

## Requirements
- Allow-list = `config.allowedRoots`. `add(path)`:
  - Normalize the path (resolve, real path, must exist and be a directory). It must not be a drive root (`C:\`) or a system dir (`C:\Windows`, `C:\Program Files*`, `%APPDATA%`).
  - Persist via `saveConfig(config)` from `../config.js`.
  - On first run with an empty list, seed nothing.
- `Project.id` = first 12 hex chars of sha1 of the lower-cased normalized path. `name` = basename.
- `branch`: read `.git/HEAD`. Handle worktrees (`.git` file with `gitdir:`). Detached HEAD → short sha.
- Counts come from `setStatsProvider(fn)`, which the orchestrator wires. Default zeros.
- `list()` returns allowed projects sorted by lastActivity desc, then name.
- `isAllowed(abs)`: case-insensitive Windows comparison. Normalize separators, so `d:/remote/x` is inside `D:\Remote`.
- `browse(path?)`:
  - No path → drives that exist (A–Z check) + the user home. Each entry has `type:"drive"`.
  - Otherwise dirs only (hide hidden/system dirs, `$Recycle.Bin`, `System Volume Information`), sorted by name, with `allowed` flags.
- `tree(projectId, rel)`: one level, dirs first, then files. Mark `gitStatus` from `git status --porcelain=v1 -z` (execFile `git`, cwd = root, cached 5 s, skip if not a repo). Hide `.git`. Show `node_modules` but never recurse into it automatically.
- `file(projectId, rel)`: read-only.
  - Max 512 KB (truncate + flag). Binary detection → content "" and language "binary".
  - `language` from the extension.
  - `gitDiff` from `git diff --no-color -- <rel>` (and untracked → null).
- **Security:**
  - Every rel path is resolved against the project root, then `fs.realpath`. It must stay inside the root (no `..`, no symlink or junction escape) → otherwise 403.
  - Reject absolute rel paths, NUL bytes, and Windows device names (CON, NUL…).
  - The fs routes only serve allowed projects (`browse` is the exception: it lists folders, never file contents).
- HTTP errors: 400 bad input, 403 outside allow-list, 404 missing.

## Tests
Use temp dirs with a real `git init` (git is installed). Cover:
- traversal attacks (`..\..\`, absolute, a junction pointing outside);
- branch detection;
- gitStatus;
- diff;
- binary/truncate;
- `isAllowed` edge cases (case, slashes, prefix trick `D:\Remote2` vs `D:\Remote`).

Run `npm test -w @rac/daemon` and the daemon typecheck. Report per TEAM.md.
