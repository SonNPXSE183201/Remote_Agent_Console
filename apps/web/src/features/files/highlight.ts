export type Token = { text: string; kind?: 'keyword' | 'string' | 'comment' };
const keywords = /\b(?:import|from|export|default|const|let|var|function|async|await|return|if|else|try|catch|throw|new|class|extends|interface|type|public|private|true|false|null|undefined|def|self|None|True|False|for|while|in|and|or|not|with|as|pass|yield|print)\b/g;
export function tintLine(line: string, language: string): Token[] {
  const lang = language.toLowerCase();
  if (!/^(typescript|javascript|tsx|jsx|ts|js|json|python|py|markdown|md|css|html)$/.test(lang)) return [{ text: line }];
  if (/^(md|markdown)$/.test(lang)) return [{ text: line, kind: /^\s*(#|>|```)/.test(line) ? 'keyword' : undefined }];
  const python = /^(py|python)$/.test(lang);
  const css = lang === 'css';
  const pattern = new RegExp(`("(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|\u0060(?:[^\u0060\\\\]|\\\\.)*\u0060|${python ? '#.*$' : css ? '/\\*.*?(?:\\*/|$)' : lang === 'html' ? '<!--.*?(?:-->|$)' : '//.*$|/\\*.*?(?:\\*/|$)'})`, 'g');
  const output: Token[] = [];
  let position = 0;
  const plain = (text: string) => {
    let previous = 0;
    for (const match of text.matchAll(keywords)) {
      if (match.index! > previous) output.push({ text: text.slice(previous, match.index) });
      output.push({ text: match[0], kind: 'keyword' }); previous = match.index! + match[0].length;
    }
    if (previous < text.length) output.push({ text: text.slice(previous) });
  };
  for (const match of line.matchAll(pattern)) {
    plain(line.slice(position, match.index));
    output.push({ text: match[0], kind: /^(#|\/\/|\/\*|<!--)/.test(match[0]) ? 'comment' : 'string' });
    position = match.index! + match[0].length;
  }
  plain(line.slice(position));
  return output;
}
export function diffLineKind(line: string): 'added' | 'removed' | 'header' | 'context' {
  if (/^(\+\+\+|---|@@|diff |index |new file |deleted file )/.test(line)) return 'header';
  if (line.startsWith('+')) return 'added';
  if (line.startsWith('-')) return 'removed';
  return 'context';
}
