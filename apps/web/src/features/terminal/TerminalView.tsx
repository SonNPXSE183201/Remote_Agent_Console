import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { api, live } from '../../api/client';
import { Button } from '../../ui';
import { touchScroll } from './touch';
import '@xterm/xterm/css/xterm.css';
import './terminal.css';

const keys = [ ['Esc', '\x1b'], ['Tab', '\t'], ['↑', '\x1b[A'], ['↓', '\x1b[B'], ['←', '\x1b[D'], ['→', '\x1b[C'], ['/', '/'], ['Ctrl+C', '\x03'], ['Enter', '\r'] ];
export function TerminalView({ ptyId, compact = false }: { ptyId: string; compact?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const zoomRef = useRef(1);
  const [zoom, setZoom] = useState(1);
  const resizeRef = useRef<() => void>(() => {});
  const cancelScroll = useRef<() => void>(() => {});
  function changeZoom(amount: number) {
    zoomRef.current = Math.min(3, Math.max(1, zoomRef.current + amount));
    setZoom(zoomRef.current);
    resizeRef.current();
  }
  const terminal = useRef<Terminal | null>(null);
  const ctrlRef = useRef(false);
  const endedRef = useRef(false);
  const [ctrl, setCtrl] = useState(false);
  const [ended, setEnded] = useState(false);
  const [failure, setFailure] = useState(false);
  const sendRef = useRef<(data: string) => void>(() => {});
  useEffect(() => {
    if (!host.current || !viewport.current) return;
    setEnded(false); setFailure(false); setCtrl(false); ctrlRef.current = false; endedRef.current = false;
    const element = host.current;
    const pane = viewport.current;
    const mobile = matchMedia('(max-width: 743px), (pointer: coarse) and (max-width: 1023px)');
    const shell = pane.closest<HTMLElement>('.shell.in-session');
    const visual = window.visualViewport;
    const keyboard = () => {
      if (!shell || !visual) return;
      const open = mobile.matches && visual.scale === 1 && innerHeight - visual.height > 80 && pane.contains(document.activeElement);
      shell.classList.toggle('terminal-keyboard', open);
      if (open) {
        shell.style.setProperty('--terminal-height', visual.height + 'px');
        shell.style.setProperty('--terminal-top', visual.offsetTop + 'px');
      }
    };
    const style = getComputedStyle(element);
    const term = new Terminal({ cols:mobile.matches ? 120 : 80, fontFamily: style.getPropertyValue('--font-mono').trim(), fontSize: 13, lineHeight: 1.5, cursorBlink: true, scrollback: 5000, allowProposedApi: false });
    terminal.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());
    let disposed = false;
    const theme = () => {
      const css = getComputedStyle(element);
      term.options.theme = { background: css.getPropertyValue('--bg-terminal').trim(), foreground: css.getPropertyValue('--label-terminal').trim(), cursor: css.getPropertyValue('--label-terminal').trim(), selectionBackground: css.getPropertyValue('--accent-default').trim() };
    };
    theme();
    try { term.open(element); } catch { setFailure(true); term.dispose(); terminal.current = null; return; }
    const send = (data: string) => {
      if (endedRef.current) return;
      if (ctrlRef.current) {
        if (/^\x1b\[[ABCD]$/.test(data)) data = `\x1b[1;5${data.at(-1)}`;
        else if (data.length === 1) {
          const code = data.toUpperCase().charCodeAt(0);
          if (code >= 64 && code <= 95) data = String.fromCharCode(code - 64);
        }
      }
      ctrlRef.current = false; setCtrl(false);
      live.send({ type: 'input', ptyId, data });
    };
    sendRef.current = send;
    const input = term.onData(send);
    const touch = touchScroll(pane, term);
    cancelScroll.current = touch.cancel;
    let cols = 120, revision = 0;
    const off = live.on(message => {
      if (message.type === 'pty' && message.pty.ptyId === ptyId && mobile.matches) {
        revision++;
        cols = Math.max(100, message.pty.cols);
        resize();
      }
      if (message.type === 'output' && message.ptyId === ptyId) term.write(message.data);
      if (message.type === 'pty-exit' && message.ptyId === ptyId) {
        endedRef.current = true; setEnded(true); term.options.disableStdin = true;
      }
    });
    live.subscribe(ptyId);
    let previousCols = 0, previousRows = 0;
    const resize = () => {
      if (disposed || pane.clientWidth < 1 || pane.clientHeight < 1) return;
      if (mobile.matches) {
        // Scale the local renderer only. The shared PTY remains desktop-sized
        // even while the keyboard opens, the phone rotates or the user zooms.
        previousCols = 0;
        const screen = element.querySelector<HTMLElement>('.xterm-screen');
        if (!screen?.offsetWidth || !screen.offsetHeight) return;
        const width = Math.ceil(screen.offsetWidth / term.cols * cols) + 14;
        const scale = pane.clientWidth / width * zoomRef.current;
        const height = pane.clientHeight / scale;
        const rows = Math.max(2, Math.floor(height / (screen.offsetHeight / term.rows)));
        pane.style.setProperty('--render-width', width + 'px');
        pane.style.setProperty('--render-height', height + 'px');
        pane.style.setProperty('--scale', String(scale));
        if (term.cols !== cols || term.rows !== rows) term.resize(cols, rows);
        return;
      }
      pane.removeAttribute('style');
      fit.fit();
      if (term.cols === previousCols && term.rows === previousRows) return;
      previousCols = term.cols; previousRows = term.rows;
      live.send({ type: 'resize', ptyId, cols: term.cols, rows: term.rows });
    };
    resizeRef.current = resize;
    const sync = () => {
      previousCols = 0;
      resize();
      const current = ++revision;
      if (mobile.matches) void api.ptys().then(list => {
        if (disposed || current !== revision) return;
        cols = Math.max(100, list.find(p => p.ptyId === ptyId)?.cols ?? 120);
        resize();
      }).catch(() => { /* Keep the daemon default until the next PTY update. */ });
    };
    mobile.addEventListener('change', sync);
    visual?.addEventListener('resize', keyboard);
    visual?.addEventListener('scroll', keyboard);
    pane.addEventListener('focusin', keyboard);
    pane.addEventListener('focusout', keyboard);
    const observer = new ResizeObserver(resize); observer.observe(pane);
    const mutations = new MutationObserver(theme); mutations.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    const scheme = matchMedia('(prefers-color-scheme: dark)'); scheme.addEventListener('change', theme);
    const offState = live.onState(state => { if (state === 'open') sync(); });
    sync();
    window.addEventListener('resize', resize);
    void document.fonts?.ready.then(() => { if (!disposed) resize(); });
    return () => {
      disposed = true; touch.dispose(); mobile.removeEventListener('change', sync); observer.disconnect(); mutations.disconnect(); scheme.removeEventListener('change', theme); window.removeEventListener('resize', resize);
      cancelScroll.current = resizeRef.current = () => {};
      visual?.removeEventListener('resize', keyboard);
      visual?.removeEventListener('scroll', keyboard);
      pane.removeEventListener('focusin', keyboard);
      pane.removeEventListener('focusout', keyboard);
      shell?.classList.remove('terminal-keyboard');
      shell?.style.removeProperty('--terminal-height');
      shell?.style.removeProperty('--terminal-top');
      off(); offState(); input.dispose(); live.unsubscribe(ptyId); term.dispose(); terminal.current = null; sendRef.current = () => {};
    };
  }, [ptyId]);
  return <section className={`ft-terminal ${compact ? 'ft-terminal--compact' : ''}`} aria-label="Terminal tương tác">
    <div ref={viewport} className="ft-terminal__viewport">
      <div className="ft-terminal__clip"><div ref={host} className="ft-terminal__screen" /></div>
    </div>
    {failure && <p className="ft-terminal__status" role="alert">Không mở được terminal. Hãy tải lại trang.</p>}
    {ended && <p className="ft-terminal__status" role="status">Phiên đã kết thúc</p>}
    <div className="ft-terminal__tools" role="group" aria-label="Xem terminal">
      <Button size="sm" variant="plain" onClick={()=>{cancelScroll.current();terminal.current?.scrollToTop()}}>↑ Lên đầu</Button>
      <Button size="sm" variant="plain" onClick={()=>{cancelScroll.current();terminal.current?.scrollToBottom()}}>↓ Xuống cuối</Button>
      <Button size="sm" variant="gray" aria-label="Thu nhỏ chữ" disabled={zoom<=1} onClick={()=>changeZoom(-0.5)}>A−</Button>
      <Button size="sm" variant="gray" aria-label="Phóng to chữ" disabled={zoom>=3} onClick={()=>changeZoom(0.5)}>A+</Button>
    </div>
    <div className="ft-terminal__keys" role="toolbar" aria-label="Phím terminal">
      {keys.slice(0, 2).map(([label, data]) => <button key={label} disabled={ended || failure} onClick={() => { sendRef.current(data); terminal.current?.focus(); }}>{label}</button>)}
      <button disabled={ended || failure} aria-pressed={ctrl} onClick={() => { ctrlRef.current = !ctrlRef.current; setCtrl(ctrlRef.current); terminal.current?.focus(); }}>Ctrl</button>
      {keys.slice(2).map(([label, data]) => <button key={label} disabled={ended || failure} onClick={() => { sendRef.current(data); terminal.current?.focus(); }}>{label}</button>)}
    </div>
  </section>;
}
