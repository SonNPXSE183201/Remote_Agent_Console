import type { Terminal } from '@xterm/xterm';

/** Own vertical drags only. Leave taps, pinch and horizontal panning to the browser. */
export function touchScroll(element: HTMLElement, term: Terminal) {
  let y = 0, x = 0, time = 0, remainder = 0, speed = 0, frame = 0;
  let gesture: 'pending' | 'scroll' | undefined;
  let lineHeight = 1;
  const cancel = () => {
    cancelAnimationFrame(frame);
    gesture = undefined;
    speed = remainder = 0;
  };
  const scroll = (pixels: number) => {
    remainder += pixels;
    const lines = Math.trunc(remainder / lineHeight);
    if (lines) {
      term.scrollLines(lines);
      remainder -= lines * lineHeight;
    }
  };
  const start = (e: TouchEvent) => {
    cancel();
    if (e.touches.length !== 1) return;
    x = e.touches[0].clientX;
    y = e.touches[0].clientY;
    time = e.timeStamp;
    const height = element.querySelector('.xterm-screen')?.getBoundingClientRect().height;
    lineHeight = height ? height / term.rows : 16;
    gesture = 'pending';
  };
  const move = (e: TouchEvent) => {
    if (!gesture || e.touches.length !== 1) return cancel();
    const dy = y - e.touches[0].clientY;
    if (gesture === 'pending') {
      const dx = x - e.touches[0].clientX;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 5) return;
      if (Math.abs(dx) > Math.abs(dy)) return cancel();
      gesture = 'scroll';
    }
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    scroll(dy);
    speed = Math.max(-2, Math.min(2, dy / Math.max(8, e.timeStamp - time)));
    y = e.touches[0].clientY;
    time = e.timeStamp;
  };
  const end = (e: TouchEvent) => {
    if (gesture !== 'scroll' || e.timeStamp - time > 80 || matchMedia('(prefers-reduced-motion: reduce)').matches) return cancel();
    gesture = undefined;
    let previous = performance.now();
    const coast = (now: number) => {
      const dt = Math.min(32, now - previous);
      previous = now;
      speed *= Math.exp(-dt / 140);
      scroll(dt * speed);
      if (Math.abs(speed) > 0.05) frame = requestAnimationFrame(coast);
    };
    frame = requestAnimationFrame(coast);
  };
  element.addEventListener('touchstart', start, { passive:true });
  element.addEventListener('touchmove', move, { passive:false, capture:true });
  element.addEventListener('touchend', end);
  element.addEventListener('touchcancel', cancel);
  return { cancel, dispose() {
    cancel();
    element.removeEventListener('touchstart', start);
    element.removeEventListener('touchmove', move, true);
    element.removeEventListener('touchend', end);
    element.removeEventListener('touchcancel', cancel);
  }};
}
