import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import type { PdfAnnotation, UserBookmark } from '../types/pdf';
import { hexToRgbNorm } from './pdfUtils';

const RJSP_MARKER_SUBJECT_PREFIX = 'RJSP_STATE_V1:';

export interface EmbeddedRjspState {
  annotations: PdfAnnotation[];
  bookmarks: UserBookmark[];
}

export function extractEmbeddedRjspState(subject: string): EmbeddedRjspState | null {
  const idx = subject.indexOf(RJSP_MARKER_SUBJECT_PREFIX);
  if (idx === -1) return null;
  try {
    const raw = subject.slice(idx + RJSP_MARKER_SUBJECT_PREFIX.length);
    const parsed = JSON.parse(raw);
    return {
      annotations: Array.isArray(parsed.annotations) ? parsed.annotations : [],
      bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [],
    };
  } catch {
    return null;
  }
}

export async function savePdfWithEdits(
  originalBytes: Uint8Array,
  options: {
    annotations: PdfAnnotation[];
    bookmarks: UserBookmark[];
    pageRotations: Record<number, number>;
    compress?: boolean;
  }
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(originalBytes, { ignoreEncryption: true });
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const pages = pdfDoc.getPages();

  // Apply page rotations
  for (let i = 0; i < pages.length; i++) {
    const pageNum = i + 1;
    const extraRot = options.pageRotations[pageNum] ?? 0;
    if (extraRot !== 0) {
      const current = pages[i].getRotation().angle;
      pages[i].setRotation(degrees((current + extraRot) % 360));
    }
  }

  // Render annotations directly into PDF page streams so any viewer displays them
  for (const ann of options.annotations) {
    const page = pages[ann.pageNumber - 1];
    if (!page) continue;
    const { width, height } = page.getSize();
    const color = hexToRgbNorm(ann.color);
    const pdfColor = rgb(color.r, color.g, color.b);

    const x = ann.x * width;
    const w = Math.max(2, ann.width * width);
    const h = Math.max(2, ann.height * height);
    // Convert top-down normalized coordinates to bottom-up PDF coordinates
    const yBottom = height - (ann.y + ann.height) * height;
    const yTop = height - ann.y * height;

    switch (ann.type) {
      case 'highlight':
        page.drawRectangle({
          x,
          y: yBottom,
          width: w,
          height: h,
          color: pdfColor,
          opacity: Math.min(0.45, ann.opacity),
        });
        break;
      case 'underline':
        page.drawLine({
          start: { x, y: yBottom + 1 },
          end: { x: x + w, y: yBottom + 1 },
          thickness: Math.max(1.5, ann.strokeWidth),
          color: pdfColor,
          opacity: ann.opacity,
        });
        break;
      case 'strikethrough':
        page.drawLine({
          start: { x, y: yBottom + h / 2 },
          end: { x: x + w, y: yBottom + h / 2 },
          thickness: Math.max(1.5, ann.strokeWidth),
          color: pdfColor,
          opacity: ann.opacity,
        });
        break;
      case 'rectangle':
        page.drawRectangle({
          x,
          y: yBottom,
          width: w,
          height: h,
          borderColor: pdfColor,
          borderWidth: Math.max(1.5, ann.strokeWidth),
          opacity: ann.opacity,
        });
        break;
      case 'circle':
        page.drawEllipse({
          x: x + w / 2,
          y: yBottom + h / 2,
          xScale: w / 2,
          yScale: h / 2,
          borderColor: pdfColor,
          borderWidth: Math.max(1.5, ann.strokeWidth),
          opacity: ann.opacity,
        });
        break;
      case 'line':
      case 'arrow': {
        if (ann.points && ann.points.length >= 2) {
          const p0 = ann.points[0];
          const p1 = ann.points[ann.points.length - 1];
          const sx = p0.x * width;
          const sy = height - p0.y * height;
          const ex = p1.x * width;
          const ey = height - p1.y * height;
          page.drawLine({
            start: { x: sx, y: sy },
            end: { x: ex, y: ey },
            thickness: Math.max(1.5, ann.strokeWidth),
            color: pdfColor,
            opacity: ann.opacity,
          });
          if (ann.type === 'arrow') {
            const angle = Math.atan2(ey - sy, ex - sx);
            const headLen = 10;
            page.drawLine({
              start: { x: ex, y: ey },
              end: {
                x: ex - headLen * Math.cos(angle - Math.PI / 6),
                y: ey - headLen * Math.sin(angle - Math.PI / 6),
              },
              thickness: Math.max(1.5, ann.strokeWidth),
              color: pdfColor,
              opacity: ann.opacity,
            });
            page.drawLine({
              start: { x: ex, y: ey },
              end: {
                x: ex - headLen * Math.cos(angle + Math.PI / 6),
                y: ey - headLen * Math.sin(angle + Math.PI / 6),
              },
              thickness: Math.max(1.5, ann.strokeWidth),
              color: pdfColor,
              opacity: ann.opacity,
            });
          }
        }
        break;
      }
      case 'freehand': {
        if (ann.points && ann.points.length >= 2) {
          for (let k = 1; k < ann.points.length; k++) {
            const a = ann.points[k - 1];
            const b = ann.points[k];
            page.drawLine({
              start: { x: a.x * width, y: height - a.y * height },
              end: { x: b.x * width, y: height - b.y * height },
              thickness: Math.max(1.5, ann.strokeWidth),
              color: pdfColor,
              opacity: ann.opacity,
            });
          }
        }
        break;
      }
      case 'text': {
        if (ann.text) {
          page.drawText(ann.text, {
            x,
            y: yTop - 12,
            size: 11,
            font,
            color: pdfColor,
            opacity: ann.opacity,
            maxWidth: Math.max(140, w),
          });
        }
        break;
      }
      case 'note': {
        const noteSize = 18;
        page.drawRectangle({
          x,
          y: yTop - noteSize,
          width: noteSize,
          height: noteSize,
          color: pdfColor,
          opacity: 0.9,
          borderColor: rgb(0.15, 0.15, 0.18),
          borderWidth: 1,
        });
        if (ann.text) {
          page.drawText(ann.text.slice(0, 80), {
            x: x + noteSize + 6,
            y: yTop - 12,
            size: 8.5,
            font,
            color: rgb(0.15, 0.17, 0.2),
            maxWidth: 180,
          });
        }
        break;
      }
    }
  }

  // Persist structured editable state inside Subject metadata so reopening in RJSP preserves editable layers
  const baseSubject = (pdfDoc.getSubject() || '').split(RJSP_MARKER_SUBJECT_PREFIX)[0].trim();
  const payload = JSON.stringify({
    annotations: options.annotations,
    bookmarks: options.bookmarks,
  });
  pdfDoc.setSubject(
    baseSubject ? `${baseSubject} ${RJSP_MARKER_SUBJECT_PREFIX}${payload}` : `${RJSP_MARKER_SUBJECT_PREFIX}${payload}`
  );

  return pdfDoc.save({ useObjectStreams: options.compress !== false });
}

export async function mergePdfBuffers(buffers: Uint8Array[]): Promise<Uint8Array> {
  const merged = await PDFDocument.create();
  merged.setCreator('RJSP PDF Reader');
  for (const buf of buffers) {
    const src = await PDFDocument.load(buf, { ignoreEncryption: true });
    const copied = await merged.copyPages(src, src.getPageIndices());
    copied.forEach((p) => merged.addPage(p));
  }
  return merged.save({ useObjectStreams: true });
}

export async function rebuildPdfWithOrder(
  sourceBytes: Uint8Array,
  pageOrder: Array<{ pageNumber: number; rotationDelta?: number }>
): Promise<Uint8Array> {
  const src = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const out = await PDFDocument.create();
  const indices = pageOrder.map((p) => p.pageNumber - 1);
  const copied = await out.copyPages(src, indices);
  copied.forEach((page, idx) => {
    const delta = pageOrder[idx].rotationDelta ?? 0;
    if (delta !== 0) {
      page.setRotation(degrees((page.getRotation().angle + delta) % 360));
    }
    out.addPage(page);
  });
  return out.save({ useObjectStreams: true });
}

export async function extractPagesAsPdf(
  sourceBytes: Uint8Array,
  pageNumbers: number[]
): Promise<Uint8Array> {
  return rebuildPdfWithOrder(
    sourceBytes,
    pageNumbers.map((pageNumber) => ({ pageNumber }))
  );
}

export async function compressPdfBytes(sourceBytes: Uint8Array): Promise<Uint8Array> {
  const src = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  return src.save({
    useObjectStreams: true,
    addDefaultPage: false,
    objectsPerTick: 100,
  });
}

export async function createPdfFromLocalFiles(
  files: Array<{ name: string; type: string; bytes: Uint8Array }>
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Created with RJSP PDF Reader');
  doc.setCreator('RJSP PDF Reader');
  const font = await doc.embedFont(StandardFonts.Helvetica);

  for (const file of files) {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.png') || file.type === 'image/png') {
      const img = await doc.embedPng(file.bytes);
      const page = doc.addPage([Math.max(300, img.width), Math.max(300, img.height)]);
      page.drawImage(img, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
    } else if (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || file.type === 'image/jpeg') {
      const img = await doc.embedJpg(file.bytes);
      const page = doc.addPage([Math.max(300, img.width), Math.max(300, img.height)]);
      page.drawImage(img, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
    } else if (lower.endsWith('.txt') || lower.endsWith('.md') || file.type.startsWith('text/')) {
      const text = new TextDecoder().decode(file.bytes);
      const lines = text.split(/\r?\n/);
      let page = doc.addPage([612, 792]);
      let y = 744;
      page.drawText(file.name, { x: 48, y, size: 12, font, color: rgb(0.15, 0.17, 0.22) });
      y -= 24;
      for (const line of lines) {
        if (y < 48) {
          page = doc.addPage([612, 792]);
          y = 744;
        }
        page.drawText(line.slice(0, 92), {
          x: 48,
          y,
          size: 10,
          font,
          color: rgb(0.18, 0.2, 0.25),
        });
        y -= 15;
      }
    }
  }

  if (doc.getPageCount() === 0) {
    throw new Error('No supported PNG, JPEG, or text files were selected.');
  }

  return doc.save({ useObjectStreams: true });
}
