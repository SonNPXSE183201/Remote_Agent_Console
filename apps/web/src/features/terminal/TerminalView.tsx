import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { live } from '../../api/client';
import '@xterm/xterm/css/xterm.css';
import './terminal.css';

const keys = [ ['Esc', '\x1b'], ['Tab', '\t'], ['↑', '\x1b[A'], ['↓', '\x1b[B'], ['←', '\x1b[D'], ['→', '\x1b[C'], ['/', '/'], ['Ctrl+C', '\x03'], ['Enter', '\r'] ];
export function TerminalView({ ptyId, compact = false }: { ptyId: string; compact?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal | null>(null);
  const ctrlRef = useRef(false);
  const endedRef = useRef(false);
  const [ctrl, setCtrl] = useState(false);
  const [ended, setEnded] = useState(false);
  const [failure, setFailure] = useState(false);
  const sendRef = useRef<(data: string) => void>(() => {});
  useEffect(() => {
    if (!host.current) return;
    setEnded(false); setFailure(false); setCtrl(false); ctrlRef.current = false; endedRef.current = false;
    const element = host.current;
    const style = getComputedStyle(element);
    const term = new Terminal({ fontFamily: style.getPropertyValue('--font-mono').trim(), fontSize: 13, lineHeight: 1.5, cursorBlink: true, scrollback: 5000, allowProposedApi: false });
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
    const off = live.on(message => {
      if (message.type === 'output' && message.ptyId === ptyId) term.write(message.data);
      if (message.type === 'pty-exit' && message.ptyId === ptyId) {
        endedRef.current = true; setEnded(true); term.options.disableStdin = true;
      }
    });
    live.subscribe(ptyId);
    let previousCols = 0, previousRows = 0;
    const resize = () => {
      if (disposed || element.clientWidth < 1 || element.clientHeight < 1) return;
      fit.fit();
      if (term.cols === previousCols && term.rows === previousRows) return;
      previousCols = term.cols; previousRows = term.rows;
      live.send({ type: 'resize', ptyId, cols: term.cols, rows: term.rows });
    };
    const observer = new ResizeObserver(resize); observer.observe(element);
    const mutations = new MutationObserver(theme); mutations.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    const scheme = matchMedia('(prefers-color-scheme: dark)'); scheme.addEventListener('change', theme);
    const offState = live.onState(state => { if (state === 'open') { previousCols = 0; resize(); } });
    const frame = requestAnimationFrame(resize);
    window.addEventListener('resize', resize);
    void document.fonts?.ready.then(() => { if (!disposed) resize(); });
    return () => {
      disposed = true; cancelAnimationFrame(frame); observer.disconnect(); mutations.disconnect(); scheme.removeEventListener('change', theme); window.removeEventListener('resize', resize);
      off(); offState(); input.dispose(); live.unsubscribe(ptyId); term.dispose(); terminal.current = null; sendRef.current = () => {};
    };
  }, [ptyId]);
  return <section className={`ft-terminal ${compact ? 'ft-terminal--compact' : ''}`} aria-label="Terminal tương tác">
    <div ref={host} className="ft-terminal__screen" />
    {failure && <p className="ft-terminal__status" role="alert">Không mở được terminal. Hãy tải lại trang.</p>}
    {ended && <p className="ft-terminal__status" role="status">Phiên đã kết thúc</p>}
    <div className="ft-terminal__keys" role="toolbar" aria-label="Phím terminal">
      {keys.slice(0, 2).map(([label, data]) => <button key={label} disabled={ended || failure} onClick={() => { sendRef.current(data); terminal.current?.focus(); }}>{label}</button>)}
      <button disabled={ended || failure} aria-pressed={ctrl} onClick={() => { ctrlRef.current = !ctrlRef.current; setCtrl(ctrlRef.current); terminal.current?.focus(); }}>Ctrl</button>
      {keys.slice(2).map(([label, data]) => <button key={label} disabled={ended || failure} onClick={() => { sendRef.current(data); terminal.current?.focus(); }}>{label}</button>)}
    </div>
  </section>;
}
