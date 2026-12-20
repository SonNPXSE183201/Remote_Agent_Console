import { diffLineKind, tintLine } from './highlight';
import './files.css';

export function FileViewer({ content, language, diff = false }: { content: string; language: string; diff?: boolean }) {
  return <div className="ft-file-code" role="region" aria-label={diff ? 'Thay đổi của tệp' : 'Nội dung tệp, chỉ đọc'} tabIndex={0}>
    {content.split(/\r?\n/).map((line, index) => <div key={index} className={`ft-file-code__line ${diff ? `ft-file-code__line--${diffLineKind(line)}` : ''}`}>
      <span className="ft-file-code__number" aria-hidden="true">{index + 1}</span>
      <code>{diff ? line || ' ' : tintLine(line, language).map((token, part) => <span key={part} className={token.kind ? `ft-syntax--${token.kind}` : undefined}>{token.text}</span>)}</code>
    </div>)}
  </div>;
}
