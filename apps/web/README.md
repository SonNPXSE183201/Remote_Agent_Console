# Remote Agent Console

From the repository root, run `npm run dev -w @rac/web`. The Vite app on port 5173 uses the same host on port 8787 by default. The production build uses its own origin. Open `/connect` to enter the daemon origin and pairing code. Pairing links also accept a token in the URL fragment.

## Offline preview

In the development console, run the following and open `/`.

```js
localStorage.setItem('rac.mock', '1')
location.assign('/')
```

The mock handles REST and terminal events in memory. Reloading resets simulated sessions. To restore the daemon connection, remove `rac.mock` and reload. Production builds omit this module.

- `/sessions/codex:2` has an approval, tool output, a diff and an alternate account.
- `/sessions/claude:5` demonstrates a stopped session with exhausted quota.
- Ctrl+K or ⌘K opens project search. Ctrl+Enter or ⌘+Enter submits the composer.
- New sessions show a terminal until the daemon links the PTY to a native session. Selecting **Cả hai** keeps both views open.

## Shared components

Import named exports from `src/ui`. The components use the shared tokens and inherit the system color scheme.

| Component | Props |
| --- | --- |
| Button | Native button props plus optional `variant`, `size` and `icon`. The default type is `button`. |
| IconButton, Icon | IconButton requires `icon` and an accessible `label`. Icon takes `name` and optional pixel `size`. |
| AgentAvatar, AgentBadge, StatusPill | Pass `agent` or `status` from the shared contract. Avatar accepts pixel `size`. |
| SearchField | Controlled string `value`, `onChange(value)`, optional `placeholder`. |
| SegmentedControl | `label`, `options` as value and label pairs, `value`, `onChange(value)`. |
| Toggle | `label`, `checked`, `onChange(checked)`. |
| Dialog, Sheet, Popover | `open`, `title`, `onClose`, children. Popover accepts an optional trigger element as `anchor`. |
| Skeleton, EmptyState | Skeleton takes `rows`. EmptyState takes `title` and optional `icon`, `description`, `action`. |
| Banner, Toast | Banner takes children and optional `tone`, `icon`, `action`. Toast takes children and `onClose`. |

Import `useApp`, `useApi`, `useAction` and `useDialogs` from `src/state`. A changed key in `useApi(load, key, enabled)` clears stale data. Use `refresh()` to revalidate the same key.

The shell loads up to 1,000 recent sessions. The list API has no cursor. Chat history can load earlier messages using the first displayed message ID.

## Verification

```sh
npm run typecheck -w @rac/web
npm test -w @rac/web
npm run build -w @rac/web
```
