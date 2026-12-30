import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Download,
  FileDiff,
  FileUp,
  GitCompareArrows,
  Link2,
  Link2Off,
  Loader2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { OpenDocumentTab } from '../types/pdf';
import {
  compareDocumentPages,
  formatCompareReportMarkdown,
  type PageTextDiffResult,
} from '../engine/pdfUtils';
import { loadPdfDocument } from '../engine/pdfDocumentService';
import { triggerBrowserDownload } from '../services/desktopBridge';

interface CompareDocState {
  id: string;
  fileName: string;
  proxy: PDFDocumentProxy;
  pageCount: number;
  pagesText: Array<{ pageNumber: number; text: string }>;
  ownsProxy: boolean;
}

interface ComparePdfModalProps {
  activeDoc: OpenDocumentTab | null;
  openTabs: OpenDocumentTab[];
  getTabProxy: (tabId: string) => PDFDocumentProxy | null;
  getTabPagesText: (tabId: string) => Array<{ pageNumber: number; text: string }>;
  onClose: () => void;
}

const ZOOM_LEVELS = [0.5, 0.75, 1.0, 1.25, 1.5];

const ComparePageCanvas: React.FC<{
  proxy: PDFDocumentProxy;
  pageNumber: number;
  zoom: number;
  status?: PageTextDiffResult['status'];
}> = ({ proxy, pageNumber, zoom, status }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(pageNumber <= 3);
  const [size, setSize] = useState({ width: Math.round(520 * zoom), height: Math.round(672 * zoom) });

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || visible) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: '320px 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let renderTask: any = null;
    (async () => {
      try {
        const page = await proxy.getPage(pageNumber);
        if (cancelled) return;
        const vp = page.getViewport({ scale: zoom * 0.9 });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(80, Math.floor(vp.width));
        const h = Math.max(100, Math.floor(vp.height));
        setSize({ width: w, height: h });

        const canvas = canvasRef.current;
        if (!canvas) return;
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);

        renderTask = page.render({ canvas, canvasContext: ctx, viewport: vp });
        await renderTask.promise;
      } catch {
        // Ignore cancelled renders
      }
    })();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // Ignore
      }
    };
  }, [proxy, pageNumber, zoom, visible]);

  const badgeClass =
    status === 'modified'
      ? 'bg-amber-500/20 text-amber-400 border-amber-500/40'
      : status === 'added-only'
      ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
      : status === 'removed-only'
      ? 'bg-rose-500/20 text-rose-400 border-rose-500/40'
      : 'bg-slate-900/75 text-slate-300 border-slate-700/70';

  return (
    <div
      ref={wrapRef}
      data-compare-page={pageNumber}
      className={`relative mx-auto rounded border bg-white shadow-lg ${
        status === 'modified'
          ? 'border-amber-500/70 ring-1 ring-amber-500/35'
          : status === 'added-only'
          ? 'border-emerald-500/70 ring-1 ring-emerald-500/35'
          : status === 'removed-only'
          ? 'border-rose-500/70 ring-1 ring-rose-500/35'
          : 'border-slate-300 dark:border-[#343a47]'
      }`}
      style={{ width: size.width, minHeight: size.height }}
    >
      <canvas ref={canvasRef} className="block rounded" />
      <span
        className={`pointer-events-none absolute top-2 right-2 rounded border px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold backdrop-blur-xs ${badgeClass}`}
      >
        p.{pageNumber}
        {status && status !== 'identical' ? ` · ${status}` : ''}
      </span>
    </div>
  );
};

export const ComparePdfModal: React.FC<ComparePdfModalProps> = ({
  activeDoc,
  openTabs,
  getTabProxy,
  getTabPagesText,
  onClose,
}) => {
  const [leftDoc, setLeftDoc] = useState<CompareDocState | null>(null);
  const [rightDoc, setRightDoc] = useState<CompareDocState | null>(null);
  const [syncScroll, setSyncScroll] = useState(true);
  const [showDiffPanel, setShowDiffPanel] = useState(true);
  const [zoom, setZoom] = useState(0.9);
  const [currentPage, setCurrentPage] = useState(1);
  const [loadingSide, setLoadingSide] = useState<'left' | 'right' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const leftScrollRef = useRef<HTMLDivElement>(null);
  const rightScrollRef = useRef<HTMLDivElement>(null);
  const leftInputRef = useRef<HTMLInputElement>(null);
  const rightInputRef = useRef<HTMLInputElement>(null);
  const syncingFromRef = useRef<'left' | 'right' | null>(null);
  const ownedProxiesRef = useRef<Set<PDFDocumentProxy>>(new Set());

  // Initialize left doc from activeDoc if available, and right doc from a second tab if open
  useEffect(() => {
    if (activeDoc && !activeDoc.error) {
      const proxy = getTabProxy(activeDoc.id);
      if (proxy) {
        setLeftDoc({
          id: activeDoc.id,
          fileName: activeDoc.fileName,
          proxy,
          pageCount: activeDoc.pageCount,
          pagesText: getTabPagesText(activeDoc.id),
          ownsProxy: false,
        });
      }
      const otherTab = openTabs.find((t) => t.id !== activeDoc.id && !t.error);
      if (otherTab) {
        const otherProxy = getTabProxy(otherTab.id);
        if (otherProxy) {
          setRightDoc({
            id: otherTab.id,
            fileName: otherTab.fileName,
            proxy: otherProxy,
            pageCount: otherTab.pageCount,
            pagesText: getTabPagesText(otherTab.id),
            ownsProxy: false,
          });
        }
      }
    }
    return () => {
      for (const p of ownedProxiesRef.current) {
        try {
          p.cleanup?.();
        } catch {
          // Ignore
        }
      }
      ownedProxiesRef.current.clear();
    };
  }, []);

  const diffs = useMemo(() => {
    if (!leftDoc || !rightDoc) return [];
    return compareDocumentPages(leftDoc.pagesText, rightDoc.pagesText);
  }, [leftDoc, rightDoc]);

  const diffByPage = useMemo(() => {
    const m = new Map<number, PageTextDiffResult>();
    for (const d of diffs) m.set(d.pageNumber, d);
    return m;
  }, [diffs]);

  const modifiedCount = useMemo(
    () => diffs.filter((d) => d.status !== 'identical').length,
    [diffs]
  );

  const maxPages = Math.max(leftDoc?.pageCount ?? 0, rightDoc?.pageCount ?? 0, 1);

  const handleLoadLocalFile = async (side: 'left' | 'right', file: File) => {
    setLoadingSide(side);
    setErrorMsg(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const loaded = await loadPdfDocument(bytes);
      ownedProxiesRef.current.add(loaded.proxy);
      const next: CompareDocState = {
        id: `local-${side}-${Date.now()}`,
        fileName: file.name,
        proxy: loaded.proxy,
        pageCount: loaded.pageCount,
        pagesText: loaded.pagesText,
        ownsProxy: true,
      };
      if (side === 'left') setLeftDoc(next);
      else setRightDoc(next);
    } catch (err: any) {
      setErrorMsg(err?.message || `Unable to load ${file.name} for comparison.`);
    } finally {
      setLoadingSide(null);
    }
  };

  const handlePickOpenTab = (side: 'left' | 'right', tabId: string) => {
    const tab = openTabs.find((t) => t.id === tabId && !t.error);
    if (!tab) return;
    const proxy = getTabProxy(tab.id);
    if (!proxy) return;
    const next: CompareDocState = {
      id: tab.id,
      fileName: tab.fileName,
      proxy,
      pageCount: tab.pageCount,
      pagesText: getTabPagesText(tab.id),
      ownsProxy: false,
    };
    if (side === 'left') setLeftDoc(next);
    else setRightDoc(next);
  };

  const handleLoadSampleRight = async (sampleName: 'RJSP_Technical_Manual.pdf' | 'Quarterly_Engineering_Report.pdf') => {
    setLoadingSide('right');
    setErrorMsg(null);
    try {
      const res = await fetch(`./samples/${sampleName}`);
      if (!res.ok) throw new Error(`Could not load ${sampleName}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const loaded = await loadPdfDocument(bytes);
      ownedProxiesRef.current.add(loaded.proxy);
      setRightDoc({
        id: `sample-${sampleName}-${Date.now()}`,
        fileName: sampleName,
        proxy: loaded.proxy,
        pageCount: loaded.pageCount,
        pagesText: loaded.pagesText,
        ownsProxy: true,
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load sample PDF.');
    } finally {
      setLoadingSide(null);
    }
  };

  const handleSyncScroll = useCallback(
    (source: 'left' | 'right') => {
      if (!syncScroll) return;
      if (syncingFromRef.current && syncingFromRef.current !== source) return;
      const srcEl = source === 'left' ? leftScrollRef.current : rightScrollRef.current;
      const dstEl = source === 'left' ? rightScrollRef.current : leftScrollRef.current;
      if (!srcEl || !dstEl) return;

      const srcMax = Math.max(1, srcEl.scrollHeight - srcEl.clientHeight);
      const dstMax = Math.max(1, dstEl.scrollHeight - dstEl.clientHeight);
      const ratio = srcEl.scrollTop / srcMax;

      syncingFromRef.current = source;
      dstEl.scrollTop = Math.round(ratio * dstMax);
      dstEl.scrollLeft = srcEl.scrollLeft;

      // Update approximate active page number
      const approxPage = Math.min(
        maxPages,
        Math.max(1, Math.round(ratio * Math.max(0, maxPages - 1)) + 1)
      );
      setCurrentPage(approxPage);

      requestAnimationFrame(() => {
        if (syncingFromRef.current === source) {
          syncingFromRef.current = null;
        }
      });
    },
    [syncScroll, maxPages]
  );

  const jumpToPage = useCallback(
    (pageNum: number) => {
      const target = Math.min(maxPages, Math.max(1, pageNum));
      setCurrentPage(target);
      [leftScrollRef.current, rightScrollRef.current].forEach((container) => {
        if (!container) return;
        const pageEl = container.querySelector<HTMLElement>(`[data-compare-page="${target}"]`);
        if (pageEl) {
          pageEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    },
    [maxPages]
  );

  const handleSwap = () => {
    setLeftDoc(rightDoc);
    setRightDoc(leftDoc);
  };

  const handleExportReport = () => {
    if (!leftDoc || !rightDoc) return;
    const md = formatCompareReportMarkdown(leftDoc.fileName, rightDoc.fileName, diffs);
    triggerBrowserDownload(
      new Blob([md], { type: 'text/markdown;charset=utf-8' }),
      `compare_${leftDoc.fileName.replace(/\.pdf$/i, '')}_vs_${rightDoc.fileName.replace(/\.pdf$/i, '')}.md`
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#181a1f] text-[#eef0f3]"
      role="dialog"
      aria-modal="true"
      aria-label="Side-by-Side PDF Compare"
      data-testid="compare-pdf-modal"
    >
      {/* Hidden File Inputs */}
      <input
        ref={leftInputRef}
        type="file"
        accept=".pdf,application/pdf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) handleLoadLocalFile('left', f);
        }}
      />
      <input
        ref={rightInputRef}
        type="file"
        accept=".pdf,application/pdf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) handleLoadLocalFile('right', f);
        }}
      />

      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2d323d] bg-[#20232b] px-4 py-2">
        <div className="flex items-center gap-2.5">
          <GitCompareArrows className="h-4.5 w-4.5 text-[var(--accent-color)]" />
          <h2 className="font-display text-sm font-semibold">Side-by-Side PDF Compare</h2>
          {leftDoc && rightDoc && (
            <span
              data-testid="compare-diff-badge"
              className={`rounded border px-2 py-0.5 font-mono-tabular text-[11px] font-medium ${
                modifiedCount > 0
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                  : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
              }`}
            >
              {modifiedCount === 0
                ? 'All pages identical'
                : `${modifiedCount} page${modifiedCount === 1 ? '' : 's'} differ`}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => setSyncScroll((s) => !s)}
            aria-pressed={syncScroll}
            data-testid="compare-sync-scroll-toggle"
            className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 font-medium cursor-pointer ${
              syncScroll
                ? 'border-[var(--accent-color)]/50 bg-[var(--accent-soft)] text-[var(--accent-color)]'
                : 'border-[#343a47] bg-[#191c22] text-[#b4bac4] hover:bg-[#2a2f3a]'
            }`}
          >
            {syncScroll ? <Link2 className="h-3.5 w-3.5" /> : <Link2Off className="h-3.5 w-3.5" />}
            Sync Scroll
          </button>

          <button
            type="button"
            onClick={handleSwap}
            disabled={!leftDoc && !rightDoc}
            title="Swap Left and Right PDFs"
            aria-label="Swap Left and Right PDFs"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-[#343a47] bg-[#191c22] px-2 text-[#d1d5db] hover:bg-[#2a2f3a] disabled:opacity-40 cursor-pointer"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            Swap
          </button>

          <div className="flex items-center gap-0.5 rounded-md border border-[#343a47] bg-[#191c22] px-1">
            <button
              type="button"
              onClick={() => jumpToPage(currentPage - 1)}
              disabled={currentPage <= 1 || !leftDoc || !rightDoc}
              aria-label="Previous Compare Page"
              className="p-1 text-[#d1d5db] hover:text-white disabled:opacity-35 cursor-pointer"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="px-1.5 font-mono-tabular text-[11px] text-[#cbd0d8]">
              {currentPage} / {maxPages}
            </span>
            <button
              type="button"
              onClick={() => jumpToPage(currentPage + 1)}
              disabled={currentPage >= maxPages || !leftDoc || !rightDoc}
              aria-label="Next Compare Page"
              className="p-1 text-[#d1d5db] hover:text-white disabled:opacity-35 cursor-pointer"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-0.5 rounded-md border border-[#343a47] bg-[#191c22] px-1">
            <button
              type="button"
              onClick={() => {
                const idx = ZOOM_LEVELS.findIndex((z) => z >= zoom - 0.01);
                setZoom(ZOOM_LEVELS[Math.max(0, (idx === -1 ? 2 : idx) - 1)]);
              }}
              aria-label="Compare Zoom Out"
              className="p-1 text-[#d1d5db] hover:text-white cursor-pointer"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="w-10 text-center font-mono-tabular text-[11px] text-[#cbd0d8]">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => {
                const idx = ZOOM_LEVELS.findIndex((z) => z > zoom + 0.01);
                setZoom(ZOOM_LEVELS[idx === -1 ? ZOOM_LEVELS.length - 1 : idx]);
              }}
              aria-label="Compare Zoom In"
              className="p-1 text-[#d1d5db] hover:text-white cursor-pointer"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowDiffPanel((s) => !s)}
            aria-pressed={showDiffPanel}
            data-testid="compare-diff-panel-toggle"
            className={`inline-flex h-7 items-center gap-1 rounded-md border px-2.5 font-medium cursor-pointer ${
              showDiffPanel
                ? 'border-[var(--accent-color)]/50 bg-[var(--accent-soft)] text-[var(--accent-color)]'
                : 'border-[#343a47] bg-[#191c22] text-[#b4bac4] hover:bg-[#2a2f3a]'
            }`}
          >
            <FileDiff className="h-3.5 w-3.5" />
            Diff Summary
          </button>

          <button
            type="button"
            disabled={!leftDoc || !rightDoc}
            onClick={handleExportReport}
            data-testid="compare-export-report"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-[#343a47] bg-[#191c22] px-2.5 font-medium text-[#d1d5db] hover:bg-[#2a2f3a] disabled:opacity-40 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-[var(--accent-color)]" />
            Export .md
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Compare PDFs"
            className="ml-1 inline-flex h-7 w-7 items-center justify-center rounded-md text-[#9ca3af] hover:bg-[#2c313c] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Document Selection Bar */}
      <div className="grid grid-cols-1 gap-2 border-b border-[#2d323d] bg-[#1b1e25] px-4 py-2 text-xs md:grid-cols-2">
        <div className="flex items-center gap-2">
          <span className="shrink-0 font-semibold text-[#9ca3af]">Left (Original):</span>
          <select
            value={leftDoc?.id ?? ''}
            onChange={(e) => handlePickOpenTab('left', e.target.value)}
            aria-label="Select left PDF tab"
            className="h-7 min-w-0 flex-1 rounded border border-[#363c4a] bg-[#14161b] px-2 text-xs text-[#eef0f3]"
          >
            <option value="" disabled>
              Select open tab or load file...
            </option>
            {openTabs
              .filter((t) => !t.error)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.fileName} ({t.pageCount}p)
                </option>
              ))}
            {leftDoc?.ownsProxy && (
              <option value={leftDoc.id}>
                {leftDoc.fileName} ({leftDoc.pageCount}p · local)
              </option>
            )}
          </select>
          <button
            type="button"
            onClick={() => leftInputRef.current?.click()}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-[#363c4a] bg-[#242831] px-2.5 text-[11px] font-medium hover:bg-[#2e3440] cursor-pointer"
          >
            <FileUp className="h-3 w-3 text-[var(--accent-color)]" />
            Load PDF
          </button>
        </div>

        <div className="flex items-center gap-2">
          <span className="shrink-0 font-semibold text-[#9ca3af]">Right (Revised):</span>
          <select
            value={rightDoc?.id ?? ''}
            onChange={(e) => handlePickOpenTab('right', e.target.value)}
            aria-label="Select right PDF tab"
            className="h-7 min-w-0 flex-1 rounded border border-[#363c4a] bg-[#14161b] px-2 text-xs text-[#eef0f3]"
          >
            <option value="" disabled>
              Select open tab or load file...
            </option>
            {openTabs
              .filter((t) => !t.error)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.fileName} ({t.pageCount}p)
                </option>
              ))}
            {rightDoc?.ownsProxy && (
              <option value={rightDoc.id}>
                {rightDoc.fileName} ({rightDoc.pageCount}p · local)
              </option>
            )}
          </select>
          <button
            type="button"
            onClick={() => rightInputRef.current?.click()}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-[#363c4a] bg-[#242831] px-2.5 text-[11px] font-medium hover:bg-[#2e3440] cursor-pointer"
          >
            <FileUp className="h-3 w-3 text-[var(--accent-color)]" />
            Load PDF
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="border-b border-red-500/30 bg-red-500/10 px-4 py-1.5 text-xs text-red-400">
          {errorMsg}
        </div>
      )}

      {/* Main Split Panes + Diff Summary Sidebar */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Pane */}
        <div
          ref={leftScrollRef}
          onScroll={() => handleSyncScroll('left')}
          data-testid="compare-left-pane"
          className="flex-1 overflow-auto border-r border-[#2d323d] bg-[#14161a] p-5"
        >
          {loadingSide === 'left' ? (
            <div className="flex h-full items-center justify-center gap-2 text-xs text-[#9ca3af]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-color)]" />
              Loading left PDF...
            </div>
          ) : !leftDoc ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-xs text-[#9ca3af]">
              <GitCompareArrows className="h-8 w-8 opacity-40" />
              <p>Select an open tab or load a local PDF for the left pane.</p>
              <button
                type="button"
                onClick={() => leftInputRef.current?.click()}
                className="rounded-lg bg-[var(--accent-color)] px-4 py-2 font-semibold text-white cursor-pointer"
              >
                Choose Left PDF
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {Array.from({ length: leftDoc.pageCount }, (_, i) => i + 1).map((pageNum) => (
                <ComparePageCanvas
                  key={`L-${leftDoc.id}-${pageNum}`}
                  proxy={leftDoc.proxy}
                  pageNumber={pageNum}
                  zoom={zoom}
                  status={diffByPage.get(pageNum)?.status}
                />
              ))}
            </div>
          )}
        </div>

        {/* Right Pane */}
        <div
          ref={rightScrollRef}
          onScroll={() => handleSyncScroll('right')}
          data-testid="compare-right-pane"
          className="flex-1 overflow-auto bg-[#14161a] p-5"
        >
          {loadingSide === 'right' ? (
            <div className="flex h-full items-center justify-center gap-2 text-xs text-[#9ca3af]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-color)]" />
              Loading right PDF...
            </div>
          ) : !rightDoc ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-xs text-[#9ca3af]">
              <FileDiff className="h-8 w-8 opacity-40" />
              <p>Select a revised PDF to compare side by side with synced scrolling.</p>
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => rightInputRef.current?.click()}
                  className="rounded-lg bg-[var(--accent-color)] px-4 py-2 font-semibold text-white cursor-pointer"
                >
                  Choose Right PDF
                </button>
                <button
                  type="button"
                  data-testid="compare-load-sample-report"
                  onClick={() => handleLoadSampleRight('Quarterly_Engineering_Report.pdf')}
                  className="rounded-lg border border-[#363c4a] bg-[#242831] px-3 py-2 font-medium text-[#e6e8ec] hover:bg-[#2e3440] cursor-pointer"
                >
                  Compare with Sample Report
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {Array.from({ length: rightDoc.pageCount }, (_, i) => i + 1).map((pageNum) => (
                <ComparePageCanvas
                  key={`R-${rightDoc.id}-${pageNum}`}
                  proxy={rightDoc.proxy}
                  pageNumber={pageNum}
                  zoom={zoom}
                  status={diffByPage.get(pageNum)?.status}
                />
              ))}
            </div>
          )}
        </div>

        {/* Diff Summary Sidebar */}
        {showDiffPanel && (
          <aside
            className="flex w-72 shrink-0 flex-col border-l border-[#2d323d] bg-[#1e2128] text-xs"
            data-testid="compare-diff-summary-panel"
          >
            <div className="flex items-center justify-between border-b border-[#2d323d] px-3 py-2.5">
              <span className="font-display text-xs font-semibold">Text Diff Summary</span>
              <span className="font-mono-tabular text-[11px] text-[#8f96a3]">
                {diffs.length} page{diffs.length === 1 ? '' : 's'}
              </span>
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto p-3">
              {!leftDoc || !rightDoc ? (
                <p className="rounded-lg border border-dashed border-[#343a47] p-4 text-center text-[11px] text-[#8f96a3]">
                  Load both PDFs to inspect page-by-page text differences and similarity scores.
                </p>
              ) : diffs.length === 0 ? (
                <p className="text-[11px] text-[#8f96a3]">No selectable text found to compare.</p>
              ) : (
                diffs.map((d) => {
                  const statusColor =
                    d.status === 'modified'
                      ? 'border-amber-500/40 bg-amber-500/10'
                      : d.status === 'added-only'
                      ? 'border-emerald-500/40 bg-emerald-500/10'
                      : d.status === 'removed-only'
                      ? 'border-rose-500/40 bg-rose-500/10'
                      : 'border-[#2d323d] bg-[#242831]';
                  return (
                    <button
                      key={d.pageNumber}
                      type="button"
                      onClick={() => jumpToPage(d.pageNumber)}
                      className={`w-full rounded-lg border p-2.5 text-left transition-colors hover:brightness-110 cursor-pointer ${statusColor}`}
                    >
                      <div className="mb-1 flex items-center justify-between">
                        <span className="font-mono-tabular font-semibold text-white">
                          Page {d.pageNumber}
                        </span>
                        <span className="font-mono-tabular text-[10px] uppercase tracking-wide text-[#cbd0d8]">
                          {d.status === 'identical' ? '100% Match' : d.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#b4bac4]">{d.summary}</p>
                      {d.addedSample.length > 0 && (
                        <p className="mt-1 truncate text-[10px] text-emerald-400">
                          + {d.addedSample.join(', ')}
                        </p>
                      )}
                      {d.removedSample.length > 0 && (
                        <p className="mt-0.5 truncate text-[10px] text-rose-400">
                          − {d.removedSample.join(', ')}
                        </p>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
