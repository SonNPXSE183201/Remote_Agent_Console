import { useEffect, useRef, useState } from 'react';
import type { FolderEntry } from '@rac/shared';
import { api } from '../../api/client';
import { EmptyState, LoadError } from '../_shared/common';
import { FileViewer } from './FileViewer';
import folderIcon from './assets/folder.svg';
import fileIcon from './assets/file.svg';
import chevronIcon from './assets/chevron.svg';
import './files.css';

type FileData = Awaited<ReturnType<typeof api.file>>;
function TreeLevel({ projectId, path = '', depth = 0, selected, onSelect }: { projectId: string; path?: string; depth?: number; selected?: string; onSelect: (path: string) => void }) {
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
      <button className={`ft-files__row ${selected === relative ? 'ft-files__row--selected' : ''}`} style={{ paddingLeft: `calc(var(--space-sm) + ${depth} * var(--space-lg))` }} aria-expanded={directory ? open : undefined} aria-current={!directory && selected === relative ? 'true' : undefined}
        onClick={() => directory ? setExpanded(previous => { const next = new Set(previous); if (next.has(relative)) next.delete(relative); else next.add(relative); return next; }) : onSelect(relative)}>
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
  const [selected, setSelected] = useState<string>();
  const [file, setFile] = useState<FileData>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [diff, setDiff] = useState(false);
  const [revision, setRevision] = useState(0);
  const viewerHeading = useRef<HTMLHeadingElement>(null);
  const treeHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!selected) return;
    let active = true; setLoading(true); setError(''); setFile(undefined); setDiff(false);
    api.file(projectId, selected).then(data => { if (active) setFile(data); })
      .catch(() => { if (active) setError('Không đọc được tệp. Tệp có thể đã bị xóa hoặc không được phép truy cập.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [projectId, selected, revision]);
  useEffect(() => { if (selected) viewerHeading.current?.focus(); }, [selected]);
  const back = () => { setSelected(undefined); requestAnimationFrame(() => treeHeading.current?.focus()); };
  return <main className={`ft-files ${selected ? 'ft-files--viewing' : ''}`}>
    <aside className="ft-files__tree" aria-label="Cây tệp dự án">
      <header className="ft-files__tree-header"><h1 ref={treeHeading} tabIndex={-1}>Tệp dự án</h1><span>Chỉ đọc</span></header>
      <TreeLevel projectId={projectId} selected={selected} onSelect={setSelected} />
    </aside>
    <section className="ft-files__viewer" aria-label="Trình xem tệp">
      {selected ? <>
        <header className="ft-files__viewer-header">
          <button className="ft-button ft-files__back" onClick={back}>← Danh sách tệp</button>
          <h2 ref={viewerHeading} tabIndex={-1}><span className="ft-files__breadcrumb" aria-label="Đường dẫn tệp">{selected.split('/').map((part, i, parts) => <span key={i}>{i > 0 && <span className="ft-muted" aria-hidden="true"> › </span>}{i === parts.length - 1 ? <strong>{part}</strong> : part}</span>)}</span></h2>
          <span className="ft-files__readonly">Chỉ đọc</span>
          {file && <button className="ft-button ft-files__diff-toggle" aria-pressed={diff} onClick={() => setDiff(value => !value)}>Thay đổi</button>}
        </header>
        {loading && <p className="ft-files__notice" role="status">Đang đọc tệp…</p>}
        {error && <LoadError message={error} retry={() => setRevision(n => n + 1)} />}
        {file && <>
          {file.truncated && <p className="ft-files__notice" role="status">Tệp lớn, chỉ hiển thị một phần nội dung.</p>}
          {diff ? file.gitDiff ? <FileViewer content={file.gitDiff} language={file.language} diff /> : <EmptyState title="Không có thay đổi" detail="Tệp này chưa có khác biệt được ghi nhận bởi Git." />
            : file.content ? <FileViewer content={file.content} language={file.language} /> : <EmptyState title="Tệp trống" detail="Tệp này chưa có nội dung." />}
        </>}
      </> : <EmptyState title="Chọn một tệp để xem" detail="Mở thư mục bên trái rồi chọn tệp. Nội dung được hiển thị ở chế độ chỉ đọc." />}
    </section>
  </main>;
}
export function FilesPage({ projectId }: { projectId?: string }) {
  if (!projectId) return <main className="ft-page"><header className="ft-header"><h1>Tệp dự án</h1></header><EmptyState title="Chưa chọn dự án" detail="Chọn một dự án ở thanh điều hướng để duyệt các tệp." /></main>;
  return <ProjectFiles key={projectId} projectId={projectId} />;
}
