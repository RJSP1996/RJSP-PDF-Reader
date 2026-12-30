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

const VALID_ANNOT_TYPES = new Set([
  'highlight',
  'underline',
  'strikethrough',
  'note',
  'text',
  'freehand',
  'rectangle',
  'circle',
  'arrow',
  'line',
  'stamp',
  'redact',
  'image',
  'signature',
]);

export function parseImportedAnnotationsJson(
  rawJson: string,
  maxPageCount: number
): PdfAnnotation[] {
  const parsed = JSON.parse(rawJson);
  const rawList: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as any).annotations)
    ? (parsed as any).annotations
    : (() => {
        throw new Error('JSON must contain an annotations array.');
      })();

  const result: PdfAnnotation[] = [];
  const safeMaxPage = Math.max(1, maxPageCount);

  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i] as any;
    if (!item || typeof item !== 'object' || !VALID_ANNOT_TYPES.has(String(item.type))) {
      continue;
    }
    const pageNum = Math.min(safeMaxPage, Math.max(1, Math.round(Number(item.pageNumber) || 1)));
    result.push({
      id: typeof item.id === 'string' && item.id ? item.id : `imp-${Date.now()}-${i}`,
      pageNumber: pageNum,
      type: item.type,
      color: typeof item.color === 'string' ? item.color : '#facc15',
      opacity: typeof item.opacity === 'number' ? Math.min(1, Math.max(0.1, item.opacity)) : 0.85,
      strokeWidth: typeof item.strokeWidth === 'number' ? Math.max(1, item.strokeWidth) : 2,
      x: clampNormCoord(Number(item.x) || 0),
      y: clampNormCoord(Number(item.y) || 0),
      width: Math.min(1, Math.max(0.01, Number(item.width) || 0.1)),
      height: Math.min(1, Math.max(0.01, Number(item.height) || 0.05)),
      rects: Array.isArray(item.rects) ? item.rects : undefined,
      points: Array.isArray(item.points) ? item.points : undefined,
      text: typeof item.text === 'string' ? item.text : undefined,
      stampLabel: typeof item.stampLabel === 'string' ? item.stampLabel : undefined,
      stampSubtext: typeof item.stampSubtext === 'string' ? item.stampSubtext : undefined,
      imageDataUrl: typeof item.imageDataUrl === 'string' ? item.imageDataUrl : undefined,
      fontFamily: typeof item.fontFamily === 'string' ? item.fontFamily : undefined,
      fontSize:
        typeof item.fontSize === 'number' && Number.isFinite(item.fontSize)
          ? Math.min(48, Math.max(8, Math.round(item.fontSize)))
          : undefined,
      fontBold: typeof item.fontBold === 'boolean' ? item.fontBold : undefined,
      fontItalic: typeof item.fontItalic === 'boolean' ? item.fontItalic : undefined,
      textAlign:
        item.textAlign === 'left' || item.textAlign === 'center' || item.textAlign === 'right'
          ? item.textAlign
          : undefined,
      backgroundColor:
        typeof item.backgroundColor === 'string' ? item.backgroundColor : undefined,
      resolved: typeof item.resolved === 'boolean' ? item.resolved : undefined,
      status:
        item.status === 'open' ||
        item.status === 'accepted' ||
        item.status === 'rejected' ||
        item.status === 'completed' ||
        item.status === 'cancelled'
          ? item.status
          : undefined,
      replies: Array.isArray(item.replies)
        ? item.replies
            .filter(
              (r: any) =>
                r && typeof r === 'object' && typeof r.text === 'string' && r.text.trim().length > 0
            )
            .map((r: any, rIdx: number) => ({
              id: typeof r.id === 'string' && r.id ? r.id : `rep-${Date.now()}-${i}-${rIdx}`,
              author: typeof r.author === 'string' && r.author.trim() ? r.author.trim() : 'Reviewer',
              text: r.text.trim(),
              createdAt:
                typeof r.createdAt === 'string' ? r.createdAt : new Date().toISOString(),
            }))
        : undefined,
      author: typeof item.author === 'string' ? item.author : 'Imported',
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
    });
  }

  return result;
}

function escapeCsvCell(value: string): string {
  const normalized = value.replace(/\r?\n/g, ' ');
  if (/[",]/.test(normalized)) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }
  return normalized;
}

export function exportAnnotationsToCsv(
  fileName: string,
  annotations: PdfAnnotation[]
): string {
  const header = ['Document', 'Page', 'Type', 'Author', 'Status', 'Resolved', 'Created', 'Text', 'Replies'];
  const rows = [header.map(escapeCsvCell).join(',')];

  const sorted = [...annotations].sort((a, b) => a.pageNumber - b.pageNumber);
  for (const ann of sorted) {
    const bodyText = ann.stampLabel
      ? `Stamp: ${ann.stampLabel}${ann.stampSubtext ? ` (${ann.stampSubtext})` : ''}`
      : ann.text?.trim() || (ann.type === 'redact' ? 'Redacted region' : `${ann.type} markup`);
    const repliesText = (ann.replies ?? [])
      .map((r) => `${r.author}: ${r.text}`)
      .join(' | ');
    rows.push(
      [
        fileName,
        String(ann.pageNumber),
        ann.type,
        ann.author || 'Unknown',
        ann.status || 'open',
        ann.resolved ? 'Yes' : 'No',
        ann.createdAt ? ann.createdAt.slice(0, 19).replace('T', ' ') : '',
        bodyText,
        repliesText,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  return rows.join('\r\n');
}

export type ReviewTypeFilter = 'all' | 'markup' | 'notes' | 'stamps' | 'shapes' | 'redact';
export type ReviewStatusFilter =
  | 'all'
  | 'unresolved'
  | 'resolved'
  | 'open'
  | 'accepted'
  | 'rejected'
  | 'completed'
  | 'cancelled';
export type ReviewSortOrder = 'page' | 'newest' | 'type';

export function filterAndSortReviewAnnotations(
  annotations: PdfAnnotation[],
  options: {
    query: string;
    typeFilter: ReviewTypeFilter;
    statusFilter: ReviewStatusFilter;
    sortOrder: ReviewSortOrder;
  }
): PdfAnnotation[] {
  const q = options.query.trim().toLowerCase();
  const filtered = annotations.filter((ann) => {
    if (options.typeFilter === 'markup') {
      if (!['highlight', 'underline', 'strikethrough'].includes(ann.type)) return false;
    } else if (options.typeFilter === 'notes') {
      if (!['note', 'text'].includes(ann.type)) return false;
    } else if (options.typeFilter === 'stamps') {
      if (!['stamp', 'signature', 'image'].includes(ann.type)) return false;
    } else if (options.typeFilter === 'shapes') {
      if (!['freehand', 'rectangle', 'circle', 'arrow', 'line'].includes(ann.type)) return false;
    } else if (options.typeFilter === 'redact') {
      if (ann.type !== 'redact') return false;
    }

    const st = ann.status || 'open';
    if (options.statusFilter === 'resolved' && !ann.resolved) return false;
    if (options.statusFilter === 'unresolved' && ann.resolved) return false;
    if (
      options.statusFilter !== 'all' &&
      options.statusFilter !== 'resolved' &&
      options.statusFilter !== 'unresolved' &&
      st !== options.statusFilter
    ) {
      return false;
    }

    if (!q) return true;
    const replyHay = (ann.replies ?? []).map((r) => `${r.author} ${r.text}`).join(' ');
    const hay = `${ann.type} ${ann.author} ${st} ${ann.text || ''} ${ann.stampLabel || ''} ${ann.stampSubtext || ''} ${replyHay} p.${ann.pageNumber}`.toLowerCase();
    return hay.includes(q);
  });

  return filtered.sort((a, b) => {
    if (options.sortOrder === 'newest') {
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    }
    if (options.sortOrder === 'type') {
      const cmp = a.type.localeCompare(b.type);
      return cmp !== 0 ? cmp : a.pageNumber - b.pageNumber;
    }
    return a.pageNumber - b.pageNumber || (a.createdAt || '').localeCompare(b.createdAt || '');
  });
}

export function sanitizeSafeExternalUrl(raw: string | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function formatDocumentTextExport(
  fileName: string,
  pages: Array<{ pageNumber: number; text: string }>,
  format: 'txt' | 'md'
): string {
  const sorted = [...pages].sort((a, b) => a.pageNumber - b.pageNumber);
  if (format === 'txt') {
    const header = `${fileName}\nPages: ${sorted.length}\nExported: ${new Date().toISOString().slice(0, 10)}\n`;
    const body = sorted
      .map((p) => {
        const content = p.text.trim() || '[No selectable text on this page]';
        return `\n--- Page ${p.pageNumber} ---\n\n${content}`;
      })
      .join('\n');
    return `${header}${body}\n`;
  }

  const lines: string[] = [
    `# ${fileName}`,
    '',
    `- **Pages**: ${sorted.length}`,
    `- **Exported**: ${new Date().toISOString().slice(0, 10)}`,
    '',
  ];
  for (const p of sorted) {
    lines.push(`## Page ${p.pageNumber}`);
    lines.push('');
    lines.push(p.text.trim() || '_No selectable text on this page._');
    lines.push('');
  }
  return lines.join('\n');
}

export interface PageTextDiffResult {
  pageNumber: number;
  status: 'identical' | 'modified' | 'added-only' | 'removed-only';
  similarity: number; // 0..100
  addedCount: number;
  removedCount: number;
  addedSample: string[];
  removedSample: string[];
  summary: string;
}

function tokenizeWords(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

/**
 * Pure, fast per-page text diff helper using word multiset delta.
 * Decoupled for unit testing and instant offline PDF comparison summaries.
 */
export function compareDocumentPages(
  pagesA: Array<{ pageNumber: number; text: string }>,
  pagesB: Array<{ pageNumber: number; text: string }>
): PageTextDiffResult[] {
  const mapA = new Map<number, string>();
  const mapB = new Map<number, string>();
  let maxPage = 0;

  for (const p of pagesA) {
    mapA.set(p.pageNumber, p.text ?? '');
    if (p.pageNumber > maxPage) maxPage = p.pageNumber;
  }
  for (const p of pagesB) {
    mapB.set(p.pageNumber, p.text ?? '');
    if (p.pageNumber > maxPage) maxPage = p.pageNumber;
  }

  const results: PageTextDiffResult[] = [];
  for (let pageNumber = 1; pageNumber <= maxPage; pageNumber++) {
    const hasA = mapA.has(pageNumber);
    const hasB = mapB.has(pageNumber);
    const textA = (mapA.get(pageNumber) ?? '').replace(/\s+/g, ' ').trim();
    const textB = (mapB.get(pageNumber) ?? '').replace(/\s+/g, ' ').trim();

    if (!hasA && hasB) {
      const wordsB = tokenizeWords(textB);
      results.push({
        pageNumber,
        status: 'added-only',
        similarity: 0,
        addedCount: wordsB.length,
        removedCount: 0,
        addedSample: wordsB.slice(0, 8),
        removedSample: [],
        summary: `Page only exists in right document (${wordsB.length} words).`,
      });
      continue;
    }

    if (hasA && !hasB) {
      const wordsA = tokenizeWords(textA);
      results.push({
        pageNumber,
        status: 'removed-only',
        similarity: 0,
        addedCount: 0,
        removedCount: wordsA.length,
        addedSample: [],
        removedSample: wordsA.slice(0, 8),
        summary: `Page only exists in left document (${wordsA.length} words).`,
      });
      continue;
    }

    if (textA === textB) {
      results.push({
        pageNumber,
        status: 'identical',
        similarity: 100,
        addedCount: 0,
        removedCount: 0,
        addedSample: [],
        removedSample: [],
        summary: 'No text differences detected.',
      });
      continue;
    }

    const wordsA = tokenizeWords(textA);
    const wordsB = tokenizeWords(textB);
    const countA = new Map<string, number>();
    const countB = new Map<string, number>();
    for (const w of wordsA) countA.set(w, (countA.get(w) ?? 0) + 1);
    for (const w of wordsB) countB.set(w, (countB.get(w) ?? 0) + 1);

    let shared = 0;
    const removedWords: string[] = [];
    for (const [w, cA] of countA.entries()) {
      const cB = countB.get(w) ?? 0;
      shared += Math.min(cA, cB);
      if (cA > cB) {
        const diff = cA - cB;
        for (let i = 0; i < Math.min(diff, 3); i++) removedWords.push(w);
      }
    }

    const addedWords: string[] = [];
    for (const [w, cB] of countB.entries()) {
      const cA = countA.get(w) ?? 0;
      if (cB > cA) {
        const diff = cB - cA;
        for (let i = 0; i < Math.min(diff, 3); i++) addedWords.push(w);
      }
    }

    const total = Math.max(1, wordsA.length + wordsB.length);
    const similarity = Math.round(((2 * shared) / total) * 100);
    const removedCount = Math.max(0, wordsA.length - shared);
    const addedCount = Math.max(0, wordsB.length - shared);

    results.push({
      pageNumber,
      status: 'modified',
      similarity,
      addedCount,
      removedCount,
      addedSample: addedWords.slice(0, 8),
      removedSample: removedWords.slice(0, 8),
      summary: `${addedCount} added, ${removedCount} removed word${removedCount === 1 ? '' : 's'} (${similarity}% match).`,
    });
  }

  return results;
}

export function formatCompareReportMarkdown(
  leftName: string,
  rightName: string,
  diffs: PageTextDiffResult[]
): string {
  const modified = diffs.filter((d) => d.status !== 'identical');
  const lines: string[] = [
    '# PDF Comparison Report',
    '',
    `- **Left Document**: ${leftName}`,
    `- **Right Document**: ${rightName}`,
    `- **Pages Compared**: ${diffs.length}`,
    `- **Pages with Differences**: ${modified.length}`,
    `- **Generated**: ${new Date().toISOString().slice(0, 10)}`,
    '',
  ];

  if (modified.length === 0) {
    lines.push('_All compared pages contain identical extracted text._');
    return lines.join('\n');
  }

  lines.push('## Page Summary');
  lines.push('');
  for (const d of diffs) {
    lines.push(`- **Page ${d.pageNumber}** (${d.status}): ${d.summary}`);
    if (d.addedSample.length > 0) {
      lines.push(`  - Added: ${d.addedSample.map((w) => `\`${w}\``).join(', ')}`);
    }
    if (d.removedSample.length > 0) {
      lines.push(`  - Removed: ${d.removedSample.map((w) => `\`${w}\``).join(', ')}`);
    }
  }
  lines.push('');
  return lines.join('\n');
}

export function stripRjspStateMarker(subject: string | undefined): string {
  if (!subject) return '';
  const idx = subject.indexOf('RJSP_STATE_V1:');
  return (idx >= 0 ? subject.slice(0, idx) : subject).trim();
}

export function flattenOutlineNodes(
  nodes: Array<{ id: string; title: string; pageNumber: number | null; children?: any[] }>,
  maxPage: number
): Array<{ id: string; title: string; pageNumber: number }> {
  const result: Array<{ id: string; title: string; pageNumber: number }> = [];
  const walk = (list: typeof nodes) => {
    for (const node of list) {
      if (node.title && node.title.trim()) {
        const rawPage = typeof node.pageNumber === 'number' && Number.isFinite(node.pageNumber)
          ? Math.round(node.pageNumber)
          : 1;
        result.push({
          id: node.id || `out-${result.length + 1}`,
          title: node.title.trim(),
          pageNumber: Math.min(Math.max(1, rawPage), Math.max(1, maxPage)),
        });
      }
      if (Array.isArray(node.children) && node.children.length > 0) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return result;
}

export interface PixelDiffResult {
  diffRgba: Uint8ClampedArray;
  changedPixels: number;
  totalPixels: number;
  changePercent: number;
}

/**
 * Computes a directional visual pixel diff RGBA buffer comparing two equal-sized images.
 * - Removed ink (darker on left): rose-coral (#f43f5e)
 * - Added ink (darker on right): emerald (#10b981)
 * - Altered / chromatic difference: warm amber (#f59e0b)
 * - Unchanged pixels: subtle light grayscale so document layout remains readable
 */
export function computePixelDiffImageData(
  leftRgba: Uint8ClampedArray,
  rightRgba: Uint8ClampedArray,
  width: number,
  height: number,
  threshold = 28
): PixelDiffResult {
  const totalPixels = Math.max(0, width * height);
  const out = new Uint8ClampedArray(totalPixels * 4);
  const safeThreshold = Math.max(1, Math.min(255, threshold));
  let changedPixels = 0;

  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    const r1 = leftRgba[idx] ?? 255;
    const g1 = leftRgba[idx + 1] ?? 255;
    const b1 = leftRgba[idx + 2] ?? 255;
    const r2 = rightRgba[idx] ?? 255;
    const g2 = rightRgba[idx + 1] ?? 255;
    const b2 = rightRgba[idx + 2] ?? 255;

    const delta = Math.max(Math.abs(r1 - r2), Math.abs(g1 - g2), Math.abs(b1 - b2));
    if (delta > safeThreshold) {
      changedPixels += 1;
      const lum1 = 0.299 * r1 + 0.587 * g1 + 0.114 * b1;
      const lum2 = 0.299 * r2 + 0.587 * g2 + 0.114 * b2;
      const lumThreshold = Math.max(safeThreshold * 0.9, delta * 0.55);
      if (lum1 - lum2 > lumThreshold) {
        // Darker on right => Added ink (emerald)
        out[idx] = 16;
        out[idx + 1] = 185;
        out[idx + 2] = 129;
        out[idx + 3] = 255;
      } else if (lum2 - lum1 > lumThreshold) {
        // Darker on left => Removed ink (rose)
        out[idx] = 244;
        out[idx + 1] = 63;
        out[idx + 2] = 94;
        out[idx + 3] = 255;
      } else {
        // Color/tone shifted => amber
        out[idx] = 245;
        out[idx + 1] = 158;
        out[idx + 2] = 11;
        out[idx + 3] = 255;
      }
    } else {
      // Muted background context (softened white/gray)
      const lum = Math.round(0.299 * r2 + 0.587 * g2 + 0.114 * b2);
      const faded = Math.round(lum * 0.42 + 255 * 0.58);
      out[idx] = faded;
      out[idx + 1] = faded;
      out[idx + 2] = faded;
      out[idx + 3] = 255;
    }
  }

  const changePercent =
    totalPixels > 0 ? Math.round((changedPixels / totalPixels) * 10000) / 100 : 0;

  return {
    diffRgba: out,
    changedPixels,
    totalPixels,
    changePercent,
  };
}

export function computeSnapshotPixelRect(
  normRect: PdfRect,
  canvasWidth: number,
  canvasHeight: number
): { sx: number; sy: number; sw: number; sh: number } {
  const cw = Math.max(1, Math.round(canvasWidth));
  const ch = Math.max(1, Math.round(canvasHeight));
  const sx = Math.min(cw - 1, Math.max(0, Math.round(clampNormCoord(normRect.x) * cw)));
  const sy = Math.min(ch - 1, Math.max(0, Math.round(clampNormCoord(normRect.y) * ch)));
  const sw = Math.min(cw - sx, Math.max(1, Math.round(normRect.width * cw)));
  const sh = Math.min(ch - sy, Math.max(1, Math.round(normRect.height * ch)));
  return { sx, sy, sw, sh };
}

export interface PagePaperSizeInfo {
  name: string | null;
  label: string;
  widthIn: number;
  heightIn: number;
  widthMm: number;
  heightMm: number;
  orientation: 'Portrait' | 'Landscape' | 'Square';
  detail: string;
}

const STANDARD_PAPER_SIZES: Array<{
  name: string;
  widthIn: number;
  heightIn: number;
  metric?: boolean;
  mmLabel?: string;
  inLabel?: string;
}> = [
  { name: 'Letter', widthIn: 8.5, heightIn: 11, inLabel: '8.5 × 11 in' },
  { name: 'Legal', widthIn: 8.5, heightIn: 14, inLabel: '8.5 × 14 in' },
  { name: 'Tabloid', widthIn: 11, heightIn: 17, inLabel: '11 × 17 in' },
  { name: 'Executive', widthIn: 7.25, heightIn: 10.5, inLabel: '7.25 × 10.5 in' },
  { name: 'Folio', widthIn: 8.5, heightIn: 13, inLabel: '8.5 × 13 in' },
  { name: 'A0', widthIn: 33.11, heightIn: 46.81, metric: true, mmLabel: '841 × 1189 mm' },
  { name: 'A1', widthIn: 23.39, heightIn: 33.11, metric: true, mmLabel: '594 × 841 mm' },
  { name: 'A2', widthIn: 16.54, heightIn: 23.39, metric: true, mmLabel: '420 × 594 mm' },
  { name: 'A3', widthIn: 11.69, heightIn: 16.54, metric: true, mmLabel: '297 × 420 mm' },
  { name: 'A4', widthIn: 8.27, heightIn: 11.69, metric: true, mmLabel: '210 × 297 mm' },
  { name: 'A5', widthIn: 5.83, heightIn: 8.27, metric: true, mmLabel: '148 × 210 mm' },
  { name: 'A6', widthIn: 4.13, heightIn: 5.83, metric: true, mmLabel: '105 × 148 mm' },
  { name: 'B4', widthIn: 9.84, heightIn: 13.9, metric: true, mmLabel: '250 × 353 mm' },
  { name: 'B5', widthIn: 6.93, heightIn: 9.84, metric: true, mmLabel: '176 × 250 mm' },
];

export function formatPagePaperSize(
  widthPt: number,
  heightPt: number,
  rotation = 0
): PagePaperSizeInfo {
  const normRot = ((Math.round(rotation) % 360) + 360) % 360;
  const swap = normRot === 90 || normRot === 270;
  const wPt = Math.max(1, swap ? heightPt : widthPt);
  const hPt = Math.max(1, swap ? widthPt : heightPt);

  const widthIn = wPt / 72;
  const heightIn = hPt / 72;
  const widthMm = widthIn * 25.4;
  const heightMm = heightIn * 25.4;

  const orientation: PagePaperSizeInfo['orientation'] =
    Math.abs(wPt - hPt) < 1 ? 'Square' : wPt > hPt ? 'Landscape' : 'Portrait';

  const shortIn = Math.min(widthIn, heightIn);
  const longIn = Math.max(widthIn, heightIn);
  const toleranceIn = 0.14;

  let matched: (typeof STANDARD_PAPER_SIZES)[number] | null = null;
  for (const preset of STANDARD_PAPER_SIZES) {
    if (
      Math.abs(shortIn - preset.widthIn) <= toleranceIn &&
      Math.abs(longIn - preset.heightIn) <= toleranceIn
    ) {
      matched = preset;
      break;
    }
  }

  const formatNum = (n: number) => (Number.isInteger(n) || Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1));
  const inDims = `${formatNum(widthIn)} × ${formatNum(heightIn)} in`;
  const mmDims = `${Math.round(widthMm)} × ${Math.round(heightMm)} mm`;

  let label = inDims;
  if (matched) {
    const isLandscape = orientation === 'Landscape';
    if (matched.metric && matched.mmLabel) {
      const [sm, lg] = matched.mmLabel.replace(' mm', '').split(' × ');
      label = `${matched.name} · ${isLandscape ? `${lg} × ${sm}` : `${sm} × ${lg}`} mm`;
    } else if (matched.inLabel) {
      const [si, li] = matched.inLabel.replace(' in', '').split(' × ');
      label = `${matched.name} · ${isLandscape ? `${li} × ${si}` : `${si} × ${li}`} in`;
    } else {
      label = matched.name;
    }
  }

  const detail = `${matched ? `${matched.name} · ` : ''}${orientation} · ${inDims} (${mmDims}) · ${Math.round(wPt)} × ${Math.round(hPt)} pt`;

  return {
    name: matched?.name ?? null,
    label,
    widthIn: Math.round(widthIn * 100) / 100,
    heightIn: Math.round(heightIn * 100) / 100,
    widthMm: Math.round(widthMm),
    heightMm: Math.round(heightMm),
    orientation,
    detail,
  };
}

