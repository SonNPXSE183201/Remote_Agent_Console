import type { SessionSummary } from '@rac/shared';
export const boardColumns = [
  { id: 'running', title: 'Đang chạy' }, { id: 'needsYou', title: 'Cần bạn' },
  { id: 'blocked', title: 'Hết hạn mức & Lỗi' }, { id: 'done', title: 'Xong' },
] as const;
export function groupSessions(sessions: SessionSummary[], now = Date.now()) {
  const groups: Record<typeof boardColumns[number]['id'], SessionSummary[]> = { running: [], needsYou: [], blocked: [], done: [] };
  for (const session of sessions) {
    if (session.status === 'running') groups.running.push(session);
    else if (['approval', 'waiting', 'idle'].includes(session.status)) groups.needsYou.push(session);
    else if (['quota', 'error'].includes(session.status)) groups.blocked.push(session);
    else if (session.status === 'done' && Date.parse(session.updatedAt) >= now - 7 * 86400000 && Date.parse(session.updatedAt) <= now) groups.done.push(session);
  }
  Object.values(groups).forEach(group => group.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.id.localeCompare(b.id)));
  return groups;
}
