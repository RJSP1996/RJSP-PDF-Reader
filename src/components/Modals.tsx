import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  FilePlus2,
  FolderPlus,
  KeyRound,
  Layers,
  Minimize2,
  RotateCw,
  Scissors,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AccentColorId,
  OpenDocumentTab,
  PageFilterMode,
  ReaderSettings,
  ThemeMode,
  ViewMode,
  ZoomPreset,
} from '../types/pdf';
import { formatFileSize, parsePageRange } from '../engine/pdfUtils';
import {
  compressPdfBytes,
  createPdfFromLocalFiles,
  extractPagesAsPdf,
  mergePdfBuffers,
  rebuildPdfWithOrder,
} from '../engine/pdfEditorService';
import { desktopBridge } from '../services/desktopBridge';

// ---------------------------------------------------------------------------
// 1. Page & File Management Modal (Organize, Merge, Split, Compress, Create)
// ---------------------------------------------------------------------------
interface PageToolsModalProps {
  activeDoc: OpenDocumentTab | null;
  initialTab?: 'organize' | 'merge' | 'split' | 'create';
  onClose: () => void;
  onReplaceActiveDocBytes: (newBytes: Uint8Array, newFileName?: string) => Promise<void>;
  onOpenNewDocBytes: (bytes: Uint8Array, fileName: string) => Promise<void>;
}

interface PageOrderItem {
  pageNumber: number;
  rotationDelta: number;
}

export const PageToolsModal: React.FC<PageToolsModalProps> = ({
  activeDoc,
  initialTab = 'organize',
  onClose,
  onReplaceActiveDocBytes,
  onOpenNewDocBytes,
}) => {
  const [tab, setTab] = useState<'organize' | 'merge' | 'split' | 'create'>(
    activeDoc ? initialTab : initialTab === 'organize' || initialTab === 'split' ? 'merge' : initialTab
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

  const handleApplyOrganize = async () => {
    if (!activeDoc || pageOrder.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const updated = await rebuildPdfWithOrder(activeDoc.bytes, pageOrder);
      await onReplaceActiveDocBytes(updated);
      setStatusMsg('Updated page order and rotations locally.');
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
      const out = await createPdfFromLocalFiles(sourceFiles);
      await onOpenNewDocBytes(out, 'Created_Document.pdf');
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to create PDF.');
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
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-[#343a47] dark:bg-[#20232b] dark:text-[#eef0f3]">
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
        <div className="flex gap-1 border-b border-slate-200 bg-slate-50 px-4 py-2 dark:border-[#2e333e] dark:bg-[#191c22]">
          {(
            [
              { id: 'organize', label: 'Organize & Compress', icon: Layers, needsDoc: true },
              { id: 'split', label: 'Split & Extract', icon: Scissors, needsDoc: true },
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
                  Reorder, rotate, or delete pages in <strong className="text-slate-900 dark:text-white">{activeDoc.fileName}</strong>.
                </p>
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

              <div className="max-h-64 divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-200 dark:divide-[#2d323d] dark:border-[#323744]">
                {pageOrder.map((item, idx) => (
                  <div
                    key={`${item.pageNumber}-${idx}`}
                    className="flex items-center justify-between px-3 py-2"
                  >
                    <span className="font-mono-tabular">
                      Original Page {item.pageNumber}{' '}
                      {item.rotationDelta !== 0 && (
                        <span className="text-[var(--accent-color)]">(+{item.rotationDelta}°)</span>
                      )}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        aria-label={`Move page ${item.pageNumber} up`}
                        onClick={() => {
                          const copy = [...pageOrder];
                          [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
                          setPageOrder(copy);
                        }}
                        className="rounded p-1 hover:bg-slate-200 disabled:opacity-30 dark:hover:bg-[#2d323e] cursor-pointer"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === pageOrder.length - 1}
                        aria-label={`Move page ${item.pageNumber} down`}
                        onClick={() => {
                          const copy = [...pageOrder];
                          [copy[idx + 1], copy[idx]] = [copy[idx], copy[idx + 1]];
                          setPageOrder(copy);
                        }}
                        className="rounded p-1 hover:bg-slate-200 disabled:opacity-30 dark:hover:bg-[#2d323e] cursor-pointer"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Rotate page ${item.pageNumber}`}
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
                        <RotateCw className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={pageOrder.length <= 1}
                        aria-label={`Delete page ${item.pageNumber}`}
                        onClick={() => setPageOrder(pageOrder.filter((_, i) => i !== idx))}
                        className="rounded p-1 text-red-500 hover:bg-red-500/15 disabled:opacity-30 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex justify-end">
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
