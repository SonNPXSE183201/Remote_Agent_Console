import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import { readBlob, readDocx, tooLarge } from '../../api/files';
import { EmptyState, LoadError } from '../_shared/common';
import { FileViewer } from './FileViewer';
import { MarkdownPreview } from './MarkdownPreview';
import { PdfViewer } from './PdfViewer';

type Props = { project: string; path: string; size?: number };
type Content =
  | { kind: 'text'; file: Awaited<ReturnType<typeof api.file>> }
  | { kind: 'image'; src: string }
  | { kind: 'pdf'; blob: Blob }
  | { kind: 'docx'; html: string }
  | { kind: 'binary' };

const images = new Map(Object.entries({
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
}));
const downloadOnly = /\.(?:zip|rar|7z|tar|gz|bz2|xz|exe|dll|doc|pptx?|xlsx?|bin|iso|mp[34]|mov|avi|wav|woff2?|ttf|db|sqlite)$/i;

function Download({ project, path, blob }: Props & { blob?: Blob }) {
  const controller = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => controller.current?.abort(), []);
  async function download() {
    const request = new AbortController();
    controller.current = request;
    setBusy(true);
    setError('');
    try {
      const data = blob ?? await readBlob(project, path, request.signal);
      if (request.signal.aborted) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(data);
      link.download = path.split('/').at(-1)!;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
    } catch (err) {
      if (!request.signal.aborted) setError(err instanceof Error && err.message === tooLarge ? tooLarge : 'Không tải được tệp.');
    } finally { if (!request.signal.aborted) setBusy(false); }
  }
  return <>
    <button className="ft-button" disabled={busy} onClick={download}>{busy ? 'Đang tải…' : 'Tải về'}</button>
    {error && <span role="alert">{error}</span>}
  </>;
}

function TextContent({ file, path, project }: Props & { file: Awaited<ReturnType<typeof api.file>> }) {
  const markdown = /\.(?:md|markdown|mdx)$/i.test(path);
  const [mode, setMode] = useState<'preview' | 'source' | 'diff'>(markdown ? 'preview' : 'source');
  const [wrap, setWrap] = useState(true);
  const diff = mode === 'diff';
  return <>
    <div className="ft-files__tools">
      {markdown && <div className="ft-files__segments" role="group" aria-label="Chế độ xem">
        <button aria-pressed={mode === 'preview'} onClick={() => setMode('preview')}>Xem trước</button>
        <button aria-pressed={mode === 'source'} onClick={() => setMode('source')}>Mã nguồn</button>
      </div>}
      {mode !== 'preview' && <button aria-pressed={wrap} onClick={() => setWrap(!wrap)}>Xuống dòng</button>}
      <button aria-pressed={diff} onClick={() => setMode(diff ? 'source' : 'diff')}>Thay đổi</button>
    </div>
    {file.truncated && !diff && <div className="ft-files__tools">Chỉ hiển thị 512 KB đầu. <Download project={project} path={path} /></div>}
    {diff ? file.gitDiff ? <FileViewer content={file.gitDiff} language={file.language} diff wrap={wrap} />
      : <EmptyState title="Không có thay đổi" detail="Git chưa ghi nhận thay đổi nào cho tệp này." />
      : !file.content ? <EmptyState title="Tệp trống" detail="Tệp này chưa có nội dung." />
      : mode === 'preview' ? <MarkdownPreview text={file.content} />
      : <FileViewer content={file.content} language={file.language} wrap={wrap} />}
  </>;
}

export function FileContent({ project, path, size }: Props) {
  const [content, setContent] = useState<Content>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const name = path.split('/').at(-1)!;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    async function load(): Promise<Content> {
      const ext = /\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? '';
      if (ext === 'docx') return { kind: 'docx', html: await readDocx(project, path, signal) };
      if (ext === 'pdf') return { kind: 'pdf', blob: await readBlob(project, path, signal) };
      const mime = images.get(ext);
      if (mime) {
        const blob = await readBlob(project, path, signal);
        signal.throwIfAborted();
        url = URL.createObjectURL(blob.slice(0, blob.size, mime));
        return { kind: 'image', src: url };
      }
      if (downloadOnly.test(name)) return { kind: 'binary' };
      const file = await api.file(project, path);
      return file.language === 'binary' ? { kind: 'binary' } : { kind: 'text', file };
    }
    setError('');
    setContent(undefined);
    load().then(result => { if (!signal.aborted) setContent(result); })
      .catch(err => { if (!signal.aborted) setError(err?.message === tooLarge ? tooLarge : 'Không mở được tệp. Hãy kiểm tra định dạng và quyền truy cập.'); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [project, path, name, revision]);

  if (error) return <>
    <LoadError message={error} retry={() => setRevision(n => n + 1)} />
    {error !== tooLarge && <div className="ft-files__tools"><Download project={project} path={path} /></div>}
  </>;
  if (!content) return <p className="ft-files__notice" role="status">Đang đọc tệp…</p>;
  if (content.kind === 'text') return <TextContent file={content.file} path={path} project={project} />;
  const sizeLabel = size === undefined ? '' : size < 1024 ? size + ' B' :
    size < 1024 ** 2 ? (size / 1024).toFixed(1) + ' KB' : (size / 1024 ** 2).toFixed(1) + ' MB';
  return <>
    <div className="ft-files__tools">
      <span>{sizeLabel}</span>
      <Download project={project} path={path} blob={content.kind === 'pdf' ? content.blob : undefined} />
    </div>
    {content.kind === 'binary' && <EmptyState title={name} detail="Định dạng này chưa hỗ trợ xem trước." />}
    {content.kind === 'image' && <div className="ft-file-image">
      <img alt={name} src={content.src} onError={() => setError('Không hiển thị được ảnh.')}
        onLoad={() => { if (/\.svg$/i.test(name)) URL.revokeObjectURL(content.src); }} />
    </div>}
    {content.kind === 'pdf' && <PdfViewer blob={content.blob} />}
    {/* Only /api/fs/docx returns this allow-listed Mammoth fragment. */}
    {content.kind === 'docx' && <article className="ft-file-document ft-file-docx" dangerouslySetInnerHTML={{ __html: content.html }} />}
  </>;
}
