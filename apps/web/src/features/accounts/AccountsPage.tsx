import { useCallback, useEffect, useRef, useState } from 'react';
import { SecurityPanel } from '../../security/Security';
import type { FormEvent, ReactNode } from 'react';
import type { Account, AgentInfo, AgentKind, PtyInfo } from '@rac/shared';
import { api, live } from '../../api/client';
import { AgentBadge, agentNames, EmptyState, LoadError } from '../_shared/common';
import { TerminalView } from '../terminal/TerminalView';
import './accounts.css';

const kinds: AgentKind[] = ['claude', 'codex', 'agy'];
const SWITCH_KEY = 'rac.accounts.autoSwitch';
function maskedEmail(value?: string) {
  if (!value) return 'Chưa có email';
  const [name, domain] = value.split('@');
  return domain ? `${name[0] || '*'}***@${domain}` : '***';
}
function Dialog({ title, children, onClose, wide = false }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    const previous = document.activeElement as HTMLElement | null;
    dialog?.showModal();
    return () => { dialog?.close(); previous?.focus(); };
  }, []);
  return <dialog ref={ref} className={`ft-dialog ${wide ? 'ft-dialog--wide' : ''}`} aria-labelledby="ft-account-dialog-title" onCancel={event => { event.preventDefault(); onClose(); }}>
    <header><h2 id="ft-account-dialog-title">{title}</h2><button className="ft-button" aria-label="Đóng hộp thoại" onClick={onClose}>Đóng</button></header>{children}
  </dialog>;
}
function StatusPill({ account }: { account: Account }) {
  if (account.agent === 'agy' && !account.quotaExhausted) {
    return <span className="ft-accounts__status">{account.loggedIn ? 'Đã thiết lập' : 'Chưa xác minh'}</span>;
  }
  const status = !account.loggedIn ? 'signed-out' : account.quotaExhausted ? 'quota' : 'ready';
  return <span className={`ft-accounts__status ft-accounts__status--${status}`}>{status === 'signed-out' ? 'Chưa đăng nhập' : status === 'quota' ? 'Hết hạn mức' : 'Sẵn sàng'}</span>;
}
export function AccountsPage() {
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [agent, setAgent] = useState<AgentKind>('claude');
  const [profile, setProfile] = useState('');
  const [formError, setFormError] = useState('');
  const [login, setLogin] = useState<PtyInfo>();
  const [autoSwitch, setAutoSwitch] = useState(() => { try { return localStorage.getItem(SWITCH_KEY) === 'true'; } catch { return false; } });
  const active = useRef(true);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    try {
      const [agentData, accountData] = await Promise.all([api.agents(), api.accounts()]);
      if (!active.current || request !== generation.current) return;
      setAgents(agentData); setAccounts(accountData); setError('');
    } catch { if (active.current) setError('Không tải được tài khoản. Kiểm tra kết nối với máy tính rồi thử lại.'); }
    finally { if (active.current) setLoading(false); }
  }, []);
  useEffect(() => {
    active.current = true; void refresh();
    const off = live.on(message => {
      if (message.type === 'account') {
        generation.current++;
        setAccounts(previous => [...previous.filter(account => account.id !== message.account.id), message.account]);
        void refresh();
      }
      if (message.type === 'pty-exit') void refresh();
    });
    return () => { active.current = false; generation.current++; off(); };
  }, [refresh]);
  const startLogin = async (account: Account) => {
    setBusy(true); setError('');
    try { const pty = await api.loginAccount(account.id); if (active.current) setLogin(pty); }
    catch { if (active.current) setError('Không mở được phiên đăng nhập. Kiểm tra agent đã được cài trên máy tính.'); }
    finally { if (active.current) setBusy(false); }
  };
  const create = async (event: FormEvent) => {
    event.preventDefault(); setFormError('');
    const name = profile.trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(name)) { setFormError('Tên hồ sơ dùng 1–64 chữ cái không dấu, số, dấu gạch ngang hoặc gạch dưới.'); return; }
    setBusy(true);
    try {
      const account = await api.createAccount(agent, name);
      if (!active.current) return;
      setAccounts(previous => [...previous.filter(a => a.id !== account.id), account]); setAdding(false); setProfile('');
    } catch { if (active.current) setFormError('Không thêm được tài khoản. Kiểm tra tên hồ sơ có bị trùng rồi thử lại.'); }
    finally { if (active.current) setBusy(false); }
  };
  const reorder = async (group: Account[], index: number, direction: number) => {
    const next = [...group]; const target = index + direction;
    if (!next[target]) return;
    [next[index], next[target]] = [next[target], next[index]];
    setBusy(true); setError('');
    try {
      // Normalize ties as well as swapping the two neighboring accounts.
      for (let i = 0; i < next.length; i++) if (next[i].priority !== i) await api.updateAccount(next[i].id, { priority: i });
      await refresh();
    } catch { await refresh(); if (active.current) setError('Chưa lưu được thứ tự ưu tiên. Hãy thử lại.'); }
    finally { if (active.current) setBusy(false); }
  };
  const closeLogin = () => { setLogin(undefined); void refresh(); };
  return <main className="ft-page ft-accounts">
    <header className="ft-header"><div><h1>Agent & tài khoản</h1><p>Đăng nhập agent nào thì dùng agent đó. Tài khoản lưu trên máy tính của bạn.</p></div><button className="ft-button ft-button--primary" disabled={loading || busy} onClick={() => { setAdding(true); setFormError(''); }}>+ Thêm tài khoản</button></header>
    {error && <LoadError message={error} retry={() => void refresh()} />}
    {loading ? <p role="status">Đang tải tài khoản…</p> : <div className="ft-accounts__groups">{kinds.map(kind => {
      const info = agents.find(item => item.agent === kind);
      const group = accounts.filter(account => account.agent === kind).sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
      return <section key={kind} className={`ft-accounts__group ${kind === 'claude' ? 'ft-accounts__group--full' : ''}`} aria-label={`Tài khoản ${agentNames[kind]}`}>
        <header className="ft-accounts__group-heading"><AgentBadge agent={kind} avatar /><div><h2>{agentNames[kind]}</h2><p>{info?.installed ? `${info.version ? `Phiên bản ${info.version} · ` : ''}Đã cài` : 'Chưa cài trên máy tính'}</p></div></header>
        {!info?.installed ? <div className="ft-accounts__unavailable"><EmptyState title={`Chưa cài ${agentNames[kind]}`} detail={`Cài CLI ${agentNames[kind]} trên máy tính, sau đó tải lại để thêm và đăng nhập tài khoản.`} /></div>
          : <div className="ft-accounts__cards">{group.map((account, index) => {
            const pct = account.usagePct;
            const known = pct !== undefined && Number.isFinite(pct) && pct >= 0 && pct <= 100 && (account.loggedIn || pct !== 0);
            return <article key={account.id} className="ft-accounts__card">
              <div className="ft-accounts__card-top"><AgentBadge agent={kind} avatar /><div className="ft-accounts__identity">
                <h3>{account.label || account.profile}</h3>
                {(account.plan || account.email) && <p>{[account.plan, account.email && maskedEmail(account.email)].filter(Boolean).join(' · ')}</p>}
              </div><StatusPill account={account} /></div>
              {!account.quotaExhausted && <div className="ft-accounts__usage">
                {known ? <>
                  <div><span>Hạn mức đã dùng</span><strong>{Math.round(pct)}%</strong></div>
                  <div className={'ft-accounts__track' + (pct >= 90 ? ' ft-accounts__track--high' : '')}
                    role="progressbar" aria-label={`Hạn mức đã dùng của ${account.label}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
                    <span style={{ width: pct + '%' }} />
                  </div>
                </> : <>
                  <strong>Chưa có dữ liệu hạn mức</strong>
                  <p className="ft-accounts__hint">{kind === 'claude' ? 'Xem hạn mức trong Claude Code.' :
                    kind === 'agy' ? 'Xem hạn mức từng nhóm mô hình trong Agy.' : 'Chưa có số liệu từ phiên Codex gần đây.'}</p>
                </>}
              </div>}
              {account.quotaExhausted && <p className="ft-accounts__quota">Hết hạn mức.{account.resetsAt && ` Đặt lại lúc ${new Date(account.resetsAt).toLocaleString('vi-VN')}.`}</p>}
              <div className="ft-accounts__actions"><span>Ưu tiên {index + 1}</span><button className="ft-button" disabled={busy || index === 0} aria-label={`Tăng ưu tiên ${account.label}`} onClick={() => void reorder(group, index, -1)}>↑</button><button className="ft-button" disabled={busy || index === group.length - 1} aria-label={`Giảm ưu tiên ${account.label}`} onClick={() => void reorder(group, index, 1)}>↓</button>{(!account.loggedIn || kind === 'agy') && <button className="ft-button ft-accounts__login" disabled={busy} onClick={() => void startLogin(account)}>Đăng nhập</button>}</div>
            </article>;
          })}{!group.length && <div className="ft-accounts__unavailable"><EmptyState title={`Chưa có tài khoản ${agentNames[kind]}`} detail="Thêm hồ sơ rồi đăng nhập trong terminal để bắt đầu." /><button className="ft-button" onClick={() => { setAgent(kind); setAdding(true); setFormError(''); }}>Thêm tài khoản {agentNames[kind]}</button></div>}</div>}
      </section>;
    })}</div>}
    <div className="ft-accounts__switch-row"><div><strong id="ft-auto-switch-label">Tự đổi tài khoản khi hết hạn mức</strong><p id="ft-auto-switch-help">Lưu lựa chọn trên thiết bị này. Chưa tự động đổi tài khoản trên máy tính.</p></div><button className="ft-accounts__switch" role="switch" aria-checked={autoSwitch} aria-labelledby="ft-auto-switch-label" aria-describedby="ft-auto-switch-help" onClick={() => { try { localStorage.setItem(SWITCH_KEY, String(!autoSwitch)); setAutoSwitch(!autoSwitch); } catch { setError('Trình duyệt không cho lưu lựa chọn trên thiết bị này.'); } }}><span /></button></div>
    <SecurityPanel />
    {adding && <Dialog title="Thêm tài khoản" onClose={() => { if (!busy) setAdding(false); }}><form onSubmit={event => void create(event)} className="ft-accounts__form"><label>Agent<select value={agent} onChange={event => setAgent(event.target.value as AgentKind)}>{kinds.map(kind => <option key={kind} value={kind} disabled={!agents.find(info => info.agent === kind)?.installed}>{agentNames[kind]}</option>)}</select></label><label>Tên hồ sơ<input autoFocus value={profile} onChange={event => setProfile(event.target.value)} placeholder="work hoặc personal" maxLength={64} required /></label><p>Sau khi thêm, bấm Đăng nhập trên thẻ tài khoản để hoàn tất trong terminal.</p>{formError && <p className="ft-accounts__form-error" role="alert">{formError}</p>}<button className="ft-button ft-button--primary" disabled={busy || !agents.find(info => info.agent === agent)?.installed} type="submit">{busy ? 'Đang thêm…' : 'Thêm tài khoản'}</button></form></Dialog>}
    {login && <Dialog title={`Đăng nhập ${agentNames[login.agent]}`} wide onClose={closeLogin}><p className="ft-accounts__login-help">Làm theo hướng dẫn trong terminal. Khi đăng nhập xong, đóng hộp thoại để cập nhật tài khoản.</p><div className="ft-accounts__login-terminal"><TerminalView ptyId={login.ptyId} compact /></div></Dialog>}
  </main>;
}
