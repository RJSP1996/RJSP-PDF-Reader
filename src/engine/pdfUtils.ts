import type { PdfAnnotation, PdfRect, SearchMatch, ViewMode, ZoomPreset } from '../types/pdf';

export const MIN_ZOOM = 0.25; // 25%
export const MAX_ZOOM = 64.0; // 6400%

export const ZOOM_PRESET_LEVELS = [
  0.25, 0.5, 0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0, 4.0, 6.0, 8.0, 16.0, 32.0, 64.0,
];

export function clampZoom(scale: number): number {
  if (!Number.isFinite(scale)) return 1.0;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(scale * 1000) / 1000));
}

export function stepZoom(current: number, direction: 'in' | 'out'): number {
  const clamped = clampZoom(current);
  if (direction === 'in') {
    const next = ZOOM_PRESET_LEVELS.find((lvl) => lvl > clamped + 0.005);
    if (next !== undefined) return next;
    return clampZoom(clamped * 1.25);
  }
  const reversed = [...ZOOM_PRESET_LEVELS].reverse();
  const prev = reversed.find((lvl) => lvl < clamped - 0.005);
  if (prev !== undefined) return prev;
  return clampZoom(clamped * 0.8);
}

export function computeFitScale(
  preset: ZoomPreset,
  viewportWidth: number,
  viewportHeight: number,
  pageWidth: number,
  pageHeight: number,
  viewMode: ViewMode,
  customScale = 1.0
): number {
  if (preset === 'actual') return 1.0;
  if (preset === 'custom') return clampZoom(customScale);

  const safeW = Math.max(120, viewportWidth - 48);
  const safeH = Math.max(120, viewportHeight - 40);
  const spreadFactor = viewMode === 'two-page' || viewMode === 'two-page-cover' ? 2 : 1;
  const effectivePageWidth = pageWidth * spreadFactor + (spreadFactor === 2 ? 20 : 0);

  if (preset === 'fit-width') {
    return clampZoom(safeW / Math.max(1, effectivePageWidth));
  }

  // fit-page
  const scaleX = safeW / Math.max(1, effectivePageWidth);
  const scaleY = safeH / Math.max(1, pageHeight);
  return clampZoom(Math.min(scaleX, scaleY));
}

export function buildPageRows(
  pageCount: number,
  viewMode: ViewMode,
  currentPage: number
): number[][] {
  if (pageCount <= 0) return [];

  if (viewMode === 'single') {
    const p = Math.min(Math.max(1, currentPage), pageCount);
    return [[p]];
  }

  if (viewMode === 'continuous') {
    return Array.from({ length: pageCount }, (_, i) => [i + 1]);
  }

  if (viewMode === 'two-page') {
    const rows: number[][] = [];
    for (let i = 1; i <= pageCount; i += 2) {
      if (i + 1 <= pageCount) {
        rows.push([i, i + 1]);
      } else {
        rows.push([i]);
      }
    }
    return rows;
  }

  // two-page-cover: Page 1 standalone, then [2,3], [4,5], ...
  const rows: number[][] = [[1]];
  for (let i = 2; i <= pageCount; i += 2) {
    if (i + 1 <= pageCount) {
      rows.push([i, i + 1]);
    } else {
      rows.push([i]);
    }
  }
  return rows;
}

export function computeVisiblePageWindow(
  anchorPage: number,
  pageCount: number,
  radius = 2
): Set<number> {
  const result = new Set<number>();
  if (pageCount <= 0) return result;
  const start = Math.max(1, anchorPage - radius);
  const end = Math.min(pageCount, anchorPage + radius);
  for (let p = start; p <= end; p++) {
    result.add(p);
  }
  return result;
}

export function parsePageRange(input: string, maxPage: number): number[] {
  const trimmed = input.trim();
  if (!trimmed || maxPage <= 0) return [];

  const result: number[] = [];
  const seen = new Set<number>();
  const parts = trimmed.split(',');

  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) continue;

    if (part.includes('-')) {
      const [startRaw, endRaw] = part.split('-').map((s) => Number.parseInt(s.trim(), 10));
      if (!Number.isFinite(startRaw) || !Number.isFinite(endRaw)) {
        throw new Error(`Invalid page range "${part}"`);
      }
      const start = Math.max(1, Math.min(maxPage, startRaw));
      const end = Math.max(1, Math.min(maxPage, endRaw));
      const step = start <= end ? 1 : -1;
      for (let p = start; step > 0 ? p <= end : p >= end; p += step) {
        if (!seen.has(p)) {
          seen.add(p);
          result.push(p);
        }
      }
    } else {
      const page = Number.parseInt(part, 10);
      if (!Number.isFinite(page) || page < 1 || page > maxPage) {
        throw new Error(`Page "${part}" is out of range (1-${maxPage})`);
      }
      if (!seen.has(page)) {
        seen.add(page);
        result.push(page);
      }
    }
  }

  return result;
}

export function searchPagesText(
  pagesText: Array<{ pageNumber: number; text: string }>,
  query: string,
  caseSensitive: boolean
): SearchMatch[] {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];

  const needle = caseSensitive ? cleanQuery : cleanQuery.toLowerCase();
  const matches: SearchMatch[] = [];

  for (const page of pagesText) {
    const haystack = caseSensitive ? page.text : page.text.toLowerCase();
    let fromIndex = 0;
    let matchInPage = 0;

    while (fromIndex < haystack.length) {
      const foundIdx = haystack.indexOf(needle, fromIndex);
      if (foundIdx === -1) break;

      const snippetStart = Math.max(0, foundIdx - 28);
      const snippetEnd = Math.min(page.text.length, foundIdx + cleanQuery.length + 36);
      const prefix = snippetStart > 0 ? '...' : '';
      const suffix = snippetEnd < page.text.length ? '...' : '';
      const snippet = `${prefix}${page.text.slice(snippetStart, snippetEnd).replace(/\s+/g, ' ')}${suffix}`;

      matches.push({
        id: `p${page.pageNumber}-m${matchInPage}`,
        pageNumber: page.pageNumber,
        snippet,
        matchIndexInPage: matchInPage,
        query: cleanQuery,
      });

      matchInPage += 1;
      fromIndex = foundIdx + Math.max(1, needle.length);
    }
  }

  return matches;
}

export function clampNormCoord(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function hexToRgbNorm(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    return { r: 0.96, g: 0.62, b: 0.04 };
  }
  return {
    r: Number.parseInt(clean.slice(0, 2), 16) / 255,
    g: Number.parseInt(clean.slice(2, 4), 16) / 255,
    b: Number.parseInt(clean.slice(4, 6), 16) / 255,
  };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function clampWindowBounds(
  saved: WindowBounds,
  workArea: DisplayWorkArea,
  minWidth = 960,
  minHeight = 640
): WindowBounds {
  const width = Math.min(workArea.width, Math.max(Math.min(minWidth, workArea.width), saved.width));
  const height = Math.min(workArea.height, Math.max(Math.min(minHeight, workArea.height), saved.height));
  const maxX = workArea.x + workArea.width - width;
  const maxY = workArea.y + workArea.height - height;
  const x = Math.min(maxX, Math.max(workArea.x, saved.x));
  const y = Math.min(maxY, Math.max(workArea.y, saved.y));
  return { x, y, width, height };
}

/**
 * Merges fragmented browser selection client rects on the same visual line
 * into clean per-line normalized rectangles (0..1).
 */
export function mergeLineRects(rawRects: PdfRect[]): PdfRect[] {
  const valid = rawRects
    .map((r) => ({
      x: clampNormCoord(r.x),
      y: clampNormCoord(r.y),
      width: Math.max(0, Math.min(1 - clampNormCoord(r.x), r.width)),
      height: Math.max(0, Math.min(1 - clampNormCoord(r.y), r.height)),
    }))
    .filter((r) => r.width >= 0.002 && r.height >= 0.002);

  if (valid.length === 0) return [];

  // Sort top-to-bottom, then left-to-right
  valid.sort((a, b) => (Math.abs(a.y - b.y) < 0.006 ? a.x - b.x : a.y - b.y));

  const merged: PdfRect[] = [];
  for (const r of valid) {
    const prev = merged[merged.length - 1];
    if (prev) {
      const prevMidY = prev.y + prev.height / 2;
      const curMidY = r.y + r.height / 2;
      const sameLine = Math.abs(prevMidY - curMidY) <= Math.max(prev.height, r.height) * 0.55;
      const closeHoriz = r.x <= prev.x + prev.width + 0.018;
      if (sameLine && closeHoriz) {
        const minX = Math.min(prev.x, r.x);
        const minY = Math.min(prev.y, r.y);
        const maxX = Math.max(prev.x + prev.width, r.x + r.width);
        const maxY = Math.max(prev.y + prev.height, r.y + r.height);
        prev.x = minX;
        prev.y = minY;
        prev.width = maxX - minX;
        prev.height = maxY - minY;
        continue;
      }
    }
    merged.push({ ...r });
  }
  return merged;
}

export function computeBoundingRect(rects: PdfRect[]): PdfRect {
  if (rects.length === 0) return { x: 0, y: 0, width: 0.01, height: 0.01 };
  let minX = rects[0].x;
  let minY = rects[0].y;
  let maxX = rects[0].x + rects[0].width;
  let maxY = rects[0].y + rects[0].height;
  for (let i = 1; i < rects.length; i++) {
    const r = rects[i];
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.width > maxX) maxX = r.x + r.width;
    if (r.y + r.height > maxY) maxY = r.y + r.height;
  }
  return {
    x: clampNormCoord(minX),
    y: clampNormCoord(minY),
    width: Math.max(0.005, maxX - minX),
    height: Math.max(0.005, maxY - minY),
  };
}

export function exportAnnotationsToMarkdown(
  fileName: string,
  pageCount: number,
  annotations: PdfAnnotation[]
): string {
  const lines: string[] = [
    `# Annotation Summary: ${fileName}`,
    '',
    `- **Pages**: ${pageCount}`,
    `- **Total Annotations**: ${annotations.length}`,
    `- **Exported**: ${new Date().toISOString().slice(0, 10)}`,
    '',
  ];

  if (annotations.length === 0) {
    lines.push('_No annotations recorded in this document._');
    return lines.join('\n');
  }

  const byPage = new Map<number, PdfAnnotation[]>();
  for (const ann of annotations) {
    const list = byPage.get(ann.pageNumber) ?? [];
    list.push(ann);
    byPage.set(ann.pageNumber, list);
  }

  const sortedPages = Array.from(byPage.keys()).sort((a, b) => a - b);
  for (const pageNum of sortedPages) {
    lines.push(`## Page ${pageNum}`);
    lines.push('');
    const pageAnns = byPage.get(pageNum) || [];
    for (const ann of pageAnns) {
      const label =
        ann.type === 'stamp'
          ? `STAMP: ${ann.stampLabel || 'STAMP'}${ann.stampSubtext ? ` (${ann.stampSubtext})` : ''}`
          : ann.type.toUpperCase();
      const content = ann.text?.trim()
        ? ann.text.trim().replace(/\r?\n/g, ' ')
        : ann.type === 'redact'
        ? 'Redacted region'
        : ann.type === 'signature'
        ? 'Signature stamp'
        : `${ann.type} markup`;
      lines.push(`- **[${label}]** ${content}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

