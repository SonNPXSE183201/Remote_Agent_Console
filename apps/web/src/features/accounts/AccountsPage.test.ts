// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Account } from '@rac/shared';
const mocks = vi.hoisted(() => ({ agents: vi.fn(), accounts: vi.fn(), createAccount: vi.fn(), loginAccount: vi.fn(), updateAccount: vi.fn() }));
vi.mock('../../api/client', () => ({ api: mocks, live: { on: () => () => {} } }));
vi.mock('../../security/Security', () => ({ SecurityPanel: () => null }));
vi.mock('../terminal/TerminalView', () => ({ TerminalView: ({ ptyId }: { ptyId: string }) => createElement('div', null, `Terminal ${ptyId}`) }));
import { AccountsPage } from './AccountsPage';
const account = (id: string, priority = 0): Account => ({ id: `codex:${id}`, agent: 'codex', label: id, profile: id, configDir: '', loggedIn: false, priority, email: 'test-person@example.test', usagePct: 18 });
beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear();
  mocks.agents.mockResolvedValue([{ agent: 'claude', installed: true }, { agent: 'codex', installed: true }, { agent: 'agy', installed: false }]);
  mocks.accounts.mockResolvedValue([account('work')]);
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});
afterEach(cleanup);
describe('account management', () => {
  it('distinguishes missing quota from a measured zero and an exhausted account', async () => {
    mocks.agents.mockResolvedValue(['claude', 'codex', 'agy'].map(agent => ({ agent, installed: true })));
    mocks.accounts.mockResolvedValue([
      { ...account('personal'), agent: 'claude', usagePct: undefined },
      { ...account('agy'), agent: 'agy', usagePct: 0 },
      { ...account('active'), loggedIn: true, usagePct: 0 },
      { ...account('paused'), loggedIn: true, quotaExhausted: true, usagePct: undefined },
    ]);
    render(createElement(AccountsPage));
    expect(await screen.findAllByText('Chưa có dữ liệu hạn mức')).toHaveLength(2);
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('0');
    expect(screen.getByText('Hết hạn mức')).toBeTruthy();
  });
  it('groups agents, masks emails and explains missing CLI installations', async () => {
    render(createElement(AccountsPage));
    await screen.findByRole('heading', { name: 'work' });
    expect(screen.getByText('Chưa cài Agy')).toBeTruthy();
    expect(screen.getByText(/t\*\*\*@example.test/)).toBeTruthy();
    expect(screen.queryByText(/test-person@example.test/)).toBeNull();
    expect(screen.getByText('Chưa đăng nhập')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('18');
  });
  it('creates a named profile and opens its CLI login terminal only after login is clicked', async () => {
    mocks.createAccount.mockResolvedValue(account('personal', 1));
    mocks.loginAccount.mockResolvedValue({ ptyId: 'fake-login', agent: 'codex' });
    render(createElement(AccountsPage)); await screen.findByRole('heading', { name: 'work' });
    fireEvent.click(screen.getByRole('button', { name: '+ Thêm tài khoản' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Agent'), { target: { value: 'codex' } });
    fireEvent.change(within(dialog).getByLabelText('Tên hồ sơ'), { target: { value: 'personal' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Thêm tài khoản' }));
    await screen.findByRole('heading', { name: 'personal' });
    expect(mocks.createAccount).toHaveBeenCalledWith('codex', 'personal'); expect(mocks.loginAccount).not.toHaveBeenCalled();
    const card = screen.getByRole('heading', { name: 'personal' }).closest('article')!;
    fireEvent.click(within(card).getByRole('button', { name: 'Đăng nhập' }));
    await screen.findByText('Terminal fake-login'); expect(mocks.loginAccount).toHaveBeenCalledWith('codex:personal');
    fireEvent.click(screen.getByRole('button', { name: 'Đóng hộp thoại' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('saves the auto-switch preference and reorders tied priorities', async () => {
    mocks.accounts.mockResolvedValue([account('first'), account('second')]);
    mocks.updateAccount.mockResolvedValue(account('second'));
    render(createElement(AccountsPage)); await screen.findByRole('heading', { name: 'first' });
    fireEvent.click(screen.getByRole('switch')); expect(localStorage.getItem('rac.accounts.autoSwitch')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Tăng ưu tiên second' }));
    await waitFor(() => expect(mocks.updateAccount).toHaveBeenCalledWith('codex:first', { priority: 1 }));
  });
});
