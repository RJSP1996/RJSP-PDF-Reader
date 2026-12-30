import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Download,
  Grid,
  Loader2,
  Printer,
  X,
} from 'lucide-react';
import type { OpenDocumentTab } from '../types/pdf';
import {
  buildBookletPrintPdf,
  buildNUpPrintPdf,
  buildPosterPrintPdf,
} from '../engine/pdfEditorService';
import {
  buildBookletSpreads,
  chunkIntoSheets,
  computePosterTileGrid,
  computeSheetCellRects,
  fitPageInCell,
  getMarginPoints,
  getPaperDimensionsPt,
  resolvePrintPages,
  shouldAutoRotatePage,
  type BookletBinding,
  type BookletSpread,
  type BookletSubset,
  type PosterGridPlan,
  type PosterTileRect,
  type PrintLayoutMode,
  type PrintMarginPreset,
  type PrintNUp,
  type PrintOrientation,
  type PrintPaperSize,
  type PrintRangeMode,
  type PrintScaleMode,
  type PrintSubset,
} from '../engine/printLayoutUtils';

export interface PrintPreviewModalProps {
  doc: OpenDocumentTab;
  proxy: PDFDocumentProxy | null | undefined;
  onClose: () => void;
  onNotice: (msg: string) => void;
}

const MULTIPLE_OPTIONS: PrintNUp[] = [2, 4, 6, 9];

function triggerDownloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

interface PosterTileSheetItem {
  pageNumber: number;
  plan: PosterGridPlan;
  tile: PosterTileRect;
}

export const PrintPreviewModal: React.FC<PrintPreviewModalProps> = ({
  doc,
  proxy,
  onClose,
  onNotice,
}) => {
  const [rangeMode, setRangeMode] = useState<PrintRangeMode>('all');
  const [customRange, setCustomRange] = useState(`1-${doc.pageCount}`);
  const [subset, setSubset] = useState<PrintSubset>('all');
  const [reverse, setReverse] = useState(false);

  // Adobe Acrobat-style Page Sizing & Handling mode
  const [layoutMode, setLayoutMode] = useState<PrintLayoutMode>('size');
  const [nUp, setNUp] = useState<PrintNUp>(4);

  // Booklet options (Adobe Acrobat parity)
  const [bookletSubset, setBookletSubset] = useState<BookletSubset>('both');
  const [bookletBinding, setBookletBinding] = useState<BookletBinding>('left');
  const [bookletSheetFrom, setBookletSheetFrom] = useState(1);
  const [bookletSheetTo, setBookletSheetTo] = useState(999);
  const [autoRotateBooklet, setAutoRotateBooklet] = useState(true);
  const [showFoldLine, setShowFoldLine] = useState(true);

  // Poster tiling options (Adobe Acrobat parity)
  const [posterTileScale, setPosterTileScale] = useState(200);
  const [posterOverlapInches, setPosterOverlapInches] = useState(0.25);
  const [posterCutMarks, setPosterCutMarks] = useState(true);
  const [posterLabels, setPosterLabels] = useState(true);
  const [posterTileOnlyLarge, setPosterTileOnlyLarge] = useState(false);
  const [posterPreviewView, setPosterPreviewView] = useState<'grid' | 'tile'>('grid');

  const [paper, setPaper] = useState<PrintPaperSize>('letter');
  const [orientation, setOrientation] = useState<PrintOrientation>('portrait');
  const [margins, setMargins] = useState<PrintMarginPreset>('small');
  const [scaleMode, setScaleMode] = useState<PrintScaleMode>('fit');
  const [drawBorders, setDrawBorders] = useState(false);
  const [grayscale, setGrayscale] = useState(false);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [renderingPreview, setRenderingPreview] = useState(false);
  const [busyAction, setBusyAction] = useState<'print' | 'pdf' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const previewCanvasRef = useRef<HTMLCanvasElement>(null);

  const effectiveOrientation: PrintOrientation =
    layoutMode === 'booklet' ? 'landscape' : orientation;
  const effectiveNUp: PrintNUp = layoutMode === 'size' ? 1 : nUp;

  const resolved = useMemo(() => {
    try {
      const pages = resolvePrintPages({
        totalPages: doc.pageCount,
        mode: rangeMode,
        currentPage: doc.currentPage,
        customRange,
        subset,
        reverse,
      });

      if (layoutMode === 'booklet') {
        const bookletInfo = buildBookletSpreads({
          pages,
          subset: bookletSubset,
          binding: bookletBinding,
          sheetFrom: bookletSheetFrom,
          sheetTo: bookletSheetTo,
        });
        const maxSheets = Math.max(1, Math.ceil(pages.length / 4));
        return {
          pages,
          sheets: [] as number[][],
          spreads: bookletInfo.spreads,
          posterTiles: [] as PosterTileSheetItem[],
          bookletTotalSheets: maxSheets,
          error: null as string | null,
        };
      }

      if (layoutMode === 'poster') {
        const { width: sheetW, height: sheetH } = getPaperDimensionsPt(paper, orientation);
        const marginPt = getMarginPoints(margins);
        const overlapPt = Math.max(0, posterOverlapInches * 72);
        const posterTiles: PosterTileSheetItem[] = [];

        for (const pNum of pages) {
          const rawDim = doc.pageDimensions[pNum - 1] ?? { width: 612, height: 792 };
          const rot = (doc.pageRotations[pNum] ?? 0) % 360;
          const swapped = rot % 180 !== 0;
          const pw = swapped ? rawDim.height : rawDim.width;
          const ph = swapped ? rawDim.width : rawDim.height;
          const plan = computePosterTileGrid({
            pageWidth: pw,
            pageHeight: ph,
            sheetWidth: sheetW,
            sheetHeight: sheetH,
            marginPt,
            tileScalePercent: posterTileScale,
            overlapPt,
            tileOnlyLargePages: posterTileOnlyLarge,
          });
          for (const tile of plan.tiles) {
            posterTiles.push({ pageNumber: pNum, plan, tile });
          }
        }

        return {
          pages,
          sheets: [] as number[][],
          spreads: [] as BookletSpread[],
          posterTiles,
          bookletTotalSheets: 0,
          error: null as string | null,
        };
      }

      return {
        pages,
        sheets: chunkIntoSheets(pages, effectiveNUp),
        spreads: [] as BookletSpread[],
        posterTiles: [] as PosterTileSheetItem[],
        bookletTotalSheets: 0,
        error: null as string | null,
      };
    } catch (err) {
      return {
        pages: [] as number[],
        sheets: [] as number[][],
        spreads: [] as BookletSpread[],
        posterTiles: [] as PosterTileSheetItem[],
        bookletTotalSheets: 0,
        error: err instanceof Error ? err.message : 'Invalid page range.',
      };
    }
  }, [
    doc.pageCount,
    doc.currentPage,
    doc.pageDimensions,
    doc.pageRotations,
    rangeMode,
    customRange,
    subset,
    reverse,
    layoutMode,
    effectiveNUp,
    bookletSubset,
    bookletBinding,
    bookletSheetFrom,
    bookletSheetTo,
    paper,
    orientation,
    margins,
    posterTileScale,
    posterOverlapInches,
    posterTileOnlyLarge,
  ]);

  useEffect(() => {
    if (layoutMode === 'booklet' && resolved.bookletTotalSheets > 0) {
      if (bookletSheetTo > resolved.bookletTotalSheets || bookletSheetTo === 999) {
        setBookletSheetTo(resolved.bookletTotalSheets);
      }
      if (bookletSheetFrom > resolved.bookletTotalSheets) {
        setBookletSheetFrom(1);
      }
    }
  }, [layoutMode, resolved.bookletTotalSheets]);

  const totalSheets =
    layoutMode === 'booklet'
      ? resolved.spreads.length
      : layoutMode === 'poster'
      ? resolved.posterTiles.length
      : resolved.sheets.length;

  const safeSheetIdx = Math.min(sheetIndex, Math.max(0, totalSheets - 1));
  const activeSheetPages = resolved.sheets[safeSheetIdx] ?? [];
  const activeSpread: BookletSpread | null =
    layoutMode === 'booklet' ? resolved.spreads[safeSheetIdx] ?? null : null;
  const activePosterTile: PosterTileSheetItem | null =
    layoutMode === 'poster' ? resolved.posterTiles[safeSheetIdx] ?? null : null;

  useEffect(() => {
    if (sheetIndex >= totalSheets && totalSheets > 0) {
      setSheetIndex(totalSheets - 1);
    }
  }, [sheetIndex, totalSheets]);

  const renderRegularSheetToCanvas = async (
    target: HTMLCanvasElement,
    sheetPages: number[],
    pxPerPt: number
  ): Promise<void> => {
    const { width: sheetW, height: sheetH } = getPaperDimensionsPt(paper, effectiveOrientation);
    const outW = Math.max(100, Math.round(sheetW * pxPerPt));
    const outH = Math.max(100, Math.round(sheetH * pxPerPt));
    target.width = outW;
    target.height = outH;
    const ctx = target.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
    if (!proxy || sheetPages.length === 0) return;

    const marginPt = getMarginPoints(margins);
    const gapPt = effectiveNUp > 1 ? 12 : 0;
    const cells = computeSheetCellRects({
      sheetWidth: sheetW,
      sheetHeight: sheetH,
      nUp: effectiveNUp,
      orientation: effectiveOrientation,
      marginPt,
      gapPt,
    });

    const scratch = document.createElement('canvas');
    const sCtx = scratch.getContext('2d');
    if (!sCtx) return;

    for (let i = 0; i < sheetPages.length; i++) {
      const pNum = sheetPages[i];
      const cell = cells[i];
      if (!cell) continue;
      const page = await proxy.getPage(pNum);
      const rot = ((doc.pageRotations[pNum] ?? 0) + page.rotate) % 360;
      const baseVp = page.getViewport({ scale: 1, rotation: rot });
      const fitted = fitPageInCell(baseVp.width, baseVp.height, cell.width, cell.height, scaleMode);

      const renderScale = Math.min(3, Math.max(0.4, (fitted.width / baseVp.width) * pxPerPt));
      const vp = page.getViewport({ scale: renderScale, rotation: rot });
      scratch.width = Math.max(1, Math.round(vp.width));
      scratch.height = Math.max(1, Math.round(vp.height));
      sCtx.fillStyle = '#ffffff';
      sCtx.fillRect(0, 0, scratch.width, scratch.height);
      await page.render({ canvasContext: sCtx, viewport: vp, canvas: scratch } as any).promise;

      const dx = (cell.x + fitted.xOffset) * pxPerPt;
      const dy = (cell.y + fitted.yOffset) * pxPerPt;
      const dw = fitted.width * pxPerPt;
      const dh = fitted.height * pxPerPt;

      ctx.save();
      if (grayscale) ctx.filter = 'grayscale(100%)';
      ctx.drawImage(scratch, dx, dy, dw, dh);
      ctx.restore();

      if (drawBorders) {
        ctx.strokeStyle = '#6b7280';
        ctx.lineWidth = Math.max(1, pxPerPt * 0.75);
        ctx.strokeRect(dx, dy, dw, dh);
      }
    }
  };

  const renderBookletSpreadToCanvas = async (
    target: HTMLCanvasElement,
    spread: BookletSpread,
    pxPerPt: number,
    isPreview: boolean
  ): Promise<void> => {
    const { width: sheetW, height: sheetH } = getPaperDimensionsPt(paper, 'landscape');
    const outW = Math.max(100, Math.round(sheetW * pxPerPt));
    const outH = Math.max(100, Math.round(sheetH * pxPerPt));
    target.width = outW;
    target.height = outH;
    const ctx = target.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
    if (!proxy) return;

    const outerMargin = getMarginPoints(margins);
    const halfW = sheetW / 2;
    const innerH = Math.max(10, sheetH - outerMargin * 2);

    const slots: Array<{
      pageNum: number | null;
      cell: { x: number; y: number; width: number; height: number };
      alignToSpine: 'right' | 'left';
    }> = [
      {
        pageNum: spread.leftPage,
        cell: {
          x: outerMargin,
          y: outerMargin,
          width: Math.max(10, halfW - outerMargin),
          height: innerH,
        },
        alignToSpine: 'right',
      },
      {
        pageNum: spread.rightPage,
        cell: {
          x: halfW,
          y: outerMargin,
          width: Math.max(10, halfW - outerMargin),
          height: innerH,
        },
        alignToSpine: 'left',
      },
    ];

    const scratch = document.createElement('canvas');
    const sCtx = scratch.getContext('2d');
    if (!sCtx) return;

    for (const slot of slots) {
      if (slot.pageNum === null) {
        if (isPreview) {
          ctx.save();
          ctx.fillStyle = '#f8fafc';
          const bx = slot.cell.x * pxPerPt;
          const by = slot.cell.y * pxPerPt;
          const bw = slot.cell.width * pxPerPt;
          const bh = slot.cell.height * pxPerPt;
          ctx.fillRect(bx, by, bw, bh);
          ctx.strokeStyle = '#e2e8f0';
          ctx.lineWidth = 1;
          ctx.strokeRect(bx, by, bw, bh);
          ctx.fillStyle = '#94a3b8';
          ctx.font = `${Math.max(10, Math.round(12 * pxPerPt))}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('Blank Page', bx + bw / 2, by + bh / 2);
          ctx.restore();
        }
        continue;
      }

      const page = await proxy.getPage(slot.pageNum);
      const baseRot = ((doc.pageRotations[slot.pageNum] ?? 0) + page.rotate) % 360;
      const baseVp = page.getViewport({ scale: 1, rotation: baseRot });
      const shouldRotate =
        autoRotateBooklet &&
        shouldAutoRotatePage(baseVp.width, baseVp.height, slot.cell.width, slot.cell.height);
      const finalRot = shouldRotate ? (baseRot + 90) % 360 : baseRot;
      const rotVp = page.getViewport({ scale: 1, rotation: finalRot });
      const fitted = fitPageInCell(rotVp.width, rotVp.height, slot.cell.width, slot.cell.height, 'fit');

      const renderScale = Math.min(3, Math.max(0.4, (fitted.width / rotVp.width) * pxPerPt));
      const vp = page.getViewport({ scale: renderScale, rotation: finalRot });
      scratch.width = Math.max(1, Math.round(vp.width));
      scratch.height = Math.max(1, Math.round(vp.height));
      sCtx.fillStyle = '#ffffff';
      sCtx.fillRect(0, 0, scratch.width, scratch.height);
      await page.render({ canvasContext: sCtx, viewport: vp, canvas: scratch } as any).promise;

      const dx =
        slot.alignToSpine === 'right'
          ? (slot.cell.x + (slot.cell.width - fitted.width)) * pxPerPt
          : slot.cell.x * pxPerPt;
      const dy = (slot.cell.y + fitted.yOffset) * pxPerPt;
      const dw = fitted.width * pxPerPt;
      const dh = fitted.height * pxPerPt;

      ctx.save();
      if (grayscale) ctx.filter = 'grayscale(100%)';
      ctx.drawImage(scratch, dx, dy, dw, dh);
      ctx.restore();

      if (drawBorders) {
        ctx.strokeStyle = '#6b7280';
        ctx.lineWidth = Math.max(1, pxPerPt * 0.75);
        ctx.strokeRect(dx, dy, dw, dh);
      }

      if (isPreview) {
        ctx.save();
        ctx.fillStyle = 'rgba(24,24,27,0.72)';
        const label = `p.${slot.pageNum}`;
        ctx.font = `600 ${Math.max(9, Math.round(10 * pxPerPt))}px sans-serif`;
        const tw = ctx.measureText(label).width + 8;
        const lx = slot.alignToSpine === 'right' ? dx + 6 : dx + dw - tw - 6;
        ctx.fillRect(lx, dy + 6, tw, 16);
        ctx.fillStyle = '#f8fafc';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, lx + tw / 2, dy + 14);
        ctx.restore();
      }
    }

    if (showFoldLine || isPreview) {
      ctx.save();
      ctx.strokeStyle = showFoldLine ? '#64748b' : 'rgba(148,163,184,0.5)';
      ctx.lineWidth = Math.max(1, pxPerPt * 0.75);
      ctx.setLineDash([Math.max(4, 5 * pxPerPt), Math.max(3, 4 * pxPerPt)]);
      ctx.beginPath();
      ctx.moveTo(halfW * pxPerPt, 0);
      ctx.lineTo(halfW * pxPerPt, outH);
      ctx.stroke();
      ctx.restore();
    }
  };

  const renderPosterGridOverview = async (
    target: HTMLCanvasElement,
    item: PosterTileSheetItem
  ): Promise<void> => {
    if (!proxy) return;
    const { plan, pageNumber, tile: activeTile } = item;
    const maxW = 540;
    const maxH = 460;
    const pxPerPt = Math.min(maxW / plan.scaledWidth, maxH / plan.scaledHeight);

    const outW = Math.max(140, Math.round(plan.scaledWidth * pxPerPt));
    const outH = Math.max(140, Math.round(plan.scaledHeight * pxPerPt));
    target.width = outW;
    target.height = outH;
    const ctx = target.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);

    const page = await proxy.getPage(pageNumber);
    const rot = ((doc.pageRotations[pageNumber] ?? 0) + page.rotate) % 360;
    const baseVp = page.getViewport({ scale: 1, rotation: rot });
    const renderScale = Math.min(2.5, Math.max(0.4, outW / baseVp.width));
    const vp = page.getViewport({ scale: renderScale, rotation: rot });

    const scratch = document.createElement('canvas');
    scratch.width = Math.max(1, Math.round(vp.width));
    scratch.height = Math.max(1, Math.round(vp.height));
    const sCtx = scratch.getContext('2d');
    if (sCtx) {
      sCtx.fillStyle = '#ffffff';
      sCtx.fillRect(0, 0, scratch.width, scratch.height);
      await page.render({ canvasContext: sCtx, viewport: vp, canvas: scratch } as any).promise;
      ctx.save();
      if (grayscale) ctx.filter = 'grayscale(100%)';
      ctx.drawImage(scratch, 0, 0, outW, outH);
      ctx.restore();
    }

    // Draw tile grid overlay
    for (const t of plan.tiles) {
      const tx = t.srcX * pxPerPt;
      const ty = t.srcY * pxPerPt;
      const tw = t.contentW * pxPerPt;
      const th = t.contentH * pxPerPt;
      const isSelected = t.index === activeTile.index;

      ctx.save();
      if (isSelected) {
        ctx.fillStyle = 'rgba(225,77,59,0.14)';
        ctx.fillRect(tx, ty, tw, th);
        ctx.strokeStyle = '#e14d3b';
        ctx.lineWidth = 2.2;
      } else {
        ctx.strokeStyle = 'rgba(30,41,59,0.72)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([5, 4]);
      }
      ctx.strokeRect(tx + 0.5, ty + 0.5, tw - 1, th - 1);
      ctx.restore();

      // Tile coordinate pill (clamped inside canvas so narrow edge tiles never clip)
      ctx.save();
      const label = `(${t.row},${t.col})`;
      const compact = tw < 44;
      ctx.font = compact ? '600 9px sans-serif' : '600 11px sans-serif';
      const padX = compact ? 5 : 10;
      const lw = ctx.measureText(label).width + padX;
      const lh = compact ? 15 : 18;
      const badgeX = Math.max(2, Math.min(outW - lw - 2, tx + (compact ? 2 : 5)));
      const badgeY = Math.max(2, Math.min(outH - lh - 2, ty + (compact ? 2 : 5)));
      ctx.fillStyle = isSelected ? 'rgba(225,77,59,0.92)' : 'rgba(15,23,42,0.72)';
      ctx.fillRect(badgeX, badgeY, lw, lh);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, badgeX + lw / 2, badgeY + lh / 2 + 0.5);
      ctx.restore();
    }
  };

  const renderPosterSingleTile = async (
    target: HTMLCanvasElement,
    item: PosterTileSheetItem,
    pxPerPt: number
  ): Promise<void> => {
    const { width: sheetW, height: sheetH } = getPaperDimensionsPt(paper, orientation);
    const outW = Math.max(120, Math.round(sheetW * pxPerPt));
    const outH = Math.max(120, Math.round(sheetH * pxPerPt));
    target.width = outW;
    target.height = outH;
    const ctx = target.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
    if (!proxy) return;

    const marginPt = getMarginPoints(margins);
    const { pageNumber, tile } = item;
    const scale = Math.min(5, Math.max(1, posterTileScale / 100));

    const page = await proxy.getPage(pageNumber);
    const rot = ((doc.pageRotations[pageNumber] ?? 0) + page.rotate) % 360;
    const baseVp = page.getViewport({ scale: 1, rotation: rot });
    const fullScaledW = baseVp.width * scale * pxPerPt;
    const fullScaledH = baseVp.height * scale * pxPerPt;

    const renderScale = Math.min(3.5, Math.max(0.5, scale * pxPerPt));
    const vp = page.getViewport({ scale: renderScale, rotation: rot });
    const scratch = document.createElement('canvas');
    scratch.width = Math.max(1, Math.round(vp.width));
    scratch.height = Math.max(1, Math.round(vp.height));
    const sCtx = scratch.getContext('2d');
    if (sCtx) {
      sCtx.fillStyle = '#ffffff';
      sCtx.fillRect(0, 0, scratch.width, scratch.height);
      await page.render({ canvasContext: sCtx, viewport: vp, canvas: scratch } as any).promise;

      ctx.save();
      // Clip to printable area inside margins
      ctx.beginPath();
      ctx.rect(
        marginPt * pxPerPt,
        marginPt * pxPerPt,
        tile.contentW * pxPerPt,
        tile.contentH * pxPerPt
      );
      ctx.clip();
      if (grayscale) ctx.filter = 'grayscale(100%)';
      ctx.drawImage(
        scratch,
        (marginPt - tile.srcX) * pxPerPt,
        (marginPt - tile.srcY) * pxPerPt,
        fullScaledW,
        fullScaledH
      );
      ctx.restore();
    }

    if (posterCutMarks) {
      const m = marginPt * pxPerPt;
      const r = (marginPt + tile.contentW) * pxPerPt;
      const b = (marginPt + tile.contentH) * pxPerPt;
      const len = Math.max(6, 10 * pxPerPt);
      ctx.save();
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = Math.max(1, pxPerPt * 0.7);
      const segs = [
        [m - len, m, m - 2, m],
        [m, m - len, m, m - 2],
        [r + 2, m, r + len, m],
        [r, m - len, r, m - 2],
        [m - len, b, m - 2, b],
        [m, b + 2, m, b + len],
        [r + 2, b, r + len, b],
        [r, b + 2, r, b + len],
      ];
      for (const [x1, y1, x2, y2] of segs) {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (posterLabels) {
      ctx.save();
      ctx.fillStyle = '#475569';
      ctx.font = `${Math.max(8, Math.round(7.5 * pxPerPt))}px sans-serif`;
      const label = `${doc.fileName}  |  Page ${pageNumber}  |  Tile (${tile.row},${tile.col}) of ${tile.rows}×${tile.cols}`;
      const labelX = posterCutMarks
        ? Math.max(12, marginPt * pxPerPt + 10)
        : Math.max(6, marginPt * pxPerPt);
      const labelY = Math.max(10, marginPt * pxPerPt * 0.58);
      ctx.fillText(label, labelX, labelY);
      ctx.restore();
    }
  };

  useEffect(() => {
    let cancelled = false;
    const canvas = previewCanvasRef.current;
    if (!canvas || !proxy) return;

    const { width: sheetW, height: sheetH } = getPaperDimensionsPt(paper, effectiveOrientation);
    const pxPerPt = Math.min(560 / sheetW, 470 / sheetH);

    setRenderingPreview(true);
    (async () => {
      try {
        if (layoutMode === 'booklet' && activeSpread) {
          await renderBookletSpreadToCanvas(canvas, activeSpread, pxPerPt, true);
        } else if (layoutMode === 'poster' && activePosterTile) {
          if (posterPreviewView === 'grid') {
            await renderPosterGridOverview(canvas, activePosterTile);
          } else {
            await renderPosterSingleTile(canvas, activePosterTile, pxPerPt);
          }
        } else {
          await renderRegularSheetToCanvas(canvas, activeSheetPages, pxPerPt);
        }
      } finally {
        if (!cancelled) setRenderingPreview(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    proxy,
    layoutMode,
    safeSheetIdx,
    activeSheetPages.join(','),
    activeSpread?.sheetNumber,
    activeSpread?.side,
    activeSpread?.leftPage,
    activeSpread?.rightPage,
    activePosterTile?.pageNumber,
    activePosterTile?.tile.index,
    posterTileScale,
    posterOverlapInches,
    posterCutMarks,
    posterLabels,
    posterTileOnlyLarge,
    posterPreviewView,
    paper,
    effectiveOrientation,
    effectiveNUp,
    margins,
    scaleMode,
    drawBorders,
    grayscale,
    autoRotateBooklet,
    showFoldLine,
    doc.pageRotations,
  ]);

  const handleSavePrintPdf = async () => {
    if (resolved.error || resolved.pages.length === 0) return;
    setErrorMsg(null);
    setBusyAction('pdf');
    try {
      const stem = doc.fileName.replace(/\.pdf$/i, '');
      let outBytes: Uint8Array;
      let outName: string;

      if (layoutMode === 'booklet') {
        outBytes = await buildBookletPrintPdf(doc.bytes, {
          pageNumbers: resolved.pages,
          subset: bookletSubset,
          binding: bookletBinding,
          sheetFrom: bookletSheetFrom,
          sheetTo: bookletSheetTo,
          paper,
          margins,
          autoRotate: autoRotateBooklet,
          drawBorders,
          showFoldLine,
        });
        outName = `${stem}_booklet_${bookletSubset}_${paper}.pdf`;
      } else if (layoutMode === 'poster') {
        outBytes = await buildPosterPrintPdf(doc.bytes, {
          pageNumbers: resolved.pages,
          paper,
          orientation,
          margins,
          tileScalePercent: posterTileScale,
          overlapInches: posterOverlapInches,
          cutMarks: posterCutMarks,
          labels: posterLabels,
          tileOnlyLargePages: posterTileOnlyLarge,
          fileName: doc.fileName,
        });
        outName = `${stem}_poster_${posterTileScale}pct_${paper}.pdf`;
      } else {
        outBytes = await buildNUpPrintPdf(doc.bytes, {
          pageNumbers: resolved.pages,
          nUp: effectiveNUp,
          paper,
          orientation: effectiveOrientation,
          margins,
          scaleMode,
          drawBorders,
        });
        outName = `${stem}_${effectiveNUp}up_${paper}.pdf`;
      }

      const ab = new ArrayBuffer(outBytes.byteLength);
      new Uint8Array(ab).set(outBytes);
      triggerDownloadBlob(new Blob([ab], { type: 'application/pdf' }), outName);
      onNotice(
        layoutMode === 'booklet'
          ? `Saved saddle-stitch booklet PDF as ${outName}.`
          : layoutMode === 'poster'
          ? `Saved tiled poster PDF (${resolved.posterTiles.length} sheets) as ${outName}.`
          : `Saved print-ready ${effectiveNUp}-up PDF as ${outName}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to build print PDF.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePrintNow = async () => {
    if (!proxy || resolved.error || totalSheets === 0) return;
    setErrorMsg(null);
    setBusyAction('print');
    try {
      const dataUrls: string[] = [];
      const tempCanvas = document.createElement('canvas');

      if (layoutMode === 'booklet') {
        for (const spread of resolved.spreads) {
          await renderBookletSpreadToCanvas(tempCanvas, spread, 2.0, false);
          dataUrls.push(tempCanvas.toDataURL('image/jpeg', 0.92));
        }
      } else if (layoutMode === 'poster') {
        for (const tileItem of resolved.posterTiles) {
          await renderPosterSingleTile(tempCanvas, tileItem, 2.0);
          dataUrls.push(tempCanvas.toDataURL('image/jpeg', 0.92));
        }
      } else {
        for (const sheetPages of resolved.sheets) {
          await renderRegularSheetToCanvas(tempCanvas, sheetPages, 2.0);
          dataUrls.push(tempCanvas.toDataURL('image/jpeg', 0.92));
        }
      }

      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.setAttribute('aria-hidden', 'true');
      document.body.appendChild(iframe);

      const frameDoc = iframe.contentDocument || iframe.contentWindow?.document;
      if (!frameDoc) {
        document.body.removeChild(iframe);
        throw new Error('Could not initialize print frame.');
      }

      const sizeCss =
        paper === 'a4'
          ? `A4 ${effectiveOrientation}`
          : paper === 'legal'
          ? `legal ${effectiveOrientation}`
          : `letter ${effectiveOrientation}`;

      frameDoc.open();
      frameDoc.write(`<!doctype html><html><head><title>${doc.fileName.replace(/[<>]/g, '')}</title><style>
        @page { size: ${sizeCss}; margin: 0; }
        html, body { margin: 0; padding: 0; background: #fff; }
        .sheet { width: 100vw; height: 100vh; display: flex; align-items: center; justify-content: center; page-break-after: always; }
        .sheet:last-child { page-break-after: auto; }
        .sheet img { max-width: 100%; max-height: 100%; object-fit: contain; display: block; }
      </style></head><body>${dataUrls
        .map((url) => `<div class="sheet"><img src="${url}" /></div>`)
        .join('')}</body></html>`);
      frameDoc.close();

      await new Promise((res) => setTimeout(res, 250));
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 2500);
      onNotice(
        layoutMode === 'booklet'
          ? `Sent ${resolved.spreads.length} booklet sheet side(s) (${bookletSubset}) to printer dialog.`
          : layoutMode === 'poster'
          ? `Sent ${resolved.posterTiles.length} tiled poster sheet(s) to printer dialog.`
          : `Sent ${resolved.sheets.length} print sheet(s) to printer dialog.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to launch print preview output.');
    } finally {
      setBusyAction(null);
    }
  };

  const formatSlot = (p: number | null) => (p === null ? 'Blank' : `p.${p}`);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Print Preview"
      data-testid="print-preview-modal"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-[#444444] bg-[#252525] text-[#ededed] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#3a3a3a] bg-[#2b2b2b] px-5 py-3">
          <div className="flex items-center gap-2.5">
            {layoutMode === 'booklet' ? (
              <BookOpen className="h-4 w-4 text-[var(--accent-color)]" />
            ) : layoutMode === 'poster' ? (
              <Grid className="h-4 w-4 text-[var(--accent-color)]" />
            ) : (
              <Printer className="h-4 w-4 text-[var(--accent-color)]" />
            )}
            <div>
              <h2 className="font-display text-sm font-semibold">
                {layoutMode === 'booklet'
                  ? 'Print — Booklet Imposition'
                  : layoutMode === 'poster'
                  ? 'Print — Poster Tiling'
                  : 'Print & N-Up Layout Preview'}
              </h2>
              <p className="text-[11px] text-[#a0a0a0]">
                {layoutMode === 'booklet'
                  ? `${doc.fileName} · ${resolved.pages.length} page${resolved.pages.length === 1 ? '' : 's'} → ${resolved.bookletTotalSheets} folded sheet${resolved.bookletTotalSheets === 1 ? '' : 's'} (${resolved.spreads.length} printed side${resolved.spreads.length === 1 ? '' : 's'})`
                  : layoutMode === 'poster' && activePosterTile
                  ? `${doc.fileName} · ${resolved.pages.length} page${resolved.pages.length === 1 ? '' : 's'} · ${activePosterTile.tile.rows}×${activePosterTile.tile.cols} grid → ${totalSheets} tiled sheet${totalSheets === 1 ? '' : 's'}`
                  : `${doc.fileName} · ${resolved.pages.length} page${resolved.pages.length === 1 ? '' : 's'} → ${totalSheets} sheet${totalSheets === 1 ? '' : 's'}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close print preview"
            className="rounded-md p-1.5 text-[#a8a8a8] hover:bg-[#3a3a3a] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {/* Controls Column */}
          <div className="w-full shrink-0 space-y-4 overflow-y-auto border-b border-[#3a3a3a] bg-[#232323] p-4 lg:w-80 lg:border-r lg:border-b-0">
            {/* Page Sizing & Handling (Acrobat 4 exact modes) */}
            <div className="space-y-2">
              <div className="text-[10.5px] font-semibold tracking-wider text-[#9c9c9c] uppercase">
                Page Sizing &amp; Handling
              </div>
              <div className="grid grid-cols-4 gap-1">
                {(
                  [
                    { id: 'size', label: 'Size' },
                    { id: 'poster', label: 'Poster' },
                    { id: 'multiple', label: 'Multiple' },
                    { id: 'booklet', label: 'Booklet' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => {
                      setLayoutMode(mode.id);
                      setSheetIndex(0);
                      if (mode.id === 'booklet') {
                        setBookletSheetFrom(1);
                        setBookletSheetTo(Math.max(1, Math.ceil(resolved.pages.length / 4)));
                      }
                    }}
                    data-testid={`print-mode-${mode.id}`}
                    className={`h-8 rounded border text-[11px] font-semibold transition-all cursor-pointer ${
                      layoutMode === mode.id
                        ? 'border-[var(--accent-color)] bg-[var(--accent-soft)] text-white'
                        : 'border-[#444] bg-[#2c2c2c] text-[#cccccc] hover:bg-[#353535]'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Multiple Controls */}
            {layoutMode === 'multiple' && (
              <div className="space-y-2 border-t border-[#343434] pt-3">
                <div className="text-[10.5px] font-semibold tracking-wider text-[#9c9c9c] uppercase">
                  Pages Per Sheet (N-Up)
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {MULTIPLE_OPTIONS.map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => {
                        setNUp(val);
                        setSheetIndex(0);
                        if (val === 2 || val === 6) setOrientation('landscape');
                      }}
                      data-testid={`print-nup-${val}`}
                      className={`h-8 rounded border text-xs font-semibold transition-all cursor-pointer ${
                        nUp === val
                          ? 'border-[var(--accent-color)] bg-[var(--accent-soft)] text-white'
                          : 'border-[#444] bg-[#2c2c2c] text-[#cccccc] hover:bg-[#353535]'
                      }`}
                    >
                      {val}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Poster Tiling Controls */}
            {layoutMode === 'poster' && (
              <div className="space-y-2.5 border-t border-[#343434] pt-3" data-testid="poster-options-panel">
                <div className="space-y-1 text-[11px] text-[#cfcfcf]">
                  <div className="flex items-center justify-between">
                    <span>Tile Scale</span>
                    <span className="font-mono text-[11px] text-white">{posterTileScale}%</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={100}
                      max={400}
                      step={10}
                      value={posterTileScale}
                      onChange={(e) => {
                        setPosterTileScale(Number(e.target.value));
                        setSheetIndex(0);
                      }}
                      data-testid="poster-scale-slider"
                      className="flex-1 accent-[var(--accent-color)]"
                    />
                    <input
                      type="number"
                      min={100}
                      max={500}
                      value={posterTileScale}
                      onChange={(e) => {
                        const val = Math.max(100, Math.min(500, Number(e.target.value) || 100));
                        setPosterTileScale(val);
                        setSheetIndex(0);
                      }}
                      data-testid="poster-scale-input"
                      className="h-7 w-14 rounded border border-[#4a4a4a] bg-[#1a1a1a] px-1 text-center font-mono text-xs text-[#efefef]"
                    />
                  </div>
                </div>

                <label className="flex items-center justify-between gap-2 text-[11px] text-[#cfcfcf]">
                  <span>Overlap (inches)</span>
                  <input
                    type="number"
                    min={0}
                    max={1}
                    step={0.05}
                    value={posterOverlapInches}
                    onChange={(e) => {
                      const val = Math.max(0, Math.min(1, Number(e.target.value) || 0));
                      setPosterOverlapInches(val);
                      setSheetIndex(0);
                    }}
                    data-testid="poster-overlap-input"
                    className="h-7 w-16 rounded border border-[#4a4a4a] bg-[#1a1a1a] px-1.5 text-center font-mono text-xs text-[#efefef]"
                  />
                </label>

                <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-[#dcdcdc]">
                  <input
                    type="checkbox"
                    checked={posterCutMarks}
                    onChange={(e) => setPosterCutMarks(e.target.checked)}
                    data-testid="poster-cutmarks-toggle"
                    className="h-3.5 w-3.5 accent-[var(--accent-color)]"
                  />
                  <span>Cut marks (corner trim guides)</span>
                </label>

                <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-[#dcdcdc]">
                  <input
                    type="checkbox"
                    checked={posterLabels}
                    onChange={(e) => setPosterLabels(e.target.checked)}
                    data-testid="poster-labels-toggle"
                    className="h-3.5 w-3.5 accent-[var(--accent-color)]"
                  />
                  <span>Labels (filename &amp; tile coordinates)</span>
                </label>

                <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-[#dcdcdc]">
                  <input
                    type="checkbox"
                    checked={posterTileOnlyLarge}
                    onChange={(e) => {
                      setPosterTileOnlyLarge(e.target.checked);
                      setSheetIndex(0);
                    }}
                    className="h-3.5 w-3.5 accent-[var(--accent-color)]"
                  />
                  <span>Tile only large pages</span>
                </label>
              </div>
            )}

            {/* Booklet Controls */}
            {layoutMode === 'booklet' && (
              <div className="space-y-2.5 border-t border-[#343434] pt-3" data-testid="booklet-options-panel">
                <label className="block space-y-1 text-[11px] text-[#cfcfcf]">
                  <span>Booklet subset</span>
                  <select
                    value={bookletSubset}
                    onChange={(e) => {
                      setBookletSubset(e.target.value as BookletSubset);
                      setSheetIndex(0);
                    }}
                    data-testid="booklet-subset"
                    className="h-8 w-full rounded border border-[#4a4a4a] bg-[#1a1a1a] px-2 text-xs text-[#efefef] focus:border-[var(--accent-color)] focus:outline-none"
                  >
                    <option value="both">Both sides (duplex printer)</option>
                    <option value="front">Front side only</option>
                    <option value="back">Back side only</option>
                  </select>
                </label>

                <div className="flex items-center gap-2 text-[11px] text-[#cfcfcf]">
                  <span className="shrink-0">Sheets from</span>
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, resolved.bookletTotalSheets)}
                    value={bookletSheetFrom}
                    onChange={(e) => {
                      const val = Math.max(
                        1,
                        Math.min(resolved.bookletTotalSheets || 1, Number(e.target.value) || 1)
                      );
                      setBookletSheetFrom(val);
                      setSheetIndex(0);
                    }}
                    data-testid="booklet-sheet-from"
                    className="h-7 w-14 rounded border border-[#4a4a4a] bg-[#1a1a1a] px-1.5 text-center font-mono text-xs text-[#efefef]"
                  />
                  <span>to</span>
                  <input
                    type="number"
                    min={bookletSheetFrom}
                    max={Math.max(1, resolved.bookletTotalSheets)}
                    value={Math.min(bookletSheetTo, Math.max(1, resolved.bookletTotalSheets))}
                    onChange={(e) => {
                      const val = Math.max(
                        bookletSheetFrom,
                        Math.min(resolved.bookletTotalSheets || 1, Number(e.target.value) || 1)
                      );
                      setBookletSheetTo(val);
                      setSheetIndex(0);
                    }}
                    data-testid="booklet-sheet-to"
                    className="h-7 w-14 rounded border border-[#4a4a4a] bg-[#1a1a1a] px-1.5 text-center font-mono text-xs text-[#efefef]"
                  />
                </div>

                <label className="block space-y-1 text-[11px] text-[#cfcfcf]">
                  <span>Binding</span>
                  <select
                    value={bookletBinding}
                    onChange={(e) => {
                      setBookletBinding(e.target.value as BookletBinding);
                      setSheetIndex(0);
                    }}
                    data-testid="booklet-binding"
                    className="h-8 w-full rounded border border-[#4a4a4a] bg-[#1a1a1a] px-2 text-xs text-[#efefef] focus:border-[var(--accent-color)] focus:outline-none"
                  >
                    <option value="left">Left (standard book / LTR)</option>
                    <option value="right">Right (RTL / manga)</option>
                  </select>
                </label>

                <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-[#dcdcdc]">
                  <input
                    type="checkbox"
                    checked={autoRotateBooklet}
                    onChange={(e) => setAutoRotateBooklet(e.target.checked)}
                    data-testid="booklet-autorotate-toggle"
                    className="h-3.5 w-3.5 accent-[var(--accent-color)]"
                  />
                  <span>Auto-rotate pages within each sheet</span>
                </label>

                <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-[#dcdcdc]">
                  <input
                    type="checkbox"
                    checked={showFoldLine}
                    onChange={(e) => setShowFoldLine(e.target.checked)}
                    data-testid="booklet-foldline-toggle"
                    className="h-3.5 w-3.5 accent-[var(--accent-color)]"
                  />
                  <span>Print center fold guide</span>
                </label>

                {bookletSubset === 'front' && (
                  <p className="rounded border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-[10.5px] leading-snug text-sky-200">
                    Print front sides first, then flip the stack over on the short edge and print <strong>Back side only</strong>.
                  </p>
                )}
                {bookletSubset === 'back' && (
                  <p className="rounded border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[10.5px] leading-snug text-amber-200">
                    Feed the printed front-side stack back in (flip on short edge), then fold the stack down the center line.
                  </p>
                )}
              </div>
            )}

            {/* Pages to Print */}
            <div className="space-y-2 border-t border-[#343434] pt-3">
              <div className="text-[10.5px] font-semibold tracking-wider text-[#9c9c9c] uppercase">
                Pages to Print
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(['all', 'current', 'custom'] as PrintRangeMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setRangeMode(m)}
                    data-testid={`print-range-${m}`}
                    className={`h-7 rounded border text-[11px] font-medium capitalize transition-all cursor-pointer ${
                      rangeMode === m
                        ? 'border-[var(--accent-color)] bg-[var(--accent-soft)] text-white'
                        : 'border-[#444] bg-[#2c2c2c] text-[#cccccc] hover:bg-[#353535]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
              {rangeMode === 'custom' && (
                <input
                  type="text"
                  value={customRange}
                  onChange={(e) => setCustomRange(e.target.value)}
                  placeholder={`e.g. 1-3, 5 (max ${doc.pageCount})`}
                  data-testid="print-custom-range"
                  className="h-8 w-full rounded border border-[#4a4a4a] bg-[#1a1a1a] px-2.5 text-xs text-[#efefef] focus:border-[var(--accent-color)] focus:outline-none"
                />
              )}
              <div className="flex items-center gap-2">
                <select
                  value={subset}
                  onChange={(e) => setSubset(e.target.value as PrintSubset)}
                  data-testid="print-subset"
                  className="h-8 flex-1 rounded border border-[#4a4a4a] bg-[#1a1a1a] px-2 text-xs text-[#efefef]"
                >
                  <option value="all">All pages in range</option>
                  <option value="odd">Odd pages only</option>
                  <option value="even">Even pages only</option>
                </select>
                <label className="flex h-8 cursor-pointer items-center gap-1.5 rounded border border-[#4a4a4a] bg-[#1a1a1a] px-2 text-[11px] text-[#dcdcdc]">
                  <input
                    type="checkbox"
                    checked={reverse}
                    onChange={(e) => setReverse(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[var(--accent-color)]"
                  />
                  <span>Reverse</span>
                </label>
              </div>
              {resolved.error && <p className="text-[11px] text-rose-400">{resolved.error}</p>}
            </div>

            {/* Paper & Orientation */}
            <div className="grid grid-cols-2 gap-2 border-t border-[#343434] pt-3">
              <label className="space-y-1 text-[11px] text-[#cfcfcf]">
                <span>Paper Size</span>
                <select
                  value={paper}
                  onChange={(e) => setPaper(e.target.value as PrintPaperSize)}
                  data-testid="print-paper"
                  className="h-8 w-full rounded border border-[#4a4a4a] bg-[#1a1a1a] px-2 text-xs text-[#efefef]"
                >
                  <option value="letter">Letter (8.5×11&quot;)</option>
                  <option value="a4">A4 (210×297 mm)</option>
                  <option value="legal">Legal (8.5×14&quot;)</option>
                </select>
              </label>

              <label className="space-y-1 text-[11px] text-[#cfcfcf]">
                <span>Orientation</span>
                <select
                  value={effectiveOrientation}
                  disabled={layoutMode === 'booklet'}
                  onChange={(e) => setOrientation(e.target.value as PrintOrientation)}
                  data-testid="print-orientation"
                  className="h-8 w-full rounded border border-[#4a4a4a] bg-[#1a1a1a] px-2 text-xs text-[#efefef] disabled:opacity-60"
                >
                  <option value="portrait">Portrait</option>
                  <option value="landscape">Landscape</option>
                </select>
              </label>

              <label className="space-y-1 text-[11px] text-[#cfcfcf]">
                <span>Margins</span>
                <select
                  value={margins}
                  onChange={(e) => setMargins(e.target.value as PrintMarginPreset)}
                  className="h-8 w-full rounded border border-[#4a4a4a] bg-[#1a1a1a] px-2 text-xs text-[#efefef]"
                >
                  <option value="none">None (0 in)</option>
                  <option value="small">Small (0.25 in)</option>
                  <option value="standard">Standard (0.5 in)</option>
                </select>
              </label>

              {(layoutMode === 'size' || layoutMode === 'multiple') && (
                <label className="space-y-1 text-[11px] text-[#cfcfcf]">
                  <span>Page Scaling</span>
                  <select
                    value={scaleMode}
                    onChange={(e) => setScaleMode(e.target.value as PrintScaleMode)}
                    className="h-8 w-full rounded border border-[#4a4a4a] bg-[#1a1a1a] px-2 text-xs text-[#efefef]"
                  >
                    <option value="fit">Fit to cell</option>
                    <option value="actual">Actual size (max fit)</option>
                  </select>
                </label>
              )}
            </div>

            {/* Toggles */}
            <div className="space-y-2 border-t border-[#343434] pt-3">
              {layoutMode !== 'poster' && (
                <label className="flex cursor-pointer items-center gap-2 text-xs text-[#dcdcdc]">
                  <input
                    type="checkbox"
                    checked={drawBorders}
                    onChange={(e) => setDrawBorders(e.target.checked)}
                    data-testid="print-borders-toggle"
                    className="h-3.5 w-3.5 accent-[var(--accent-color)]"
                  />
                  <span>Print page border</span>
                </label>
              )}
              <label className="flex cursor-pointer items-center gap-2 text-xs text-[#dcdcdc]">
                <input
                  type="checkbox"
                  checked={grayscale}
                  onChange={(e) => setGrayscale(e.target.checked)}
                  data-testid="print-grayscale-toggle"
                  className="h-3.5 w-3.5 accent-[var(--accent-color)]"
                />
                <span>Print in grayscale (black &amp; white)</span>
              </label>
            </div>

            {errorMsg && (
              <div className="rounded border border-rose-500/40 bg-rose-500/15 px-2.5 py-2 text-[11px] text-rose-200">
                {errorMsg}
              </div>
            )}
          </div>

          {/* Live Sheet Preview Pane */}
          <div className="flex min-h-[340px] flex-1 flex-col items-center justify-between bg-[#1b1b1b] p-5">
            {layoutMode === 'booklet' && activeSpread && (
              <div
                className="mb-3 flex items-center gap-2 rounded-md border border-[#3d3d3d] bg-[#262626] px-3 py-1 text-[11px] text-[#e4e4e4]"
                data-testid="booklet-spread-badge"
              >
                <span className="font-semibold text-[var(--accent-color)]">
                  Sheet {activeSpread.sheetNumber} of {activeSpread.totalSheets}
                </span>
                <span className="text-[#6b6b6b]">·</span>
                <span className="capitalize">
                  {activeSpread.side === 'front' ? 'Front Side (Outside)' : 'Back Side (Inside)'}
                </span>
                <span className="text-[#6b6b6b]">·</span>
                <span className="font-mono text-[#cbd5e1]">
                  {formatSlot(activeSpread.leftPage)} | {formatSlot(activeSpread.rightPage)}
                </span>
              </div>
            )}

            {layoutMode === 'poster' && activePosterTile && (
              <div className="mb-3 flex flex-wrap items-center justify-center gap-2">
                <div className="flex items-center gap-1.5 rounded-md border border-[#3d3d3d] bg-[#262626] px-2.5 py-1 text-[11px] text-[#e4e4e4]">
                  <span className="font-semibold text-[var(--accent-color)]">
                    Page {activePosterTile.pageNumber}
                  </span>
                  <span className="text-[#6b6b6b]">·</span>
                  <span className="font-mono">
                    Tile ({activePosterTile.tile.row},{activePosterTile.tile.col}) of {activePosterTile.tile.rows}×{activePosterTile.tile.cols}
                  </span>
                </div>
                <div className="flex items-center gap-0.5 rounded-md border border-[#3d3d3d] bg-[#262626] p-0.5 text-[10.5px]">
                  <button
                    type="button"
                    onClick={() => setPosterPreviewView('grid')}
                    data-testid="poster-view-grid"
                    className={`rounded px-2 py-0.5 font-medium cursor-pointer ${
                      posterPreviewView === 'grid'
                        ? 'bg-[var(--accent-color)] text-white'
                        : 'text-[#bcbcbc] hover:text-white'
                    }`}
                  >
                    Grid Overview
                  </button>
                  <button
                    type="button"
                    onClick={() => setPosterPreviewView('tile')}
                    data-testid="poster-view-tile"
                    className={`rounded px-2 py-0.5 font-medium cursor-pointer ${
                      posterPreviewView === 'tile'
                        ? 'bg-[var(--accent-color)] text-white'
                        : 'text-[#bcbcbc] hover:text-white'
                    }`}
                  >
                    Single Tile
                  </button>
                </div>
              </div>
            )}

            <div className="relative flex flex-1 items-center justify-center">
              {totalSheets > 0 ? (
                <canvas
                  ref={previewCanvasRef}
                  data-testid="print-preview-canvas"
                  className="max-h-[54vh] max-w-full rounded-sm bg-white shadow-[0_14px_38px_rgba(0,0,0,0.65)]"
                />
              ) : (
                <div className="rounded-lg border border-[#3c3c3c] bg-[#262626] px-6 py-8 text-xs text-[#a0a0a0]">
                  No pages match the selected filter.
                </div>
              )}
              {renderingPreview && (
                <div className="pointer-events-none absolute top-2 right-2 flex items-center gap-1.5 rounded bg-black/65 px-2 py-1 text-[10px] text-white">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  <span>Rendering...</span>
                </div>
              )}
            </div>

            {/* Sheet Pager */}
            <div className="mt-4 flex items-center gap-3 rounded-full border border-[#3d3d3d] bg-[#262626] px-3 py-1 text-xs">
              <button
                type="button"
                disabled={safeSheetIdx <= 0}
                onClick={() => setSheetIndex((i) => Math.max(0, i - 1))}
                aria-label="Previous print sheet"
                data-testid="print-prev-sheet"
                className="rounded p-1 text-[#d4d4d4] hover:bg-[#383838] disabled:opacity-35 cursor-pointer"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span
                className="min-w-[140px] text-center font-mono text-[11px]"
                data-testid="print-sheet-indicator"
              >
                {layoutMode === 'booklet' && activeSpread
                  ? `Side ${safeSheetIdx + 1} / ${totalSheets} (${activeSpread.side})`
                  : layoutMode === 'poster' && activePosterTile
                  ? `Tile ${safeSheetIdx + 1} / ${totalSheets} (${activePosterTile.tile.row},${activePosterTile.tile.col})`
                  : `Sheet ${totalSheets > 0 ? safeSheetIdx + 1 : 0} / ${totalSheets}`}
              </span>
              <button
                type="button"
                disabled={safeSheetIdx >= totalSheets - 1}
                onClick={() => setSheetIndex((i) => Math.min(totalSheets - 1, i + 1))}
                aria-label="Next print sheet"
                data-testid="print-next-sheet"
                className="rounded p-1 text-[#d4d4d4] hover:bg-[#383838] disabled:opacity-35 cursor-pointer"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#3a3a3a] bg-[#2b2b2b] px-5 py-3">
          <div className="text-[11px] text-[#a0a0a0]">
            {layoutMode === 'booklet' && activeSpread
              ? `Binding: ${bookletBinding === 'left' ? 'Left (LTR)' : 'Right (RTL)'} · Spread: ${formatSlot(activeSpread.leftPage)} | ${formatSlot(activeSpread.rightPage)}`
              : layoutMode === 'poster' && activePosterTile
              ? `Scale: ${posterTileScale}% · Overlap: ${posterOverlapInches}" · ${activePosterTile.tile.rows}×${activePosterTile.tile.cols} sheets per page`
              : activeSheetPages.length > 0
              ? `Sheet ${safeSheetIdx + 1} pages: ${activeSheetPages.join(', ')}`
              : 'Adjust page selection to preview output'}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-md border border-[#4a4a4a] bg-[#333] px-3.5 text-xs font-medium text-[#e5e5e5] hover:bg-[#3e3e3e] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busyAction !== null || totalSheets === 0}
              onClick={handleSavePrintPdf}
              data-testid="print-save-pdf-btn"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#4a4a4a] bg-[#333] px-3.5 text-xs font-medium text-[#efefef] hover:bg-[#3e3e3e] disabled:opacity-45 cursor-pointer"
            >
              {busyAction === 'pdf' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>
                {layoutMode === 'booklet'
                  ? 'Save Booklet PDF'
                  : layoutMode === 'poster'
                  ? 'Save Poster PDF'
                  : 'Save Print PDF'}
              </span>
            </button>
            <button
              type="button"
              disabled={busyAction !== null || totalSheets === 0}
              onClick={handlePrintNow}
              data-testid="print-confirm-btn"
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--accent-color)] px-4 text-xs font-semibold text-white hover:brightness-110 active:scale-[0.98] disabled:opacity-45 cursor-pointer"
            >
              {busyAction === 'print' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Printer className="h-3.5 w-3.5" />
              )}
              <span>
                {layoutMode === 'booklet'
                  ? 'Print Booklet'
                  : layoutMode === 'poster'
                  ? 'Print Poster'
                  : 'Print'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
