// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ tree: vi.fn(), file: vi.fn() }));
vi.mock('../../api/client', () => ({ api: mocks, live: {} }));
import { FilesPage } from './FilesPage';
beforeEach(() => { vi.clearAllMocks(); });
afterEach(cleanup);
describe('project file browsing', () => {
  it('previews Markdown safely, switches to wrapped source and keeps line numbers on toggle', async () => {
    mocks.tree.mockResolvedValue([{ name: 'README.MD', type: 'file' }]);
    const content = [
      '# Tài liệu', '## Chi tiết', '> Ghi chú', '- **một**', '- hai', '1. ba',
      '| A | B |', '|:---|---:|', '| a\\|b | `code` |',
      '```ts', '<script>example</script>', '```',
      '[Web](https://example.test/) [Unsafe](javascript:bad) <img onerror="bad()">',
    ].join('\n');
    mocks.file.mockResolvedValue({ content, language: 'markdown', truncated: false });
    const view = render(createElement(FilesPage, { projectId: 'test' }));
    fireEvent.click(await screen.findByRole('button', { name: 'README.MD' }));
    expect(await screen.findByRole('heading', { name: 'Tài liệu', level: 1 })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Chi tiết', level: 2 })).toBeTruthy();
    expect(screen.getByRole('table').parentElement?.className).toBe('ft-file-table');
    expect(screen.getByRole('cell', { name: 'a|b' })).toBeTruthy();
    expect(screen.getByRole('link').getAttribute('href')).toBe('https://example.test/');
    expect(view.container.querySelector('article script, article img')).toBeNull();
    expect(view.container.querySelector('blockquote')?.textContent).toBe('Ghi chú');
    expect(view.container.querySelectorAll('article li')).toHaveLength(3);
    expect(view.container.querySelector('pre code')?.textContent).toBe('<script>example</script>');
    fireEvent.click(screen.getByRole('button', { name: 'Mã nguồn' }));
    expect(view.container.querySelector('.ft-file-code--wrap')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Xuống dòng' }));
    expect(view.container.querySelector('.ft-file-code--wrap')).toBeNull();
    expect(view.container.querySelectorAll('.ft-file-code__number')).toHaveLength(content.split('\n').length);
    fireEvent.click(screen.getByRole('button', { name: 'Xem trước' }));
    expect(screen.getByRole('table')).toBeTruthy();
    expect(mocks.file).toHaveBeenCalledTimes(1);
  });
  it('shows download and size for an otherwise unknown binary instead of an empty text view', async () => {
    mocks.tree.mockResolvedValue([{ name: 'sample.dat', type: 'file', size: 2048 }]);
    mocks.file.mockResolvedValue({ content: '', language: 'binary', truncated: false });
    render(createElement(FilesPage, { projectId: 'test' }));
    fireEvent.click(await screen.findByRole('button', { name: 'sample.dat' }));
    expect(await screen.findByRole('button', { name: 'Tải về' })).toBeTruthy();
    expect(screen.getByText('2.0 KB')).toBeTruthy();
    expect(screen.queryByText('Tệp trống')).toBeNull();
  });
  it('does not request files until a project is selected', () => {
    render(createElement(FilesPage));
    expect(screen.getByText('Chưa chọn dự án')).toBeTruthy(); expect(mocks.tree).not.toHaveBeenCalled();
  });
  it('lazily expands directories, reads the relative path, toggles diff and returns to the tree', async () => {
    mocks.tree.mockImplementation((_project: string, path: string) => Promise.resolve(path ? [{ name: 'auth.ts', path: 'D:\\project\\src\\auth.ts', type: 'file', gitStatus: 'M' }] : [{ name: 'src', path: 'D:\\project\\src', type: 'dir' }]));
    mocks.file.mockResolvedValue({ path: 'src/auth.ts', content: 'const enabled = true;', language: 'ts', truncated: false, gitDiff: '-false\n+true' });
    render(createElement(FilesPage, { projectId: 'project-a' }));
    await screen.findByRole('button', { name: 'src' }); expect(mocks.tree).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'src' }));
    fireEvent.click(await screen.findByRole('button', { name: /auth.ts/ }));
    await screen.findByRole('region', { name: 'Nội dung tệp, chỉ đọc' });
    expect(mocks.file).toHaveBeenCalledWith('project-a', 'src/auth.ts');
    fireEvent.click(screen.getByRole('button', { name: 'Thay đổi' }));
    expect(screen.getByText('+true').closest('.ft-file-code__line')?.className).toContain('--added');
    fireEvent.click(screen.getByRole('button', { name: '← Danh sách tệp' })); expect(screen.getByText('Chọn một tệp để xem')).toBeTruthy();
  });
  it('discards a stale file response after selecting another file', async () => {
    mocks.tree.mockResolvedValue([{ name: 'old.ts', type: 'file' }, { name: 'new.ts', type: 'file' }]);
    let resolveOld: (value: unknown) => void = () => {};
    mocks.file.mockImplementation((_project: string, path: string) => path === 'old.ts' ? new Promise(resolve => { resolveOld = resolve; }) : Promise.resolve({ content: 'new content', language: 'text', truncated: false }));
    render(createElement(FilesPage, { projectId: 'project-a' }));
    fireEvent.click(await screen.findByRole('button', { name: 'old.ts' })); fireEvent.click(screen.getByRole('button', { name: 'new.ts' }));
    await screen.findByText('new content');
    await act(async () => resolveOld({ content: 'old content', language: 'text', truncated: false }));
    expect(screen.queryByText('old content')).toBeNull(); expect(screen.getByText('new content')).toBeTruthy();
  });
  it('resets selected file when the project changes', async () => {
    mocks.tree.mockResolvedValue([{ name: 'file.ts', type: 'file' }]);
    mocks.file.mockResolvedValue({ content: 'first project', language: 'text', truncated: false });
    const view = render(createElement(FilesPage, { projectId: 'project-a' }));
    fireEvent.click(await screen.findByRole('button', { name: 'file.ts' })); await screen.findByText('first project');
    view.rerender(createElement(FilesPage, { projectId: 'project-b' }));
    await waitFor(() => expect(mocks.tree).toHaveBeenCalledWith('project-b', ''));
    expect(screen.queryByText('first project')).toBeNull(); expect(screen.getByText('Chọn một tệp để xem')).toBeTruthy();
  });
});
