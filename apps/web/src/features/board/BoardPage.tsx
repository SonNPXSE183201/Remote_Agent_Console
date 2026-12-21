import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../ui';
import { AgentBadge, agentNames, EmptyState, LoadError, pathName, relativeTime, useSessions } from '../_shared/common';
import { boardColumns, groupSessions } from './grouping';
import './board.css';

export function BoardPage({ projectPath }: { projectPath?: string }) {
  const { sessions, loading, error, retry } = useSessions(projectPath);
  const [now, setNow] = useState(Date.now);
  const navigate = useNavigate();
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(timer); }, []);
  const groups = groupSessions(sessions, now);
  return <main className="ft-page ft-board">
    <header className="ft-header"><div><h1>Bảng việc</h1><p>{projectPath ? pathName(projectPath) : 'Tất cả dự án'} · nhóm theo trạng thái</p></div></header>
    {error && <LoadError message={error} retry={retry} />}
    {loading ? <p role="status">Đang tải bảng việc…</p> : <div className="ft-board__columns">
      {boardColumns.map(column => <section className={`ft-board__column ft-board__column--${column.id}`} key={column.id} aria-label={column.title}>
        <h2>{column.title}<span>{groups[column.id].length}</span></h2>
        {column.id === 'done' && <p className="ft-board__period">Trong 7 ngày qua</p>}
        {groups[column.id].map(session => {
          const parent = sessions.find(s => s.id === session.parentSessionId);
          const parentAgent = parent?.agent ?? session.parentSessionId?.split(':')[0];
          const parentName = parentAgent && parentAgent in agentNames ? agentNames[parentAgent as keyof typeof agentNames] : 'phiên trước';
          return <article key={session.id} className="ft-board__card">
            <button className="ft-board__open" onClick={() => navigate(`/sessions/${encodeURIComponent(session.id)}`)}>
              <AgentBadge agent={session.agent} />
              <strong>{session.title || 'Phiên chưa đặt tên'}</strong>
              <span className="ft-board__meta">{pathName(session.projectPath)}</span>
              <time className="ft-board__meta" dateTime={session.updatedAt}>{relativeTime(session.updatedAt, now)}</time>
              {session.status === 'quota' && <span className="ft-board__warning">Hết hạn mức</span>}
              {session.status === 'error' && <span className="ft-board__warning">Phiên gặp lỗi</span>}
              {session.status === 'approval' && <span className="ft-board__waiting">Cần phê duyệt</span>}
            </button>
            {session.parentSessionId && <Button size="sm" variant="plain" className="ft-board__parent" onClick={() => navigate(`/sessions/${encodeURIComponent(session.parentSessionId!)}`)}>← Từ {parentName}</Button>}
          </article>;
        })}
        {groups[column.id].length === 0 && <EmptyState title="Chưa có phiên" detail={column.id === 'done' ? 'Các phiên hoàn thành trong 7 ngày qua sẽ hiện ở đây.' : 'Các phiên thuộc trạng thái này sẽ hiện ở đây.'} />}
      </section>)}
    </div>}
  </main>;
}
