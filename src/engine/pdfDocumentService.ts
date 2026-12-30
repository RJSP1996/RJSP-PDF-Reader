import {
  GlobalWorkerOptions,
  PasswordResponses,
  getDocument,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type {
  PdfAttachmentItem,
  PdfDocumentMetadata,
  PdfOutlineNode,
} from '../types/pdf';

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

  return {
    proxy,
    pageCount,
    metadata,
    outline,
    attachments,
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
