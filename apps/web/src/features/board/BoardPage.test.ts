// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ServerWsMessage, SessionSummary } from '@rac/shared';
const mocks = vi.hoisted(() => ({ sessions: vi.fn(), projects: vi.fn(), listeners: new Set<(message: ServerWsMessage) => void>() }));
vi.mock('../../api/client', () => ({ api: { sessions: mocks.sessions, projects: mocks.projects }, live: { on: (listener: (message: ServerWsMessage) => void) => { mocks.listeners.add(listener); return () => { mocks.listeners.delete(listener); }; } } }));
import { BoardPage } from './BoardPage';
const session = (extra: Partial<SessionSummary> = {}): SessionSummary => ({ id: 'codex:task', agent: 'codex', nativeId: 'task', title: 'Việc đang thực hiện', status: 'running', live: true, updatedAt: new Date().toISOString(), projectPath: 'D:\\Projects\\app', ...extra });
beforeEach(() => { vi.clearAllMocks(); mocks.projects.mockResolvedValue([{ id: 'project-id', path: 'D:\\Projects\\app' }]); });
afterEach(cleanup);
describe('live board', () => {
  it('resolves the project ID and preserves a newer live update during initial fetch', async () => {
    let resolve: (value: SessionSummary[]) => void = () => {};
    mocks.sessions.mockImplementation(() => new Promise<SessionSummary[]>(done => { resolve = done; }));
    render(createElement(MemoryRouter, null, createElement(BoardPage, { projectPath: 'd:/projects/APP/' })));
    await waitFor(() => expect(mocks.sessions).toHaveBeenCalledWith({ project: 'project-id', limit: 1000 }));
    act(() => mocks.listeners.forEach(listener => listener({ type: 'session', session: session({ status: 'approval' }) })));
    await act(async () => resolve([session()]));
    const needsYou = await screen.findByRole('region', { name: 'Cần bạn' });
    expect(within(needsYou).getByText('Việc đang thực hiện')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Đang chạy' })).queryByText('Việc đang thực hiện')).toBeNull();
    act(() => mocks.listeners.forEach(listener => listener({ type: 'session', session: session({ id: 'other', title: 'Khác dự án', projectPath: 'D:\\Other' }) })));
    expect(screen.queryByText('Khác dự án')).toBeNull();
  });
  it('opens a session on card click and cleans up its live subscription', async () => {
    mocks.sessions.mockResolvedValue([session()]);
    const view = render(createElement(MemoryRouter, null, createElement(Routes, null,
      createElement(Route, { path: '/', element: createElement(BoardPage) }),
      createElement(Route, { path: '/sessions/:id', element: createElement('h1', null, 'Đã mở phiên') }))));
    fireEvent.click(await screen.findByRole('button', { name: /Việc đang thực hiện/ }));
    expect(screen.getByRole('heading', { name: 'Đã mở phiên' })).toBeTruthy();
    view.unmount(); expect(mocks.listeners.size).toBe(0);
  });
});
