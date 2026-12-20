// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerWsMessage } from '@rac/shared';
const fake = vi.hoisted(() => ({ listeners: new Set<(m: ServerWsMessage) => void>(), onData: undefined as ((data: string) => void) | undefined, write: vi.fn(), dispose: vi.fn(), inputDispose: vi.fn(), send: vi.fn(), subscribe: vi.fn(), unsubscribe: vi.fn(), fit: vi.fn() }));
vi.mock('../../api/client', () => ({ live: { on: (listener: (m: ServerWsMessage) => void) => { fake.listeners.add(listener); return () => fake.listeners.delete(listener); }, onState: () => () => {}, subscribe: fake.subscribe, unsubscribe: fake.unsubscribe, send: fake.send } }));
vi.mock('@xterm/xterm', () => ({ Terminal: class {
  options = {}; cols = 80; rows = 24;
  loadAddon() {} open() {} focus() {}
  onData(callback: (data: string) => void) { fake.onData = callback; return { dispose: fake.inputDispose }; }
  write = fake.write; dispose = fake.dispose;
} }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit = fake.fit; } }));
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: class {} }));
import { TerminalView } from './TerminalView';
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const emit = (message: ServerWsMessage) => act(() => { fake.listeners.forEach(listener => listener(message)); });
describe('interactive terminal binding', () => {
  it('subscribes, filters output by PTY, forwards input, and releases listeners on unmount', () => {
    const view = render(createElement(TerminalView, { ptyId: 'pty-a', compact: true }));
    expect(fake.subscribe).toHaveBeenCalledWith('pty-a');
    emit({ type: 'output', ptyId: 'other', data: 'hidden' }); expect(fake.write).not.toHaveBeenCalled();
    emit({ type: 'output', ptyId: 'pty-a', data: 'hello' }); expect(fake.write).toHaveBeenCalledWith('hello');
    act(() => fake.onData?.('ls\r')); expect(fake.send).toHaveBeenCalledWith({ type: 'input', ptyId: 'pty-a', data: 'ls\r' });
    view.unmount(); expect(fake.unsubscribe).toHaveBeenCalledWith('pty-a'); expect(fake.dispose).toHaveBeenCalled(); expect(fake.inputDispose).toHaveBeenCalled(); expect(fake.listeners.size).toBe(0);
  });
  it('uses sticky Ctrl once, sends special keys, and disables input after exit', () => {
    render(createElement(TerminalView, { ptyId: 'pty-a', compact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Ctrl' }));
    expect(screen.getByRole('button', { name: 'Ctrl' }).getAttribute('aria-pressed')).toBe('true');
    act(() => fake.onData?.('c')); expect(fake.send).toHaveBeenLastCalledWith({ type: 'input', ptyId: 'pty-a', data: '\x03' });
    expect(screen.getByRole('button', { name: 'Ctrl' }).getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: '↑' })); expect(fake.send).toHaveBeenLastCalledWith({ type: 'input', ptyId: 'pty-a', data: '\x1b[A' });
    fireEvent.click(screen.getByRole('button', { name: 'Ctrl' }));
    fireEvent.click(screen.getByRole('button', { name: '↑' })); expect(fake.send).toHaveBeenLastCalledWith({ type: 'input', ptyId: 'pty-a', data: '\x1b[1;5A' });
    emit({ type: 'pty-exit', ptyId: 'other', code: 0 }); expect(screen.queryByText('Phiên đã kết thúc')).toBeNull();
    emit({ type: 'pty-exit', ptyId: 'pty-a', code: 0 }); expect(screen.getByRole('status').textContent).toBe('Phiên đã kết thúc');
    fake.send.mockClear(); act(() => fake.onData?.('ignored')); expect(fake.send).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: 'Enter' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('unsubscribes old PTY when the prop changes', () => {
    const view = render(createElement(TerminalView, { ptyId: 'pty-a' }));
    view.rerender(createElement(TerminalView, { ptyId: 'pty-b' }));
    expect(fake.unsubscribe).toHaveBeenCalledWith('pty-a'); expect(fake.subscribe).toHaveBeenLastCalledWith('pty-b');
    emit({ type: 'output', ptyId: 'pty-b', data: 'new' }); expect(fake.write).toHaveBeenLastCalledWith('new');
  });
});

