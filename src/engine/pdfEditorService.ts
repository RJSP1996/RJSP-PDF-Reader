import {
  PDFArray,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFString,
  StandardFonts,
  degrees,
  rgb,
  type PDFFont,
} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { PdfAnnotation, UserBookmark } from '../types/pdf';
import { hexToRgbNorm } from './pdfUtils';
import {
  buildBookletSpreads,
  chunkIntoSheets,
  computePosterTileGrid,
  computeSheetCellRects,
  fitPageInCell,
  getMarginPoints,
  getPaperDimensionsPt,
  shouldAutoRotatePage,
  type BookletBinding,
  type BookletSubset,
  type PrintMarginPreset,
  type PrintNUp,
  type PrintOrientation,
  type PrintPaperSize,
  type PrintScaleMode,
} from './printLayoutUtils';

const fontkitRegisteredDocs = new WeakSet<PDFDocument>();

function pickStandardFallback(
  fontFamily: string | undefined,
  bold = false,
  italic = false
): StandardFonts {
  const lower = (fontFamily || '').toLowerCase();
  if (
    lower.includes('times') ||
    lower.includes('georgia') ||
    lower.includes('serif') ||
    lower.includes('garamond') ||
    lower.includes('cambria')
  ) {
    if (bold && italic) return StandardFonts.TimesRomanBoldItalic;
    if (bold) return StandardFonts.TimesRomanBold;
    if (italic) return StandardFonts.TimesRomanItalic;
    return StandardFonts.TimesRoman;
  }
  if (
    lower.includes('courier') ||
    lower.includes('consolas') ||
    lower.includes('mono') ||
    lower.includes('code')
  ) {
    if (bold && italic) return StandardFonts.CourierBoldOblique;
    if (bold) return StandardFonts.CourierBold;
    if (italic) return StandardFonts.CourierOblique;
    return StandardFonts.Courier;
  }
  if (bold && italic) return StandardFonts.HelveticaBoldOblique;
  if (bold) return StandardFonts.HelveticaBold;
  if (italic) return StandardFonts.HelveticaOblique;
  return StandardFonts.Helvetica;
}

async function resolveCustomOrStandardFont(
  pdfDoc: PDFDocument,
  fontFamily: string | undefined,
  fontBytesMap: Record<string, Uint8Array> | undefined,
  cache: Map<string, PDFFont>,
  bold = false,
  italic = false
): Promise<PDFFont> {
  const key = `${fontFamily || 'Helvetica'}::${bold ? 'b' : 'r'}${italic ? 'i' : ''}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const customBytes = fontFamily && fontBytesMap ? fontBytesMap[fontFamily] : undefined;
  if (customBytes && customBytes.byteLength > 0 && !bold && !italic) {
    if (!fontkitRegisteredDocs.has(pdfDoc)) {
      pdfDoc.registerFontkit(fontkit);
      fontkitRegisteredDocs.add(pdfDoc);
    }
    try {
      const embedded = await pdfDoc.embedFont(customBytes, { subset: true });
      cache.set(key, embedded);
      return embedded;
    } catch {
      try {
        const embedded = await pdfDoc.embedFont(customBytes, { subset: false });
        cache.set(key, embedded);
        return embedded;
      } catch {
        // Fallback to nearest StandardFont if system font table cannot be embedded
      }
    }
  }

  const stdEnum = pickStandardFallback(fontFamily, bold, italic);
  const stdKey = `__std__${stdEnum}`;
  let stdFont = cache.get(stdKey);
  if (!stdFont) {
    stdFont = await pdfDoc.embedFont(stdEnum);
    cache.set(stdKey, stdFont);
  }
  cache.set(key, stdFont);
  return stdFont;
}

const RJSP_MARKER_SUBJECT_PREFIX = 'RJSP_STATE_V1:';
const RJSP_ANNOT_PREFIX = 'rjsp-ann-';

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

function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; isPng: boolean } | null {
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/i);
  if (!match) return null;
  const isPng = match[1].toLowerCase() === 'png';
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { bytes, isPng };
}

function stripPreviousRjspAnnots(pdfDoc: PDFDocument, page: ReturnType<PDFDocument['getPages']>[number]): void {
  const annotsObj = page.node.Annots();
  if (!annotsObj) return;
  const keepRefs: any[] = [];
  for (let i = 0; i < annotsObj.size(); i++) {
    const ref = annotsObj.get(i);
    const dict = pdfDoc.context.lookup(ref) as any;
    const nm = dict?.get?.(PDFName.of('NM'));
    const nmStr = nm?.decodeText ? nm.decodeText() : '';
    if (!nmStr.startsWith(RJSP_ANNOT_PREFIX)) {
      keepRefs.push(ref);
    }
  }
  const nextArr = pdfDoc.context.obj(keepRefs);
  page.node.set(PDFName.of('Annots'), nextArr);
}

function attachNativeAnnot(
  pdfDoc: PDFDocument,
  page: ReturnType<PDFDocument['getPages']>[number],
  ann: PdfAnnotation,
  rect: [number, number, number, number],
  color: { r: number; g: number; b: number },
  pageHeight: number,
  pageWidth: number
): void {
  const nm = PDFString.of(`${RJSP_ANNOT_PREFIX}${ann.id}`);
  const tAuthor = PDFString.of(ann.author || 'RJSP User');
  const contents = PDFString.of(ann.text || (ann.type === 'signature' ? 'Signature' : ''));
  const base: Record<string, any> = {
    Type: PDFName.of('Annot'),
    NM: nm,
    T: tAuthor,
    Rect: rect,
    F: 4, // Print flag
    C: [color.r, color.g, color.b],
    CA: Math.min(1, Math.max(0.1, ann.opacity)),
    Contents: contents,
  };

  let annotDict: Record<string, any> | null = null;
  const [x1, y1, x2, y2] = rect;

  const quadPoints: number[] = [];
  if (ann.rects && ann.rects.length > 0) {
    for (const r of ann.rects) {
      const rx1 = Math.max(0, r.x * pageWidth);
      const rx2 = Math.min(pageWidth, (r.x + r.width) * pageWidth);
      const ry1 = Math.max(0, pageHeight - (r.y + r.height) * pageHeight);
      const ry2 = Math.min(pageHeight, pageHeight - r.y * pageHeight);
      quadPoints.push(rx1, ry2, rx2, ry2, rx1, ry1, rx2, ry1);
    }
  } else {
    quadPoints.push(x1, y2, x2, y2, x1, y1, x2, y1);
  }

  switch (ann.type) {
    case 'highlight':
      annotDict = {
        ...base,
        Subtype: PDFName.of('Highlight'),
        CA: Math.min(0.45, ann.opacity),
        QuadPoints: quadPoints,
      };
      break;
    case 'underline':
      annotDict = {
        ...base,
        Subtype: PDFName.of('Underline'),
        QuadPoints: quadPoints,
      };
      break;
    case 'strikethrough':
      annotDict = {
        ...base,
        Subtype: PDFName.of('StrikeOut'),
        QuadPoints: quadPoints,
      };
      break;
    case 'note':
      annotDict = {
        ...base,
        Subtype: PDFName.of('Text'),
        Name: PDFName.of('Comment'),
        Open: false,
      };
      break;
    case 'text': {
      const daSize = Math.min(48, Math.max(8, Math.round(ann.fontSize ?? 11)));
      annotDict = {
        ...base,
        Subtype: PDFName.of('FreeText'),
        DA: PDFString.of(
          `/Helv ${daSize} Tf ${color.r.toFixed(2)} ${color.g.toFixed(2)} ${color.b.toFixed(2)} rg`
        ),
        Q: ann.textAlign === 'center' ? 1 : ann.textAlign === 'right' ? 2 : 0,
        BS: pdfDoc.context.obj({ W: 0 }),
      };
      break;
    }
    case 'rectangle':
      annotDict = {
        ...base,
        Subtype: PDFName.of('Square'),
        BS: pdfDoc.context.obj({ W: Math.max(1, ann.strokeWidth) }),
      };
      break;
    case 'circle':
      annotDict = {
        ...base,
        Subtype: PDFName.of('Circle'),
        BS: pdfDoc.context.obj({ W: Math.max(1, ann.strokeWidth) }),
      };
      break;
    case 'line':
    case 'arrow': {
      if (ann.points && ann.points.length >= 2) {
        const p0 = ann.points[0];
        const p1 = ann.points[ann.points.length - 1];
        annotDict = {
          ...base,
          Subtype: PDFName.of('Line'),
          L: [p0.x * pageWidth, pageHeight - p0.y * pageHeight, p1.x * pageWidth, pageHeight - p1.y * pageHeight],
          LE: [PDFName.of('None'), PDFName.of(ann.type === 'arrow' ? 'OpenArrow' : 'None')],
          BS: pdfDoc.context.obj({ W: Math.max(1, ann.strokeWidth) }),
        };
      }
      break;
    }
    case 'freehand': {
      if (ann.points && ann.points.length >= 2) {
        const inkCoords: number[] = [];
        for (const pt of ann.points) {
          inkCoords.push(pt.x * pageWidth, pageHeight - pt.y * pageHeight);
        }
        annotDict = {
          ...base,
          Subtype: PDFName.of('Ink'),
          InkList: [inkCoords],
          BS: pdfDoc.context.obj({ W: Math.max(1, ann.strokeWidth) }),
        };
      }
      break;
    }
    case 'stamp':
    case 'image':
    case 'signature':
      annotDict = {
        ...base,
        Subtype: PDFName.of('Stamp'),
        Name: PDFName.of(ann.stampLabel || (ann.type === 'image' ? 'Image' : 'Draft')),
      };
      break;
    case 'redact':
      annotDict = {
        ...base,
        Subtype: PDFName.of('Redact'),
        IC: [0, 0, 0],
        C: [0, 0, 0],
        CA: 1,
        Contents: PDFString.of(ann.text || 'Redacted'),
      };
      break;
  }

  if (!annotDict) return;
  const annotRef = pdfDoc.context.register(pdfDoc.context.obj(annotDict));
  let annots = page.node.Annots();
  if (!annots) {
    annots = pdfDoc.context.obj([]) as PDFArray;
    page.node.set(PDFName.of('Annots'), annots);
  }
  annots.push(annotRef);
}

export async function savePdfWithEdits(
  originalBytes: Uint8Array,
  options: {
    annotations: PdfAnnotation[];
    bookmarks: UserBookmark[];
    pageRotations: Record<number, number>;
    formValues?: Record<string, string | boolean>;
    compress?: boolean;
    fontBytesMap?: Record<string, Uint8Array>;
  }
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(originalBytes, { ignoreEncryption: true });
  const fontCache = new Map<string, PDFFont>();
  const font = await resolveCustomOrStandardFont(pdfDoc, 'Helvetica', undefined, fontCache, false);
  const boldFont = await resolveCustomOrStandardFont(pdfDoc, 'Helvetica', undefined, fontCache, true);
  const pages = pdfDoc.getPages();

  // Persist interactive AcroForm field values if present
  if (options.formValues && Object.keys(options.formValues).length > 0) {
    try {
      const form = pdfDoc.getForm();
      for (const [fieldName, val] of Object.entries(options.formValues)) {
        try {
          const field = form.getFieldMaybe(fieldName);
          if (!field) continue;
          const anyField = field as any;
          if (typeof anyField.setText === 'function') {
            anyField.setText(String(val ?? ''));
          } else if (typeof anyField.check === 'function' && typeof anyField.uncheck === 'function') {
            if (val) anyField.check();
            else anyField.uncheck();
          } else if (typeof anyField.select === 'function') {
            if (val) anyField.select(String(val));
          }
        } catch {
          // Skip individual read-only or incompatible field
        }
      }
      try {
        form.updateFieldAppearances(font);
      } catch {
        // Ignore font appearance regeneration errors on custom widgets
      }
    } catch {
      // Document may not contain an AcroForm dictionary
    }
  }

  // Apply page rotations & strip any prior RJSP-managed /Annots to prevent duplicates
  for (let i = 0; i < pages.length; i++) {
    const pageNum = i + 1;
    const extraRot = options.pageRotations[pageNum] ?? 0;
    if (extraRot !== 0) {
      const current = pages[i].getRotation().angle;
      pages[i].setRotation(degrees((current + extraRot) % 360));
    }
    stripPreviousRjspAnnots(pdfDoc, pages[i]);
  }

  // Render annotations visually AND attach native PDF /Annots dicts for Acrobat/Edge compatibility
  for (const ann of options.annotations) {
    const page = pages[ann.pageNumber - 1];
    if (!page) continue;
    const { width, height } = page.getSize();
    const color = hexToRgbNorm(ann.color);
    const pdfColor = rgb(color.r, color.g, color.b);

    const x = ann.x * width;
    const w = Math.max(4, ann.width * width);
    const h = Math.max(4, ann.height * height);
    // Convert top-down normalized coordinates to bottom-up PDF coordinates
    const yBottom = height - (ann.y + ann.height) * height;
    const yTop = height - ann.y * height;

    const markupRects =
      ann.rects && ann.rects.length > 0
        ? ann.rects
        : [{ x: ann.x, y: ann.y, width: ann.width, height: ann.height }];

    switch (ann.type) {
      case 'highlight':
        for (const r of markupRects) {
          const rx = r.x * width;
          const rw = Math.max(4, r.width * width);
          const rh = Math.max(4, r.height * height);
          const ryBottom = height - (r.y + r.height) * height;
          page.drawRectangle({
            x: rx,
            y: ryBottom,
            width: rw,
            height: rh,
            color: pdfColor,
            opacity: Math.min(0.45, ann.opacity),
          });
        }
        break;
      case 'underline':
        for (const r of markupRects) {
          const rx = r.x * width;
          const rw = Math.max(4, r.width * width);
          const ryBottom = height - (r.y + r.height) * height;
          page.drawLine({
            start: { x: rx, y: ryBottom + 1 },
            end: { x: rx + rw, y: ryBottom + 1 },
            thickness: Math.max(1.5, ann.strokeWidth),
            color: pdfColor,
            opacity: ann.opacity,
          });
        }
        break;
      case 'strikethrough':
        for (const r of markupRects) {
          const rx = r.x * width;
          const rw = Math.max(4, r.width * width);
          const rh = Math.max(4, r.height * height);
          const ryBottom = height - (r.y + r.height) * height;
          page.drawLine({
            start: { x: rx, y: ryBottom + rh / 2 },
            end: { x: rx + rw, y: ryBottom + rh / 2 },
            thickness: Math.max(1.5, ann.strokeWidth),
            color: pdfColor,
            opacity: ann.opacity,
          });
        }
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
        const fontSize = Math.min(48, Math.max(8, Number(ann.fontSize) || 11));
        const lineHeight = Math.round(fontSize * 1.28);
        const padX = 4;
        const padY = 4;
        const boxW = Math.max(80, w);
        const bgRaw = (ann.backgroundColor || '').trim();
        if (bgRaw && bgRaw !== 'transparent' && /^#?[0-9a-fA-F]{6}$/.test(bgRaw)) {
          const bgNorm = hexToRgbNorm(bgRaw);
          page.drawRectangle({
            x,
            y: yBottom,
            width: boxW,
            height: Math.max(fontSize + padY * 2, h),
            color: rgb(bgNorm.r, bgNorm.g, bgNorm.b),
            opacity: ann.opacity,
          });
        }
        if (ann.text) {
          const textFont = await resolveCustomOrStandardFont(
            pdfDoc,
            ann.fontFamily,
            options.fontBytesMap,
            fontCache,
            Boolean(ann.fontBold),
            Boolean(ann.fontItalic)
          );
          const maxLineWidth = Math.max(24, boxW - padX * 2);
          const wrappedLines: string[] = [];
          for (const rawLine of ann.text.split(/\r?\n/)) {
            if (!rawLine) {
              wrappedLines.push('');
              continue;
            }
            const words = rawLine.split(/\s+/);
            let current = '';
            for (const word of words) {
              const candidate = current ? `${current} ${word}` : word;
              if (textFont.widthOfTextAtSize(candidate, fontSize) <= maxLineWidth || !current) {
                current = candidate;
              } else {
                wrappedLines.push(current);
                current = word;
              }
            }
            if (current) wrappedLines.push(current);
          }

          let cursorY = yTop - padY - fontSize;
          for (const line of wrappedLines) {
            if (cursorY < 4) break;
            if (line) {
              const lineW = textFont.widthOfTextAtSize(line, fontSize);
              let drawX = x + padX;
              if (ann.textAlign === 'center') {
                drawX = x + Math.max(padX, (boxW - lineW) / 2);
              } else if (ann.textAlign === 'right') {
                drawX = x + Math.max(padX, boxW - padX - lineW);
              }
              page.drawText(line, {
                x: drawX,
                y: cursorY,
                size: fontSize,
                font: textFont,
                color: pdfColor,
                opacity: ann.opacity,
              });
            }
            cursorY -= lineHeight;
          }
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
      case 'stamp': {
        const label = (ann.stampLabel || ann.text || 'APPROVED').toUpperCase();
        const subtext = ann.stampSubtext || '';
        const stampFont = await resolveCustomOrStandardFont(
          pdfDoc,
          ann.fontFamily,
          options.fontBytesMap,
          fontCache,
          true
        );
        const stampSubFont = await resolveCustomOrStandardFont(
          pdfDoc,
          ann.fontFamily,
          options.fontBytesMap,
          fontCache,
          false
        );
        page.drawRectangle({
          x,
          y: yBottom,
          width: w,
          height: h,
          borderColor: pdfColor,
          borderWidth: 2.2,
          color: pdfColor,
          opacity: Math.min(0.1, ann.opacity * 0.12),
        });
        page.drawRectangle({
          x,
          y: yBottom,
          width: w,
          height: h,
          borderColor: pdfColor,
          borderWidth: 2.2,
          opacity: ann.opacity,
        });
        const labelSize = Math.min(18, Math.max(9, h * (subtext ? 0.36 : 0.45)));
        const labelWidth = stampFont.widthOfTextAtSize(label, labelSize);
        page.drawText(label, {
          x: x + Math.max(6, (w - labelWidth) / 2),
          y: yBottom + (subtext ? h * 0.46 : (h - labelSize) / 2 + 2),
          size: labelSize,
          font: stampFont,
          color: pdfColor,
          opacity: ann.opacity,
        });
        if (subtext) {
          const subSize = Math.min(9, Math.max(6.5, h * 0.18));
          const subW = stampSubFont.widthOfTextAtSize(subtext, subSize);
          page.drawText(subtext, {
            x: x + Math.max(6, (w - subW) / 2),
            y: yBottom + h * 0.18,
            size: subSize,
            font: stampSubFont,
            color: pdfColor,
            opacity: ann.opacity * 0.9,
          });
        }
        break;
      }
      case 'redact':
        for (const r of markupRects) {
          const rx = r.x * width;
          const rw = Math.max(4, r.width * width);
          const rh = Math.max(4, r.height * height);
          const ryBottom = height - (r.y + r.height) * height;
          page.drawRectangle({
            x: rx,
            y: ryBottom,
            width: rw,
            height: rh,
            color: rgb(0, 0, 0),
            opacity: 1,
          });
        }
        break;
      case 'image':
      case 'signature': {
        if (ann.imageDataUrl) {
          const decoded = dataUrlToBytes(ann.imageDataUrl);
          if (decoded) {
            const embedded = decoded.isPng
              ? await pdfDoc.embedPng(decoded.bytes)
              : await pdfDoc.embedJpg(decoded.bytes);
            page.drawImage(embedded, {
              x,
              y: yBottom,
              width: w,
              height: h,
              opacity: ann.opacity,
            });
          }
        }
        break;
      }
    }

    // Attach native PDF annotation dictionary for Acrobat, Edge, Chrome & Preview
    try {
      const rect: [number, number, number, number] = [
        Math.max(0, x),
        Math.max(0, yBottom),
        Math.min(width, x + w),
        Math.min(height, yBottom + h),
      ];
      attachNativeAnnot(pdfDoc, page, ann, rect, color, height, width);
    } catch {
      // Never abort save if a custom viewer rejects an optional /Annot entry
    }
  }

  // Persist structured editable state inside Subject metadata so reopening in RJSP preserves editable layers
  const baseSubject = (pdfDoc.getSubject() || '').split(RJSP_MARKER_SUBJECT_PREFIX)[0].trim();
  const payload = JSON.stringify({
    annotations: options.annotations,
    bookmarks: options.bookmarks,
  });
  pdfDoc.setSubject(
    baseSubject
      ? `${baseSubject} ${RJSP_MARKER_SUBJECT_PREFIX}${payload}`
      : `${RJSP_MARKER_SUBJECT_PREFIX}${payload}`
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
  pageOrder: Array<{
    pageNumber: number | 'blank';
    rotationDelta?: number;
    blankSize?: { width: number; height: number };
  }>
): Promise<Uint8Array> {
  const src = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const out = await PDFDocument.create();
  const defaultSize = src.getPageCount() > 0 ? src.getPage(0).getSize() : { width: 612, height: 792 };

  for (const item of pageOrder) {
    if (item.pageNumber === 'blank') {
      const sz = item.blankSize ?? defaultSize;
      const blank = out.addPage([sz.width, sz.height]);
      const delta = item.rotationDelta ?? 0;
      if (delta !== 0) {
        blank.setRotation(degrees(delta % 360));
      }
      continue;
    }

    const idx = item.pageNumber - 1;
    if (idx < 0 || idx >= src.getPageCount()) continue;
    const [copied] = await out.copyPages(src, [idx]);
    const delta = item.rotationDelta ?? 0;
    if (delta !== 0) {
      copied.setRotation(degrees((copied.getRotation().angle + delta) % 360));
    }
    out.addPage(copied);
  }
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

export async function cropPdfPages(
  sourceBytes: Uint8Array,
  options: {
    cropRect: { x: number; y: number; width: number; height: number };
    targetPages?: number[];
  }
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const pages = pdfDoc.getPages();
  const allowed =
    options.targetPages && options.targetPages.length > 0
      ? new Set(options.targetPages)
      : null;

  const nx = Math.min(0.9, Math.max(0, options.cropRect.x));
  const ny = Math.min(0.9, Math.max(0, options.cropRect.y));
  const nw = Math.min(1 - nx, Math.max(0.08, options.cropRect.width));
  const nh = Math.min(1 - ny, Math.max(0.08, options.cropRect.height));

  for (let i = 0; i < pages.length; i++) {
    const pageNum = i + 1;
    if (allowed && !allowed.has(pageNum)) continue;
    const page = pages[i];
    const box = page.getCropBox() || page.getMediaBox();
    const bx = box.x;
    const by = box.y;
    const bw = box.width;
    const bh = box.height;
    const rot = ((page.getRotation().angle % 360) + 360) % 360;

    let cropX = bx + nx * bw;
    let cropY = by + (1 - ny - nh) * bh;
    let cropW = nw * bw;
    let cropH = nh * bh;

    if (rot === 90) {
      cropX = bx + ny * bw;
      cropY = by + nx * bh;
      cropW = nh * bw;
      cropH = nw * bh;
    } else if (rot === 180) {
      cropX = bx + (1 - nx - nw) * bw;
      cropY = by + ny * bh;
      cropW = nw * bw;
      cropH = nh * bh;
    } else if (rot === 270) {
      cropX = bx + (1 - ny - nh) * bw;
      cropY = by + (1 - nx - nw) * bh;
      cropW = nh * bw;
      cropH = nw * bh;
    }

    const safeW = Math.max(36, cropW);
    const safeH = Math.max(36, cropH);
    page.setCropBox(cropX, cropY, safeW, safeH);
    page.setMediaBox(cropX, cropY, safeW, safeH);
  }

  return pdfDoc.save({ useObjectStreams: true });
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
  files: Array<{ name: string; type: string; bytes: Uint8Array }>,
  options?: { fontFamily?: string; fontBytes?: Uint8Array }
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Created with RJSP PDF Reader');
  doc.setCreator('RJSP PDF Reader');
  const fontCache = new Map<string, PDFFont>();
  const fontBytesMap =
    options?.fontFamily && options.fontBytes ? { [options.fontFamily]: options.fontBytes } : undefined;
  const font = await resolveCustomOrStandardFont(
    doc,
    options?.fontFamily,
    fontBytesMap,
    fontCache,
    false
  );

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

export interface WatermarkAndHeaderOptions {
  watermarkText?: string;
  watermarkColor?: string;
  watermarkOpacity?: number;
  watermarkSize?: number;
  watermarkAngle?: number;
  headerText?: string;
  footerText?: string;
  headerFooterAlign?: 'left' | 'center' | 'right';
  addPageNumbers?: boolean;
  pageNumberFormat?: 'page-of' | 'slash' | 'number';
  pageNumberPosition?: 'bottom-center' | 'bottom-right' | 'top-right';
  targetPages?: number[]; // 1-indexed; defaults to all pages
  fontFamily?: string;
  fontBytes?: Uint8Array;
}

export async function applyWatermarkAndHeaders(
  sourceBytes: Uint8Array,
  opts: WatermarkAndHeaderOptions
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const fontCache = new Map<string, PDFFont>();
  const fontBytesMap =
    opts.fontFamily && opts.fontBytes ? { [opts.fontFamily]: opts.fontBytes } : undefined;
  const font = await resolveCustomOrStandardFont(
    pdfDoc,
    opts.fontFamily,
    fontBytesMap,
    fontCache,
    false
  );
  const boldFont = await resolveCustomOrStandardFont(
    pdfDoc,
    opts.fontFamily,
    fontBytesMap,
    fontCache,
    true
  );
  const pages = pdfDoc.getPages();
  const totalPages = pages.length;
  const allowed =
    opts.targetPages && opts.targetPages.length > 0 ? new Set(opts.targetPages) : null;

  const wmNorm = hexToRgbNorm(opts.watermarkColor || '#64748b');
  const wmColor = rgb(wmNorm.r, wmNorm.g, wmNorm.b);
  const wmOpacity = Math.min(0.85, Math.max(0.05, opts.watermarkOpacity ?? 0.22));
  const wmSize = Math.min(120, Math.max(16, opts.watermarkSize ?? 52));
  const wmAngle = opts.watermarkAngle ?? 45;
  const align = opts.headerFooterAlign ?? 'center';
  const hfColor = rgb(0.28, 0.32, 0.38);

  const computeAlignedX = (textWidth: number, pageWidth: number, margin = 36) => {
    if (align === 'left') return margin;
    if (align === 'right') return Math.max(margin, pageWidth - margin - textWidth);
    return Math.max(margin, (pageWidth - textWidth) / 2);
  };

  for (let i = 0; i < pages.length; i++) {
    const pageNum = i + 1;
    if (allowed && !allowed.has(pageNum)) continue;
    const page = pages[i];
    const { width, height } = page.getSize();

    // 1. Watermark
    const wmText = opts.watermarkText?.trim();
    if (wmText) {
      const textWidth = boldFont.widthOfTextAtSize(wmText, wmSize);
      const rad = (wmAngle * Math.PI) / 180;
      const cx = width / 2;
      const cy = height / 2;
      page.drawText(wmText, {
        x: cx - (textWidth / 2) * Math.cos(rad) + (wmSize * 0.3) * Math.sin(rad),
        y: cy - (textWidth / 2) * Math.sin(rad) - (wmSize * 0.3) * Math.cos(rad),
        size: wmSize,
        font: boldFont,
        color: wmColor,
        opacity: wmOpacity,
        rotate: degrees(wmAngle),
      });
    }

    // 2. Header
    const header = opts.headerText?.trim();
    if (header) {
      const hSize = 9.5;
      const hw = font.widthOfTextAtSize(header, hSize);
      page.drawText(header, {
        x: computeAlignedX(hw, width),
        y: height - 26,
        size: hSize,
        font,
        color: hfColor,
        opacity: 0.85,
      });
    }

    // 3. Footer
    const footer = opts.footerText?.trim();
    if (footer) {
      const fSize = 9.5;
      const fw = font.widthOfTextAtSize(footer, fSize);
      page.drawText(footer, {
        x: computeAlignedX(fw, width),
        y: 20,
        size: fSize,
        font,
        color: hfColor,
        opacity: 0.85,
      });
    }

    // 4. Page Numbers
    if (opts.addPageNumbers) {
      const fmt = opts.pageNumberFormat || 'page-of';
      const label =
        fmt === 'page-of'
          ? `Page ${pageNum} of ${totalPages}`
          : fmt === 'slash'
          ? `${pageNum} / ${totalPages}`
          : `${pageNum}`;
      const pSize = 9.5;
      const pw = font.widthOfTextAtSize(label, pSize);
      const pos = opts.pageNumberPosition || 'bottom-center';
      let px = (width - pw) / 2;
      let py = footer ? 34 : 20;
      if (pos === 'bottom-right') {
        px = Math.max(36, width - 36 - pw);
      } else if (pos === 'top-right') {
        px = Math.max(36, width - 36 - pw);
        py = header ? height - 40 : height - 26;
      }
      page.drawText(label, {
        x: px,
        y: py,
        size: pSize,
        font,
        color: hfColor,
        opacity: 0.9,
      });
    }
  }

  return pdfDoc.save({ useObjectStreams: true });
}

export interface SanitizePdfOptions {
  annotations: PdfAnnotation[];
  pageRotations?: Record<number, number>;
  formValues?: Record<string, string | boolean>;
  applyRedactions: boolean;
  flattenAnnotationsAndForms: boolean;
  scrubMetadata: boolean;
  removeAttachments: boolean;
  rasterizedRedactedPages?: Record<number, Uint8Array>;
}

/**
 * Permanently sanitizes a PDF offline:
 * - Optionally replaces redacted pages with high-DPI flattened PNGs (stripping underlying text)
 *   or burns solid black redaction bars
 * - Optionally flattens all annotations & AcroForm fields into static uneditable graphics
 * - Optionally scrubs Info dictionary metadata, XMP Metadata streams, and embedded RJSP state
 * - Optionally removes embedded file attachments
 */
export async function sanitizeAndFlattenPdf(
  sourceBytes: Uint8Array,
  options: SanitizePdfOptions
): Promise<Uint8Array> {
  // First normalize annotations & form values onto a working PDF
  const workingBytes = await savePdfWithEdits(sourceBytes, {
    annotations: options.annotations.filter((a) =>
      options.applyRedactions || options.flattenAnnotationsAndForms ? true : a.type !== 'redact'
    ),
    bookmarks: [],
    pageRotations: options.pageRotations ?? {},
    formValues: options.formValues,
    compress: false,
  });

  const pdfDoc = await PDFDocument.load(workingBytes, {
    ignoreEncryption: true,
    updateMetadata: !options.scrubMetadata,
  });
  const pages = pdfDoc.getPages();

  // Flatten AcroForm fields if requested
  if (options.flattenAnnotationsAndForms) {
    try {
      const form = pdfDoc.getForm();
      form.flatten();
    } catch {
      // No AcroForm present or already flattened
    }
  }

  const totalPages = pdfDoc.getPageCount();

  // Replace redacted pages with rasterized images (if provided) and strip /Annots on flattened pages
  for (let i = 0; i < totalPages; i++) {
    const pageNum = i + 1;
    const page = pdfDoc.getPage(i);
    const rasterPng = options.applyRedactions
      ? options.rasterizedRedactedPages?.[pageNum]
      : undefined;

    if (rasterPng) {
      const { width, height } = page.getSize();
      const rot = page.getRotation().angle;
      const isSwapped = rot % 180 !== 0;
      const visW = isSwapped ? height : width;
      const visH = isSwapped ? width : height;
      const embedded = await pdfDoc.embedPng(rasterPng);
      const freshPage = pdfDoc.insertPage(i, [visW, visH]);
      freshPage.drawImage(embedded, {
        x: 0,
        y: 0,
        width: visW,
        height: visH,
      });
      pdfDoc.removePage(i + 1);
      continue;
    }

    if (options.flattenAnnotationsAndForms) {
      page.node.delete(PDFName.of('Annots'));
    } else if (options.applyRedactions) {
      // Strip only RJSP Redact annotations so they are burned black without remaining editable
      const annotsObj = page.node.Annots();
      if (annotsObj) {
        const keepRefs: any[] = [];
        for (let k = 0; k < annotsObj.size(); k++) {
          const ref = annotsObj.get(k);
          const dict = pdfDoc.context.lookup(ref) as any;
          const subtype = dict?.get?.(PDFName.of('Subtype'));
          const nm = dict?.get?.(PDFName.of('NM'));
          const nmStr = nm?.decodeText ? nm.decodeText() : '';
          if (subtype === PDFName.of('Redact') && nmStr.startsWith(RJSP_ANNOT_PREFIX)) {
            continue;
          }
          keepRefs.push(ref);
        }
        page.node.set(PDFName.of('Annots'), pdfDoc.context.obj(keepRefs));
      }
    }
  }

  // Remove embedded attachments if requested
  if (options.removeAttachments) {
    try {
      const namesRef = pdfDoc.catalog.get(PDFName.of('Names'));
      if (namesRef) {
        const namesDict = pdfDoc.context.lookup(namesRef) as any;
        if (namesDict && typeof namesDict.delete === 'function') {
          namesDict.delete(PDFName.of('EmbeddedFiles'));
        }
      }
      pdfDoc.catalog.delete(PDFName.of('AF'));
      for (const p of pdfDoc.getPages()) {
        p.node.delete(PDFName.of('AF'));
      }
    } catch {
      // Ignore missing names dictionary
    }
  }

  // Scrub metadata & embedded RJSP state
  if (options.scrubMetadata || options.flattenAnnotationsAndForms) {
    const cleanSubject = (pdfDoc.getSubject() || '').split(RJSP_MARKER_SUBJECT_PREFIX)[0].trim();
    if (options.scrubMetadata) {
      try {
        pdfDoc.catalog.delete(PDFName.of('Metadata'));
        delete pdfDoc.context.trailerInfo.Info;
      } catch {
        // Ignore optional metadata stream errors
      }
    } else {
      pdfDoc.setSubject(cleanSubject);
    }
  }

  return pdfDoc.save({ useObjectStreams: true });
}

export interface EditablePdfMetadata {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  creator?: string;
  producer?: string;
}

export interface EditableOutlineEntry {
  id: string;
  title: string;
  pageNumber: number; // 1-indexed
}

function encodePdfTextObject(text: string): PDFString | PDFHexString {
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 0x7e) {
      return PDFHexString.fromText(text);
    }
  }
  return PDFString.of(text);
}

/**
 * Updates PDF document info metadata (preserving any embedded RJSP_STATE_V1 payload)
 * and replaces the ISO 32000-1 /Outlines bookmark tree cleanly.
 */
export async function updatePdfMetadataAndOutline(
  sourceBytes: Uint8Array,
  options: {
    metadata?: EditablePdfMetadata;
    outline?: EditableOutlineEntry[];
  }
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(sourceBytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });

  if (options.metadata) {
    const m = options.metadata;
    if (m.title !== undefined) pdfDoc.setTitle(m.title.trim());
    if (m.author !== undefined) pdfDoc.setAuthor(m.author.trim());
    if (m.subject !== undefined) {
      const existingRaw = pdfDoc.getSubject() || '';
      const markerIdx = existingRaw.indexOf(RJSP_MARKER_SUBJECT_PREFIX);
      const suffix = markerIdx >= 0 ? existingRaw.slice(markerIdx) : '';
      const cleanNew = m.subject.trim();
      pdfDoc.setSubject(suffix ? (cleanNew ? `${cleanNew} ${suffix}` : suffix) : cleanNew);
    }
    if (m.keywords !== undefined) {
      const kwList = m.keywords
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      pdfDoc.setKeywords(kwList);
    }
    if (m.creator !== undefined) pdfDoc.setCreator(m.creator.trim());
    if (m.producer !== undefined) pdfDoc.setProducer(m.producer.trim());
    pdfDoc.setModificationDate(new Date());
  }

  if (options.outline !== undefined) {
    const pages = pdfDoc.getPages();
    const validEntries = options.outline
      .map((entry) => ({
        title: entry.title.trim(),
        pageNumber: Math.min(Math.max(1, Math.round(entry.pageNumber || 1)), Math.max(1, pages.length)),
      }))
      .filter((e) => e.title.length > 0);

    if (validEntries.length === 0 || pages.length === 0) {
      pdfDoc.catalog.delete(PDFName.of('Outlines'));
    } else {
      const outlinesDict = pdfDoc.context.obj({
        Type: PDFName.of('Outlines'),
        Count: PDFNumber.of(validEntries.length),
      });
      const outlinesRef = pdfDoc.context.register(outlinesDict);

      const itemDicts = validEntries.map((entry) => {
        const page = pages[entry.pageNumber - 1];
        const dest = pdfDoc.context.obj([page.ref, PDFName.of('Fit')]);
        return pdfDoc.context.obj({
          Title: encodePdfTextObject(entry.title),
          Parent: outlinesRef,
          Dest: dest,
        });
      });
      const itemRefs = itemDicts.map((d) => pdfDoc.context.register(d));

      for (let i = 0; i < itemDicts.length; i++) {
        if (i > 0) itemDicts[i].set(PDFName.of('Prev'), itemRefs[i - 1]);
        if (i < itemDicts.length - 1) itemDicts[i].set(PDFName.of('Next'), itemRefs[i + 1]);
      }

      outlinesDict.set(PDFName.of('First'), itemRefs[0]);
      outlinesDict.set(PDFName.of('Last'), itemRefs[itemRefs.length - 1]);
      pdfDoc.catalog.set(PDFName.of('Outlines'), outlinesRef);
    }
  }

  return pdfDoc.save({ useObjectStreams: true });
}

export interface FormFieldDraft {
  id: string;
  fieldType: 'text' | 'checkbox' | 'dropdown';
  name: string;
  pageNumber: number; // 1-indexed
  x: number; // normalized 0..1 from left
  y: number; // normalized 0..1 from top
  width: number; // normalized 0..1
  height: number; // normalized 0..1
  defaultValue?: string;
  checked?: boolean;
  multiline?: boolean;
  options?: string[];
}

/**
 * Adds interactive AcroForm fields (Text, Multi-line Text, Checkbox, Dropdown)
 * directly to a PDF document so they are fillable across Acrobat, Edge, Chrome,
 * and RJSP PDF Reader.
 */
export async function addAcroFormFieldsToPdf(
  sourceBytes: Uint8Array,
  drafts: FormFieldDraft[]
): Promise<Uint8Array> {
  if (!drafts || drafts.length === 0) {
    throw new Error('Add at least one form field before applying.');
  }

  const pdfDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const form = pdfDoc.getForm();
  const pages = pdfDoc.getPages();
  const usedNames = new Set(form.getFields().map((f) => f.getName()));

  const uniqueName = (raw: string, idx: number): string => {
    const clean = (raw || `field_${idx + 1}`).trim().replace(/[^a-zA-Z0-9_.-]+/g, '_');
    const base = clean || `field_${idx + 1}`;
    if (!usedNames.has(base)) {
      usedNames.add(base);
      return base;
    }
    let counter = 2;
    while (usedNames.has(`${base}_${counter}`)) counter++;
    const candidate = `${base}_${counter}`;
    usedNames.add(candidate);
    return candidate;
  };

  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i];
    const pageIdx = Math.min(Math.max(0, Math.round(d.pageNumber) - 1), pages.length - 1);
    const page = pages[pageIdx];
    const { width: pw, height: ph } = page.getSize();

    const clampedX = Math.min(0.98, Math.max(0, d.x));
    const clampedY = Math.min(0.98, Math.max(0, d.y));
    const clampedW = Math.min(1 - clampedX, Math.max(0.02, d.width));
    const clampedH = Math.min(1 - clampedY, Math.max(0.02, d.height));

    const pdfX = clampedX * pw;
    const pdfW = Math.max(12, clampedW * pw);
    const pdfH = Math.max(12, clampedH * ph);
    const pdfY = Math.max(0, ph - (clampedY + clampedH) * ph);

    const fieldName = uniqueName(d.name, i);

    if (d.fieldType === 'checkbox') {
      const cb = form.createCheckBox(fieldName);
      const boxSize = Math.min(pdfW, pdfH, 28);
      cb.addToPage(page, {
        x: pdfX,
        y: pdfY,
        width: Math.max(12, boxSize),
        height: Math.max(12, boxSize),
        borderColor: rgb(0.28, 0.34, 0.44),
        borderWidth: 1,
        backgroundColor: rgb(0.97, 0.98, 1),
      });
      if (d.checked) cb.check();
    } else if (d.fieldType === 'dropdown') {
      const opts = (d.options ?? [])
        .map((o) => o.trim())
        .filter(Boolean);
      const finalOpts = opts.length > 0 ? opts : ['Option 1', 'Option 2'];
      const dd = form.createDropdown(fieldName);
      dd.addOptions(finalOpts);
      if (d.defaultValue && finalOpts.includes(d.defaultValue)) {
        dd.select(d.defaultValue);
      } else {
        dd.select(finalOpts[0]);
      }
      dd.addToPage(page, {
        x: pdfX,
        y: pdfY,
        width: pdfW,
        height: Math.max(18, pdfH),
        borderColor: rgb(0.28, 0.34, 0.44),
        borderWidth: 1,
        backgroundColor: rgb(0.97, 0.98, 1),
      });
    } else {
      const tf = form.createTextField(fieldName);
      if (d.multiline) tf.enableMultiline();
      if (d.defaultValue) tf.setText(d.defaultValue);
      tf.addToPage(page, {
        x: pdfX,
        y: pdfY,
        width: pdfW,
        height: Math.max(18, pdfH),
        borderColor: rgb(0.28, 0.34, 0.44),
        borderWidth: 1,
        backgroundColor: rgb(0.97, 0.98, 1),
      });
    }
  }

  return pdfDoc.save({ useObjectStreams: true });
}

export interface NUpPrintPdfOptions {
  pageNumbers: number[];
  nUp: PrintNUp;
  paper: PrintPaperSize;
  orientation: PrintOrientation;
  margins: PrintMarginPreset;
  scaleMode: PrintScaleMode;
  drawBorders: boolean;
}

/**
 * Generates a lossless vector N-up PDF laid out across target sheets
 * using pdf-lib embedPage so text and vector graphics remain sharp.
 */
export async function buildNUpPrintPdf(
  sourceBytes: Uint8Array,
  options: NUpPrintPdfOptions
): Promise<Uint8Array> {
  const srcDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();
  const validPages = options.pageNumbers.filter((p) => p >= 1 && p <= totalPages);
  if (validPages.length === 0) {
    throw new Error('No valid pages selected to export.');
  }

  const outDoc = await PDFDocument.create();
  const { width: sheetW, height: sheetH } = getPaperDimensionsPt(
    options.paper,
    options.orientation
  );
  const marginPt = getMarginPoints(options.margins);
  const gapPt = options.nUp > 1 ? 12 : 0;
  const cells = computeSheetCellRects({
    sheetWidth: sheetW,
    sheetHeight: sheetH,
    nUp: options.nUp,
    orientation: options.orientation,
    marginPt,
    gapPt,
  });

  const embeddedMap = new Map<number, Awaited<ReturnType<PDFDocument['embedPage']>>>();
  const uniquePages = Array.from(new Set(validPages));
  for (const pNum of uniquePages) {
    const srcPage = srcDoc.getPage(pNum - 1);
    const embedded = await outDoc.embedPage(srcPage);
    embeddedMap.set(pNum, embedded);
  }

  const sheets = chunkIntoSheets(validPages, options.nUp);
  for (const sheetPages of sheets) {
    const outPage = outDoc.addPage([sheetW, sheetH]);
    // White paper base
    outPage.drawRectangle({
      x: 0,
      y: 0,
      width: sheetW,
      height: sheetH,
      color: rgb(1, 1, 1),
    });

    for (let i = 0; i < sheetPages.length; i++) {
      const pNum = sheetPages[i];
      const cell = cells[i];
      const embedded = embeddedMap.get(pNum);
      if (!cell || !embedded) continue;

      const fitted = fitPageInCell(
        embedded.width,
        embedded.height,
        cell.width,
        cell.height,
        options.scaleMode
      );

      // Convert top-down cell rect to PDF bottom-up coordinates
      const drawX = cell.x + fitted.xOffset;
      const drawY = sheetH - (cell.y + fitted.yOffset + fitted.height);

      outPage.drawPage(embedded, {
        x: drawX,
        y: drawY,
        width: fitted.width,
        height: fitted.height,
      });

      if (options.drawBorders) {
        outPage.drawRectangle({
          x: drawX,
          y: drawY,
          width: fitted.width,
          height: fitted.height,
          borderColor: rgb(0.55, 0.58, 0.64),
          borderWidth: 0.75,
        });
      }
    }
  }

  return outDoc.save({ useObjectStreams: true });
}

export interface BookletPrintPdfOptions {
  pageNumbers: number[];
  subset: BookletSubset;
  binding: BookletBinding;
  sheetFrom?: number;
  sheetTo?: number;
  paper: PrintPaperSize;
  margins: PrintMarginPreset;
  autoRotate: boolean;
  drawBorders: boolean;
  showFoldLine: boolean;
}

/**
 * Generates a lossless vector saddle-stitch booklet PDF matching Adobe Acrobat's
 * Print > Booklet imposition (landscape 2-page spreads, blank padding to multiples of 4,
 * Left/Right binding, Both/Front/Back subsets, and optional fold guide).
 */
export async function buildBookletPrintPdf(
  sourceBytes: Uint8Array,
  options: BookletPrintPdfOptions
): Promise<Uint8Array> {
  const srcDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();
  const validPages = options.pageNumbers.filter((p) => p >= 1 && p <= totalPages);
  if (validPages.length === 0) {
    throw new Error('No valid pages selected for booklet printing.');
  }

  const { spreads } = buildBookletSpreads({
    pages: validPages,
    subset: options.subset,
    binding: options.binding,
    sheetFrom: options.sheetFrom,
    sheetTo: options.sheetTo,
  });

  if (spreads.length === 0) {
    throw new Error('No booklet sheets match the selected sheet range.');
  }

  const outDoc = await PDFDocument.create();
  const { width: sheetW, height: sheetH } = getPaperDimensionsPt(options.paper, 'landscape');
  const outerMargin = getMarginPoints(options.margins);
  const halfW = sheetW / 2;
  const innerH = Math.max(10, sheetH - outerMargin * 2);

  // Outer edges respect margin; pages meet cleanly at the center fold spine
  const leftCell = {
    x: outerMargin,
    y: outerMargin,
    width: Math.max(10, halfW - outerMargin),
    height: innerH,
  };
  const rightCell = {
    x: halfW,
    y: outerMargin,
    width: Math.max(10, halfW - outerMargin),
    height: innerH,
  };

  const embeddedMap = new Map<number, Awaited<ReturnType<PDFDocument['embedPage']>>>();
  const uniquePages = Array.from(new Set(validPages));
  for (const pNum of uniquePages) {
    const srcPage = srcDoc.getPage(pNum - 1);
    embeddedMap.set(pNum, await outDoc.embedPage(srcPage));
  }

  for (const spread of spreads) {
    const outPage = outDoc.addPage([sheetW, sheetH]);
    outPage.drawRectangle({
      x: 0,
      y: 0,
      width: sheetW,
      height: sheetH,
      color: rgb(1, 1, 1),
    });

    const slots: Array<{
      pageNum: number | null;
      cell: typeof leftCell;
      alignToSpine: 'right' | 'left';
    }> = [
      { pageNum: spread.leftPage, cell: leftCell, alignToSpine: 'right' },
      { pageNum: spread.rightPage, cell: rightCell, alignToSpine: 'left' },
    ];

    for (const slot of slots) {
      if (slot.pageNum === null) continue;
      const embedded = embeddedMap.get(slot.pageNum);
      if (!embedded) continue;

      const rotate =
        options.autoRotate &&
        shouldAutoRotatePage(embedded.width, embedded.height, slot.cell.width, slot.cell.height);
      const effW = rotate ? embedded.height : embedded.width;
      const effH = rotate ? embedded.width : embedded.height;
      const fitted = fitPageInCell(effW, effH, slot.cell.width, slot.cell.height, 'fit');

      // Align pages snugly toward the spine (center fold) just like Acrobat Booklet
      const boxX =
        slot.alignToSpine === 'right'
          ? slot.cell.x + (slot.cell.width - fitted.width)
          : slot.cell.x;
      const boxY = sheetH - (slot.cell.y + fitted.yOffset + fitted.height);

      if (rotate) {
        outPage.drawPage(embedded, {
          x: boxX + fitted.width,
          y: boxY,
          width: fitted.height,
          height: fitted.width,
          rotate: degrees(90),
        });
      } else {
        outPage.drawPage(embedded, {
          x: boxX,
          y: boxY,
          width: fitted.width,
          height: fitted.height,
        });
      }

      if (options.drawBorders) {
        outPage.drawRectangle({
          x: boxX,
          y: boxY,
          width: fitted.width,
          height: fitted.height,
          borderColor: rgb(0.55, 0.58, 0.64),
          borderWidth: 0.75,
        });
      }
    }

    if (options.showFoldLine) {
      outPage.drawLine({
        start: { x: halfW, y: 0 },
        end: { x: halfW, y: sheetH },
        thickness: 0.6,
        color: rgb(0.55, 0.6, 0.68),
        dashArray: [5, 4],
      });
    }
  }

  return outDoc.save({ useObjectStreams: true });
}

function wrapLinesSimple(text: string, maxChars: number): string[] {
  const safe = text.replace(/[^\x20-\x7E\n]/g, '?');
  const out: string[] = [];
  for (const rawLine of safe.split(/\r?\n/)) {
    const words = rawLine.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      out.push('');
      continue;
    }
    let line = '';
    for (const w of words) {
      if (!line) {
        line = w;
      } else if (line.length + 1 + w.length <= maxChars) {
        line += ` ${w}`;
      } else {
        out.push(line);
        line = w;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

/**
 * Generates a formatted Acrobat-style Comments Summary PDF offline with
 * document totals, status badges, timestamps, and indented reply threads.
 */
export async function buildCommentsSummaryPdf(
  fileName: string,
  pageCount: number,
  annotations: PdfAnnotation[]
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const pageW = 612;
  const pageH = 792;
  const margin = 44;
  const contentW = pageW - margin * 2;

  let page = doc.addPage([pageW, pageH]);
  let cursorY = pageH - margin;

  const ensureSpace = (needed: number) => {
    if (cursorY - needed < margin + 18) {
      page = doc.addPage([pageW, pageH]);
      cursorY = pageH - margin;
    }
  };

  // Header Banner
  page.drawRectangle({
    x: 0,
    y: pageH - 76,
    width: pageW,
    height: 76,
    color: rgb(0.16, 0.17, 0.2),
  });
  page.drawText('Comments Summary Report', {
    x: margin,
    y: pageH - 36,
    size: 18,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  const safeFile = fileName.replace(/[^\x20-\x7E]/g, '_');
  page.drawText(`${safeFile}  |  ${pageCount} pages  |  Generated ${new Date().toISOString().slice(0, 10)}`, {
    x: margin,
    y: pageH - 56,
    size: 9,
    font: fontRegular,
    color: rgb(0.76, 0.79, 0.84),
  });

  cursorY = pageH - 102;

  // Stats Box
  const resolvedCount = annotations.filter((a) => a.resolved).length;
  const replyCount = annotations.reduce((sum, a) => sum + (a.replies?.length ?? 0), 0);
  page.drawRectangle({
    x: margin,
    y: cursorY - 34,
    width: contentW,
    height: 38,
    color: rgb(0.95, 0.96, 0.97),
    borderColor: rgb(0.82, 0.84, 0.88),
    borderWidth: 0.75,
  });
  page.drawText(
    `Total Comments: ${annotations.length}    |    Open: ${annotations.length - resolvedCount}    |    Resolved: ${resolvedCount}    |    Replies: ${replyCount}`,
    {
      x: margin + 12,
      y: cursorY - 19,
      size: 9.5,
      font: fontBold,
      color: rgb(0.18, 0.2, 0.24),
    }
  );
  cursorY -= 54;

  if (annotations.length === 0) {
    page.drawText('No comments or annotations recorded in this document.', {
      x: margin,
      y: cursorY,
      size: 10,
      font: fontRegular,
      color: rgb(0.4, 0.42, 0.48),
    });
    return doc.save({ useObjectStreams: true });
  }

  const byPage = new Map<number, PdfAnnotation[]>();
  for (const ann of annotations) {
    const list = byPage.get(ann.pageNumber) ?? [];
    list.push(ann);
    byPage.set(ann.pageNumber, list);
  }

  const sortedPages = Array.from(byPage.keys()).sort((a, b) => a - b);
  for (const pNum of sortedPages) {
    ensureSpace(44);
    page.drawText(`Page ${pNum}`, {
      x: margin,
      y: cursorY,
      size: 12,
      font: fontBold,
      color: rgb(0.88, 0.3, 0.23),
    });
    page.drawLine({
      start: { x: margin, y: cursorY - 5 },
      end: { x: margin + contentW, y: cursorY - 5 },
      thickness: 0.8,
      color: rgb(0.85, 0.87, 0.9),
    });
    cursorY -= 20;

    const list = byPage.get(pNum) ?? [];
    for (const ann of list) {
      const statusLabel = (ann.status || 'open').toUpperCase() + (ann.resolved ? ' [RESOLVED]' : '');
      const headerLine = `[${ann.type.toUpperCase()}]  ${(ann.author || 'Reviewer').replace(/[^\x20-\x7E]/g, '')}  -  ${statusLabel}`;
      const bodyRaw = ann.stampLabel
        ? `Stamp: ${ann.stampLabel}${ann.stampSubtext ? ` (${ann.stampSubtext})` : ''}`
        : ann.text?.trim() || (ann.type === 'redact' ? 'Marked for redaction' : `${ann.type} markup`);
      const bodyLines = wrapLinesSimple(bodyRaw, 84);
      const replyBlocks = (ann.replies ?? []).map((r) => ({
        author: r.author.replace(/[^\x20-\x7E]/g, ''),
        lines: wrapLinesSimple(r.text, 76),
      }));

      const cardHeight =
        28 +
        bodyLines.length * 12 +
        replyBlocks.reduce((acc, rb) => acc + 14 + rb.lines.length * 11, 0);

      ensureSpace(cardHeight + 10);

      page.drawRectangle({
        x: margin,
        y: cursorY - cardHeight,
        width: contentW,
        height: cardHeight,
        color: ann.resolved ? rgb(0.95, 0.98, 0.96) : rgb(0.99, 0.99, 1),
        borderColor: rgb(0.82, 0.84, 0.88),
        borderWidth: 0.6,
      });

      const dotRgb = hexToRgbNorm(ann.type === 'redact' ? '#111827' : ann.color);
      page.drawRectangle({
        x: margin,
        y: cursorY - cardHeight,
        width: 4,
        height: cardHeight,
        color: rgb(dotRgb.r, dotRgb.g, dotRgb.b),
      });

      page.drawText(headerLine.slice(0, 95), {
        x: margin + 12,
        y: cursorY - 14,
        size: 8.5,
        font: fontBold,
        color: rgb(0.2, 0.23, 0.28),
      });

      let lineY = cursorY - 27;
      for (const bl of bodyLines) {
        page.drawText(bl, {
          x: margin + 12,
          y: lineY,
          size: 9,
          font: fontRegular,
          color: rgb(0.12, 0.14, 0.18),
        });
        lineY -= 12;
      }

      for (const rb of replyBlocks) {
        page.drawText(`Reply - ${rb.author}:`, {
          x: margin + 24,
          y: lineY - 2,
          size: 8,
          font: fontBold,
          color: rgb(0.32, 0.36, 0.44),
        });
        lineY -= 13;
        for (const rl of rb.lines) {
          page.drawText(rl, {
            x: margin + 24,
            y: lineY,
            size: 8.2,
            font: fontRegular,
            color: rgb(0.25, 0.28, 0.35),
          });
          lineY -= 11;
        }
      }

      cursorY -= cardHeight + 10;
    }
    cursorY -= 8;
  }

  return doc.save({ useObjectStreams: true });
}

export interface PosterPrintPdfOptions {
  pageNumbers: number[];
  paper: PrintPaperSize;
  orientation: PrintOrientation;
  margins: PrintMarginPreset;
  tileScalePercent: number;
  overlapInches: number;
  cutMarks: boolean;
  labels: boolean;
  tileOnlyLargePages: boolean;
  fileName?: string;
}

/**
 * Generates a lossless vector tiled Poster PDF matching Adobe Acrobat's
 * Print > Poster mode (scalable tiles, overlap, corner cut marks, and tile labels).
 */
export async function buildPosterPrintPdf(
  sourceBytes: Uint8Array,
  options: PosterPrintPdfOptions
): Promise<Uint8Array> {
  const srcDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();
  const validPages = options.pageNumbers.filter((p) => p >= 1 && p <= totalPages);
  if (validPages.length === 0) {
    throw new Error('No valid pages selected for poster tiling.');
  }

  const outDoc = await PDFDocument.create();
  const labelFont = await outDoc.embedFont(StandardFonts.Helvetica);
  const { width: sheetW, height: sheetH } = getPaperDimensionsPt(
    options.paper,
    options.orientation
  );
  const marginPt = getMarginPoints(options.margins);
  const overlapPt = Math.max(0, options.overlapInches * 72);
  const scale = Math.min(5, Math.max(1, options.tileScalePercent / 100));

  for (const pNum of validPages) {
    const srcPage = srcDoc.getPage(pNum - 1);
    const embedded = await outDoc.embedPage(srcPage);
    const plan = computePosterTileGrid({
      pageWidth: embedded.width,
      pageHeight: embedded.height,
      sheetWidth: sheetW,
      sheetHeight: sheetH,
      marginPt,
      tileScalePercent: options.tileScalePercent,
      overlapPt,
      tileOnlyLargePages: options.tileOnlyLargePages,
    });

    for (const tile of plan.tiles) {
      const outPage = outDoc.addPage([sheetW, sheetH]);
      outPage.drawRectangle({
        x: 0,
        y: 0,
        width: sheetW,
        height: sheetH,
        color: rgb(1, 1, 1),
      });

      // Position scaled source page so tile (srcX, srcY) maps to top-left of printable area
      const drawW = embedded.width * scale;
      const drawH = embedded.height * scale;
      const originX = marginPt - tile.srcX;
      const originY = sheetH - marginPt + tile.srcY - drawH;

      outPage.drawPage(embedded, {
        x: originX,
        y: originY,
        width: drawW,
        height: drawH,
      });

      // Mask outer margins with clean white strips so overlap stays inside printable box
      if (marginPt > 0) {
        outPage.drawRectangle({ x: 0, y: 0, width: marginPt, height: sheetH, color: rgb(1, 1, 1) });
        outPage.drawRectangle({
          x: sheetW - marginPt,
          y: 0,
          width: marginPt,
          height: sheetH,
          color: rgb(1, 1, 1),
        });
        outPage.drawRectangle({
          x: 0,
          y: sheetH - marginPt,
          width: sheetW,
          height: marginPt,
          color: rgb(1, 1, 1),
        });
        outPage.drawRectangle({ x: 0, y: 0, width: sheetW, height: marginPt, color: rgb(1, 1, 1) });
      }

      if (options.cutMarks) {
        const markLen = 10;
        const left = marginPt;
        const right = marginPt + tile.contentW;
        const top = sheetH - marginPt;
        const bottom = sheetH - marginPt - tile.contentH;
        const color = rgb(0.25, 0.25, 0.25);
        const corners = [
          [left - markLen, top, left - 2, top],
          [left, top + 2, left, top + markLen],
          [right + 2, top, right + markLen, top],
          [right, top + 2, right, top + markLen],
          [left - markLen, bottom, left - 2, bottom],
          [left, bottom - 2, left, bottom - markLen],
          [right + 2, bottom, right + markLen, bottom],
          [right, bottom - 2, right, bottom - markLen],
        ];
        for (const [x1, y1, x2, y2] of corners) {
          outPage.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 0.6, color });
        }
      }

      if (options.labels) {
        const safeName = (options.fileName || 'Document').replace(/[^\x20-\x7E]/g, '_');
        const label = `${safeName}  |  Page ${pNum}  |  Tile (${tile.row},${tile.col}) of ${tile.rows}x${tile.cols}`;
        const labelX = options.cutMarks
          ? Math.max(16, marginPt + 10)
          : Math.max(8, marginPt);
        outPage.drawText(label.slice(0, 96), {
          x: labelX,
          y: sheetH - Math.max(11, marginPt * 0.58),
          size: 7.5,
          font: labelFont,
          color: rgb(0.32, 0.35, 0.4),
        });
      }
    }
  }

  return outDoc.save({ useObjectStreams: true });
}



