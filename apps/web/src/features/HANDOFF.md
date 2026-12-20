# Web feature pages

Owner: Codex gpt-6.1-sol. All authored files are under `apps/web/src/features/`.

Implemented the five requested named exports with their exact prop contracts:

- `terminal/TerminalView.tsx`: xterm, fit/web-links addons, PTY subscription/input/resize cleanup, exit state, theme tokens, mobile key bar and sticky Ctrl (including Ctrl+arrow).
- `files/FilesPage.tsx`: lazy folder expansion, Git badges, read-only code with line numbers and small syntax tokenizer, breadcrumbs, unified diff coloring, truncation/error/empty states and mobile viewer/back flow. Stale file requests are discarded when the selection or project changes.
- `accounts/AccountsPage.tsx`: grouped CLI installation/account states, masked emails, quota usage, named profile creation, login dialog with TerminalView, priority controls and localStorage preference. Native dialog provides focus containment and Escape dismissal.
- `board/BoardPage.tsx`: four live status columns, seven-day completed history, relative Vietnamese timestamps, session/delegation navigation. Idle sessions appear under Cần bạn.
- `timeline/TimelinePage.tsx`: today/seven-day agent lanes, interval stacking with additional touch-target spacing, layered SVG delegation graph with cycle protection and session navigation.
- `_shared/`: scoped components/styles and live session loading. Resolves projectPath to the project ID required by api.sessions; preserves live updates that arrive while the initial fetch is pending.

Design: read the requested page 05/06 frames and page 07 file viewer/quota states through Figma MCP, including screenshots and prototype interaction metadata. Styles use the existing tokens. File/folder/disclosure assets are downloaded Figma SVGs with their original 16/16/12 px geometry.

Validation:

- `npm.cmd test -w @rac/web -- src/features`: 33 passing tests across seven files.
- `npm.cmd test -w @rac/web`: 44 passing tests across ten files at handoff.
- `npx.cmd tsc -p apps/web/src/features/tsconfig.json --noEmit`: passed (isolated feature check).
- `npm.cmd run typecheck -w @rac/web`: passed.
- `npm.cmd run build -w @rac/web`: passed.
- Playwright: all five views rendered inside actual 390/834/1440 px iframe viewports with no document-wide horizontal overflow. Checked real xterm initialization/key targets, mobile file selection and viewer focus, downloaded SVG loading/dimensions, account cards and timeline/delegation rendering. No real CLI or login was launched.

Offline review: run `npm.cmd run dev -w @rac/web`, then open `/src/features/_preview/index.html?view=board`. Views: board, timeline, files, accounts, terminal. For fixed viewports use `/src/features/_preview/responsive.html?width=390&view=files`. These separate development entries use fake APIs/PTYS and are not part of the production entry graph.

Known limits:

- Auto-switch is a local preference only, as requested; it does not trigger daemon account switching.
- Syntax tinting is intentionally small and line-based, without full parsing or multiline lexical state.
- Board/timeline request the daemon's maximum 1,000 sessions; the current list API has no pagination. Very large histories may omit older sessions.
- Account priority changes use sequential PATCH requests because the API has no atomic reorder endpoint; failures reload server state and show an error.
- Closing a login dialog unsubscribes the terminal display but leaves the login PTY available on the daemon.

CONTRACT REQUESTS: None.
