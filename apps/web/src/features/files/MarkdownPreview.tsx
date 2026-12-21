import { memo, type ReactNode } from 'react';

// Source HTML stays text. Only explicit web links are navigable; previewing
// project notes never fetches remote images or resolves local paths as URLs.
function inline(text: string) {
  const tokens = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|\[([^\[\]\n]+)\]\((https?:\/\/[^\s)]+)\)/gi;
  const nodes: ReactNode[] = [];
  let offset = 0;
  for (const match of text.matchAll(tokens)) {
    const [raw, code, bold, italic, label, href] = match;
    nodes.push(text.slice(offset, match.index));
    nodes.push(code ? <code key={match.index}>{code}</code>
      : bold ? <strong key={match.index}>{bold}</strong>
      : italic ? <em key={match.index}>{italic}</em>
      : <a key={match.index} href={href} target="_blank" rel="noopener noreferrer">{label}</a>);
    offset = match.index + raw.length;
  }
  nodes.push(text.slice(offset));
  return nodes;
}

function cells(line: string) {
  return line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim().replaceAll('\\|', '|'));
}

const item = /^\s*([-*+]|\d+[.)])\s+(.+)/;
const fence = /^\s*(`{3,}|~{3,})/;
const heading = /^\s{0,3}(#{1,6})\s+(.+?)\s*$/;
const headings = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const;
const rule = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;

export const MarkdownPreview = memo(function MarkdownPreview({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  function tableAt(i: number) {
    if (!lines[i]?.includes('|') || !lines[i + 1]?.includes('|')) return false;
    const divider = cells(lines[i + 1]);
    return divider.length === cells(lines[i]).length && divider.every(cell => /^:?-+:?$/.test(cell));
  }

  for (let i = 0; i < lines.length;) {
    const key = i;
    const line = lines[i++];
    if (!line.trim()) continue;
    const marker = fence.exec(line)?.[1];
    const title = heading.exec(line);
    const first = item.exec(line);
    if (marker) {
      const start = i;
      while (i < lines.length && !lines[i].trimStart().startsWith(marker)) i++;
      blocks.push(<pre key={key}><code>{lines.slice(start, i).join('\n')}</code></pre>);
      i++;
    } else if (title) {
      const Tag = headings[title[1].length - 1];
      blocks.push(<Tag key={key}>{inline(title[2])}</Tag>);
    } else if (rule.test(line)) {
      blocks.push(<hr key={key} />);
    } else if (tableAt(key)) {
      const headers = cells(line);
      const rows: string[][] = [];
      i++;
      while (i < lines.length && lines[i].includes('|')) rows.push(cells(lines[i++]));
      blocks.push(<div key={key} className="ft-file-table" tabIndex={0}>
        <table><thead><tr>{headers.map((cell, j) => <th key={j}>{inline(cell)}</th>)}</tr></thead>
          <tbody>{rows.map((row, j) => <tr key={j}>{row.map((cell, k) => <td key={k}>{inline(cell)}</td>)}</tr>)}</tbody>
        </table>
      </div>);
    } else if (first) {
      const ordered = /^\d/.test(first[1]);
      const Tag = ordered ? 'ol' : 'ul';
      const items = [first[2]];
      while (i < lines.length) {
        const next = item.exec(lines[i]);
        if (!next || /^\d/.test(next[1]) !== ordered) break;
        items.push(next[2]);
        i++;
      }
      blocks.push(<Tag key={key} start={ordered ? parseInt(first[1], 10) : undefined}>
        {items.map((value, j) => <li key={j}>{inline(value)}</li>)}
      </Tag>);
    } else if (/^\s*>/.test(line)) {
      while (i < lines.length && /^\s*>/.test(lines[i])) i++;
      blocks.push(<blockquote key={key}>{inline(lines.slice(key, i).map(l => l.replace(/^\s*>\s?/, '')).join('\n'))}</blockquote>);
    } else {
      while (i < lines.length && lines[i].trim() && !/^\s*>/.test(lines[i]) && !heading.test(lines[i]) &&
        !item.test(lines[i]) && !fence.test(lines[i]) && !rule.test(lines[i]) && !tableAt(i)) i++;
      blocks.push(<p key={key}>{inline(lines.slice(key, i).join(' '))}</p>);
    }
  }
  return <article className="ft-file-document">{blocks}</article>;
});
