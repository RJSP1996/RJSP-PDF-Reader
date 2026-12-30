import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { ChevronLeft, ChevronRight, Contrast, X } from 'lucide-react';
import type { PageFilterMode } from '../types/pdf';

interface PresentationViewProps {
  proxy: PDFDocumentProxy;
  fileName: string;
  currentPage: number;
  pageCount: number;
  pageRotation: number;
  pageFilter: PageFilterMode;
  onChangePage: (page: number) => void;
  onCyclePageFilter: () => void;
  onExit: () => void;
}

export const PresentationView: React.FC<PresentationViewProps> = ({
  proxy,
  fileName,
  currentPage,
  pageCount,
  pageRotation,
  pageFilter,
  onChangePage,
  onCyclePageFilter,
  onExit,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hudVisible, setHudVisible] = useState(true);
  const hideTimerRef = useRef<number | null>(null);

  // Auto-hide bottom controls cleanly during slideshow
  const pokeHud = () => {
    setHudVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => setHudVisible(false), 2600);
  };

  useEffect(() => {
    pokeHud();
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onExit();
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
        e.preventDefault();
        if (currentPage < pageCount) onChangePage(currentPage + 1);
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        if (currentPage > 1) onChangePage(currentPage - 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        onChangePage(1);
      } else if (e.key === 'End') {
        e.preventDefault();
        onChangePage(pageCount);
      }
      pokeHud();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [currentPage, pageCount, onChangePage, onExit]);

  useEffect(() => {
    let cancelled = false;
    let renderTask: any = null;

    const renderSlide = async () => {
      try {
        const page = await proxy.getPage(currentPage);
        if (cancelled) return;
        const effectiveRotation = (page.rotate + pageRotation) % 360;
        const baseVp = page.getViewport({ scale: 1, rotation: effectiveRotation });
        const maxW = window.innerWidth - 48;
        const maxH = window.innerHeight - 48;
        const scale = Math.max(0.25, Math.min(maxW / baseVp.width, maxH / baseVp.height));
        const vp = page.getViewport({ scale, rotation: effectiveRotation });
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;

        canvas.width = Math.max(1, Math.floor(vp.width * dpr));
        canvas.height = Math.max(1, Math.floor(vp.height * dpr));
        canvas.style.width = `${Math.floor(vp.width)}px`;
        canvas.style.height = `${Math.floor(vp.height)}px`;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, vp.width, vp.height);

        renderTask = page.render({ canvas, canvasContext: ctx, viewport: vp });
        await renderTask.promise;
      } catch {
        // Ignore transient cancellation
      }
    };

    renderSlide();
    window.addEventListener('resize', renderSlide);
    return () => {
      cancelled = true;
      window.removeEventListener('resize', renderSlide);
      try {
        renderTask?.cancel();
      } catch {
        // Ignore
      }
    };
  }, [proxy, currentPage, pageRotation]);

  const filterClass =
    pageFilter === 'invert'
      ? 'pdf-filter-invert'
      : pageFilter === 'sepia'
      ? 'pdf-filter-sepia'
      : '';

  return (
    <div
      onMouseMove={pokeHud}
      onClick={(e) => {
        if (e.target === e.currentTarget && currentPage < pageCount) {
          onChangePage(currentPage + 1);
        }
        pokeHud();
      }}
      data-testid="presentation-view"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b0c0f] select-none"
    >
      <canvas
        ref={canvasRef}
        className={`rounded-xs shadow-[0_24px_60px_rgba(0,0,0,0.75)] transition-[filter] duration-200 ${filterClass}`}
      />

      {/* Minimal Auto-Hiding HUD */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`fixed bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/15 bg-[#1b1e25]/92 px-3 py-1.5 text-xs text-slate-100 shadow-2xl backdrop-blur-md transition-opacity duration-200 ${
          hudVisible ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        <span className="hidden max-w-[160px] truncate pr-1 text-[11px] text-slate-400 sm:inline">
          {fileName}
        </span>
        <button
          type="button"
          disabled={currentPage <= 1}
          onClick={() => onChangePage(currentPage - 1)}
          aria-label="Previous Slide"
          className="rounded-full p-1.5 hover:bg-white/10 disabled:opacity-30 cursor-pointer"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="min-w-[60px] text-center font-mono-tabular text-[11px]">
          {currentPage} / {pageCount}
        </span>
        <button
          type="button"
          disabled={currentPage >= pageCount}
          onClick={() => onChangePage(currentPage + 1)}
          aria-label="Next Slide"
          className="rounded-full p-1.5 hover:bg-white/10 disabled:opacity-30 cursor-pointer"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
        <div className="mx-1 h-4 w-px bg-white/15" />
        <button
          type="button"
          onClick={onCyclePageFilter}
          title="Cycle Page Filter (Standard / Night Invert / Sepia)"
          aria-label="Cycle Page Filter"
          className="rounded-full p-1.5 hover:bg-white/10 cursor-pointer"
        >
          <Contrast className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onExit}
          title="Exit Presentation (Esc)"
          aria-label="Exit Presentation"
          className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--accent-color)] cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
          Exit
        </button>
      </div>
    </div>
  );
};
