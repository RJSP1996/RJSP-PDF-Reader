import {
  GlobalWorkerOptions,
  PasswordResponses,
  getDocument,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type {
  PdfAnnotation,
  PdfAttachmentItem,
  PdfDocumentMetadata,
  PdfFormField,
  PdfOutlineNode,
  PdfPageLink,
} from '../types/pdf';
import { sanitizeSafeExternalUrl } from './pdfUtils';

GlobalWorkerOptions.workerSrc = workerUrl;

export class PdfPasswordRequiredError extends Error {
  public readonly incorrectPassword: boolean;
  constructor(incorrectPassword: boolean) {
    super(incorrectPassword ? 'Incorrect password for encrypted PDF.' : 'PDF is password-protected.');
    this.name = 'PdfPasswordRequiredError';
    this.incorrectPassword = incorrectPassword;
  }
}

export interface LoadedPdfHandle {
  proxy: PDFDocumentProxy;
  pageCount: number;
  metadata: PdfDocumentMetadata;
  outline: PdfOutlineNode[];
  attachments: PdfAttachmentItem[];
  formFields: PdfFormField[];
  initialFormValues: Record<string, string | boolean>;
  pageDimensions: Array<{ width: number; height: number }>;
  pagesText: Array<{ pageNumber: number; text: string }>;
}

function cleanPdfDate(raw?: string): string {
  if (!raw) return '—';
  // PDF date format: D:YYYYMMDDHHmmSS...
  const match = raw.match(/D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?/);
  if (!match) return raw;
  const [, y, m = '01', d = '01', hh = '00', mm = '00'] = match;
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

async function resolveOutlineTree(
  proxy: PDFDocumentProxy,
  items: any[] | null,
  prefix = 'outline'
): Promise<PdfOutlineNode[]> {
  if (!items || items.length === 0) return [];
  const nodes: PdfOutlineNode[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    let pageNumber: number | null = null;
    try {
      if (typeof item.dest === 'string') {
        const dest = await proxy.getDestination(item.dest);
        if (Array.isArray(dest) && dest[0]) {
          pageNumber = (await proxy.getPageIndex(dest[0])) + 1;
        }
      } else if (Array.isArray(item.dest) && item.dest[0]) {
        pageNumber = (await proxy.getPageIndex(item.dest[0])) + 1;
      }
    } catch {
      pageNumber = null;
    }

    const id = `${prefix}-${i}`;
    const children = await resolveOutlineTree(proxy, item.items, id);
    nodes.push({
      id,
      title: String(item.title || 'Untitled Section'),
      pageNumber,
      children,
    });
  }
  return nodes;
}

export async function loadPdfDocument(
  bytes: Uint8Array,
  options?: { password?: string }
): Promise<LoadedPdfHandle> {
  // Always copy buffer before passing to PDF.js worker so the original Uint8Array stays intact for saving/editing
  const dataCopy = new Uint8Array(bytes);
  const pwTracker: { state: 'none' | 'need' | 'incorrect' } = { state: 'none' };

  const loadingTask = getDocument({
    data: dataCopy,
    password: options?.password,
    cMapUrl: './pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: './pdfjs/standard_fonts/',
    iccUrl: './pdfjs/iccs/',
    wasmUrl: './pdfjs/wasm/',
    useSystemFonts: true,
  });

  loadingTask.onPassword = (_updatePassword: (pw: string) => void, reason: number) => {
    pwTracker.state = reason === PasswordResponses.INCORRECT_PASSWORD ? 'incorrect' : 'need';
    loadingTask.destroy();
  };

  let proxy: PDFDocumentProxy;
  try {
    proxy = await loadingTask.promise;
  } catch (err: any) {
    if (pwTracker.state !== 'none' || err?.name === 'PasswordException') {
      const incorrect =
        pwTracker.state === 'incorrect' || err?.code === PasswordResponses.INCORRECT_PASSWORD;
      throw new PdfPasswordRequiredError(incorrect);
    }
    throw new Error(
      err?.message ? `Unable to open PDF: ${err.message}` : 'Corrupted or invalid PDF file.'
    );
  }

  const pageCount = proxy.numPages;

  // Read metadata
  let metaInfo: Record<string, any> = {};
  let formatVersion = '1.7';
  try {
    const metaResult = await proxy.getMetadata();
    metaInfo = (metaResult.info as Record<string, any>) || {};
    formatVersion = metaInfo.PDFFormatVersion ? String(metaInfo.PDFFormatVersion) : '1.7';
  } catch {
    // Graceful fallback if metadata stream is missing
  }

  const metadata: PdfDocumentMetadata = {
    title: metaInfo.Title ? String(metaInfo.Title) : '',
    author: metaInfo.Author ? String(metaInfo.Author) : '',
    subject: metaInfo.Subject ? String(metaInfo.Subject) : '',
    keywords: metaInfo.Keywords ? String(metaInfo.Keywords) : '',
    creator: metaInfo.Creator ? String(metaInfo.Creator) : '',
    producer: metaInfo.Producer ? String(metaInfo.Producer) : '',
    creationDate: cleanPdfDate(metaInfo.CreationDate),
    modificationDate: cleanPdfDate(metaInfo.ModDate),
    pdfVersion: formatVersion,
    fileSize: bytes.byteLength,
    pageCount,
    isEncrypted: Boolean(options?.password),
  };

  // Read page dimensions (first up to 250 pages fast-sampled, rest extrapolated for huge docs)
  const pageDimensions: Array<{ width: number; height: number }> = [];
  const sampleLimit = Math.min(pageCount, 120);
  let fallbackDim = { width: 612, height: 792 };
  for (let p = 1; p <= sampleLimit; p++) {
    const page: PDFPageProxy = await proxy.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    fallbackDim = { width: vp.width, height: vp.height };
    pageDimensions.push(fallbackDim);
  }
  for (let p = sampleLimit + 1; p <= pageCount; p++) {
    pageDimensions.push(fallbackDim);
  }

  // Extract outline & attachments
  let outline: PdfOutlineNode[] = [];
  try {
    const rawOutline = await proxy.getOutline();
    outline = await resolveOutlineTree(proxy, rawOutline);
  } catch {
    outline = [];
  }

  let attachments: PdfAttachmentItem[] = [];
  try {
    const rawAttachments = await proxy.getAttachments();
    if (rawAttachments) {
      attachments = Object.entries(rawAttachments).map(([name, entry]: [string, any]) => ({
        name: String(entry?.filename || name),
        size: entry?.content?.byteLength ?? 0,
        content: entry?.content instanceof Uint8Array ? entry.content : new Uint8Array(),
      }));
    }
  } catch {
    attachments = [];
  }

  // Extract text lazily/fast for search indexing (up to 300 pages upfront, on-demand beyond)
  const pagesText: Array<{ pageNumber: number; text: string }> = [];
  const textPreload = Math.min(pageCount, 300);
  for (let p = 1; p <= textPreload; p++) {
    try {
      const page = await proxy.getPage(p);
      const tc = await page.getTextContent();
      const str = tc.items
        .map((it: any) => ('str' in it ? it.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      pagesText.push({ pageNumber: p, text: str });
    } catch {
      pagesText.push({ pageNumber: p, text: '' });
    }
  }

  // Extract interactive AcroForm widgets (up to first 200 pages)
  const formFields: PdfFormField[] = [];
  const initialFormValues: Record<string, string | boolean> = {};
  const formLimit = Math.min(pageCount, 200);
  for (let p = 1; p <= formLimit; p++) {
    try {
      const page = await proxy.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const annots = await page.getAnnotations({ intent: 'display' });
      for (let i = 0; i < annots.length; i++) {
        const a: any = annots[i];
        if (a?.subtype !== 'Widget' || !a?.fieldName || !Array.isArray(a?.rect) || a.rect.length < 4) {
          continue;
        }
        // Skip pure push buttons
        if (a.fieldType === 'Btn' && !a.checkBox && !a.radioButton) continue;

        const [vx1, vy1] = vp.convertToViewportPoint(a.rect[0], a.rect[1]);
        const [vx2, vy2] = vp.convertToViewportPoint(a.rect[2], a.rect[3]);
        const minX = Math.min(vx1, vx2);
        const minY = Math.min(vy1, vy2);
        const maxX = Math.max(vx1, vx2);
        const maxY = Math.max(vy1, vy2);
        const w = Math.max(1, vp.width);
        const h = Math.max(1, vp.height);

        const rect = {
          x: Math.max(0, Math.min(1, minX / w)),
          y: Math.max(0, Math.min(1, minY / h)),
          width: Math.max(0.01, Math.min(1, (maxX - minX) / w)),
          height: Math.max(0.01, Math.min(1, (maxY - minY) / h)),
        };

        const fieldName = String(a.fieldName);
        if (a.fieldType === 'Tx') {
          const val = a.fieldValue != null ? String(a.fieldValue) : '';
          if (!(fieldName in initialFormValues)) initialFormValues[fieldName] = val;
          formFields.push({
            id: `ff-${p}-${i}-${a.id || fieldName}`,
            pageNumber: p,
            fieldName,
            fieldType: 'text',
            rect,
            value: val,
            multiline: Boolean(a.multiLine),
            readOnly: Boolean(a.readOnly),
          });
        } else if (a.fieldType === 'Btn' && a.checkBox) {
          const checked = Boolean(a.fieldValue && String(a.fieldValue) !== 'Off');
          if (!(fieldName in initialFormValues)) initialFormValues[fieldName] = checked;
          formFields.push({
            id: `ff-${p}-${i}-${a.id || fieldName}`,
            pageNumber: p,
            fieldName,
            fieldType: 'checkbox',
            rect,
            value: checked,
            exportValue: a.exportValue ? String(a.exportValue) : 'Yes',
            readOnly: Boolean(a.readOnly),
          });
        } else if (a.fieldType === 'Btn' && a.radioButton) {
          const exportVal = a.buttonValue ? String(a.buttonValue) : a.exportValue ? String(a.exportValue) : `opt${i}`;
          const curVal = a.fieldValue ? String(a.fieldValue) : '';
          if (!(fieldName in initialFormValues)) initialFormValues[fieldName] = curVal;
          formFields.push({
            id: `ff-${p}-${i}-${a.id || fieldName}`,
            pageNumber: p,
            fieldName,
            fieldType: 'radio',
            rect,
            value: curVal,
            exportValue: exportVal,
            readOnly: Boolean(a.readOnly),
          });
        } else if (a.fieldType === 'Ch') {
          const opts: string[] = Array.isArray(a.options)
            ? a.options.map((o: any) => String(o?.displayValue ?? o?.exportValue ?? o ?? ''))
            : [];
          const val = Array.isArray(a.fieldValue)
            ? String(a.fieldValue[0] ?? '')
            : a.fieldValue != null
            ? String(a.fieldValue)
            : opts[0] ?? '';
          if (!(fieldName in initialFormValues)) initialFormValues[fieldName] = val;
          formFields.push({
            id: `ff-${p}-${i}-${a.id || fieldName}`,
            pageNumber: p,
            fieldName,
            fieldType: 'select',
            rect,
            value: val,
            options: opts,
            readOnly: Boolean(a.readOnly),
          });
        }
      }
    } catch {
      // Skip malformed widget annotations on page
    }
  }

  return {
    proxy,
    pageCount,
    metadata,
    outline,
    attachments,
    formFields,
    initialFormValues,
    pageDimensions,
    pagesText,
  };
}

export async function extractRemainingSearchText(
  proxy: PDFDocumentProxy,
  existing: Array<{ pageNumber: number; text: string }>,
  signal?: AbortSignal
): Promise<Array<{ pageNumber: number; text: string }>> {
  const result = [...existing];
  for (let p = existing.length + 1; p <= proxy.numPages; p++) {
    if (signal?.aborted) break;
    try {
      const page = await proxy.getPage(p);
      const tc = await page.getTextContent();
      const str = tc.items
        .map((it: any) => ('str' in it ? it.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      result.push({ pageNumber: p, text: str });
    } catch {
      result.push({ pageNumber: p, text: '' });
    }
  }
  return result;
}

export async function extractPageLinks(
  proxy: PDFDocumentProxy,
  pageNumber: number,
  extraRotation = 0
): Promise<PdfPageLink[]> {
  try {
    const page = await proxy.getPage(pageNumber);
    const effectiveRotation = (page.rotate + extraRotation) % 360;
    const vp = page.getViewport({ scale: 1, rotation: effectiveRotation });
    const annots = await page.getAnnotations({ intent: 'display' });
    const links: PdfPageLink[] = [];
    const w = Math.max(1, vp.width);
    const h = Math.max(1, vp.height);

    for (let i = 0; i < annots.length; i++) {
      const a: any = annots[i];
      if (a?.subtype !== 'Link' || !Array.isArray(a.rect) || a.rect.length < 4) continue;

      const [vx1, vy1] = vp.convertToViewportPoint(a.rect[0], a.rect[1]);
      const [vx2, vy2] = vp.convertToViewportPoint(a.rect[2], a.rect[3]);
      const minX = Math.min(vx1, vx2);
      const minY = Math.min(vy1, vy2);
      const maxX = Math.max(vx1, vx2);
      const maxY = Math.max(vy1, vy2);

      const rect = {
        x: Math.max(0, Math.min(1, minX / w)),
        y: Math.max(0, Math.min(1, minY / h)),
        width: Math.max(0.01, Math.min(1, (maxX - minX) / w)),
        height: Math.max(0.01, Math.min(1, (maxY - minY) / h)),
      };

      const safeUrl = sanitizeSafeExternalUrl(a.url || a.unsafeUrl);
      if (safeUrl) {
        links.push({
          id: `lnk-${pageNumber}-${i}`,
          rect,
          url: safeUrl,
          title: safeUrl,
        });
        continue;
      }

      if (a.dest) {
        let destPage: number | undefined;
        try {
          const resolved =
            typeof a.dest === 'string' ? await proxy.getDestination(a.dest) : a.dest;
          if (Array.isArray(resolved) && resolved[0]) {
            destPage = (await proxy.getPageIndex(resolved[0])) + 1;
          }
        } catch {
          destPage = undefined;
        }
        if (destPage && destPage >= 1 && destPage <= proxy.numPages) {
          links.push({
            id: `lnk-${pageNumber}-${i}`,
            rect,
            destPage,
            title: `Jump to page ${destPage}`,
          });
        }
      }
    }

    return links;
  } catch {
    return [];
  }
}

export async function exportPageAsImage(
  proxy: PDFDocumentProxy,
  pageNumber: number,
  format: 'png' | 'jpeg',
  extraRotation = 0,
  dpiScale = 2
): Promise<Blob> {
  const page = await proxy.getPage(pageNumber);
  const rotation = (page.rotate + extraRotation) % 360;
  const viewport = page.getViewport({ scale: dpiScale, rotation });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvas, canvasContext: ctx, viewport }).promise;

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode exported page image.'));
      },
      format === 'png' ? 'image/png' : 'image/jpeg',
      0.94
    );
  });
}

/**
 * Renders a compact JPEG data URL thumbnail (default max width 220px) for caching
 * inside the offline IndexedDB Recent Documents store.
 */
export async function renderPageThumbnailDataUrl(
  proxy: PDFDocumentProxy,
  pageNumber = 1,
  maxWidth = 220,
  quality = 0.72
): Promise<string | undefined> {
  if (typeof document === 'undefined' || pageNumber < 1 || pageNumber > proxy.numPages) {
    return undefined;
  }
  try {
    const page = await proxy.getPage(pageNumber);
    const baseViewport = page.getViewport({ scale: 1, rotation: page.rotate });
    const scale = Math.min(1, Math.max(0.1, maxWidth / Math.max(1, baseViewport.width)));
    const viewport = page.getViewport({ scale, rotation: page.rotate });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    return canvas.toDataURL('image/jpeg', quality);
  } catch {
    return undefined;
  }
}

/**
 * Renders any page containing 'redact' annotations into a flat 2x DPI PNG image
 * with solid black rectangles burned over redacted coordinates so underlying text
 * and vectors are physically removed when replacing the PDF page.
 */
export async function renderRedactedPagesToPng(
  workingPdfBytes: Uint8Array,
  annotations: PdfAnnotation[],
  dpiScale = 2
): Promise<Record<number, Uint8Array>> {
  const redactsByPage = new Map<number, PdfAnnotation[]>();
  for (const ann of annotations) {
    if (ann.type !== 'redact') continue;
    const list = redactsByPage.get(ann.pageNumber) ?? [];
    list.push(ann);
    redactsByPage.set(ann.pageNumber, list);
  }
  if (redactsByPage.size === 0 || typeof document === 'undefined') {
    return {};
  }

  const loadingTask = getDocument({
    data: workingPdfBytes.slice(),
    cMapUrl: './pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: './pdfjs/standard_fonts/',
    iccUrl: './pdfjs/iccs/',
    wasmUrl: './pdfjs/wasm/',
  });
  const proxy = await loadingTask.promise;
  const output: Record<number, Uint8Array> = {};

  try {
    for (const [pageNumber, pageRedacts] of redactsByPage.entries()) {
      if (pageNumber < 1 || pageNumber > proxy.numPages) continue;
      const page = await proxy.getPage(pageNumber);
      const viewport = page.getViewport({ scale: dpiScale, rotation: page.rotate });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;

      // Burn opaque black redaction bars into raster pixels
      ctx.fillStyle = '#000000';
      for (const ann of pageRedacts) {
        const rects =
          ann.rects && ann.rects.length > 0
            ? ann.rects
            : [{ x: ann.x, y: ann.y, width: ann.width, height: ann.height }];
        for (const r of rects) {
          const rx = Math.max(0, Math.floor(r.x * canvas.width));
          const ry = Math.max(0, Math.floor(r.y * canvas.height));
          const rw = Math.max(4, Math.ceil(r.width * canvas.width));
          const rh = Math.max(4, Math.ceil(r.height * canvas.height));
          ctx.fillRect(rx, ry, rw, rh);
        }
      }

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to encode redacted page.'))),
          'image/png'
        );
      });
      output[pageNumber] = new Uint8Array(await blob.arrayBuffer());
    }
  } finally {
    await Promise.resolve(proxy.cleanup?.()).catch(() => {});
    await Promise.resolve((proxy as any).destroy?.()).catch(() => {});
  }

  return output;
}
