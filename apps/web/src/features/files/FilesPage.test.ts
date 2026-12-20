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
