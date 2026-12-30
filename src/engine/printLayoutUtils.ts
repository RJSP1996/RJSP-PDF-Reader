import { parsePageRange } from './pdfUtils';

export type PrintRangeMode = 'all' | 'current' | 'custom';
export type PrintSubset = 'all' | 'odd' | 'even';
export type PrintNUp = 1 | 2 | 4 | 6 | 9;
export type PrintOrientation = 'portrait' | 'landscape';
export type PrintPaperSize = 'letter' | 'a4' | 'legal';
export type PrintMarginPreset = 'none' | 'small' | 'standard';
export type PrintScaleMode = 'fit' | 'actual';

export type PrintLayoutMode = 'size' | 'multiple' | 'booklet' | 'poster';
export type BookletSubset = 'both' | 'front' | 'back';
export type BookletBinding = 'left' | 'right';

export interface BookletSpread {
  sheetNumber: number; // 1-based physical sheet number
  totalSheets: number;
  side: 'front' | 'back';
  leftPage: number | null; // null = blank imposed page
  rightPage: number | null;
}

export interface PrintSheetCell {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function getPaperDimensionsPt(
  paper: PrintPaperSize,
  orientation: PrintOrientation
): { width: number; height: number } {
  const base =
    paper === 'a4'
      ? { width: 595.28, height: 841.89 }
      : paper === 'legal'
      ? { width: 612, height: 1008 }
      : { width: 612, height: 792 };
  return orientation === 'landscape'
    ? { width: base.height, height: base.width }
    : base;
}

export function getMarginPoints(preset: PrintMarginPreset): number {
  if (preset === 'none') return 0;
  if (preset === 'small') return 18;
  return 36;
}

export function resolvePrintPages(options: {
  totalPages: number;
  mode: PrintRangeMode;
  currentPage: number;
  customRange: string;
  subset: PrintSubset;
  reverse: boolean;
}): number[] {
  const maxPage = Math.max(0, Math.floor(options.totalPages));
  if (maxPage === 0) return [];

  let basePages: number[];
  if (options.mode === 'current') {
    const clamped = Math.max(1, Math.min(maxPage, Math.floor(options.currentPage)));
    basePages = [clamped];
  } else if (options.mode === 'custom') {
    basePages = parsePageRange(options.customRange, maxPage);
  } else {
    basePages = Array.from({ length: maxPage }, (_, i) => i + 1);
  }

  let filtered = basePages;
  if (options.subset === 'odd') {
    filtered = basePages.filter((p) => p % 2 === 1);
  } else if (options.subset === 'even') {
    filtered = basePages.filter((p) => p % 2 === 0);
  }

  if (options.reverse) {
    filtered = [...filtered].reverse();
  }
  return filtered;
}

export function getNUpGrid(
  nUp: PrintNUp,
  orientation: PrintOrientation
): { cols: number; rows: number } {
  switch (nUp) {
    case 1:
      return { cols: 1, rows: 1 };
    case 2:
      return orientation === 'landscape' ? { cols: 2, rows: 1 } : { cols: 1, rows: 2 };
    case 4:
      return { cols: 2, rows: 2 };
    case 6:
      return orientation === 'landscape' ? { cols: 3, rows: 2 } : { cols: 2, rows: 3 };
    case 9:
      return { cols: 3, rows: 3 };
  }
}

export function chunkIntoSheets(pages: number[], nUp: PrintNUp): number[][] {
  if (pages.length === 0) return [];
  const sheets: number[][] = [];
  for (let i = 0; i < pages.length; i += nUp) {
    sheets.push(pages.slice(i, i + nUp));
  }
  return sheets;
}

/**
 * Returns top-down cell rectangles in sheet coordinates (y=0 at top).
 */
export function computeSheetCellRects(options: {
  sheetWidth: number;
  sheetHeight: number;
  nUp: PrintNUp;
  orientation: PrintOrientation;
  marginPt: number;
  gapPt: number;
}): PrintSheetCell[] {
  const { cols, rows } = getNUpGrid(options.nUp, options.orientation);
  const innerW = Math.max(10, options.sheetWidth - options.marginPt * 2);
  const innerH = Math.max(10, options.sheetHeight - options.marginPt * 2);
  const cellGapX = cols > 1 ? options.gapPt : 0;
  const cellGapY = rows > 1 ? options.gapPt : 0;
  const cellW = Math.max(1, (innerW - cellGapX * (cols - 1)) / cols);
  const cellH = Math.max(1, (innerH - cellGapY * (rows - 1)) / rows);

  const cells: PrintSheetCell[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      cells.push({
        x: options.marginPt + c * (cellW + cellGapX),
        y: options.marginPt + r * (cellH + cellGapY),
        width: cellW,
        height: cellH,
      });
    }
  }
  return cells;
}

export function fitPageInCell(
  pageWidth: number,
  pageHeight: number,
  cellWidth: number,
  cellHeight: number,
  scaleMode: PrintScaleMode
): { xOffset: number; yOffset: number; width: number; height: number } {
  const safeW = Math.max(1, pageWidth);
  const safeH = Math.max(1, pageHeight);
  const fitScale = Math.min(cellWidth / safeW, cellHeight / safeH);
  const scale = scaleMode === 'actual' ? Math.min(1, fitScale) : fitScale;
  const width = safeW * scale;
  const height = safeH * scale;
  return {
    xOffset: (cellWidth - width) / 2,
    yOffset: (cellHeight - height) / 2,
    width,
    height,
  };
}

export function buildExportImageFileName(
  baseFileName: string,
  pageNumber: number,
  totalPages: number,
  format: 'png' | 'jpeg'
): string {
  const stem =
    baseFileName
      .replace(/\.pdf$/i, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'document';
  const digits = Math.max(2, String(Math.max(1, totalPages)).length);
  const padded = String(pageNumber).padStart(digits, '0');
  const ext = format === 'jpeg' ? 'jpg' : 'png';
  return `${stem}_page_${padded}.${ext}`;
}

export function formatExtractedTextAsPlain(
  pages: Array<{ pageNumber: number; text: string }>
): string {
  return pages
    .map((p) => `--- Page ${p.pageNumber} ---\n${p.text.trim()}`)
    .join('\n\n')
    .trim();
}

export function formatExtractedTextAsMarkdown(
  pages: Array<{ pageNumber: number; text: string }>,
  title?: string
): string {
  const header = title ? `# ${title.replace(/\.pdf$/i, '')}\n\n` : '';
  const body = pages
    .map((p) => `## Page ${p.pageNumber}\n\n${p.text.trim() || '*(No selectable text)*'}`)
    .join('\n\n');
  return (header + body).trim();
}

/**
 * Generates Adobe Acrobat-compatible saddle-stitch booklet spreads.
 * Pads input pages up to the next multiple of 4 with blank (null) slots,
 * pairs outer/inner faces for duplex folding, and supports Left (LTR) or
 * Right (RTL) binding plus Both / Front-only / Back-only subsets and
 * physical sheet range filtering.
 */
export function buildBookletSpreads(options: {
  pages: number[];
  subset: BookletSubset;
  binding: BookletBinding;
  sheetFrom?: number;
  sheetTo?: number;
}): { spreads: BookletSpread[]; totalSheets: number; paddedCount: number } {
  const n = options.pages.length;
  if (n === 0) {
    return { spreads: [], totalSheets: 0, paddedCount: 0 };
  }

  const paddedCount = Math.ceil(n / 4) * 4;
  const totalSheets = paddedCount / 4;

  const slot = (idx: number): number | null => (idx >= 0 && idx < n ? options.pages[idx] : null);

  const rawFrom = options.sheetFrom ?? 1;
  const rawTo = options.sheetTo ?? totalSheets;
  const fromSheet = Math.max(1, Math.min(totalSheets, Math.floor(rawFrom)));
  const toSheet = Math.max(fromSheet, Math.min(totalSheets, Math.floor(rawTo)));

  const spreads: BookletSpread[] = [];
  for (let s = fromSheet - 1; s < toSheet; s++) {
    const sheetNumber = s + 1;
    const frontOuter = paddedCount - 1 - 2 * s;
    const frontInner = 2 * s;
    const backInner = 2 * s + 1;
    const backOuter = paddedCount - 2 - 2 * s;

    const frontSpread: BookletSpread =
      options.binding === 'right'
        ? {
            sheetNumber,
            totalSheets,
            side: 'front',
            leftPage: slot(frontInner),
            rightPage: slot(frontOuter),
          }
        : {
            sheetNumber,
            totalSheets,
            side: 'front',
            leftPage: slot(frontOuter),
            rightPage: slot(frontInner),
          };

    const backSpread: BookletSpread =
      options.binding === 'right'
        ? {
            sheetNumber,
            totalSheets,
            side: 'back',
            leftPage: slot(backOuter),
            rightPage: slot(backInner),
          }
        : {
            sheetNumber,
            totalSheets,
            side: 'back',
            leftPage: slot(backInner),
            rightPage: slot(backOuter),
          };

    if (options.subset === 'both' || options.subset === 'front') {
      spreads.push(frontSpread);
    }
    if (options.subset === 'both' || options.subset === 'back') {
      spreads.push(backSpread);
    }
  }

  return { spreads, totalSheets, paddedCount };
}

/**
 * Returns true if rotating a page 90 degrees allows it to fill a target
 * cell noticeably better (matching Acrobat's "Auto-rotate pages within each sheet").
 */
export function shouldAutoRotatePage(
  pageWidth: number,
  pageHeight: number,
  cellWidth: number,
  cellHeight: number
): boolean {
  const safePW = Math.max(1, pageWidth);
  const safePH = Math.max(1, pageHeight);
  const normalScale = Math.min(cellWidth / safePW, cellHeight / safePH);
  const rotatedScale = Math.min(cellWidth / safePH, cellHeight / safePW);
  return rotatedScale > normalScale * 1.05;
}

export interface PosterTileRect {
  index: number; // 0-based sequential tile index
  row: number; // 1-based row
  col: number; // 1-based col
  rows: number;
  cols: number;
  srcX: number; // Origin X in scaled source-page space (pt)
  srcY: number; // Origin Y (top-down) in scaled source-page space (pt)
  contentW: number; // Printable width of tile on output sheet (pt)
  contentH: number; // Printable height of tile on output sheet (pt)
}

export interface PosterGridPlan {
  rows: number;
  cols: number;
  scaledWidth: number;
  scaledHeight: number;
  printableWidth: number;
  printableHeight: number;
  tiles: PosterTileRect[];
}

/**
 * Computes an Adobe Acrobat-style tiled Poster layout for printing a large PDF
 * page across multiple physical sheets with configurable tile scale (100%-500%)
 * and overlap (in points) for taping sheets together accurately.
 */
export function computePosterTileGrid(options: {
  pageWidth: number;
  pageHeight: number;
  sheetWidth: number;
  sheetHeight: number;
  marginPt: number;
  tileScalePercent: number;
  overlapPt: number;
  tileOnlyLargePages?: boolean;
}): PosterGridPlan {
  const safePW = Math.max(10, options.pageWidth);
  const safePH = Math.max(10, options.pageHeight);
  const scale = Math.min(5, Math.max(1, options.tileScalePercent / 100));
  const scaledWidth = safePW * scale;
  const scaledHeight = safePH * scale;

  const printableWidth = Math.max(36, options.sheetWidth - options.marginPt * 2);
  const printableHeight = Math.max(36, options.sheetHeight - options.marginPt * 2);
  const maxOverlap = Math.min(printableWidth, printableHeight) * 0.4;
  const overlapPt = Math.max(0, Math.min(maxOverlap, options.overlapPt));

  if (
    options.tileOnlyLargePages &&
    scaledWidth <= printableWidth + 1 &&
    scaledHeight <= printableHeight + 1
  ) {
    return {
      rows: 1,
      cols: 1,
      scaledWidth,
      scaledHeight,
      printableWidth,
      printableHeight,
      tiles: [
        {
          index: 0,
          row: 1,
          col: 1,
          rows: 1,
          cols: 1,
          srcX: 0,
          srcY: 0,
          contentW: scaledWidth,
          contentH: scaledHeight,
        },
      ],
    };
  }

  const stepX = Math.max(18, printableWidth - overlapPt);
  const stepY = Math.max(18, printableHeight - overlapPt);

  const cols =
    scaledWidth <= printableWidth
      ? 1
      : 1 + Math.ceil((scaledWidth - printableWidth) / stepX);
  const rows =
    scaledHeight <= printableHeight
      ? 1
      : 1 + Math.ceil((scaledHeight - printableHeight) / stepY);

  const tiles: PosterTileRect[] = [];
  let index = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const srcX = c * stepX;
      const srcY = r * stepY;
      const contentW = Math.min(printableWidth, Math.max(1, scaledWidth - srcX));
      const contentH = Math.min(printableHeight, Math.max(1, scaledHeight - srcY));
      tiles.push({
        index: index++,
        row: r + 1,
        col: c + 1,
        rows,
        cols,
        srcX,
        srcY,
        contentW,
        contentH,
      });
    }
  }

  return {
    rows,
    cols,
    scaledWidth,
    scaledHeight,
    printableWidth,
    printableHeight,
    tiles,
  };
}


