# W1 · File viewer and quota

## Changes

- `apps/web/src/features/files/FilesPage.tsx`, `FileContent.tsx`, `FileViewer.tsx`, `MarkdownPreview.tsx`, `PdfViewer.tsx`, `files.css` and `apps/web/src/api/files.ts` implement the responsive tree and viewer. Narrow containers use a full-width viewer with a back button. Markdown opens in **Xem trước**, with **Mã nguồn** and **Thay đổi** available. Source and diff default to **Xuống dòng**. Numbered rows keep wrapped text together. Tables scroll locally.
- The viewer fetches protected files with pairing and MFA headers. It supports DOCX, PDF, PNG, JPEG, GIF, WebP and SVG. Unknown binaries show their name, size when supplied by the tree, and **Tải về**. File switches abort outstanding binary requests and release preview URLs. PDF.js loads on demand, with a Vite worker URL, page placeholders, near-viewport rendering, resizing and canvas cleanup.
- `packages/daemon/src/projects/{routes,service,errors,docx}.ts` add GET `/api/fs/raw` and `/api/fs/docx`, both using `project` and `path` query parameters and a 30 MiB input limit. Raw bytes are a non-cacheable attachment. DOCX returns JSON with an `html` field. Mammoth external access and embedded style maps are disabled. The output is reconstructed using allowed tags, HTTP(S) links, numeric cell spans and inline raster images.
- The previous text reader checked project boundaries but had no general secret-name filter. All three reads now check the requested and canonical paths, including protected names and directories. The tree hides protected entries. The text preview retains the 512 KiB cap and detects invalid UTF-8 as binary.
- `packages/daemon/src/accounts/{index,claudeQuota}.ts` and `apps/web/src/features/accounts/{AccountsPage.tsx,accounts.css}` implement passive quota handling and the missing-data state. No package or shared contract changes.
- Tests changed in `packages/daemon/src/projects/projects.test.ts`, `packages/daemon/src/accounts/index.test.ts`, `apps/web/src/features/files/{FilesPage.test,fileApi.test}.ts` and `apps/web/src/features/accounts/AccountsPage.test.ts`. The tiny generated DOCX uses JSZip already installed with Mammoth. A fixture boundary stops Git discovery from reaching the enclosing checkout when TEMP is inside this repo.

## Quota findings

- Codex already uses the last 256 KiB of up to four recent rollout JSONL files, reading `rate_limits.primary.used_percent` from token-count events. Its quota path remains unchanged. The existing identity code is separate. No real credentials were used during QA.
- Of 25 local Claude session logs checked for structured metadata, 22 rejection events contained `quotaLimits.status = rejected`, `rateLimitType = five_hour` and Unix-second `resetsAt`. No reliable percentage was present. The stats cache exposes activity and model usage. No persistent statusline quota snapshot was identified. The daemon checks bounded tails of four recent sessions, recognizes five-hour or seven-day rejections, ignores expired or superseded signals and skips attribution when multiple Claude profiles share history. Existing per-account PTY exhaustion still applies. No percentage is synthesized.
- The previous Agy code ran `agy usage` and subtracted the largest remaining percentage across model groups from 100. One unused group could therefore produce a misleading 0%. That probe has been removed. The inspected local cache and state metadata provided no reliable quota. Agy setup is inferred from `cache/onboarding.json` under the local Antigravity CLI directory. The account card says **Đã thiết lập** or **Chưa xác minh** and retains the login action. Setup cannot confirm an active login, and the passive path supplies no Agy email.
- Unknown quota shows **Chưa có dữ liệu hạn mức** and a provider hint without an empty progress bar. A measured zero remains visible on an active account. Exhaustion has a separate warning and reset time when available.

## Verification

Temporary files, npm cache and test TEMP/TMP were directed to `D:\Remote\node_modules\.w1-tmp`. All checks used fixtures, fake PTYs or isolated browser routes. No real agent CLI, provider API, live daemon or live dist was used for verification.

| Check | Result |
| --- | --- |
| `npm.cmd run typecheck -w @rac/daemon` and `npm.cmd run typecheck -w @rac/web` | Both passed |
| `npm.cmd test -w @rac/daemon -- src/projects src/accounts` | 30 passed |
| `npm.cmd test -w @rac/web -- src/features/files src/features/accounts` | 22 passed |
| `npm.cmd test -w @rac/daemon` | 82 passed. A node-pty helper printed an AttachConsole error during fake PTY teardown. Vitest exited successfully. |
| `npm.cmd test -w @rac/web` | 61 passed on the final run, including the concurrent UI dialog test |
| From `apps/web`, `npx.cmd vite build --outDir D:/Remote/node_modules/.w1-tmp/web` | Passed. Separate PDF worker asset emitted outside dist |
| Playwright via `node -` with local headless Chromium and intercepted fixture routes | Passed at 390×844 with DPR 3 and 1440×844. No horizontal page overflow in Markdown, source with wrapping on/off, DOCX, SVG or PDF. Mobile controls measured at least 44×44. Verified local table scroll, ZIP download, a ten-page generated PDF, painted pixels on page 10, removal of page 1 canvas, and resize to 844 and 1100 px. Browser closed. |
| Scoped `git diff --check` | Passed |

## Known limits

- Chromium mobile emulation was available. Physical iPhone Safari remains unverified. PDF input is fetched in full before lazy painting. Password-protected PDFs and some specialized font or image encodings may need the original download.
- Markdown supports common blocks and explicit HTTP(S) links. Raw HTML stays text. Relative document navigation, remote image loading and full CommonMark nesting are outside this renderer. Mammoth preserves document structure with simplified styling. The 30 MiB DOCX limit applies to the compressed input.
- Protected paths are filtered by name and project boundaries. Arbitrary secrets embedded in otherwise ordinary source files cannot be identified by this mechanism.
- Claude rejection detection is best effort. Shared histories and old events outside the bounded tail can leave quota unknown. No passive Agy percentage was established.

## CONTRACT REQUESTS

No blocking requests. For a future shared API revision, consider a distinct account setup or verification state. The current `Account.loggedIn` boolean can convey only a best-effort Agy readiness hint to account pickers outside W1.
