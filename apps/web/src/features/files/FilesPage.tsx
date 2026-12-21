import { useEffect, useRef, useState } from 'react';
import type { FolderEntry } from '@rac/shared';
import { api } from '../../api/client';
import { EmptyState } from '../_shared/common';
import { FileContent } from './FileContent';
import folderIcon from './assets/folder.svg';
import fileIcon from './assets/file.svg';
import chevronIcon from './assets/chevron.svg';
import './files.css';

function TreeLevel({ projectId, path = '', depth = 0, selected, onSelect }: { projectId: string; path?: string; depth?: number; selected?: string; onSelect: (path: string, size?: number) => void }) {
  const [entries, setEntries] = useState<FolderEntry[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true; setLoading(true); setError(false);
    api.tree(projectId, path).then(data => { if (active) setEntries([...data].sort((a, b) => Number(b.type === 'dir') - Number(a.type === 'dir') || a.name.localeCompare(b.name))); })
      .catch(() => { if (active) setError(true); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [projectId, path, revision]);
  if (loading) return <p className="ft-files__tree-message" role="status">Đang tải thư mục…</p>;
  if (error) return <div className="ft-files__tree-message" role="alert">Không tải được thư mục. <button className="ft-button" onClick={() => setRevision(n => n + 1)}>Thử lại</button></div>;
  if (!entries.length) return <p className="ft-files__tree-message">{depth ? 'Thư mục trống' : 'Dự án chưa có tệp.'}</p>;
  return <ul className="ft-files__tree-list">{entries.map(entry => {
    const relative = path ? `${path}/${entry.name}` : entry.name;
    const directory = entry.type === 'dir' || entry.type === 'drive';
    const open = expanded.has(relative);
    return <li key={relative}>
      <button className={`ft-files__row ${selected === relative ? 'ft-files__row--selected' : ''}`} style={{ paddingLeft: `calc(var(--space-sm) + ${Math.min(depth, 7)} * var(--space-lg))` }} aria-expanded={directory ? open : undefined} aria-current={!directory && selected === relative ? 'true' : undefined}
        onClick={() => directory ? setExpanded(previous => { const next = new Set(previous); if (next.has(relative)) next.delete(relative); else next.add(relative); return next; }) : onSelect(relative, entry.size)}>
        <span className={`ft-files__disclosure ${open ? 'ft-files__disclosure--open' : ''}`}>{directory && <img src={chevronIcon} alt="" />}</span>
        <img src={directory ? folderIcon : fileIcon} alt="" className="ft-files__icon" />
        <span className="ft-files__name">{entry.name}</span>
        {entry.gitStatus && <span className={`ft-files__git ft-files__git--${entry.gitStatus === '?' ? 'unknown' : entry.gitStatus}`} aria-label={{ M: 'Đã sửa', A: 'Đã thêm', D: 'Đã xóa', '?': 'Chưa theo dõi' }[entry.gitStatus]}>{entry.gitStatus}</span>}
      </button>
      {directory && open && <TreeLevel projectId={projectId} path={relative} depth={depth + 1} selected={selected} onSelect={onSelect} />}
    </li>;
  })}</ul>;
}
function ProjectFiles({ projectId }: { projectId: string }) {
  const [selection, setSelection] = useState<{ path: string; size?: number }>();
  const selected = selection?.path;
  const viewerHeading = useRef<HTMLHeadingElement>(null);
  const treeHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (selected) viewerHeading.current?.focus(); }, [selected]);
  const back = () => { setSelection(undefined); requestAnimationFrame(() => treeHeading.current?.focus()); };
  return <main className={`ft-files ${selected ? 'ft-files--viewing' : ''}`}>
    <aside className="ft-files__tree" aria-label="Cây tệp dự án">
      <header className="ft-files__tree-header"><h1 ref={treeHeading} tabIndex={-1}>Tệp dự án</h1><span>Chỉ đọc</span></header>
      <TreeLevel projectId={projectId} selected={selected} onSelect={(path, size) => setSelection({ path, size })} />
    </aside>
    <section className="ft-files__viewer" aria-label="Trình xem tệp">
      {selected ? <>
        <header className="ft-files__viewer-header">
          <button className="ft-button ft-files__back" aria-label="← Danh sách tệp" onClick={back}>‹ Tệp</button>
          <h2 ref={viewerHeading} tabIndex={-1} title={selected}>
            <span className="ft-files__breadcrumb" aria-label="Đường dẫn tệp">
              {selected.includes('/') && <span>{selected.slice(0, selected.lastIndexOf('/')).replaceAll('/', ' › ')} › </span>}
              <strong>{selected.split('/').at(-1)}</strong>
            </span>
          </h2>
          <span className="ft-files__readonly">Chỉ đọc</span>
        </header>
        <FileContent key={selected} project={projectId} path={selected} size={selection?.size} />
      </> : <EmptyState title="Chọn một tệp để xem" detail="Mở thư mục bên trái rồi chọn tệp. Nội dung được hiển thị ở chế độ chỉ đọc." />}
    </section>
  </main>;
}
export function FilesPage({ projectId }: { projectId?: string }) {
  if (!projectId) return <main className="ft-page"><header className="ft-header"><h1>Tệp dự án</h1></header><EmptyState title="Chưa chọn dự án" detail="Chọn một dự án ở thanh điều hướng để duyệt các tệp." /></main>;
  return <ProjectFiles key={projectId} projectId={projectId} />;
}
