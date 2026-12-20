// Offline feature preview. This entry is separate from the production app.
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { Account, AgentKind, ServerWsMessage, SessionSummary } from '@rac/shared';
import { api, live } from '../../api/client';
import { AccountsPage } from '../accounts/AccountsPage';
import { BoardPage } from '../board/BoardPage';
import { FilesPage } from '../files/FilesPage';
import { TerminalView } from '../terminal/TerminalView';
import { TimelinePage } from '../timeline/TimelinePage';
import '../../styles/tokens.css';
import './preview.css';

const now = Date.now();
const at = (minutes: number) => new Date(now - minutes * 60000).toISOString();
const projectPath = 'D:\\Projects\\api-server';
const sessions: SessionSummary[] = [
  { id: 'claude:plan', nativeId: 'plan', agent: 'claude', title: 'Lập kế hoạch làm mới token', status: 'done', live: false, startedAt: at(150), updatedAt: at(100), projectPath },
  { id: 'codex:implement', nativeId: 'implement', agent: 'codex', title: 'Triển khai làm mới token', status: 'running', live: true, startedAt: at(110), updatedAt: at(2), parentSessionId: 'claude:plan', projectPath },
  { id: 'codex:tests', nativeId: 'tests', agent: 'codex', title: 'Viết kiểm thử xác thực', status: 'approval', live: true, startedAt: at(90), updatedAt: at(5), parentSessionId: 'claude:plan', projectPath },
  { id: 'agy:review', nativeId: 'review', agent: 'agy', title: 'Kiểm tra thay đổi xác thực', status: 'waiting', live: true, startedAt: at(30), updatedAt: at(1), parentSessionId: 'codex:implement', projectPath },
  { id: 'claude:quota', nativeId: 'quota', agent: 'claude', title: 'Thiết lập thông báo ứng dụng', status: 'quota', live: false, startedAt: at(170), updatedAt: at(60), projectPath },
  { id: 'codex:error', nativeId: 'error', agent: 'codex', title: 'Di chuyển cơ sở dữ liệu', status: 'error', live: false, startedAt: at(180), updatedAt: at(140), projectPath },
];
let accounts: Account[] = [
  { id: 'claude:work', agent: 'claude', profile: 'work', label: 'Claude · Work', configDir: '', loggedIn: true, plan: 'Team', email: 's***@company.com', usagePct: 62, priority: 0 },
  { id: 'claude:personal', agent: 'claude', profile: 'personal', label: 'Claude · Personal', configDir: '', loggedIn: true, plan: 'Pro', email: 's***@example.com', usagePct: 100, quotaExhausted: true, priority: 1 },
  { id: 'codex:business', agent: 'codex', profile: 'business', label: 'Codex · Business', configDir: '', loggedIn: true, plan: 'Business', email: 's***@company.com', usagePct: 18, priority: 0 },
];
const listeners = new Set<(message: ServerWsMessage) => void>();
const sampleCode = `import { verify } from '../auth/jwt';\n\nexport async function auth(req, res, next) {\n  // Kiểm tra token và tiếp tục phiên\n  const token = req.headers.authorization;\n  if (!token) return res.status(401).end();\n  req.user = await verify(token);\n  return next();\n}\n`;
const entry = (name: string, type: 'dir' | 'file', gitStatus?: 'M' | 'A' | 'D' | '?') => ({ name, type, path: name, gitStatus });
if (import.meta.env.DEV) {
  Object.assign(api, {
    projects: async () => [{ id: 'preview-project', path: projectPath, name: 'api-server', sessionCount: sessions.length, runningCount: 3, allowed: true }],
    agents: async () => [{ agent: 'claude', installed: true, version: '2.4' }, { agent: 'codex', installed: true, version: '0.177.4' }, { agent: 'agy', installed: false }],
    accounts: async () => [...accounts],
    sessions: async () => [...sessions],
    tree: async (_project: string, path: string) => path === '' ? [entry('.github', 'dir'), entry('src', 'dir'), entry('tests', 'dir'), entry('package.json', 'file', 'M')] : path === 'src' ? [entry('auth', 'dir'), entry('middleware', 'dir'), entry('index.ts', 'file')] : path === 'src/middleware' ? [entry('auth.ts', 'file', 'M')] : path === 'src/auth' ? [entry('refresh.ts', 'file', 'M'), entry('refresh.test.ts', 'file', 'A')] : [],
    file: async (_project: string, path: string) => ({ path, content: sampleCode, language: 'typescript', truncated: false, gitDiff: '--- a/auth.ts\n+++ b/auth.ts\n@@ -1,3 +1,4 @@\n const token = req.headers.authorization;\n-return verify(token);\n+req.user = await verify(token);\n+return next();' }),
    createAccount: async (agent: AgentKind, profile: string) => { const account: Account = { id: `${agent}:${profile}`, agent, profile, label: `${agent} · ${profile}`, configDir: '', priority: accounts.length, loggedIn: false }; accounts = [...accounts, account]; return account; },
    updateAccount: async (id: string, patch: { priority?: number }) => { accounts = accounts.map(a => a.id === id ? { ...a, ...patch } : a); return accounts.find(a => a.id === id)!; },
    loginAccount: async () => ({ ptyId: 'preview-login', agent: 'codex', projectPath, pid: 0, startedAt: at(0), status: 'waiting', cols: 80, rows: 24 }),
  });
  live.on = listener => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  live.subscribe = ptyId => { setTimeout(() => listeners.forEach(listener => listener({ type: 'output', ptyId, data: 'PS D:\\Projects\\api-server> codex\r\n\x1b[32m● Sẵn sàng nhận việc\x1b[0m\r\n> ' })), 100); };
  live.unsubscribe = () => {};
  live.send = message => { if (message.type === 'input') listeners.forEach(listener => listener({ type: 'output', ptyId: message.ptyId, data: message.data })); };
}
function Preview() {
  const view = new URLSearchParams(location.search).get('view') || 'board';
  return <><nav className="ft-preview-nav" aria-label="Xem thử tính năng">{[['board', 'Bảng việc'], ['timeline', 'Dòng thời gian'], ['files', 'Tệp'], ['accounts', 'Tài khoản'], ['terminal', 'Terminal']].map(([key, label]) => <a key={key} href={`?view=${key}`}>{label}</a>)}</nav><div className="ft-preview-content">{view === 'files' ? <FilesPage projectId="preview-project" /> : view === 'accounts' ? <AccountsPage /> : view === 'timeline' ? <TimelinePage projectPath={projectPath} /> : view === 'terminal' ? <TerminalView ptyId="preview-terminal" compact /> : <BoardPage projectPath={projectPath} />}</div></>;
}
if (import.meta.env.DEV) createRoot(document.getElementById('root')!).render(<MemoryRouter><Routes><Route path="/sessions/:id" element={<main className="ft-page"><h1>Phiên đã chọn</h1></main>} /><Route path="*" element={<Preview />} /></Routes></MemoryRouter>);
