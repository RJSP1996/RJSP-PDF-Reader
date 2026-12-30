import React, { useMemo, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  Check,
  Copy,
  Download,
  FileArchive,
  FileText,
  Image as ImageIcon,
  Layers,
  Loader2,
  ShieldAlert,
} from 'lucide-react';
import type { OpenDocumentTab } from '../types/pdf';
import { sanitizeAndFlattenPdf } from '../engine/pdfEditorService';
import { createZipArchive } from '../engine/zipWriter';
import {
  buildExportImageFileName,
  formatExtractedTextAsMarkdown,
  formatExtractedTextAsPlain,
  resolvePrintPages,
  type PrintRangeMode,
} from '../engine/printLayoutUtils';

export interface ExportConvertPanelProps {
  activeDoc: OpenDocumentTab;
  proxy: PDFDocumentProxy | null | undefined;
  onReplaceActiveDocBytes: (newBytes: Uint8Array, newFileName?: string) => Promise<void>;
  onOpenNewDocBytes: (bytes: Uint8Array, fileName: string) => Promise<void>;
  onStatus: (msg: string | null) => void;
  onError: (msg: string | null) => void;
}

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

async function canvasToBytes(
  canvas: HTMLCanvasElement,
  format: 'png' | 'jpeg',
  quality: number
): Promise<Uint8Array> {
  const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode page canvas.'))),
      mime,
      format === 'jpeg' ? quality : undefined
    );
  });
  const ab = await blob.arrayBuffer();
  return new Uint8Array(ab);
}

export const ExportConvertPanel: React.FC<ExportConvertPanelProps> = ({
  activeDoc,
  proxy,
  onReplaceActiveDocBytes,
  onOpenNewDocBytes,
  onStatus,
  onError,
}) => {
  const [rangeMode, setRangeMode] = useState<PrintRangeMode>('all');
  const [customRange, setCustomRange] = useState(`1-${activeDoc.pageCount}`);
  const [format, setFormat] = useState<'png' | 'jpeg'>('png');
  const [jpegQuality, setJpegQuality] = useState(90);
  const [scale, setScale] = useState<1 | 1.5 | 2 | 3>(2);
  const [bundleAsZip, setBundleAsZip] = useState(true);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [workingTask, setWorkingTask] = useState<'images' | 'txt' | 'md' | 'copy' | 'flatten-copy' | 'flatten-inplace' | null>(null);
  const [copiedText, setCopiedText] = useState(false);

  const selectedPagesPreview = useMemo(() => {
    try {
      const list = resolvePrintPages({
        totalPages: activeDoc.pageCount,
        mode: rangeMode,
        currentPage: activeDoc.currentPage,
        customRange,
        subset: 'all',
        reverse: false,
      });
      return { pages: list, error: null as string | null };
    } catch (err) {
      return {
        pages: [] as number[],
        error: err instanceof Error ? err.message : 'Invalid page range.',
      };
    }
  }, [activeDoc.pageCount, activeDoc.currentPage, rangeMode, customRange]);

  const stem = useMemo(
    () =>
      activeDoc.fileName
        .replace(/\.pdf$/i, '')
        .replace(/[^a-zA-Z0-9._-]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'document',
    [activeDoc.fileName]
  );

  const handleExportImages = async () => {
    if (!proxy) {
      onError('Document renderer is still loading. Please try again in a moment.');
      return;
    }
    if (selectedPagesPreview.error || selectedPagesPreview.pages.length === 0) {
      onError(selectedPagesPreview.error || 'No pages selected to export.');
      return;
    }

    onError(null);
    onStatus(null);
    setWorkingTask('images');
    const pages = selectedPagesPreview.pages;
    setProgress({ current: 0, total: pages.length });

    try {
      const entries: Array<{ name: string; data: Uint8Array }> = [];
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Unable to create offscreen canvas.');

      for (let i = 0; i < pages.length; i++) {
        const pageNum = pages[i];
        setProgress({ current: i + 1, total: pages.length });
        const page = await proxy.getPage(pageNum);
        const rot = ((activeDoc.pageRotations[pageNum] ?? 0) + page.rotate) % 360;
        const viewport = page.getViewport({ scale, rotation: rot });
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({ canvasContext: ctx, viewport, canvas } as any).promise;
        const data = await canvasToBytes(canvas, format, jpegQuality / 100);
        const fileName = buildExportImageFileName(
          activeDoc.fileName,
          pageNum,
          activeDoc.pageCount,
          format
        );
        entries.push({ name: fileName, data });
      }

      if (entries.length === 1 || !bundleAsZip) {
        const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
        for (const item of entries) {
          const ab = new ArrayBuffer(item.data.byteLength);
          new Uint8Array(ab).set(item.data);
          triggerDownloadBlob(new Blob([ab], { type: mime }), item.name);
        }
        onStatus(
          entries.length === 1
            ? `Exported ${entries[0].name} (${Math.round(scale * 72)} DPI).`
            : `Exported ${entries.length} ${format.toUpperCase()} images (${Math.round(scale * 72)} DPI).`
        );
      } else {
        const zipBytes = createZipArchive(entries);
        const ab = new ArrayBuffer(zipBytes.byteLength);
        new Uint8Array(ab).set(zipBytes);
        const zipName = `${stem}_${format}_${Math.round(scale * 72)}dpi.zip`;
        triggerDownloadBlob(new Blob([ab], { type: 'application/zip' }), zipName);
        onStatus(
          `Bundled ${entries.length} ${format.toUpperCase()} pages into ${zipName}.`
        );
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to export pages as images.');
    } finally {
      setWorkingTask(null);
      setProgress(null);
    }
  };

  const extractSelectedText = async (): Promise<Array<{ pageNumber: number; text: string }>> => {
    if (!proxy) throw new Error('Document renderer is not ready yet.');
    const pages =
      selectedPagesPreview.pages.length > 0
        ? selectedPagesPreview.pages
        : Array.from({ length: activeDoc.pageCount }, (_, i) => i + 1);

    const out: Array<{ pageNumber: number; text: string }> = [];
    for (let i = 0; i < pages.length; i++) {
      const pageNum = pages[i];
      setProgress({ current: i + 1, total: pages.length });
      const page = await proxy.getPage(pageNum);
      const tc = await page.getTextContent();
      const lines: string[] = [];
      let currentLine = '';
      for (const item of tc.items as any[]) {
        if (typeof item.str !== 'string') continue;
        currentLine += item.str;
        if (item.hasEOL) {
          lines.push(currentLine.trimEnd());
          currentLine = '';
        } else if (item.str && !item.str.endsWith(' ')) {
          currentLine += ' ';
        }
      }
      if (currentLine.trim()) lines.push(currentLine.trimEnd());
      out.push({ pageNumber: pageNum, text: lines.join('\n').trim() });
    }
    return out;
  };

  const handleExtractText = async (mode: 'txt' | 'md' | 'copy') => {
    onError(null);
    onStatus(null);
    setWorkingTask(mode);
    try {
      const extracted = await extractSelectedText();
      if (mode === 'md') {
        const md = formatExtractedTextAsMarkdown(extracted, activeDoc.fileName);
        triggerDownloadBlob(new Blob([md], { type: 'text/markdown;charset=utf-8' }), `${stem}.md`);
        onStatus(`Exported ${extracted.length} page(s) to ${stem}.md.`);
      } else if (mode === 'txt') {
        const txt = formatExtractedTextAsPlain(extracted);
        triggerDownloadBlob(new Blob([txt], { type: 'text/plain;charset=utf-8' }), `${stem}.txt`);
        onStatus(`Exported ${extracted.length} page(s) to ${stem}.txt.`);
      } else {
        const txt = formatExtractedTextAsPlain(extracted);
        await navigator.clipboard.writeText(txt);
        setCopiedText(true);
        setTimeout(() => setCopiedText(false), 1800);
        onStatus(`Copied text from ${extracted.length} page(s) to clipboard.`);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to extract document text.');
    } finally {
      setWorkingTask(null);
      setProgress(null);
    }
  };

  const handleFlattenPdf = async (inPlace: boolean) => {
    onError(null);
    onStatus(null);
    setWorkingTask(inPlace ? 'flatten-inplace' : 'flatten-copy');
    try {
      const flattened = await sanitizeAndFlattenPdf(activeDoc.bytes, {
        annotations: activeDoc.annotations,
        pageRotations: activeDoc.pageRotations,
        formValues: activeDoc.formValues,
        flattenAnnotationsAndForms: true,
        applyRedactions: false,
        scrubMetadata: false,
        removeAttachments: false,
      });

      if (inPlace) {
        await onReplaceActiveDocBytes(flattened, activeDoc.fileName);
        onStatus('Flattened all annotations and form fields permanently into this PDF.');
      } else {
        const outName = `${stem}_flattened.pdf`;
        await onOpenNewDocBytes(flattened, outName);
        const ab = new ArrayBuffer(flattened.byteLength);
        new Uint8Array(ab).set(flattened);
        triggerDownloadBlob(new Blob([ab], { type: 'application/pdf' }), outName);
        onStatus(`Saved and opened flattened copy as ${outName}.`);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to flatten PDF.');
    } finally {
      setWorkingTask(null);
    }
  };

  const busy = workingTask !== null;

  return (
    <div className="space-y-4" data-testid="export-convert-panel">
      {/* 1. Export Pages to PNG / JPEG / ZIP */}
      <section className="rounded-lg border border-[#3e3e3e] bg-[#2a2a2a] p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-[var(--accent-soft)] text-[var(--accent-color)]">
              <ImageIcon className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-xs font-semibold text-[#f1f1f1]">
                Export Pages to Images or ZIP Archive
              </h3>
              <p className="text-[11px] text-[#a0a0a0]">
                Render crisp offline PNG or JPEG snapshots for any page range and bundle them into a single .zip file.
              </p>
            </div>
          </div>
          <span className="rounded border border-[#444] bg-[#222] px-2 py-0.5 text-[10px] font-medium text-[#bcbcbc]">
            {selectedPagesPreview.error
              ? 'Invalid range'
              : `${selectedPagesPreview.pages.length} page${selectedPagesPreview.pages.length === 1 ? '' : 's'}`}
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1 text-[11px] text-[#cfcfcf]">
            <span>Page Range</span>
            <select
              value={rangeMode}
              onChange={(e) => setRangeMode(e.target.value as PrintRangeMode)}
              data-testid="export-range-mode"
              className="h-8 w-full rounded border border-[#4a4a4a] bg-[#1e1e1e] px-2 text-xs text-[#efefef] focus:border-[var(--accent-color)] focus:outline-none"
            >
              <option value="all">All Pages (1–{activeDoc.pageCount})</option>
              <option value="current">Current Page ({activeDoc.currentPage})</option>
              <option value="custom">Custom Range...</option>
            </select>
          </label>

          <label className="space-y-1 text-[11px] text-[#cfcfcf]">
            <span>Image Format</span>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as 'png' | 'jpeg')}
              data-testid="export-image-format"
              className="h-8 w-full rounded border border-[#4a4a4a] bg-[#1e1e1e] px-2 text-xs text-[#efefef] focus:border-[var(--accent-color)] focus:outline-none"
            >
              <option value="png">PNG (Lossless)</option>
              <option value="jpeg">JPEG (Compact)</option>
            </select>
          </label>

          <label className="space-y-1 text-[11px] text-[#cfcfcf]">
            <span>Resolution (DPI)</span>
            <select
              value={scale}
              onChange={(e) => setScale(Number(e.target.value) as 1 | 1.5 | 2 | 3)}
              data-testid="export-image-dpi"
              className="h-8 w-full rounded border border-[#4a4a4a] bg-[#1e1e1e] px-2 text-xs text-[#efefef] focus:border-[var(--accent-color)] focus:outline-none"
            >
              <option value={1}>72 DPI (1× Screen)</option>
              <option value={1.5}>108 DPI (1.5× Standard)</option>
              <option value={2}>144 DPI (2× Crisp)</option>
              <option value={3}>216 DPI (3× High-DPI)</option>
            </select>
          </label>

          <div className="space-y-1 text-[11px] text-[#cfcfcf]">
            <span>Output Mode</span>
            <label className="flex h-8 cursor-pointer items-center gap-2 rounded border border-[#4a4a4a] bg-[#1e1e1e] px-2.5 text-xs text-[#e5e5e5]">
              <input
                type="checkbox"
                checked={bundleAsZip}
                onChange={(e) => setBundleAsZip(e.target.checked)}
                data-testid="export-zip-toggle"
                className="h-3.5 w-3.5 rounded border-[#666] bg-[#2a2a2a] accent-[var(--accent-color)]"
              />
              <FileArchive className="h-3.5 w-3.5 text-[#a8a8a8]" />
              <span>ZIP Archive</span>
            </label>
          </div>
        </div>

        {rangeMode === 'custom' && (
          <label className="block space-y-1 text-[11px] text-[#cfcfcf]">
            <span>Custom Pages (e.g. 1-3, 5)</span>
            <input
              type="text"
              value={customRange}
              onChange={(e) => setCustomRange(e.target.value)}
              placeholder={`1-${activeDoc.pageCount}`}
              data-testid="export-custom-range"
              className="h-8 w-full rounded border border-[#4a4a4a] bg-[#1e1e1e] px-2.5 text-xs text-[#efefef] focus:border-[var(--accent-color)] focus:outline-none"
            />
            {selectedPagesPreview.error && (
              <span className="text-[10.5px] text-rose-400">{selectedPagesPreview.error}</span>
            )}
          </label>
        )}

        {format === 'jpeg' && (
          <div className="flex items-center gap-3 text-[11px] text-[#cfcfcf]">
            <span className="w-24 shrink-0">JPEG Quality</span>
            <input
              type="range"
              min={60}
              max={100}
              value={jpegQuality}
              onChange={(e) => setJpegQuality(Number(e.target.value))}
              className="flex-1 accent-[var(--accent-color)]"
            />
            <span className="w-10 text-right font-mono text-[11px] text-[#f0f0f0]">
              {jpegQuality}%
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="text-[11px] text-[#9b9b9b]">
            {progress && workingTask === 'images'
              ? `Rendering page ${progress.current} of ${progress.total}...`
              : `Saves as ${selectedPagesPreview.pages.length > 1 && bundleAsZip ? `${stem}_${format}_${Math.round(scale * 72)}dpi.zip` : `${stem}_page_XX.${format === 'jpeg' ? 'jpg' : 'png'}`}`}
          </div>
          <button
            type="button"
            disabled={busy || Boolean(selectedPagesPreview.error) || selectedPagesPreview.pages.length === 0}
            onClick={handleExportImages}
            data-testid="export-images-btn"
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--accent-color)] px-3.5 text-xs font-semibold text-white transition-all hover:brightness-110 active:scale-[0.98] disabled:opacity-45 cursor-pointer"
          >
            {workingTask === 'images' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>
              {selectedPagesPreview.pages.length > 1 && bundleAsZip
                ? `Export ${selectedPagesPreview.pages.length} Pages (.ZIP)`
                : `Export ${format.toUpperCase()}`}
            </span>
          </button>
        </div>
      </section>

      {/* 2. Extract Clean Text / Markdown */}
      <section className="rounded-lg border border-[#3e3e3e] bg-[#2a2a2a] p-4 space-y-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-md bg-[#38bdf8]/15 text-[#38bdf8]">
            <FileText className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-xs font-semibold text-[#f1f1f1]">
              Extract Text &amp; Markdown
            </h3>
            <p className="text-[11px] text-[#a0a0a0]">
              Pull clean selectable text from the chosen page range as plain text (.txt), Markdown (.md), or copy directly.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => handleExtractText('txt')}
            data-testid="export-txt-btn"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#4a4a4a] bg-[#333] px-3 text-xs font-medium text-[#efefef] transition-all hover:bg-[#3d3d3d] active:scale-[0.98] disabled:opacity-45 cursor-pointer"
          >
            {workingTask === 'txt' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            <span>Save Plain Text (.TXT)</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => handleExtractText('md')}
            data-testid="export-md-btn"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#4a4a4a] bg-[#333] px-3 text-xs font-medium text-[#efefef] transition-all hover:bg-[#3d3d3d] active:scale-[0.98] disabled:opacity-45 cursor-pointer"
          >
            {workingTask === 'md' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
            <span>Save Markdown (.MD)</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => handleExtractText('copy')}
            data-testid="export-copy-text-btn"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#4a4a4a] bg-[#333] px-3 text-xs font-medium text-[#efefef] transition-all hover:bg-[#3d3d3d] active:scale-[0.98] disabled:opacity-45 cursor-pointer"
          >
            {copiedText ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copiedText ? 'Copied!' : 'Copy to Clipboard'}</span>
          </button>
        </div>
      </section>

      {/* 3. Flatten Annotations & Form Fields */}
      <section className="rounded-lg border border-[#3e3e3e] bg-[#2a2a2a] p-4 space-y-3">
        <div className="flex items-start gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-amber-500/15 text-amber-400">
            <Layers className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-xs font-semibold text-[#f1f1f1]">
              Flatten PDF Permanently
            </h3>
            <p className="text-[11px] text-[#a0a0a0]">
              Locks all annotations, signatures, text boxes, and fillable AcroForm fields directly into static page graphics so they cannot be altered later.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 rounded border border-amber-500/25 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          <span>Tip: Save a flattened copy to keep your original editable PDF intact.</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => handleFlattenPdf(false)}
            data-testid="flatten-copy-btn"
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--accent-color)] px-3.5 text-xs font-semibold text-white transition-all hover:brightness-110 active:scale-[0.98] disabled:opacity-45 cursor-pointer"
          >
            {workingTask === 'flatten-copy' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            <span>Save Flattened Copy</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => handleFlattenPdf(true)}
            data-testid="flatten-inplace-btn"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#4a4a4a] bg-[#333] px-3 text-xs font-medium text-[#efefef] transition-all hover:bg-[#3d3d3d] active:scale-[0.98] disabled:opacity-45 cursor-pointer"
          >
            {workingTask === 'flatten-inplace' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Layers className="h-3.5 w-3.5" />}
            <span>Flatten Current Tab</span>
          </button>
        </div>
      </section>
    </div>
  );
};
