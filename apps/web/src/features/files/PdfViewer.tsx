import { memo, useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

const Page = memo(function Page({ pdf, number, width, visible }: {
  pdf: PDFDocumentProxy; number: number; width: number; visible: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ratio, setRatio] = useState(1 / Math.SQRT2);
  const [error, setError] = useState(false);

  useEffect(() => {
    const target = canvas.current;
    if (!visible || !width || !target) return;
    let active = true;
    let page: PDFPageProxy | undefined;
    let render: RenderTask | undefined;
    async function paint(element: HTMLCanvasElement) {
      const loaded = await pdf.getPage(number);
      if (!active) return;
      page = loaded;
      const base = page.getViewport({ scale: 1 });
      setRatio(base.width / base.height);
      // Limit backing memory on high-DPI iPhones, including long scanned pages.
      const scale = Math.min(width * Math.min(devicePixelRatio || 1, 2) / base.width,
        4096 / Math.max(base.width, base.height), Math.sqrt(4_000_000 / (base.width * base.height)));
      const viewport = page.getViewport({ scale });
      element.width = Math.ceil(viewport.width);
      element.height = Math.ceil(viewport.height);
      render = page.render({ canvas: element, viewport });
      await render.promise;
    }
    setError(false);
    paint(target).catch(() => { if (active) setError(true); });
    return () => {
      active = false;
      render?.cancel();
      page?.cleanup();
      target.width = target.height = 0;
    };
  }, [pdf, number, visible, width]);

  return <div data-page={number} className="ft-pdf-page" style={{ aspectRatio: String(ratio) }}>
    {visible && <canvas ref={canvas} aria-label={'Trang ' + number} />}
    {error && <p role="alert">Không đọc được trang {number}.</p>}
    <span>{number} / {pdf.numPages}</span>
  </div>;
});

export function PdfViewer({ blob }: { blob: Blob }) {
  const root = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [width, setWidth] = useState(0);
  const [visible, setVisible] = useState(new Set<number>());
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    let destroy: (() => Promise<void>) | undefined;
    async function load() {
      const [lib, data] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), blob.arrayBuffer()]);
      if (!active) return;
      lib.GlobalWorkerOptions.workerSrc = workerUrl;
      const task = lib.getDocument({ data, disableWorkerRendering: true, isOffscreenCanvasSupported: false });
      destroy = () => task.destroy();
      const loaded = await task.promise;
      if (active) setPdf(loaded);
    }
    load().catch(() => { if (active) setError(true); });
    return () => { active = false; void destroy?.().catch(() => {}); };
  }, [blob]);

  useEffect(() => {
    const container = root.current;
    if (!pdf || !container) return;
    const size = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    size.observe(container);
    const observer = new IntersectionObserver(entries => {
      setVisible(previous => {
        const next = new Set(previous);
        for (const entry of entries) {
          const number = Number((entry.target as HTMLElement).dataset.page);
          if (entry.isIntersecting) next.add(number);
          else next.delete(number);
        }
        return next;
      });
    }, { root: container, rootMargin: '400px 0px' });
    for (const page of Array.from(container.children)) observer.observe(page);
    return () => { size.disconnect(); observer.disconnect(); };
  }, [pdf]);

  if (error) return <p className="ft-files__notice" role="alert">Không mở được PDF. Tệp có thể bị hỏng hoặc cần mật khẩu.</p>;
  if (!pdf) return <p className="ft-files__notice" role="status">Đang mở PDF…</p>;
  return <div ref={root} className="ft-pdf" role="region" aria-label="Tài liệu PDF" tabIndex={0}>
    {Array.from({ length: pdf.numPages }, (_, i) => <Page key={i} pdf={pdf} number={i + 1} width={width} visible={visible.has(i + 1)} />)}
  </div>;
}
