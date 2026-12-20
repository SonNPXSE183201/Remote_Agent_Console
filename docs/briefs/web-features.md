# Brief: Web feature pages (owner: Codex gpt-6.1-sol)
Read `docs/TEAM.md`, `packages/shared/src/index.ts`, `apps/web/src/api/client.ts`, `apps/web/src/styles/tokens.css` first.
Figma (file key `wKvEJuuwq3g7oP4aEawsWQ`) is the source of truth. Use your Figma MCP tools to read the frames named:
- Session — Terminal, Session — Files, Board, Timeline & Delegation, Accounts (page 05);
- Session Terminal, Files, Tài khoản (page 06);
- file viewer, quota (page 07).

You own **only** `apps/web/src/features/**`. Another worker (Astra) builds the app shell, routes and primitive UI in `apps/web/src/ui/` in parallel.
- Wait: the `ui/` primitives may not exist when you start. Write your own small local components inside `src/features/_shared/` if needed. Use CSS variables from tokens.css. Keep styles in `src/features/<name>/<name>.css`.
- Export exactly these:
  - `src/features/terminal/TerminalView.tsx` → `export function TerminalView(props:{ptyId:string; compact?:boolean})`
    - xterm.js (`@xterm/xterm`, `@xterm/addon-fit`, `@xterm/addon-web-links`) bound to `live`: `subscribe(ptyId)` on mount, write `output` messages for this ptyId, `onData` → `live.send({type:"input"})`, fit on resize → `live.send({type:"resize"})`, unsubscribe on unmount.
    - Theme from the CSS variables (terminal bg/label), font `var(--font-mono)` 13 px.
    - Mobile/compact: a horizontal key bar under the terminal (Esc, Tab, Ctrl, ↑ ↓ ← →, /, Ctrl+C, Enter) like the Figma "Terminal Key Bar", with a sticky Ctrl modifier.
    - Show "Phiên đã kết thúc" on a `pty-exit` message.
  - `src/features/files/FilesPage.tsx` → `export function FilesPage(props:{projectId?:string})`
    - Left: lazy tree (`api.tree`), dirs expandable, git status badges M/A/D/?.
    - Right: read-only viewer (`api.file`) with line numbers and simple syntax tint (keywords/strings/comments for ts/js/json/py/md/css/html; keep it small, no big libs). Toggle "Thay đổi" shows `gitDiff` with +/- coloring. Breadcrumb.
    - Mobile: tree screen → push viewer with back.
    - Empty/no-project/no-file states in Vietnamese.
  - `src/features/accounts/AccountsPage.tsx` → `export function AccountsPage()`
    - Grouped by agent (Claude, Codex, Agy) using `api.agents()` + `api.accounts()`.
    - Cards: avatar, label, plan · masked email, StatusPill "Sẵn sàng" / "Hết hạn mức" / "Chưa đăng nhập", usage bar with %.
    - "Thêm tài khoản" (agent + profile name → `api.createAccount`) → then "Đăng nhập" → `api.loginAccount` returns a PtyInfo → open a dialog with `<TerminalView ptyId>` so the user completes the CLI login.
    - Priority reorder (up/down buttons → `api.updateAccount`).
    - The "Tự đổi tài khoản khi hết hạn mức" toggle is stored in localStorage for now.
    - Agent not installed → explanatory card.
  - `src/features/board/BoardPage.tsx` → `export function BoardPage(props:{projectPath?:string})`
    - Kanban columns from `api.sessions({project})` grouped by status: Đang chạy / Cần bạn (approval+waiting) / Hết hạn mức & Lỗi / Xong (last 7 days).
    - Task cards (agent badge, title, project, time ago, delegation link "← từ Claude").
    - Click navigates to `/sessions/:id` (use `useNavigate` from react-router-dom).
    - Live updates via `live.on` (session events).
  - `src/features/timeline/TimelinePage.tsx` → `export function TimelinePage(props:{projectPath?:string})`
    - Top: day timeline with lanes per agent (bars from startedAt..updatedAt, overlapping bars stacked into extra lanes).
    - Bottom: delegation graph. Nodes = sessions, edges = `parentSessionId`. Simple layered SVG layout: parents left, children right; no graph library.
    - Zoom: Hôm nay / 7 ngày.
- All strings in Vietnamese. Relative time in Vietnamese ("2 phút trước"). Responsive at 390 / 834 / 1440. 44 px touch targets.
- Tests (vitest + @testing-library/react, jsdom): lane stacking algorithm, delegation layout, board grouping, file viewer diff coloring.
- Must keep `npm run typecheck -w @rac/web` and `npm run build -w @rac/web` passing. If the shell is not ready, test your components in isolation.

Report per TEAM.md.
