import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookMarked,
  Check,
  Copy,
  Crop,
  FilePlus2,
  FolderPlus,
  FormInput,
  GripVertical,
  ImageDown,
  KeyRound,
  Layers,
  Lock,
  Minimize2,
  Plus,
  RefreshCw,
  RotateCw,
  Scissors,
  ShieldCheck,
  Stamp,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import type {
  AccentColorId,
  OpenDocumentTab,
  PageFilterMode,
  ReaderSettings,
  SystemFontOption,
  ThemeMode,
  ViewMode,
  ZoomPreset,
} from '../types/pdf';
import {
  flattenOutlineNodes,
  formatFileSize,
  parsePageRange,
  stripRjspStateMarker,
} from '../engine/pdfUtils';
import {
  applyWatermarkAndHeaders,
  compressPdfBytes,
  createPdfFromLocalFiles,
  cropPdfPages,
  extractPagesAsPdf,
  mergePdfBuffers,
  rebuildPdfWithOrder,
  sanitizeAndFlattenPdf,
  savePdfWithEdits,
  updatePdfMetadataAndOutline,
  type EditableOutlineEntry,
} from '../engine/pdfEditorService';
import { renderRedactedPagesToPng } from '../engine/pdfDocumentService';
import {
  decryptPdfBytes,
  detectPdfEncryptionInfo,
  encryptPdfBytes,
  type PdfEncryptionAlgorithm,
} from '../engine/pdfSecurityService';
import { desktopBridge } from '../services/desktopBridge';
import {
  collectFontBytesForAnnotations,
  getSystemFontBytes,
} from '../services/systemFontService';
import { FormBuilderPanel } from './FormBuilderPanel';
import { ExportConvertPanel } from './ExportConvertPanel';

// ---------------------------------------------------------------------------
// 1. Page & File Management Modal (Organize, Crop, Merge, Split, Compress, Create)
// ---------------------------------------------------------------------------
interface PageToolsModalProps {
  activeDoc: OpenDocumentTab | null;
  proxy?: PDFDocumentProxy | null;
  initialTab?:
    | 'organize'
    | 'crop'
    | 'forms'
    | 'export'
    | 'merge'
    | 'split'
    | 'create'
    | 'watermark'
    | 'privacy'
    | 'metadata'
    | 'security';
  systemFonts?: SystemFontOption[];
  onDetectSystemFonts?: () => void;
  onUploadFontFile?: (file: File) => Promise<void> | void;
  onClose: () => void;
  onReplaceActiveDocBytes: (newBytes: Uint8Array, newFileName?: string) => Promise<void>;
  onOpenNewDocBytes: (bytes: Uint8Array, fileName: string) => Promise<void>;
}

interface PageOrderItem {
  uid: string;
  pageNumber: number | 'blank';
  rotationDelta: number;
}

const OrganizeThumbCanvas: React.FC<{
  proxy: PDFDocumentProxy | null | undefined;
  pageNumber: number | 'blank';
  rotationDelta: number;
}> = ({ proxy, pageNumber, rotationDelta }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!proxy || pageNumber === 'blank') return;
    let cancelled = false;
    let task: any = null;

    (async () => {
      try {
        const page = await proxy.getPage(pageNumber);
        if (cancelled || !canvasRef.current) return;
        const totalRot = (page.rotate + rotationDelta) % 360;
        const baseVp = page.getViewport({ scale: 1, rotation: totalRot });
        const scale = 150 / Math.max(1, baseVp.width);
        const vp = page.getViewport({ scale, rotation: totalRot });

        const canvas = canvasRef.current;
        canvas.width = Math.max(1, Math.floor(vp.width));
        canvas.height = Math.max(1, Math.floor(vp.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        task = page.render({ canvas, canvasContext: ctx, viewport: vp });
        await task.promise;
        if (!cancelled) setReady(true);
      } catch {
        // Ignore cancelled thumbnail renders
      }
    })();

    return () => {
      cancelled = true;
      try {
        task?.cancel();
      } catch {
        // Ignore
      }
    };
  }, [proxy, pageNumber, rotationDelta]);

  if (pageNumber === 'blank') {
    const isLandscape = rotationDelta % 180 !== 0;
    return (
      <div className="relative flex h-28 w-full items-center justify-center overflow-hidden rounded border border-dashed border-slate-300 bg-slate-50 dark:border-[#3e4554] dark:bg-[#191c24]">
        <div
          className={`flex flex-col items-center justify-center rounded border border-slate-200 bg-white shadow-2xs dark:border-[#4b5364] dark:bg-[#f8fafc] ${
            isLandscape ? 'h-14 w-20' : 'h-20 w-14'
          }`}
        >
          <span className="text-[9px] font-semibold uppercase tracking-wider text-slate-500">
            Blank
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex h-28 w-full items-center justify-center overflow-hidden rounded border border-slate-200 bg-white dark:border-[#373d4a]">
      <canvas
        ref={canvasRef}
        className={`max-h-full max-w-full object-contain transition-opacity duration-150 ${
          ready ? 'opacity-100' : 'opacity-20'
        }`}
      />
      {!ready && (
        <span className="absolute font-mono-tabular text-[11px] text-slate-400">
          p.{pageNumber}
        </span>
      )}
    </div>
  );
};

const CropPreviewCanvas: React.FC<{
  proxy: PDFDocumentProxy | null | undefined;
  pageNumber: number;
  extraRotation: number;
  margins: { top: number; right: number; bottom: number; left: number };
  onChangeMargins: (next: { top: number; right: number; bottom: number; left: number }) => void;
}> = ({ proxy, pageNumber, extraRotation, margins, onChangeMargins }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const [size, setSize] = useState({ width: 220, height: 280 });

  useEffect(() => {
    if (!proxy) return;
    let cancelled = false;
    let task: any = null;
    (async () => {
      try {
        const page = await proxy.getPage(pageNumber);
        if (cancelled || !canvasRef.current) return;
        const rot = (page.rotate + extraRotation) % 360;
        const baseVp = page.getViewport({ scale: 1, rotation: rot });
        const scale = Math.min(260 / Math.max(1, baseVp.width), 310 / Math.max(1, baseVp.height));
        const vp = page.getViewport({ scale, rotation: rot });
        const w = Math.max(100, Math.floor(vp.width));
        const h = Math.max(100, Math.floor(vp.height));
        setSize({ width: w, height: h });

        const canvas = canvasRef.current;
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        task = page.render({ canvas, canvasContext: ctx, viewport: vp });
        await task.promise;
      } catch {
        // Ignore cancelled preview renders
      }
    })();
    return () => {
      cancelled = true;
      try {
        task?.cancel();
      } catch {
        // Ignore
      }
    };
  }, [proxy, pageNumber, extraRotation]);

  const toNorm = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    };
  };

  const cropLeftPct = margins.left * 100;
  const cropTopPct = margins.top * 100;
  const cropWidthPct = Math.max(8, (1 - margins.left - margins.right) * 100);
  const cropHeightPct = Math.max(8, (1 - margins.top - margins.bottom) * 100);

  return (
    <div
      ref={containerRef}
      style={{ width: size.width, height: size.height }}
      onPointerDown={(e) => {
        dragStartRef.current = toNorm(e);
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!dragStartRef.current) return;
        const cur = toNorm(e);
        const x1 = Math.min(dragStartRef.current.x, cur.x);
        const x2 = Math.max(dragStartRef.current.x, cur.x);
        const y1 = Math.min(dragStartRef.current.y, cur.y);
        const y2 = Math.max(dragStartRef.current.y, cur.y);
        if (x2 - x1 < 0.08 || y2 - y1 < 0.08) return;
        onChangeMargins({
          left: Math.min(0.48, Number(x1.toFixed(3))),
          right: Math.min(0.48, Number((1 - x2).toFixed(3))),
          top: Math.min(0.48, Number(y1.toFixed(3))),
          bottom: Math.min(0.48, Number((1 - y2).toFixed(3))),
        });
      }}
      onPointerUp={() => {
        dragStartRef.current = null;
      }}
      data-testid="crop-preview-canvas"
      title="Drag across page to draw custom crop area"
      className="relative mx-auto cursor-crosshair overflow-hidden rounded border border-slate-300 bg-white shadow-md select-none dark:border-[#3d4454]"
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
      <div
        className="pointer-events-none absolute border-2 border-[var(--accent-color)] shadow-[0_0_0_9999px_rgba(15,23,42,0.48)]"
        style={{
          left: `${cropLeftPct}%`,
          top: `${cropTopPct}%`,
          width: `${cropWidthPct}%`,
          height: `${cropHeightPct}%`,
        }}
      />
    </div>
  );
};

export const PageToolsModal: React.FC<PageToolsModalProps> = ({
  activeDoc,
  proxy,
  initialTab = 'organize',
  systemFonts = [],
  onDetectSystemFonts,
  onUploadFontFile,
  onClose,
  onReplaceActiveDocBytes,
  onOpenNewDocBytes,
}) => {
  const [selectedFontFamily, setSelectedFontFamily] = useState('Helvetica');
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [tab, setTab] = useState<
    | 'organize'
    | 'crop'
    | 'forms'
    | 'export'
    | 'merge'
    | 'split'
    | 'create'
    | 'watermark'
    | 'privacy'
    | 'metadata'
    | 'security'
  >(
    activeDoc
      ? initialTab
      : initialTab === 'organize' ||
        initialTab === 'crop' ||
        initialTab === 'forms' ||
        initialTab === 'export' ||
        initialTab === 'split' ||
        initialTab === 'watermark' ||
        initialTab === 'privacy' ||
        initialTab === 'metadata'
      ? 'merge'
      : initialTab
  );
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Organize state
  const [pageOrder, setPageOrder] = useState<PageOrderItem[]>([]);
  useEffect(() => {
    if (activeDoc) {
      setPageOrder(
        Array.from({ length: activeDoc.pageCount }, (_, i) => ({
          uid: `orig-${i + 1}`,
          pageNumber: i + 1,
          rotationDelta: 0,
        }))
      );
    }
  }, [activeDoc?.id, activeDoc?.pageCount]);

  // Split / Extract state
  const [rangeInput, setRangeInput] = useState('1-2');

  // Merge state
  const [mergeFiles, setMergeFiles] = useState<Array<{ name: string; bytes: Uint8Array }>>([]);

  // Create from local files state
  const [sourceFiles, setSourceFiles] = useState<
    Array<{ name: string; type: string; bytes: Uint8Array }>
  >([]);

  // Watermark, Header/Footer & Page Numbering state
  const [watermarkText, setWatermarkText] = useState('CONFIDENTIAL');
  const [watermarkColor, setWatermarkColor] = useState('#64748b');
  const [watermarkOpacity, setWatermarkOpacity] = useState(0.22);
  const [watermarkSize, setWatermarkSize] = useState(52);
  const [watermarkAngle, setWatermarkAngle] = useState(45);
  const [headerText, setHeaderText] = useState('');
  const [footerText, setFooterText] = useState('');
  const [headerFooterAlign, setHeaderFooterAlign] = useState<'left' | 'center' | 'right'>('center');
  const [addPageNumbers, setAddPageNumbers] = useState(true);
  const [pageNumberFormat, setPageNumberFormat] = useState<'page-of' | 'slash' | 'number'>('page-of');
  const [pageNumberPosition, setPageNumberPosition] = useState<
    'bottom-center' | 'bottom-right' | 'top-right'
  >('bottom-center');
  const [wmRangeInput, setWmRangeInput] = useState('');

  // Privacy, Redaction & Flattening state
  const [applyRedactions, setApplyRedactions] = useState(true);
  const [flattenAnnotationsAndForms, setFlattenAnnotationsAndForms] = useState(true);
  const [scrubMetadata, setScrubMetadata] = useState(true);
  const [removeAttachments, setRemoveAttachments] = useState(true);

  // Password & Security encryption state
  const [secUserPassword, setSecUserPassword] = useState('');
  const [secConfirmPassword, setSecConfirmPassword] = useState('');
  const [secOwnerPassword, setSecOwnerPassword] = useState('');
  const [secAlgorithm, setSecAlgorithm] = useState<PdfEncryptionAlgorithm>('aes-256');
  const [secAllowPrint, setSecAllowPrint] = useState(true);
  const [secAllowCopy, setSecAllowCopy] = useState(false);
  const [secAllowModify, setSecAllowModify] = useState(false);
  const [secAllowAnnotate, setSecAllowAnnotate] = useState(true);

  // Unlock / Decryption state
  const unlockInputRef = useRef<HTMLInputElement>(null);
  const [unlockTargetFile, setUnlockTargetFile] = useState<{
    name: string;
    bytes: Uint8Array;
    encryptionLabel?: string;
  } | null>(null);
  const [unlockPassword, setUnlockPassword] = useState('');

  // Metadata & Outline editor state
  const [metaTitle, setMetaTitle] = useState('');
  const [metaAuthor, setMetaAuthor] = useState('');
  const [metaSubject, setMetaSubject] = useState('');
  const [metaKeywords, setMetaKeywords] = useState('');
  const [metaCreator, setMetaCreator] = useState('');
  const [metaProducer, setMetaProducer] = useState('');
  const [outlineDraft, setOutlineDraft] = useState<EditableOutlineEntry[]>([]);
  useEffect(() => {
    if (activeDoc) {
      setMetaTitle(activeDoc.metadata.title || '');
      setMetaAuthor(activeDoc.metadata.author || '');
      setMetaSubject(stripRjspStateMarker(activeDoc.metadata.subject));
      setMetaKeywords(activeDoc.metadata.keywords || '');
      setMetaCreator(activeDoc.metadata.creator || '');
      setMetaProducer(activeDoc.metadata.producer || '');
      setOutlineDraft(flattenOutlineNodes(activeDoc.outline, activeDoc.pageCount));
    }
  }, [activeDoc?.id, activeDoc?.pageCount]);

  // Crop state (normalized margins 0..0.45)
  const [cropMargins, setCropMargins] = useState({ top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 });
  const [cropScope, setCropScope] = useState<'current' | 'all' | 'range'>('all');
  const [cropRangeInput, setCropRangeInput] = useState('1');
  useEffect(() => {
    if (activeDoc) {
      setCropRangeInput(String(activeDoc.currentPage));
    }
  }, [activeDoc?.id, activeDoc?.currentPage]);

  const handleApplyOrganize = async () => {
    if (!activeDoc || pageOrder.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const refDim = activeDoc.pageDimensions[0] ?? { width: 612, height: 792 };
      const updated = await rebuildPdfWithOrder(
        activeDoc.bytes,
        pageOrder.map((item) => ({
          pageNumber: item.pageNumber,
          rotationDelta: item.rotationDelta,
          blankSize: item.pageNumber === 'blank' ? refDim : undefined,
        }))
      );
      await onReplaceActiveDocBytes(updated);
      setStatusMsg('Updated page order, blank pages, and rotations locally.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to update PDF pages.');
    } finally {
      setBusy(false);
    }
  };

  const handleExtractOrSplit = async (mode: 'open' | 'download') => {
    if (!activeDoc) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const pages = parsePageRange(rangeInput, activeDoc.pageCount);
      if (pages.length === 0) throw new Error('Enter at least one valid page number.');
      const outBytes = await extractPagesAsPdf(activeDoc.bytes, pages);
      const outName = activeDoc.fileName.replace(/\.pdf$/i, '') + `_pages_${pages[0]}-${pages[pages.length - 1]}.pdf`;
      if (mode === 'open') {
        await onOpenNewDocBytes(outBytes, outName);
        onClose();
      } else {
        await desktopBridge.savePdfDialog(outName, outBytes);
        setStatusMsg(`Extracted ${pages.length} page(s) to ${outName}.`);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Invalid page range.');
    } finally {
      setBusy(false);
    }
  };

  const handleCompressActive = async () => {
    if (!activeDoc) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const compressed = await compressPdfBytes(activeDoc.bytes);
      const savedBytes = activeDoc.bytes.byteLength - compressed.byteLength;
      await onReplaceActiveDocBytes(compressed);
      setStatusMsg(
        savedBytes > 0
          ? `Optimized PDF streams (${formatFileSize(savedBytes)} smaller).`
          : `Rebuilt PDF with compact object streams (${formatFileSize(compressed.byteLength)}).`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Compression failed.');
    } finally {
      setBusy(false);
    }
  };

  const handlePickMergeFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    const loaded: Array<{ name: string; bytes: Uint8Array }> = [];
    for (const f of files) {
      loaded.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
    }
    setMergeFiles((prev) => [...prev, ...loaded]);
    e.target.value = '';
  };

  const handleMergeAndOpen = async () => {
    if (mergeFiles.length < 2) {
      setErrorMsg('Select at least two PDF files to merge.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const merged = await mergePdfBuffers(mergeFiles.map((f) => f.bytes));
      await onOpenNewDocBytes(merged, 'Merged_Document.pdf');
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to merge PDFs.');
    } finally {
      setBusy(false);
    }
  };

  const handlePickCreateFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    const loaded: Array<{ name: string; type: string; bytes: Uint8Array }> = [];
    for (const f of files) {
      loaded.push({ name: f.name, type: f.type, bytes: new Uint8Array(await f.arrayBuffer()) });
    }
    setSourceFiles((prev) => [...prev, ...loaded]);
    e.target.value = '';
  };

  const handleCreatePdf = async () => {
    if (sourceFiles.length === 0) {
      setErrorMsg('Add at least one PNG, JPEG, or TXT file.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const fontBytes = await getSystemFontBytes(selectedFontFamily);
      const out = await createPdfFromLocalFiles(sourceFiles, {
        fontFamily: selectedFontFamily,
        fontBytes: fontBytes ?? undefined,
      });
      await onOpenNewDocBytes(out, 'Created_Document.pdf');
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to create PDF.');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyWatermarkAndHeaders = async () => {
    if (!activeDoc) return;
    if (!watermarkText.trim() && !headerText.trim() && !footerText.trim() && !addPageNumbers) {
      setErrorMsg('Enter watermark, header/footer text, or enable page numbering.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const targetPages = wmRangeInput.trim()
        ? parsePageRange(wmRangeInput, activeDoc.pageCount)
        : undefined;
      if (wmRangeInput.trim() && (!targetPages || targetPages.length === 0)) {
        throw new Error('Enter a valid target page range (e.g. 1-3, 5) or leave blank for all.');
      }
      const fontBytes = await getSystemFontBytes(selectedFontFamily);
      const updated = await applyWatermarkAndHeaders(activeDoc.bytes, {
        watermarkText,
        watermarkColor,
        watermarkOpacity,
        watermarkSize,
        watermarkAngle,
        headerText,
        footerText,
        headerFooterAlign,
        addPageNumbers,
        pageNumberFormat,
        pageNumberPosition,
        targetPages,
        fontFamily: selectedFontFamily,
        fontBytes: fontBytes ?? undefined,
      });
      await onReplaceActiveDocBytes(updated);
      setStatusMsg(
        `Applied stamps/headers to ${
          targetPages ? `${targetPages.length} selected page(s)` : 'all pages'
        }.`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to apply watermark or headers.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunSanitize = async (mode: 'replace' | 'export') => {
    if (!activeDoc) return;
    if (!applyRedactions && !flattenAnnotationsAndForms && !scrubMetadata && !removeAttachments) {
      setErrorMsg('Select at least one privacy or flattening action.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      let rasterizedRedactedPages: Record<number, Uint8Array> | undefined;
      const hasRedactions = activeDoc.annotations.some((a) => a.type === 'redact');
      if (applyRedactions && hasRedactions) {
        const fontBytesMap = await collectFontBytesForAnnotations(activeDoc.annotations);
        const preSaved = await savePdfWithEdits(activeDoc.bytes, {
          annotations: activeDoc.annotations,
          bookmarks: [],
          pageRotations: activeDoc.pageRotations,
          formValues: activeDoc.formValues,
          compress: false,
          fontBytesMap,
        });
        rasterizedRedactedPages = await renderRedactedPagesToPng(preSaved, activeDoc.annotations, 2);
      }
      const cleaned = await sanitizeAndFlattenPdf(activeDoc.bytes, {
        annotations: activeDoc.annotations,
        pageRotations: activeDoc.pageRotations,
        formValues: activeDoc.formValues,
        applyRedactions,
        flattenAnnotationsAndForms,
        scrubMetadata,
        removeAttachments,
        rasterizedRedactedPages,
      });

      if (mode === 'export') {
        const outName = activeDoc.fileName.replace(/\.pdf$/i, '') + '_sanitized.pdf';
        const res = await desktopBridge.savePdfDialog(outName, cleaned);
        if (res.saved) {
          setStatusMsg(`Exported sanitized PDF to ${res.fileName || outName}.`);
        }
      } else {
        await onReplaceActiveDocBytes(cleaned);
        setStatusMsg('Sanitized active document locally.');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to sanitize PDF.');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyCrop = async (mode: 'replace' | 'export') => {
    if (!activeDoc) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const targetPages =
        cropScope === 'current'
          ? [activeDoc.currentPage]
          : cropScope === 'range'
          ? parsePageRange(cropRangeInput, activeDoc.pageCount)
          : undefined;
      if (cropScope === 'range' && (!targetPages || targetPages.length === 0)) {
        throw new Error('Enter a valid page range to crop.');
      }
      const cropRect = {
        x: cropMargins.left,
        y: cropMargins.top,
        width: Math.max(0.08, 1 - cropMargins.left - cropMargins.right),
        height: Math.max(0.08, 1 - cropMargins.top - cropMargins.bottom),
      };
      const cropped = await cropPdfPages(activeDoc.bytes, { cropRect, targetPages });
      if (mode === 'export') {
        const outName = activeDoc.fileName.replace(/\.pdf$/i, '') + '_cropped.pdf';
        const res = await desktopBridge.savePdfDialog(outName, cropped);
        if (res.saved) {
          setStatusMsg(`Exported cropped PDF to ${res.fileName || outName}.`);
        }
      } else {
        await onReplaceActiveDocBytes(cropped);
        setStatusMsg(
          cropScope === 'current'
            ? `Cropped page ${activeDoc.currentPage} locally.`
            : cropScope === 'range'
            ? `Cropped ${targetPages?.length ?? 0} page(s) locally.`
            : `Cropped all ${activeDoc.pageCount} pages locally.`
        );
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to crop PDF pages.');
    } finally {
      setBusy(false);
    }
  };

  const handleProtectPdf = async (mode: 'export' | 'replace') => {
    if (!activeDoc) return;
    if (!secUserPassword && !secOwnerPassword) {
      setErrorMsg('Enter a User Password (to open) or an Owner Password (for permissions).');
      return;
    }
    if (secUserPassword && secUserPassword !== secConfirmPassword) {
      setErrorMsg('User Password and Confirm Password do not match.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const fontBytesMap = await collectFontBytesForAnnotations(activeDoc.annotations);
      const baseBytes =
        activeDoc.dirty || activeDoc.annotations.length > 0
          ? await savePdfWithEdits(activeDoc.bytes, {
              annotations: activeDoc.annotations,
              bookmarks: activeDoc.bookmarks,
              pageRotations: activeDoc.pageRotations,
              formValues: activeDoc.formValues,
              compress: false,
              fontBytesMap,
            })
          : activeDoc.bytes;
      const encrypted = await encryptPdfBytes(baseBytes, {
        userPassword: secUserPassword,
        ownerPassword: secOwnerPassword || undefined,
        algorithm: secAlgorithm,
        permissions: {
          allowPrint: secAllowPrint,
          allowCopy: secAllowCopy,
          allowModify: secAllowModify,
          allowAnnotate: secAllowAnnotate,
        },
      });
      const algoLabel = secAlgorithm === 'aes-256' ? 'AES-256 (V=5, R=6)' : '128-bit RC4';
      if (mode === 'export') {
        const outName = activeDoc.fileName.replace(/\.pdf$/i, '') + '_protected.pdf';
        const res = await desktopBridge.savePdfDialog(outName, encrypted);
        if (res.saved) {
          setStatusMsg(`Saved ${algoLabel} protected PDF to ${res.fileName || outName}.`);
        }
      } else {
        await onReplaceActiveDocBytes(encrypted);
        setStatusMsg(`Applied ${algoLabel} password protection locally.`);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to encrypt PDF.');
    } finally {
      setBusy(false);
    }
  };

  const handleUnlockPdf = async (mode: 'export' | 'open') => {
    const sourceBytes = unlockTargetFile?.bytes ?? activeDoc?.bytes ?? null;
    const sourceName = unlockTargetFile?.name ?? activeDoc?.fileName ?? 'document.pdf';
    if (!sourceBytes) {
      setErrorMsg('Select an encrypted local PDF file or open a protected tab first.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const unlocked = await decryptPdfBytes(sourceBytes, unlockPassword);
      const outName = sourceName.replace(/\.pdf$/i, '') + '_unlocked.pdf';
      if (mode === 'open') {
        await onOpenNewDocBytes(unlocked, outName);
        onClose();
      } else {
        const res = await desktopBridge.savePdfDialog(outName, unlocked);
        if (res.saved) {
          setStatusMsg(`Unlocked and saved decrypted PDF to ${res.fileName || outName}.`);
        } else {
          setStatusMsg(`Decrypted ${sourceName} successfully.`);
        }
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to unlock PDF. Verify the password and try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyMetadataAndOutline = async (mode: 'replace' | 'export') => {
    if (!activeDoc) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const updated = await updatePdfMetadataAndOutline(activeDoc.bytes, {
        metadata: {
          title: metaTitle,
          author: metaAuthor,
          subject: metaSubject,
          keywords: metaKeywords,
          creator: metaCreator,
          producer: metaProducer,
        },
        outline: outlineDraft,
      });
      if (mode === 'export') {
        const outName = activeDoc.fileName.replace(/\.pdf$/i, '') + '_updated.pdf';
        const res = await desktopBridge.savePdfDialog(outName, updated);
        if (res.saved) {
          setStatusMsg(`Exported PDF with updated metadata & outline to ${res.fileName || outName}.`);
        }
      } else {
        await onReplaceActiveDocBytes(updated);
        setStatusMsg('Updated PDF metadata and embedded outline bookmarks locally.');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to update PDF metadata and outline.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="PDF Page and File Toolkit"
    >
      <div
        className={`flex max-h-[88vh] w-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-[#343a47] dark:bg-[#20232b] dark:text-[#eef0f3] ${
          tab === 'organize' ? 'max-w-3xl' : 'max-w-2xl'
        }`}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-[#2e333e]">
          <h2 className="font-display text-sm font-semibold">PDF Page & File Toolkit</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close toolkit"
            className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:text-[#9ca3af] dark:hover:bg-[#2c313c] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="flex flex-wrap gap-1 border-b border-slate-200 bg-slate-50 px-4 py-2 dark:border-[#2e333e] dark:bg-[#191c22]">
          {(
            [
              { id: 'organize', label: 'Organize & Compress', icon: Layers, needsDoc: true },
              { id: 'crop', label: 'Crop Pages', icon: Crop, needsDoc: true },
              { id: 'forms', label: 'Form Builder', icon: FormInput, needsDoc: true },
              { id: 'export', label: 'Export & Flatten', icon: ImageDown, needsDoc: true },
              { id: 'split', label: 'Split & Extract', icon: Scissors, needsDoc: true },
              { id: 'watermark', label: 'Watermark & Page #', icon: Stamp, needsDoc: true },
              { id: 'metadata', label: 'Metadata & Outline', icon: BookMarked, needsDoc: true },
              { id: 'privacy', label: 'Sanitize & Redact', icon: ShieldCheck, needsDoc: true },
              { id: 'security', label: 'Password & Security', icon: Lock, needsDoc: false },
              { id: 'merge', label: 'Merge PDFs', icon: FolderPlus, needsDoc: false },
              { id: 'create', label: 'Create from Files', icon: FilePlus2, needsDoc: false },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const disabled = t.needsDoc && !activeDoc;
            return (
              <button
                key={t.id}
                type="button"
                disabled={disabled}
                onClick={() => {
                  setTab(t.id);
                  setErrorMsg(null);
                  setStatusMsg(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-40 cursor-pointer ${
                  tab === t.id
                    ? 'bg-[var(--accent-color)] text-white'
                    : 'text-slate-600 hover:bg-slate-200/70 dark:text-[#b4bac4] dark:hover:bg-[#282c36]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {errorMsg && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-red-500">
              {errorMsg}
            </div>
          )}
          {statusMsg && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-emerald-500">
              {statusMsg}
            </div>
          )}

          {tab === 'organize' && activeDoc && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-slate-600 dark:text-[#a2a9b5]">
                  Drag cards to reorder, duplicate, insert blank pages, rotate, or delete in{' '}
                  <strong className="text-slate-900 dark:text-white">{activeDoc.fileName}</strong>.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    data-testid="insert-blank-page-btn"
                    onClick={() => {
                      const uid = `blank-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
                      setPageOrder((prev) => [
                        ...prev,
                        { uid, pageNumber: 'blank', rotationDelta: 0 },
                      ]);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 font-medium hover:bg-slate-100 dark:border-[#39404e] dark:hover:bg-[#2b303a] cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5 text-[var(--accent-color)]" />
                    Insert Blank Page
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleCompressActive}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 font-medium hover:bg-slate-100 dark:border-[#39404e] dark:hover:bg-[#2b303a] cursor-pointer"
                  >
                    <Minimize2 className="h-3.5 w-3.5 text-[var(--accent-color)]" />
                    Optimize / Compress PDF
                  </button>
                </div>
              </div>

              <div
                className="grid max-h-[48vh] grid-cols-2 gap-3 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-3 md:grid-cols-4 dark:border-[#323744] dark:bg-[#17191e]"
                data-testid="organize-thumbnail-grid"
              >
                {pageOrder.map((item, idx) => {
                  const isDragging = dragIndex === idx;
                  const isTarget = dragOverIndex === idx && dragIndex !== idx;
                  const baseRot =
                    item.pageNumber === 'blank'
                      ? 0
                      : activeDoc.pageRotations[item.pageNumber] ?? 0;
                  return (
                    <div
                      key={item.uid}
                      draggable
                      onDragStart={(e) => {
                        setDragIndex(idx);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', String(idx));
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        if (dragOverIndex !== idx) setDragOverIndex(idx);
                      }}
                      onDragLeave={() => {
                        if (dragOverIndex === idx) setDragOverIndex(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const from =
                          dragIndex ?? Number.parseInt(e.dataTransfer.getData('text/plain'), 10);
                        if (Number.isFinite(from) && from >= 0 && from < pageOrder.length && from !== idx) {
                          const copy = [...pageOrder];
                          const [moved] = copy.splice(from, 1);
                          copy.splice(idx, 0, moved);
                          setPageOrder(copy);
                        }
                        setDragIndex(null);
                        setDragOverIndex(null);
                      }}
                      onDragEnd={() => {
                        setDragIndex(null);
                        setDragOverIndex(null);
                      }}
                      className={`group flex flex-col gap-2 rounded-lg border bg-white p-2 transition-all cursor-grab active:cursor-grabbing dark:bg-[#222630] ${
                        isTarget
                          ? 'border-[var(--accent-color)] ring-2 ring-[var(--accent-color)]/45 scale-[1.02]'
                          : isDragging
                          ? 'opacity-45 border-slate-300 dark:border-[#3b4150]'
                          : 'border-slate-200 hover:border-slate-300 dark:border-[#323744] dark:hover:border-[#464d5e]'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                        <span className="inline-flex items-center gap-1 font-semibold text-slate-800 dark:text-[#eef0f3]">
                          <GripVertical className="h-3 w-3 text-slate-400" />
                          #{idx + 1}
                        </span>
                        <span className="text-[10px] text-slate-500 dark:text-[#8f96a3]">
                          {item.pageNumber === 'blank' ? 'Blank' : `Orig p.${item.pageNumber}`}
                          {item.rotationDelta !== 0 && (
                            <span className="ml-1 text-[var(--accent-color)]">
                              +{item.rotationDelta}°
                            </span>
                          )}
                        </span>
                      </div>

                      <OrganizeThumbCanvas
                        proxy={proxy}
                        pageNumber={item.pageNumber}
                        rotationDelta={baseRot + item.rotationDelta}
                      />

                      <div className="flex items-center justify-between gap-0.5 pt-0.5">
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            aria-label={`Move page ${idx + 1} earlier`}
                            title="Move Earlier"
                            onClick={() => {
                              const copy = [...pageOrder];
                              [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
                              setPageOrder(copy);
                            }}
                            className="rounded p-1 hover:bg-slate-200 disabled:opacity-30 dark:hover:bg-[#2d323e] cursor-pointer"
                          >
                            <ArrowLeft className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === pageOrder.length - 1}
                            aria-label={`Move page ${idx + 1} later`}
                            title="Move Later"
                            onClick={() => {
                              const copy = [...pageOrder];
                              [copy[idx + 1], copy[idx]] = [copy[idx], copy[idx + 1]];
                              setPageOrder(copy);
                            }}
                            className="rounded p-1 hover:bg-slate-200 disabled:opacity-30 dark:hover:bg-[#2d323e] cursor-pointer"
                          >
                            <ArrowRight className="h-3 w-3" />
                          </button>
                        </div>

                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            aria-label={`Duplicate page ${idx + 1}`}
                            title="Duplicate Page"
                            onClick={() => {
                              const copy = [...pageOrder];
                              const dupUid = `dup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
                              copy.splice(idx + 1, 0, {
                                uid: dupUid,
                                pageNumber: item.pageNumber,
                                rotationDelta: item.rotationDelta,
                              });
                              setPageOrder(copy);
                            }}
                            className="rounded p-1 hover:bg-slate-200 dark:hover:bg-[#2d323e] cursor-pointer"
                          >
                            <Copy className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Rotate page ${idx + 1}`}
                            title="Rotate 90°"
                            onClick={() => {
                              const copy = [...pageOrder];
                              copy[idx] = {
                                ...copy[idx],
                                rotationDelta: (copy[idx].rotationDelta + 90) % 360,
                              };
                              setPageOrder(copy);
                            }}
                            className="rounded p-1 hover:bg-slate-200 dark:hover:bg-[#2d323e] cursor-pointer"
                          >
                            <RotateCw className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={pageOrder.length <= 1}
                            aria-label={`Delete page ${idx + 1}`}
                            title="Remove Page"
                            onClick={() => setPageOrder(pageOrder.filter((_, i) => i !== idx))}
                            className="rounded p-1 text-red-500 hover:bg-red-500/15 disabled:opacity-30 cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-between">
                <span className="text-[11px] text-slate-500 dark:text-[#8f96a3]">
                  {pageOrder.length} page{pageOrder.length === 1 ? '' : 's'} queued
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleApplyOrganize}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-color)] px-4 py-2 font-semibold text-white hover:brightness-110 disabled:opacity-50 cursor-pointer"
                >
                  <Check className="h-3.5 w-3.5" />
                  Apply Page Changes
                </button>
              </div>
            </div>
          )}

          {tab === 'split' && activeDoc && (
            <div className="space-y-4">
              <p className="text-slate-600 dark:text-[#a2a9b5]">
                Extract or split specific pages from <strong className="text-slate-900 dark:text-white">{activeDoc.fileName}</strong> ({activeDoc.pageCount} pages).
              </p>
              <label className="block space-y-1.5">
                <span className="font-medium">Page Range (e.g. 1-3, 5)</span>
                <input
                  type="text"
                  value={rangeInput}
                  onChange={(e) => setRangeInput(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono-tabular text-xs dark:border-[#39404e] dark:bg-[#17191e]"
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleExtractOrSplit('open')}
                  className="rounded-lg bg-[var(--accent-color)] px-4 py-2 font-semibold text-white hover:brightness-110 cursor-pointer"
                >
                  Extract & Open in New Tab
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleExtractOrSplit('download')}
                  className="rounded-lg border border-slate-300 px-4 py-2 font-medium hover:bg-slate-100 dark:border-[#39404e] dark:hover:bg-[#2b303a] cursor-pointer"
                >
                  Save Extracted PDF
                </button>
              </div>
            </div>
          )}

          {tab === 'merge' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-slate-600 dark:text-[#a2a9b5]">
                  Select two or more local PDF files to combine into one PDF.
                </p>
                <div className="flex gap-2">
                  {activeDoc && (
                    <button
                      type="button"
                      onClick={() =>
                        setMergeFiles((prev) => [
                          ...prev,
                          { name: activeDoc.fileName, bytes: activeDoc.bytes },
                        ])
                      }
                      className="rounded-md border border-slate-300 px-2.5 py-1.5 font-medium hover:bg-slate-100 dark:border-[#39404e] dark:hover:bg-[#2b303a] cursor-pointer"
                    >
                      + Add Current Tab
                    </button>
                  )}
                  <label className="cursor-pointer rounded-md bg-slate-800 px-3 py-1.5 font-medium text-white hover:bg-slate-700 dark:bg-[#323846]">
                    + Add PDF Files
                    <input
                      type="file"
                      accept=".pdf,application/pdf"
                      multiple
                      onChange={handlePickMergeFiles}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {mergeFiles.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 py-8 text-center text-slate-500 dark:border-[#343a47]">
                  No PDFs queued for merge yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-[#2d323d] dark:border-[#323744]">
                  {mergeFiles.map((f, idx) => (
                    <div key={`${f.name}-${idx}`} className="flex items-center justify-between px-3 py-2">
                      <span className="truncate font-medium">
                        {idx + 1}. {f.name}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tabular text-slate-400">
                          {formatFileSize(f.bytes.byteLength)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setMergeFiles(mergeFiles.filter((_, i) => i !== idx))}
                          className="text-red-500 hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy || mergeFiles.length < 2}
                  onClick={handleMergeAndOpen}
                  className="rounded-lg bg-[var(--accent-color)] px-4 py-2 font-semibold text-white hover:brightness-110 disabled:opacity-40 cursor-pointer"
                >
                  Merge & Open Result
                </button>
              </div>
            </div>
          )}

          {tab === 'create' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-slate-600 dark:text-[#a2a9b5]">
                  Create a new PDF locally from PNG, JPEG, or plain-text (.txt/.md) files.
                </p>
                <label className="cursor-pointer rounded-md bg-slate-800 px-3 py-1.5 font-medium text-white hover:bg-slate-700 dark:bg-[#323846]">
                  + Add Local Files
                  <input
                    type="file"
                    accept=".png,.jpg,.jpeg,.txt,.md,image/png,image/jpeg,text/plain"
                    multiple
                    onChange={handlePickCreateFiles}
                    className="hidden"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-[#2e3440] dark:bg-[#191c22]">
                <span className="font-medium text-slate-700 dark:text-[#cbd0d8]">
                  Text Document Font
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    value={selectedFontFamily}
                    onChange={(e) => setSelectedFontFamily(e.target.value)}
                    aria-label="Create PDF Font"
                    className="h-7 max-w-[190px] rounded border border-slate-300 bg-white px-2 text-xs dark:border-[#39404e] dark:bg-[#17191e]"
                  >
                    {(systemFonts.length > 0
                      ? systemFonts
                      : [
                          { family: 'Helvetica', source: 'standard' as const },
                          { family: 'Times New Roman', source: 'standard' as const },
                          { family: 'Courier New', source: 'standard' as const },
                        ]
                    ).map((f) => (
                      <option key={f.family} value={f.family}>
                        {f.family}
                      </option>
                    ))}
                  </select>
                  {onDetectSystemFonts && (
                    <button
                      type="button"
                      onClick={onDetectSystemFonts}
                      className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-[11px] font-medium hover:bg-slate-100 dark:border-[#39404e] dark:bg-[#17191e] dark:hover:bg-[#2a2f3a] cursor-pointer"
                    >
                      <RefreshCw className="h-3 w-3 text-[var(--accent-color)]" />
                      Detect Fonts
                    </button>
                  )}
                  {onUploadFontFile && (
                    <label className="inline-flex h-7 cursor-pointer items-center gap-1 rounded border border-slate-300 bg-white px-2 text-[11px] font-medium hover:bg-slate-100 dark:border-[#39404e] dark:bg-[#17191e] dark:hover:bg-[#2a2f3a]">
                      <Upload className="h-3 w-3" />
                      .ttf/.otf
                      <input
                        type="file"
                        accept=".ttf,.otf"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (file) {
                            await onUploadFontFile(file);
                            setSelectedFontFamily(file.name.replace(/\.(ttf|otf|ttc)$/i, '').trim());
                          }
                        }}
                        className="hidden"
                      />
                    </label>
                  )}
                </div>
              </div>

              {sourceFiles.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 py-8 text-center text-slate-500 dark:border-[#343a47]">
                  Select PNG, JPEG, or TXT files to compile into a PDF.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-[#2d323d] dark:border-[#323744]">
                  {sourceFiles.map((f, idx) => (
                    <div key={`${f.name}-${idx}`} className="flex items-center justify-between px-3 py-2">
                      <span className="truncate font-medium">{f.name}</span>
                      <button
                        type="button"
                        onClick={() => setSourceFiles(sourceFiles.filter((_, i) => i !== idx))}
                        className="text-red-500 hover:underline cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy || sourceFiles.length === 0}
                  onClick={handleCreatePdf}
                  className="rounded-lg bg-[var(--accent-color)] px-4 py-2 font-semibold text-white hover:brightness-110 disabled:opacity-40 cursor-pointer"
                >
                  Build & Open PDF
                </button>
              </div>
            </div>
          )}

          {tab === 'watermark' && activeDoc && (
            <div className="space-y-4" data-testid="watermark-panel">
              <p className="text-slate-600 dark:text-[#a2a9b5]">
                Stamp diagonal watermarks, running headers/footers, and automatic page numbers into{' '}
                <strong className="text-slate-900 dark:text-white">{activeDoc.fileName}</strong>.
              </p>

              {/* Diagonal Watermark Section */}
              <div className="space-y-3 rounded-lg border border-slate-200 p-3.5 dark:border-[#2e3440]">
                <div className="font-semibold text-slate-800 dark:text-white">
                  Diagonal Watermark
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-500 dark:text-[#9ca3af]">
                      Watermark Text (leave empty to skip)
                    </span>
                    <input
                      type="text"
                      value={watermarkText}
                      onChange={(e) => setWatermarkText(e.target.value)}
                      placeholder="e.g. CONFIDENTIAL"
                      className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs dark:border-[#39404e] dark:bg-[#17191e]"
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-500 dark:text-[#9ca3af]">Color</span>
                      <input
                        type="color"
                        value={watermarkColor}
                        onChange={(e) => setWatermarkColor(e.target.value)}
                        className="h-8 w-full cursor-pointer rounded border border-slate-300 bg-transparent p-0.5 dark:border-[#39404e]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-500 dark:text-[#9ca3af]">
                        Angle ({watermarkAngle}°)
                      </span>
                      <input
                        type="number"
                        min={-90}
                        max={90}
                        value={watermarkAngle}
                        onChange={(e) =>
                          setWatermarkAngle(Math.min(90, Math.max(-90, Number(e.target.value) || 0)))
                        }
                        className="h-8 w-full rounded border border-slate-300 bg-white px-2 font-mono-tabular text-xs dark:border-[#39404e] dark:bg-[#17191e]"
                      />
                    </label>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-500 dark:text-[#9ca3af]">
                      Opacity ({Math.round(watermarkOpacity * 100)}%)
                    </span>
                    <input
                      type="range"
                      min={0.05}
                      max={0.8}
                      step={0.05}
                      value={watermarkOpacity}
                      onChange={(e) => setWatermarkOpacity(Number(e.target.value))}
                      className="w-full accent-[var(--accent-color)]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-500 dark:text-[#9ca3af]">
                      Font Size ({watermarkSize} pt)
                    </span>
                    <input
                      type="range"
                      min={20}
                      max={96}
                      step={4}
                      value={watermarkSize}
                      onChange={(e) => setWatermarkSize(Number(e.target.value))}
                      className="w-full accent-[var(--accent-color)]"
                    />
                  </label>
                </div>
              </div>

              {/* Header, Footer & Page Numbers */}
              <div className="space-y-3 rounded-lg border border-slate-200 p-3.5 dark:border-[#2e3440]">
                <div className="font-semibold text-slate-800 dark:text-white">
                  Headers, Footers & Page Numbers
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-500 dark:text-[#9ca3af]">
                      Header Text
                    </span>
                    <input
                      type="text"
                      value={headerText}
                      onChange={(e) => setHeaderText(e.target.value)}
                      placeholder="Optional top header"
                      className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs dark:border-[#39404e] dark:bg-[#17191e]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-500 dark:text-[#9ca3af]">
                      Footer Text
                    </span>
                    <input
                      type="text"
                      value={footerText}
                      onChange={(e) => setFooterText(e.target.value)}
                      placeholder="Optional bottom footer"
                      className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs dark:border-[#39404e] dark:bg-[#17191e]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-500 dark:text-[#9ca3af]">
                      Header/Footer Align
                    </span>
                    <select
                      value={headerFooterAlign}
                      onChange={(e) => setHeaderFooterAlign(e.target.value as any)}
                      className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs dark:border-[#39404e] dark:bg-[#17191e]"
                    >
                      <option value="left">Left</option>
                      <option value="center">Center</option>
                      <option value="right">Right</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-3">
                  <label className="flex h-8 cursor-pointer items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={addPageNumbers}
                      onChange={(e) => setAddPageNumbers(e.target.checked)}
                      className="accent-[var(--accent-color)]"
                    />
                    Add Page Numbers
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-500 dark:text-[#9ca3af]">Format</span>
                    <select
                      disabled={!addPageNumbers}
                      value={pageNumberFormat}
                      onChange={(e) => setPageNumberFormat(e.target.value as any)}
                      className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs disabled:opacity-50 dark:border-[#39404e] dark:bg-[#17191e]"
                    >
                      <option value="page-of">Page 1 of {activeDoc.pageCount}</option>
                      <option value="slash">1 / {activeDoc.pageCount}</option>
                      <option value="number">1</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-500 dark:text-[#9ca3af]">Position</span>
                    <select
                      disabled={!addPageNumbers}
                      value={pageNumberPosition}
                      onChange={(e) => setPageNumberPosition(e.target.value as any)}
                      className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs disabled:opacity-50 dark:border-[#39404e] dark:bg-[#17191e]"
                    >
                      <option value="bottom-center">Bottom Center</option>
                      <option value="bottom-right">Bottom Right</option>
                      <option value="top-right">Top Right</option>
                    </select>
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-500 dark:text-[#9ca3af]">
                    Target Pages (blank = all pages, or e.g. 1-3, 5)
                  </span>
                  <input
                    type="text"
                    value={wmRangeInput}
                    onChange={(e) => setWmRangeInput(e.target.value)}
                    placeholder={`All ${activeDoc.pageCount} pages`}
                    className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 font-mono-tabular text-xs dark:border-[#39404e] dark:bg-[#17191e]"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-[#2e3440] dark:bg-[#191c22]">
                <span className="font-medium text-slate-700 dark:text-[#cbd0d8]">
                  Typography Font ({systemFonts.length} available)
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    value={selectedFontFamily}
                    onChange={(e) => setSelectedFontFamily(e.target.value)}
                    aria-label="Watermark and Header Font"
                    className="h-7 max-w-[190px] rounded border border-slate-300 bg-white px-2 text-xs dark:border-[#39404e] dark:bg-[#17191e]"
                  >
                    {(systemFonts.length > 0
                      ? systemFonts
                      : [
                          { family: 'Helvetica', source: 'standard' as const },
                          { family: 'Times New Roman', source: 'standard' as const },
                          { family: 'Courier New', source: 'standard' as const },
                        ]
                    ).map((f) => (
                      <option key={f.family} value={f.family}>
                        {f.family}
                      </option>
                    ))}
                  </select>
                  {onDetectSystemFonts && (
                    <button
                      type="button"
                      onClick={onDetectSystemFonts}
                      className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-[11px] font-medium hover:bg-slate-100 dark:border-[#39404e] dark:bg-[#17191e] dark:hover:bg-[#2a2f3a] cursor-pointer"
                    >
                      <RefreshCw className="h-3 w-3 text-[var(--accent-color)]" />
                      Detect
                    </button>
                  )}
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleApplyWatermarkAndHeaders}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-color)] px-4 py-2 font-semibold text-white hover:brightness-110 disabled:opacity-50 cursor-pointer"
                >
                  <Check className="h-3.5 w-3.5" />
                  Apply to Document
                </button>
              </div>
            </div>
          )}

          {tab === 'privacy' && activeDoc && (
            <div className="space-y-4" data-testid="privacy-panel">
              <p className="text-slate-600 dark:text-[#a2a9b5]">
                Permanently burn redactions, flatten editable forms/annotations, and scrub hidden metadata from{' '}
                <strong className="text-slate-900 dark:text-white">{activeDoc.fileName}</strong>.
              </p>

              {/* Privacy Audit Summary */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-[#2e3440] dark:bg-[#191c22]">
                  <div className="text-[10px] text-slate-500 dark:text-[#8f96a3]">Redaction Boxes</div>
                  <div className="mt-0.5 font-mono-tabular text-sm font-bold text-rose-500">
                    {activeDoc.annotations.filter((a) => a.type === 'redact').length}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-[#2e3440] dark:bg-[#191c22]">
                  <div className="text-[10px] text-slate-500 dark:text-[#8f96a3]">Annotations</div>
                  <div className="mt-0.5 font-mono-tabular text-sm font-bold">
                    {activeDoc.annotations.filter((a) => a.type !== 'redact').length}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-[#2e3440] dark:bg-[#191c22]">
                  <div className="text-[10px] text-slate-500 dark:text-[#8f96a3]">Form Fields</div>
                  <div className="mt-0.5 font-mono-tabular text-sm font-bold">
                    {activeDoc.formFields.length}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-[#2e3440] dark:bg-[#191c22]">
                  <div className="text-[10px] text-slate-500 dark:text-[#8f96a3]">Attachments</div>
                  <div className="mt-0.5 font-mono-tabular text-sm font-bold">
                    {activeDoc.attachments.length}
                  </div>
                </div>
              </div>

              {/* Detected Metadata Preview */}
              <div className="rounded-lg border border-slate-200 p-3 text-[11px] dark:border-[#2e3440]">
                <div className="mb-1.5 font-semibold text-slate-800 dark:text-white">
                  Metadata Audit
                </div>
                <div className="grid grid-cols-1 gap-1 text-slate-600 sm:grid-cols-2 dark:text-[#a2a9b5]">
                  <div>
                    Title: <span className="font-medium text-slate-800 dark:text-white">{activeDoc.metadata.title || 'Empty'}</span>
                  </div>
                  <div>
                    Author: <span className="font-medium text-slate-800 dark:text-white">{activeDoc.metadata.author || 'Empty'}</span>
                  </div>
                  <div>
                    Creator: <span className="font-medium text-slate-800 dark:text-white">{activeDoc.metadata.creator || 'Empty'}</span>
                  </div>
                  <div>
                    Producer: <span className="font-medium text-slate-800 dark:text-white">{activeDoc.metadata.producer || 'Empty'}</span>
                  </div>
                </div>
              </div>

              {/* Action Checkboxes */}
              <div className="space-y-2.5 rounded-lg border border-slate-200 p-3.5 dark:border-[#2e3440]">
                <label className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={applyRedactions}
                    onChange={(e) => setApplyRedactions(e.target.checked)}
                    className="mt-0.5 accent-[var(--accent-color)]"
                  />
                  <div>
                    <div className="font-semibold text-slate-800 dark:text-white">
                      Permanently Burn Redaction Boxes
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-[#9ca3af]">
                      Rasterizes redacted pages at 2x DPI with opaque black bars so redacted text cannot be copied or searched.
                    </div>
                  </div>
                </label>

                <label className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={flattenAnnotationsAndForms}
                    onChange={(e) => setFlattenAnnotationsAndForms(e.target.checked)}
                    className="mt-0.5 accent-[var(--accent-color)]"
                  />
                  <div>
                    <div className="font-semibold text-slate-800 dark:text-white">
                      Flatten Annotations &amp; Interactive Forms
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-[#9ca3af]">
                      Converts highlights, stamps, signatures, and filled form inputs into static non-editable PDF content.
                    </div>
                  </div>
                </label>

                <label className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={scrubMetadata}
                    onChange={(e) => setScrubMetadata(e.target.checked)}
                    className="mt-0.5 accent-[var(--accent-color)]"
                  />
                  <div>
                    <div className="font-semibold text-slate-800 dark:text-white">
                      Scrub Document Metadata &amp; XMP Properties
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-[#9ca3af]">
                      Clears Title, Author, Subject, Keywords, Creator, Producer, timestamps, and embedded XML metadata.
                    </div>
                  </div>
                </label>

                <label className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={removeAttachments}
                    onChange={(e) => setRemoveAttachments(e.target.checked)}
                    className="mt-0.5 accent-[var(--accent-color)]"
                  />
                  <div>
                    <div className="font-semibold text-slate-800 dark:text-white">
                      Strip Embedded File Attachments
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-[#9ca3af]">
                      Removes any hidden files attached to the PDF catalog or pages.
                    </div>
                  </div>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleRunSanitize('export')}
                  className="rounded-lg border border-slate-300 px-4 py-2 font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-[#39404e] dark:hover:bg-[#2b303a] cursor-pointer"
                >
                  Export Clean Copy...
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleRunSanitize('replace')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-color)] px-4 py-2 font-semibold text-white hover:brightness-110 disabled:opacity-50 cursor-pointer"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Apply to Current Tab
                </button>
              </div>
            </div>
          )}

          {tab === 'crop' && activeDoc && (
            <div className="space-y-4" data-testid="crop-panel">
              <p className="text-slate-600 dark:text-[#a2a9b5]">
                Drag a box across page {activeDoc.currentPage} or adjust margins to crop visible PDF bounds cleanly.
              </p>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-[#2e3440] dark:bg-[#17191e]">
                  <CropPreviewCanvas
                    proxy={proxy}
                    pageNumber={activeDoc.currentPage}
                    extraRotation={activeDoc.pageRotations[activeDoc.currentPage] ?? 0}
                    margins={cropMargins}
                    onChangeMargins={setCropMargins}
                  />
                  {(() => {
                    const dim = activeDoc.pageDimensions[activeDoc.currentPage - 1] ?? {
                      width: 612,
                      height: 792,
                    };
                    const outW = Math.round(dim.width * Math.max(0.08, 1 - cropMargins.left - cropMargins.right));
                    const outH = Math.round(dim.height * Math.max(0.08, 1 - cropMargins.top - cropMargins.bottom));
                    return (
                      <span className="mt-2 font-mono-tabular text-[11px] text-slate-500 dark:text-[#9ca3af]">
                        Output size: {outW} × {outH} pt
                      </span>
                    );
                  })()}
                </div>

                <div className="space-y-3">
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { label: 'Reset 0%', val: { top: 0, right: 0, bottom: 0, left: 0 } },
                      { label: 'Trim 5%', val: { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 } },
                      { label: 'Trim 10%', val: { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 } },
                      { label: 'Top Half', val: { top: 0, right: 0, bottom: 0.5, left: 0 } },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setCropMargins(preset.val)}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium hover:bg-slate-100 dark:border-[#39404e] dark:bg-[#242831] dark:hover:bg-[#2d323e] cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  {(
                    [
                      { key: 'top', label: 'Top Margin', opposite: 'bottom' },
                      { key: 'bottom', label: 'Bottom Margin', opposite: 'top' },
                      { key: 'left', label: 'Left Margin', opposite: 'right' },
                      { key: 'right', label: 'Right Margin', opposite: 'left' },
                    ] as const
                  ).map((edge) => {
                    const maxAllowed = Math.max(0, 0.88 - cropMargins[edge.opposite]);
                    const pct = Math.round(cropMargins[edge.key] * 100);
                    return (
                      <label key={edge.key} className="block space-y-1">
                        <div className="flex justify-between text-[11px] text-slate-600 dark:text-[#b4bac4]">
                          <span>{edge.label}</span>
                          <span className="font-mono-tabular font-semibold">{pct}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={Math.min(45, Math.round(maxAllowed * 100))}
                          value={pct}
                          onChange={(e) => {
                            const nextVal = Math.min(maxAllowed, Number(e.target.value) / 100);
                            setCropMargins((prev) => ({ ...prev, [edge.key]: nextVal }));
                          }}
                          className="w-full accent-[var(--accent-color)]"
                        />
                      </label>
                    );
                  })}

                  <div className="space-y-1.5 rounded-lg border border-slate-200 p-2.5 dark:border-[#2e3440]">
                    <span className="block text-[11px] font-semibold text-slate-700 dark:text-[#c7ccd4]">
                      Apply Crop To
                    </span>
                    <div className="flex flex-wrap gap-2 text-[11px]">
                      <label className="flex items-center gap-1 cursor-pointer">
                        <input
                          type="radio"
                          name="crop-scope"
                          checked={cropScope === 'current'}
                          onChange={() => setCropScope('current')}
                          className="accent-[var(--accent-color)]"
                        />
                        Current (p.{activeDoc.currentPage})
                      </label>
                      <label className="flex items-center gap-1 cursor-pointer">
                        <input
                          type="radio"
                          name="crop-scope"
                          checked={cropScope === 'all'}
                          onChange={() => setCropScope('all')}
                          className="accent-[var(--accent-color)]"
                        />
                        All ({activeDoc.pageCount})
                      </label>
                      <label className="flex items-center gap-1 cursor-pointer">
                        <input
                          type="radio"
                          name="crop-scope"
                          checked={cropScope === 'range'}
                          onChange={() => setCropScope('range')}
                          className="accent-[var(--accent-color)]"
                        />
                        Range
                      </label>
                    </div>
                    {cropScope === 'range' && (
                      <input
                        type="text"
                        value={cropRangeInput}
                        onChange={(e) => setCropRangeInput(e.target.value)}
                        placeholder={`e.g. 1-${activeDoc.pageCount}`}
                        className="h-7 w-full rounded border border-slate-300 bg-white px-2 font-mono-tabular text-xs dark:border-[#39404e] dark:bg-[#17191e]"
                      />
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleApplyCrop('export')}
                  className="rounded-lg border border-slate-300 px-4 py-2 font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-[#39404e] dark:hover:bg-[#2b303a] cursor-pointer"
                >
                  Export Cropped Copy...
                </button>
                <button
                  type="button"
                  disabled={busy}
                  data-testid="apply-crop-btn"
                  onClick={() => handleApplyCrop('replace')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-color)] px-4 py-2 font-semibold text-white hover:brightness-110 disabled:opacity-50 cursor-pointer"
                >
                  <Crop className="h-3.5 w-3.5" />
                  Apply Crop to Tab
                </button>
              </div>
            </div>
          )}

          {tab === 'metadata' && activeDoc && (
            <div className="space-y-4" data-testid="metadata-outline-panel">
              <div className="space-y-3 rounded-lg border border-slate-200 p-3.5 dark:border-[#3e3e3e]">
                <div className="font-semibold text-slate-800 dark:text-white">
                  Document Info Properties
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-500 dark:text-[#a8a8a8]">Title</span>
                    <input
                      type="text"
                      value={metaTitle}
                      onChange={(e) => setMetaTitle(e.target.value)}
                      placeholder="Document title"
                      data-testid="meta-title-input"
                      className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs dark:border-[#444444] dark:bg-[#1e1e1e]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-500 dark:text-[#a8a8a8]">Author</span>
                    <input
                      type="text"
                      value={metaAuthor}
                      onChange={(e) => setMetaAuthor(e.target.value)}
                      placeholder="Author name"
                      data-testid="meta-author-input"
                      className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs dark:border-[#444444] dark:bg-[#1e1e1e]"
                    />
                  </label>
                  <label className="space-y-1 sm:col-span-2">
                    <span className="text-[11px] text-slate-500 dark:text-[#a8a8a8]">Subject</span>
                    <input
                      type="text"
                      value={metaSubject}
                      onChange={(e) => setMetaSubject(e.target.value)}
                      placeholder="Brief document subject or summary"
                      data-testid="meta-subject-input"
                      className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs dark:border-[#444444] dark:bg-[#1e1e1e]"
                    />
                  </label>
                  <label className="space-y-1 sm:col-span-2">
                    <span className="text-[11px] text-slate-500 dark:text-[#a8a8a8]">
                      Keywords (comma-separated)
                    </span>
                    <input
                      type="text"
                      value={metaKeywords}
                      onChange={(e) => setMetaKeywords(e.target.value)}
                      placeholder="report, finance, 2026"
                      data-testid="meta-keywords-input"
                      className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs dark:border-[#444444] dark:bg-[#1e1e1e]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-500 dark:text-[#a8a8a8]">Creator</span>
                    <input
                      type="text"
                      value={metaCreator}
                      onChange={(e) => setMetaCreator(e.target.value)}
                      placeholder="Authoring application"
                      className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs dark:border-[#444444] dark:bg-[#1e1e1e]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-500 dark:text-[#a8a8a8]">Producer</span>
                    <input
                      type="text"
                      value={metaProducer}
                      onChange={(e) => setMetaProducer(e.target.value)}
                      placeholder="PDF producer"
                      className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs dark:border-[#444444] dark:bg-[#1e1e1e]"
                    />
                  </label>
                </div>
              </div>

              <div className="space-y-2.5 rounded-lg border border-slate-200 p-3.5 dark:border-[#3e3e3e]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-800 dark:text-white">
                    Embedded Outline Bookmarks ({outlineDraft.length})
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeDoc.bookmarks.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setOutlineDraft((prev) => [
                            ...prev,
                            ...activeDoc.bookmarks.map((bm) => ({
                              id: `imp-${bm.id}`,
                              title: bm.label,
                              pageNumber: bm.pageNumber,
                            })),
                          ])
                        }
                        className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium hover:bg-slate-100 dark:border-[#4a4a4a] dark:hover:bg-[#363636] cursor-pointer"
                      >
                        Import My Marks
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="add-outline-entry-btn"
                      onClick={() =>
                        setOutlineDraft((prev) => [
                          ...prev,
                          {
                            id: `out-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                            title: `Section ${prev.length + 1}`,
                            pageNumber: activeDoc.currentPage,
                          },
                        ])
                      }
                      className="inline-flex items-center gap-1 rounded bg-[var(--accent-color)] px-2.5 py-1 text-[11px] font-semibold text-white hover:brightness-110 cursor-pointer"
                    >
                      <Plus className="h-3 w-3" />
                      Add Bookmark
                    </button>
                  </div>
                </div>

                {outlineDraft.length === 0 ? (
                  <p className="rounded border border-dashed border-slate-300 px-3 py-4 text-center text-[11px] text-slate-500 dark:border-[#444444] dark:text-[#9a9a9a]">
                    No outline bookmarks yet. Click &ldquo;Add Bookmark&rdquo; to build a table of contents saved directly inside the PDF.
                  </p>
                ) : (
                  <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                    {outlineDraft.map((item, idx) => (
                      <div
                        key={item.id}
                        className="flex items-center gap-1.5 rounded border border-slate-200 bg-slate-50 p-1.5 dark:border-[#3e3e3e] dark:bg-[#1e1e1e]"
                      >
                        <input
                          type="text"
                          value={item.title}
                          aria-label={`Bookmark ${idx + 1} title`}
                          onChange={(e) =>
                            setOutlineDraft((prev) =>
                              prev.map((row) =>
                                row.id === item.id ? { ...row, title: e.target.value } : row
                              )
                            )
                          }
                          className="h-7 min-w-0 flex-1 rounded border border-slate-300 bg-white px-2 text-xs dark:border-[#444444] dark:bg-[#2a2a2a]"
                        />
                        <span className="text-[10px] text-slate-500 dark:text-[#9a9a9a]">p.</span>
                        <input
                          type="number"
                          min={1}
                          max={activeDoc.pageCount}
                          value={item.pageNumber}
                          aria-label={`Bookmark ${idx + 1} page`}
                          onChange={(e) => {
                            const val = Math.min(
                              activeDoc.pageCount,
                              Math.max(1, Number.parseInt(e.target.value, 10) || 1)
                            );
                            setOutlineDraft((prev) =>
                              prev.map((row) =>
                                row.id === item.id ? { ...row, pageNumber: val } : row
                              )
                            );
                          }}
                          className="h-7 w-14 rounded border border-slate-300 bg-white px-1.5 text-center font-mono-tabular text-xs dark:border-[#444444] dark:bg-[#2a2a2a]"
                        />
                        <button
                          type="button"
                          disabled={idx === 0}
                          aria-label="Move bookmark up"
                          onClick={() =>
                            setOutlineDraft((prev) => {
                              const next = [...prev];
                              [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                              return next;
                            })
                          }
                          className="rounded p-1 hover:bg-slate-200 disabled:opacity-30 dark:hover:bg-[#383838] cursor-pointer"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === outlineDraft.length - 1}
                          aria-label="Move bookmark down"
                          onClick={() =>
                            setOutlineDraft((prev) => {
                              const next = [...prev];
                              [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                              return next;
                            })
                          }
                          className="rounded p-1 hover:bg-slate-200 disabled:opacity-30 dark:hover:bg-[#383838] cursor-pointer"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          aria-label="Delete bookmark"
                          onClick={() =>
                            setOutlineDraft((prev) => prev.filter((row) => row.id !== item.id))
                          }
                          className="rounded p-1 text-rose-500 hover:bg-rose-500/15 cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleApplyMetadataAndOutline('export')}
                  className="rounded-lg border border-slate-300 px-4 py-2 font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-[#4a4a4a] dark:hover:bg-[#343434] cursor-pointer"
                >
                  Export Updated Copy...
                </button>
                <button
                  type="button"
                  disabled={busy}
                  data-testid="apply-metadata-outline-btn"
                  onClick={() => handleApplyMetadataAndOutline('replace')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-color)] px-4 py-2 font-semibold text-white hover:brightness-110 disabled:opacity-50 cursor-pointer"
                >
                  <BookMarked className="h-3.5 w-3.5" />
                  Apply to Current Tab
                </button>
              </div>
            </div>
          )}

          {tab === 'security' && (
            <div className="space-y-4" data-testid="security-panel">
              {activeDoc && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-slate-600 dark:text-[#b0b0b0]">
                      Encrypt <strong className="text-slate-900 dark:text-white">{activeDoc.fileName}</strong> offline using{' '}
                      {secAlgorithm === 'aes-256'
                        ? 'ISO 32000-2 AES-256 (PDF 2.0, V=5, R=6)'
                        : 'legacy ISO 32000-1 RC4-128 (V=2, R=3)'}
                      .
                    </p>
                    <span
                      data-testid="security-status-badge"
                      className={`rounded border px-2 py-0.5 font-mono-tabular text-[11px] font-medium ${
                        activeDoc.metadata.isEncrypted
                          ? 'border-amber-500/40 bg-amber-500/15 text-amber-500'
                          : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-500'
                      }`}
                    >
                      {activeDoc.metadata.isEncrypted ? 'Encrypted' : 'Unprotected'}
                    </span>
                  </div>

                  <div className="space-y-3 rounded-lg border border-slate-200 p-3.5 dark:border-[#3e3e3e]">
                    <div className="font-semibold text-slate-800 dark:text-white">
                      Protect With Password
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="space-y-1">
                        <span className="text-[11px] text-slate-500 dark:text-[#a8a8a8]">
                          Open Password (User)
                        </span>
                        <input
                          type="password"
                          value={secUserPassword}
                          onChange={(e) => setSecUserPassword(e.target.value)}
                          placeholder="Required to open PDF"
                          data-testid="security-user-password"
                          className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs dark:border-[#444444] dark:bg-[#1e1e1e]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] text-slate-500 dark:text-[#a8a8a8]">
                          Confirm Open Password
                        </span>
                        <input
                          type="password"
                          value={secConfirmPassword}
                          onChange={(e) => setSecConfirmPassword(e.target.value)}
                          placeholder="Re-enter open password"
                          data-testid="security-confirm-password"
                          className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs dark:border-[#444444] dark:bg-[#1e1e1e]"
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="block space-y-1">
                        <span className="text-[11px] text-slate-500 dark:text-[#a8a8a8]">
                          Permissions Password (Owner, optional)
                        </span>
                        <input
                          type="password"
                          value={secOwnerPassword}
                          onChange={(e) => setSecOwnerPassword(e.target.value)}
                          placeholder="Defaults to Open Password if left blank"
                          data-testid="security-owner-password"
                          className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs dark:border-[#444444] dark:bg-[#1e1e1e]"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] text-slate-500 dark:text-[#a8a8a8]">
                          Encryption Standard
                        </span>
                        <select
                          value={secAlgorithm}
                          onChange={(e) => setSecAlgorithm(e.target.value as PdfEncryptionAlgorithm)}
                          data-testid="security-algorithm-select"
                          className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs dark:border-[#444444] dark:bg-[#1e1e1e]"
                        >
                          <option value="aes-256">AES-256 (PDF 2.0, Recommended)</option>
                          <option value="rc4-128">RC4-128 (Legacy compatibility)</option>
                        </select>
                      </label>
                    </div>
                  </div>

                  <div className="space-y-2 rounded-lg border border-slate-200 p-3.5 dark:border-[#3e3e3e]">
                    <div className="mb-1 font-semibold text-slate-800 dark:text-white">
                      Document Permissions
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {[
                        {
                          label: 'Allow Printing',
                          checked: secAllowPrint,
                          onChange: setSecAllowPrint,
                          testId: 'perm-print',
                        },
                        {
                          label: 'Allow Copying Text & Images',
                          checked: secAllowCopy,
                          onChange: setSecAllowCopy,
                          testId: 'perm-copy',
                        },
                        {
                          label: 'Allow Modifying Document',
                          checked: secAllowModify,
                          onChange: setSecAllowModify,
                          testId: 'perm-modify',
                        },
                        {
                          label: 'Allow Annotations & Form Fill',
                          checked: secAllowAnnotate,
                          onChange: setSecAllowAnnotate,
                          testId: 'perm-annotate',
                        },
                      ].map((item) => (
                        <label
                          key={item.testId}
                          className="flex cursor-pointer items-center gap-2 rounded border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-[#3e3e3e] dark:bg-[#1e1e1e]"
                        >
                          <input
                            type="checkbox"
                            checked={item.checked}
                            data-testid={item.testId}
                            onChange={(e) => item.onChange(e.target.checked)}
                            className="accent-[var(--accent-color)]"
                          />
                          <span>{item.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      data-testid="protect-save-btn"
                      onClick={() => handleProtectPdf('export')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-color)] px-4 py-2 font-semibold text-white hover:brightness-110 disabled:opacity-50 cursor-pointer"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      Protect &amp; Save Encrypted PDF...
                    </button>
                  </div>
                </>
              )}

              {/* Unlock / Decrypt Section */}
              <div
                className="space-y-3 rounded-lg border border-slate-200 p-3.5 dark:border-[#3e3e3e]"
                data-testid="unlock-pdf-section"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-white">
                    <Unlock className="h-3.5 w-3.5 text-[var(--accent-color)]" />
                    <span>Unlock / Remove PDF Password</span>
                  </div>
                  <input
                    ref={unlockInputRef}
                    type="file"
                    accept=".pdf,application/pdf"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (!f) return;
                      const bytes = new Uint8Array(await f.arrayBuffer());
                      const info = await detectPdfEncryptionInfo(bytes);
                      setUnlockTargetFile({ name: f.name, bytes, encryptionLabel: info.label });
                      setErrorMsg(null);
                      setStatusMsg(
                        info.isEncrypted
                          ? `Loaded encrypted PDF "${f.name}" (${info.label}). Enter its password to unlock.`
                          : `Loaded "${f.name}" (no encryption detected).`
                      );
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => unlockInputRef.current?.click()}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-100 dark:border-[#4a4a4a] dark:hover:bg-[#343434] cursor-pointer"
                  >
                    <Upload className="h-3 w-3 text-[var(--accent-color)]" />
                    {unlockTargetFile ? 'Change File...' : 'Choose Encrypted PDF...'}
                  </button>
                </div>

                <p className="text-[11px] text-slate-500 dark:text-[#9a9a9a]">
                  Target:{' '}
                  <strong className="text-slate-700 dark:text-[#e2e2e2]">
                    {unlockTargetFile?.name ?? activeDoc?.fileName ?? 'None selected'}
                  </strong>
                  {unlockTargetFile?.encryptionLabel ? ` (${unlockTargetFile.encryptionLabel})` : ''}{' '}
                  — strips AES-256 (V=5, R=5/6), RC4-128, or RC4-40 password protection locally so you can save an unlocked copy.
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="password"
                    value={unlockPassword}
                    onChange={(e) => setUnlockPassword(e.target.value)}
                    placeholder="Enter current User or Owner password"
                    data-testid="unlock-password-input"
                    className="h-8 min-w-[200px] flex-1 rounded border border-slate-300 bg-white px-2.5 text-xs dark:border-[#444444] dark:bg-[#1e1e1e]"
                  />
                  <button
                    type="button"
                    disabled={busy || (!unlockTargetFile && !activeDoc)}
                    data-testid="unlock-open-btn"
                    onClick={() => handleUnlockPdf('open')}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 disabled:opacity-45 dark:border-[#4a4a4a] dark:hover:bg-[#343434] cursor-pointer"
                  >
                    Unlock &amp; Open
                  </button>
                  <button
                    type="button"
                    disabled={busy || (!unlockTargetFile && !activeDoc)}
                    data-testid="unlock-save-btn"
                    onClick={() => handleUnlockPdf('export')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#3a3a3a] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#4a4a4a] disabled:opacity-45 cursor-pointer"
                  >
                    <Unlock className="h-3.5 w-3.5" />
                    Unlock &amp; Save Copy...
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'forms' && activeDoc && (
            <FormBuilderPanel
              activeDoc={activeDoc}
              proxy={proxy}
              onApplyBytes={onReplaceActiveDocBytes}
              onError={(msg) => setErrorMsg(msg)}
              onStatus={(msg) => setStatusMsg(msg)}
            />
          )}

          {tab === 'export' && activeDoc && (
            <ExportConvertPanel
              activeDoc={activeDoc}
              proxy={proxy}
              onReplaceActiveDocBytes={onReplaceActiveDocBytes}
              onOpenNewDocBytes={onOpenNewDocBytes}
              onError={(msg) => setErrorMsg(msg)}
              onStatus={(msg) => setStatusMsg(msg)}
            />
          )}
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 2. Settings, Keyboard Shortcuts & About Modal
// ---------------------------------------------------------------------------
interface SettingsModalProps {
  settings: ReaderSettings;
  appVersion: string;
  isDesktop: boolean;
  onUpdate: (patch: Partial<ReaderSettings>) => void;
  onClose: () => void;
}

const ACCENT_OPTIONS: Array<{ id: AccentColorId; label: string; color: string }> = [
  { id: 'coral', label: 'Crimson Coral', color: '#e14d3b' },
  { id: 'cobalt', label: 'Cobalt Blue', color: '#3b82f6' },
  { id: 'emerald', label: 'Emerald', color: '#10b981' },
  { id: 'amber', label: 'Warm Amber', color: '#f59e0b' },
  { id: 'slate', label: 'Steel Slate', color: '#64748b' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  appVersion,
  isDesktop,
  onUpdate,
  onClose,
}) => {
  const [section, setSection] = useState<'general' | 'shortcuts' | 'about'>('general');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="RJSP PDF Reader Settings"
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-[#343a47] dark:bg-[#20232b] dark:text-[#eef0f3]">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-[#2e333e]">
          <h2 className="font-display text-sm font-semibold">Preferences & Shortcuts</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:text-[#9ca3af] dark:hover:bg-[#2c313c] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex gap-1 border-b border-slate-200 bg-slate-50 px-4 py-2 dark:border-[#2e333e] dark:bg-[#191c22]">
          {(
            [
              { id: 'general', label: 'General & Rendering' },
              { id: 'shortcuts', label: 'Keyboard Shortcuts' },
              { id: 'about', label: 'About RJSP PDF Reader' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSection(t.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                section === t.id
                  ? 'bg-[var(--accent-color)] text-white'
                  : 'text-slate-600 hover:bg-slate-200/70 dark:text-[#b4bac4] dark:hover:bg-[#282c36]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
          {section === 'general' && (
            <>
              {/* Theme & Accent */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="space-y-1.5">
                  <span className="font-semibold">Theme Mode</span>
                  <select
                    value={settings.theme}
                    onChange={(e) => onUpdate({ theme: e.target.value as ThemeMode })}
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-[#39404e] dark:bg-[#17191e]"
                  >
                    <option value="dark">Dark Charcoal (Default)</option>
                    <option value="light">Light Paper</option>
                    <option value="system">System Preference</option>
                  </select>
                </label>

                <div className="space-y-1.5">
                  <span className="block font-semibold">Accent Color</span>
                  <div className="flex h-9 items-center gap-2">
                    {ACCENT_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        title={opt.label}
                        aria-label={opt.label}
                        onClick={() => onUpdate({ accent: opt.id })}
                        style={{ backgroundColor: opt.color }}
                        className={`h-6 w-6 rounded-full transition-transform hover:scale-110 cursor-pointer ${
                          settings.accent === opt.id
                            ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white dark:ring-offset-[#20232b]'
                            : ''
                        }`}
                      />
                    ))}
                  </div>
                </div>
              </div>

              {/* Default Reading Options */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="space-y-1.5">
                  <span className="font-semibold">Default Zoom</span>
                  <select
                    value={settings.defaultZoom}
                    onChange={(e) => onUpdate({ defaultZoom: e.target.value as ZoomPreset })}
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-[#39404e] dark:bg-[#17191e]"
                  >
                    <option value="fit-width">Fit Width</option>
                    <option value="fit-page">Fit Page</option>
                    <option value="actual">Actual Size (100%)</option>
                  </select>
                </label>

                <label className="space-y-1.5">
                  <span className="font-semibold">Default Page Layout</span>
                  <select
                    value={settings.defaultLayout}
                    onChange={(e) => onUpdate({ defaultLayout: e.target.value as ViewMode })}
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-[#39404e] dark:bg-[#17191e]"
                  >
                    <option value="continuous">Continuous Scroll</option>
                    <option value="single">Single Page</option>
                    <option value="two-page">Two-Page Spread</option>
                    <option value="two-page-cover">Two-Page Cover</option>
                  </select>
                </label>

                <label className="space-y-1.5">
                  <span className="font-semibold">Thumbnail Quality</span>
                  <select
                    value={settings.thumbnailQuality}
                    onChange={(e) =>
                      onUpdate({ thumbnailQuality: e.target.value as 'standard' | 'high' })
                    }
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-[#39404e] dark:bg-[#17191e]"
                  >
                    <option value="standard">Standard (Fastest, Low RAM)</option>
                    <option value="high">High Resolution (Retina / 4K)</option>
                  </select>
                </label>

                <label className="space-y-1.5">
                  <span className="font-semibold">Page Display Tint</span>
                  <select
                    value={settings.pageFilter}
                    onChange={(e) => onUpdate({ pageFilter: e.target.value as PageFilterMode })}
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-[#39404e] dark:bg-[#17191e]"
                  >
                    <option value="none">Standard (Original White)</option>
                    <option value="invert">Night Mode Invert</option>
                    <option value="sepia">Warm Sepia Reading Tint</option>
                  </select>
                </label>

                <label className="space-y-1.5">
                  <span className="font-semibold">Default Save Location</span>
                  <input
                    type="text"
                    value={settings.defaultSaveLocation}
                    onChange={(e) => onUpdate({ defaultSaveLocation: e.target.value })}
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono-tabular dark:border-[#39404e] dark:bg-[#17191e]"
                  />
                </label>
              </div>

              {/* Toggles */}
              <div className="space-y-2.5 rounded-lg border border-slate-200 p-3.5 dark:border-[#2f3542]">
                {(
                  [
                    { key: 'smoothScrolling', label: 'Smooth scrolling animations' },
                    { key: 'hardwareAcceleration', label: 'GPU hardware-accelerated canvas compositing' },
                    { key: 'rememberLastPage', label: 'Remember last opened page per document' },
                    { key: 'restoreSession', label: 'Restore previously open PDF tabs on Windows launch' },
                    { key: 'associatePdfFiles', label: 'Associate .pdf files with RJSP PDF Reader (Windows)' },
                    { key: 'explorerContextMenu', label: 'Enable Windows Explorer "Open with RJSP PDF Reader"' },
                  ] as const
                ).map((item) => (
                  <label key={item.key} className="flex items-center justify-between gap-3 cursor-pointer">
                    <span>{item.label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(settings[item.key])}
                      onChange={(e) => {
                        onUpdate({ [item.key]: e.target.checked });
                        if (item.key === 'associatePdfFiles' && isDesktop) {
                          desktopBridge.registerFileAssociation(e.target.checked);
                        }
                        if (item.key === 'explorerContextMenu' && isDesktop) {
                          desktopBridge.registerContextMenu(e.target.checked);
                        }
                      }}
                      className="h-4 w-4 accent-[var(--accent-color)]"
                    />
                  </label>
                ))}
              </div>
            </>
          )}

          {section === 'shortcuts' && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {[
                ['Ctrl + K', 'Command Palette & Page Jump'],
                ['Ctrl + O', 'Open PDF file'],
                ['Ctrl + S', 'Save PDF with annotations'],
                ['Ctrl + Shift + S', 'Save PDF As'],
                ['Ctrl + P', 'Print document'],
                ['Ctrl + F', 'Find in document'],
                ['Ctrl + + / -', 'Zoom In / Zoom Out'],
                ['Ctrl + 0', 'Fit Page'],
                ['Ctrl + 1', 'Actual Size (100%)'],
                ['Ctrl + 2', 'Fit Width'],
                ['Ctrl + Tab', 'Next Document Tab'],
                ['Ctrl + Shift + Tab', 'Previous Document Tab'],
                ['Home / End', 'First Page / Last Page'],
                ['Page Up / Page Down', 'Previous / Next Page'],
                ['Ctrl + Z / Y', 'Undo / Redo annotation'],
                ['Delete', 'Delete selected annotation'],
                ['F5', 'Presentation Slideshow'],
                ['F11 / Esc', 'Enter / Exit Full Screen'],
              ].map(([keys, desc]) => (
                <div
                  key={keys}
                  className="flex items-center justify-between rounded-md border border-slate-200 px-3 py-2 dark:border-[#303542]"
                >
                  <span className="text-slate-600 dark:text-[#b4bac4]">{desc}</span>
                  <kbd className="rounded bg-slate-100 px-1.5 py-0.5 font-mono-tabular text-[11px] font-medium text-slate-800 dark:bg-[#2a2f3a] dark:text-[#e6e8ec]">
                    {keys}
                  </kbd>
                </div>
              ))}
            </div>
          )}

          {section === 'about' && (
            <div className="space-y-3 rounded-lg border border-slate-200 p-4 dark:border-[#303542]">
              <div className="flex items-center gap-3">
                <img
                  src="./icon.svg"
                  alt="RJSP PDF Reader"
                  className="h-12 w-12 rounded-xl"
                  referrerPolicy="no-referrer"
                />
                <div>
                  <h3 className="font-display text-base font-bold">RJSP PDF Reader</h3>
                  <p className="text-slate-500 dark:text-[#9ca3af]">
                    Version {appVersion} · 100% Offline Desktop Architecture
                  </p>
                </div>
              </div>
              <p className="text-slate-600 dark:text-[#b4bac4]">
                Made by: <strong className="text-slate-900 dark:text-white">RJSP (Rodney Jan S. Parian)</strong>
              </p>
              <p className="text-slate-500 dark:text-[#8f96a3]">
                Zero telemetry, zero cloud uploads, zero internet requirement. All PDF rendering, text search, annotations, merging, splitting, and exports execute locally on your machine.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 3. Encrypted PDF Password Prompt Modal
// ---------------------------------------------------------------------------
interface PasswordModalProps {
  fileName: string;
  incorrect: boolean;
  onSubmit: (password: string) => void;
  onCancel: () => void;
}

export const PasswordModal: React.FC<PasswordModalProps> = ({
  fileName,
  incorrect,
  onSubmit,
  onCancel,
}) => {
  const [pw, setPw] = useState('');
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Password Protected PDF"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (pw) onSubmit(pw);
        }}
        className="w-full max-w-sm space-y-4 rounded-xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xl dark:border-[#343a47] dark:bg-[#20232b] dark:text-[#eef0f3]"
      >
        <div className="flex items-center gap-2.5">
          <KeyRound className="h-5 w-5 text-[var(--accent-color)]" />
          <h2 className="font-display text-sm font-semibold">Password Required</h2>
        </div>
        <p className="text-xs text-slate-600 dark:text-[#a2a9b5]">
          <strong>{fileName}</strong> is encrypted. Enter its password to decrypt locally.
        </p>
        {incorrect && (
          <p className="text-xs text-red-500">Incorrect password. Please try again.</p>
        )}
        <input
          type="password"
          autoFocus
          value={pw}
          onChange={(e) => setPw(e.target.value)}
          placeholder="Document password"
          className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs dark:border-[#39404e] dark:bg-[#17191e]"
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium dark:border-[#39404e] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded-lg bg-[var(--accent-color)] px-4 py-1.5 text-xs font-semibold text-white cursor-pointer"
          >
            Unlock PDF
          </button>
        </div>
      </form>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 4. Unsaved Changes Confirmation Modal
// ---------------------------------------------------------------------------
interface ConfirmCloseModalProps {
  fileName: string;
  onSaveAndClose: () => void;
  onDiscardAndClose: () => void;
  onCancel: () => void;
}

export const ConfirmCloseModal: React.FC<ConfirmCloseModalProps> = ({
  fileName,
  onSaveAndClose,
  onDiscardAndClose,
  onCancel,
}) => (
  <div
    className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
    role="dialog"
    aria-modal="true"
    aria-label="Unsaved Changes Confirmation"
  >
    <div className="w-full max-w-sm space-y-4 rounded-xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xl dark:border-[#343a47] dark:bg-[#20232b] dark:text-[#eef0f3]">
      <h2 className="font-display text-sm font-semibold">Save Changes Before Closing?</h2>
      <p className="text-xs text-slate-600 dark:text-[#a2a9b5]">
        <strong>{fileName}</strong> has unsaved annotations or page modifications.
      </p>
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium dark:border-[#39404e] cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onDiscardAndClose}
          className="rounded-lg border border-red-500/40 px-3 py-1.5 text-xs font-medium text-red-500 hover:bg-red-500/10 cursor-pointer"
        >
          Discard
        </button>
        <button
          type="button"
          onClick={onSaveAndClose}
          className="rounded-lg bg-[var(--accent-color)] px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
        >
          Save & Close
        </button>
      </div>
    </div>
  </div>
);
