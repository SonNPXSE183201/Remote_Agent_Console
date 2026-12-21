import { useEffect, useState } from 'react';
import type { AgentKind, SessionSummary } from '@rac/shared';
import { api, live } from '../../api/client';
import { Button } from '../../ui';
import './shared.css';

export const agentNames: Record<AgentKind, string> = { claude: 'Claude', codex: 'Codex', agy: 'Agy' };
export const agentInitials: Record<AgentKind, string> = { claude: 'Cl', codex: 'Cx', agy: 'Ag' };
export function AgentBadge({ agent, avatar = false }: { agent: AgentKind; avatar?: boolean }) {
  return <span className={`ft-agent ft-agent--${agent} ${avatar ? 'ft-agent--avatar' : ''}`}>{avatar ? agentInitials[agent] : <><span aria-hidden="true">●</span> {agentNames[agent]}</>}</span>;
}
export function relativeTime(value: string, now = Date.now()): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(value)) / 1000));
  if (!Number.isFinite(seconds)) return 'Chưa rõ thời gian';
  if (seconds < 60) return 'Vừa xong';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} phút trước`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} giờ trước`;
  return `${Math.floor(seconds / 86400)} ngày trước`;
}
export const pathName = (path?: string) => path?.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'Chưa chọn dự án';
const normalizePath = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
export function useSessions(projectPath?: string) {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    const pending = new Map<string, SessionSummary>();
    const offState = live.onState?.(state => {
      if (state === 'open') setRevision(n=>n+1);
    });
    let fetching = true;
    setLoading(true); setError(''); setSessions([]);
    const matches = (session: SessionSummary) => !projectPath || (!!session.projectPath && (normalizePath(session.projectPath) === normalizePath(projectPath) || normalizePath(session.projectPath).startsWith(`${normalizePath(projectPath)}/`)));
    const off = live.on(message => {
      if (message.type !== 'session') return;
      if (fetching) pending.set(message.session.id, message.session);
      setSessions(previous => [...previous.filter(s => s.id !== message.session.id), ...(matches(message.session) ? [message.session] : [])]);
    });
    const fetchSessions = async () => {
      if (!projectPath) return api.sessions({ limit: 1000 });
      const projects = await api.projects();
      if (!active) return [];
      const project = projects.find(item => normalizePath(item.path) === normalizePath(projectPath));
      if (!project) throw new Error('Project is no longer available');
      return api.sessions({ project: project.id, limit: 1000 });
    };
    fetchSessions().then(data => {
      if (!active) return;
      const merged = new Map(data.map(s => [s.id, s]));
      pending.forEach(s => merged.set(s.id, s));
      setSessions([...merged.values()].filter(matches));
    }).catch(() => { if (active) setError('Không tải được phiên. Kiểm tra kết nối với máy tính rồi thử lại.'); })
      .finally(() => { fetching = false; if (active) setLoading(false); });
    return () => { active = false; offState?.(); off(); };
  }, [projectPath, revision]);
  return { sessions, loading, error, retry: () => setRevision(n => n + 1) };
}
export function EmptyState({ title, detail }: { title: string; detail?: string }) {
  return <div className="ft-empty"><strong>{title}</strong>{detail && <p>{detail}</p>}</div>;
}
export function LoadError({ message, retry }: { message: string; retry: () => void }) {
  return <div className="ft-error" role="alert"><span>{message}</span><Button variant="gray" onClick={retry}>Thử lại</Button></div>;
}
