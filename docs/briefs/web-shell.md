# Brief: Web app shell + core screens (owner: Codex gpt-6.3-astra)
Read `docs/TEAM.md`, `packages/shared/src/index.ts`, `apps/web/src/api/client.ts` and `apps/web/src/styles/tokens.css` first.
The Figma design is the source of truth. Use your Figma MCP tools (file key `wKvEJuuwq3g7oP4aEawsWQ`):
- pages "05 · Final UI — Desktop", "06 · Final UI — Tablet & Mobile", "07 · States & Edge Cases", "08 · Project & Folder";
- components on "03 · Components";
- icons on "02 · Icons & Assets" (export icons you need as inline SVG React components).
The app icon is `apps/web/public/app-icon.svg` (favicon too).

You own `apps/web/` **except** `apps/web/src/features/**` (another worker builds feature pages there) and `apps/web/src/api/client.ts` + `src/styles/tokens.css` (orchestrator).
Stack: React 19 + TS + Vite, `react-router-dom` (installed). No UI framework: hand-written CSS using tokens.css variables and the type scale. Plain CSS modules or one `app.css` per area is fine.

## Build
1. **Foundation:**
   - `index.html` with title "Remote Agent Console", favicon, `theme-color`, viewport-fit=cover.
   - Global CSS reset + tokens, light/dark via prefers-color-scheme.
   - Primitive UI components in `src/ui/`:
     - Button (filled/tinted/plain; sm 32 / md 36 / lg 44 heights), IconButton;
     - AgentAvatar + AgentBadge (claude/codex/agy colors);
     - StatusPill (Vietnamese labels: Đang chạy, Cần duyệt, Chờ bạn, Xong, Hết hạn mức, Lỗi, Rảnh);
     - SearchField, SegmentedControl, Toggle, Sheet/Popover/Dialog, Skeleton, EmptyState, Banner, Toast, Icon set.
   - Export them from `src/ui/index.ts`. The feature worker will use them, so keep the props simple and documented.
2. **App shell, responsive like the Figma:**
   - Desktop ≥ 1024: sidebar (host status, Project Switcher, search, nav, projects list, agents with quota).
   - Tablet 744–1023: split view without sidebar, project switcher in the list header.
   - Mobile < 744: large title + tab bar (Tổng quan, Sessions, Bảng việc, Files, Tài khoản), safe areas.
3. **Routes:**
   - `/` Overview.
   - `/sessions` and `/sessions/:id`, with tabs Chat / Terminal / Files.
   - `/board`, `/timeline`, `/files`, `/accounts`.
   - `/connect` for pairing: enter daemon URL + token; token also arrives via `#token=`, call `initAuth()` at startup.

   Board/Timeline/Files/Accounts/Terminal pages come from `src/features/*`. Until they exist, import them lazily from these exact paths and expect these exports:
   - `src/features/terminal/TerminalView.tsx` `export function TerminalView(props:{ptyId:string; compact?:boolean})`
   - `src/features/files/FilesPage.tsx` `export function FilesPage(props:{projectId?:string})`
   - `src/features/accounts/AccountsPage.tsx` `export function AccountsPage()`
   - `src/features/board/BoardPage.tsx` `export function BoardPage(props:{projectPath?:string})`
   - `src/features/timeline/TimelinePage.tsx` `export function TimelinePage(props:{projectPath?:string})`

   Create placeholder files at those paths **only if missing**, so the build passes; the feature worker will overwrite them.
4. **Global state** (`src/state/`): React context for current project (persist in localStorage), live updates from `live` (WebSocket) merged into lists, connection state, and `useApi` hooks with loading/error.
5. **Screens you build fully:**
   - **Overview**: stat cards, project cards, "Cần bạn xử lý" with approvals and quota.
   - **Sessions list**: filter tabs Tất cả / Đang chạy / Cần bạn, scoped to the current project with "Tất cả dự án", search.
   - **Session view, Chat tab**:
     - Render messages: user bubble, assistant markdown (simple safe renderer: code blocks, inline code, lists, links; no dangerouslySetInnerHTML of raw text), tool call rows collapsible, diff cards.
     - ApprovalRequest card with the option buttons → `api.resolveApproval`.
     - **Composer**: agent+account picker, folder chip. If the session is live, send `api.ptyMessage`. If it is not live, "Tiếp tục" starts a PTY with `resumeNativeId`.
     - Toolbar: Đổi tài khoản (same-agent accounts), Dừng (`ptyStop`), Chat/Terminal/Files segmented.
     - Live refresh: refetch detail when a `session` WS event for it arrives (throttle 1 s).
   - **Project Switcher popover + "Mở thư mục khác" browser** (uses `api.browse` / `api.addProject`) + **"Phiên mới" dialog** (folder, agent+account, mode, first task → `api.startPty`, then navigate to the session view; while the session id is unknown, navigate by ptyId and show the terminal).
   - **States**:
     - not connected / bad token → `/connect`;
     - offline (ApiError status 0 or WS closed > 5 s) → banner "Home PC đang ngoại tuyến" + retry;
     - loading skeletons, empty states, quota banner;
     - mirror the page-07 designs.
6. **Quality:**
   - Keyboard ⌘K/Ctrl+K opens the project switcher.
   - Focus rings, aria labels, 44 px hit targets on touch.
   - No layout overflow at 390 / 834 / 1440 widths.
   - `npm run build -w @rac/web` and `npm run typecheck -w @rac/web` must pass.
   - Add a few vitest + @testing-library tests for StatusPill, the markdown renderer escaping, and the session list filtering.

There is no live daemon while you work. Add a dev-only mock (`src/dev/mock.ts`, enabled when `localStorage.rac.mock="1"`) returning realistic Vietnamese sample data, so you can verify layouts. Screenshot-compare against Figma mentally and keep spacing/sizes faithful. Report per TEAM.md.
