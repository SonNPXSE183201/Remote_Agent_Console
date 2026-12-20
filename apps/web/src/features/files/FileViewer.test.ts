// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { FileViewer } from './FileViewer';
import { diffLineKind, tintLine } from './highlight';
afterEach(cleanup);
describe('file diff coloring', () => {
  it('colors additions and removals without treating file headers as changes', () => {
    const { container } = render(createElement(FileViewer, { diff: true, language: 'ts', content: '--- a/file.ts\n+++ b/file.ts\n@@ -1 +1 @@\n-oldValue\n+newValue\n context' }));
    expect(container.querySelectorAll('.ft-file-code__line--added')).toHaveLength(1);
    expect(container.querySelectorAll('.ft-file-code__line--removed')).toHaveLength(1);
    expect(container.querySelectorAll('.ft-file-code__line--header')).toHaveLength(3);
    expect(screen.getByText('+newValue').closest('.ft-file-code__line')?.className).toContain('--added');
    expect(screen.getByText('-oldValue').closest('.ft-file-code__line')?.className).toContain('--removed');
    expect(diffLineKind(' context')).toBe('context');
  });
  it('escapes markup and shows line numbers for read-only code', () => {
    const { container } = render(createElement(FileViewer, { content: '<script>alert("test")</script>\nnext', language: 'html' }));
    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<script>alert("test")</script>');
    expect([...container.querySelectorAll('.ft-file-code__number')].map(e => e.textContent)).toEqual(['1', '2']);
  });
  it.each(['ts', 'js', 'json', 'py', 'md', 'css', 'html'])('preserves source text while tinting %s', language => {
    const source = language === 'md' ? '# Title' : language === 'py' ? 'return "text" # comment' : 'const value = "text"; // comment';
    const tokens = tintLine(source, language);
    expect(tokens.map(t => t.text).join('')).toBe(source);
    expect(tokens.some(t => t.kind)).toBe(true);
  });
  it('does not classify comment markers inside strings as comments', () => {
    const tokens = tintLine('const url = "https://example.com"; // note', 'ts');
    expect(tokens.filter(t => t.kind === 'comment').map(t => t.text)).toEqual(['// note']);
    expect(tokens.filter(t => t.kind === 'string').map(t => t.text)).toEqual(['"https://example.com"']);
  });
});
