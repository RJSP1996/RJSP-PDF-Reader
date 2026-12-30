import React, { useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Download,
  FileImage,
  FileJson,
  FileText,
  Info,
  Italic,
  MessageSquare,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  Wrench,
} from 'lucide-react';
import type { OpenDocumentTab, PdfAnnotation, SystemFontOption } from '../types/pdf';
import {
  exportAnnotationsToMarkdown,
  formatFileSize,
  parseImportedAnnotationsJson,
} from '../engine/pdfUtils';
import { desktopBridge, triggerBrowserDownload } from '../services/desktopBridge';
import { CommentsReviewHub } from './CommentsReviewHub';

interface RightInspectorProps {
  doc: OpenDocumentTab;
  selectedAnnotationId: string | null;
  systemFonts?: SystemFontOption[];
  defaultAuthorName?: string;
  activeTab?: 'inspector' | 'comments';
  onTabChange?: (tab: 'inspector' | 'comments') => void;
  onNotice?: (msg: string) => void;
  onDetectSystemFonts?: () => void;
  onSelectAnnotation: (ann: PdfAnnotation) => void;
  onUpdateAnnotation: (id: string, patch: Partial<PdfAnnotation>) => void;
  onDeleteAnnotation: (id: string) => void;
  onImportAnnotations?: (imported: PdfAnnotation[]) => void;
  onExportPageImage: (format: 'png' | 'jpeg') => void;
  onExportDocumentText?: (format: 'txt' | 'md') => void;
  onOpenPageTools: () => void;
  onOpenMetadataEditor?: () => void;
}

export const RightInspector: React.FC<RightInspectorProps> = ({
  doc,
  selectedAnnotationId,
  systemFonts = [],
  defaultAuthorName = 'RJSP User',
  activeTab: controlledTab,
  onTabChange,
  onNotice,
  onDetectSystemFonts,
  onSelectAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onImportAnnotations,
  onExportPageImage,
  onExportDocumentText,
  onOpenPageTools,
  onOpenMetadataEditor,
}) => {
  const [internalTab, setInternalTab] = useState<'inspector' | 'comments'>('inspector');
  const activeTab = controlledTab ?? internalTab;
  const setTab = (next: 'inspector' | 'comments') => {
    setInternalTab(next);
    onTabChange?.(next);
  };
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [annQuery, setAnnQuery] = useState('');
  const [annTypeFilter, setAnnTypeFilter] = useState<
    'all' | 'markup' | 'notes' | 'stamps' | 'shapes' | 'redact'
  >('all');

  const currentDim = doc.pageDimensions[doc.currentPage - 1] ?? { width: 612, height: 792 };
  const selectedAnn = doc.annotations.find((a) => a.id === selectedAnnotationId) ?? null;

  const filteredAnnotations = useMemo(() => {
    const q = annQuery.trim().toLowerCase();
    return doc.annotations.filter((ann) => {
      if (annTypeFilter === 'markup') {
        if (!['highlight', 'underline', 'strikethrough'].includes(ann.type)) return false;
      } else if (annTypeFilter === 'notes') {
        if (!['note', 'text'].includes(ann.type)) return false;
      } else if (annTypeFilter === 'stamps') {
        if (!['stamp', 'signature', 'image'].includes(ann.type)) return false;
      } else if (annTypeFilter === 'shapes') {
        if (!['freehand', 'rectangle', 'circle', 'arrow', 'line'].includes(ann.type)) return false;
      } else if (annTypeFilter === 'redact') {
        if (ann.type !== 'redact') return false;
      }
      if (!q) return true;
      const hay = `${ann.type} ${ann.text || ''} ${ann.stampLabel || ''} ${ann.stampSubtext || ''} p.${ann.pageNumber}`.toLowerCase();
      return hay.includes(q);
    });
  }, [doc.annotations, annQuery, annTypeFilter]);

  const handleExportMarkdown = () => {
    const list = filteredAnnotations.length > 0 ? filteredAnnotations : doc.annotations;
    const md = exportAnnotationsToMarkdown(doc.fileName, doc.pageCount, list);
    const base = doc.fileName.replace(/\.pdf$/i, '');
    triggerBrowserDownload(new Blob([md], { type: 'text/markdown;charset=utf-8' }), `${base}_annotations.md`);
  };

  const handleExportJson = () => {
    const list = filteredAnnotations.length > 0 ? filteredAnnotations : doc.annotations;
    const payload = {
      app: 'RJSP PDF Reader',
      version: desktopBridge.appVersion,
      fileName: doc.fileName,
      pageCount: doc.pageCount,
      exportedAt: new Date().toISOString(),
      annotations: list,
    };
    const base = doc.fileName.replace(/\.pdf$/i, '');
    triggerBrowserDownload(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }),
      `${base}_annotations.json`
    );
  };

  const handleImportJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    setImportError(null);
    if (!file || !onImportAnnotations) return;
    try {
      const text = await file.text();
      const imported = parseImportedAnnotationsJson(text, doc.pageCount);
      if (imported.length === 0) {
        setImportError('No valid annotations found in JSON file.');
        return;
      }
      onImportAnnotations(imported);
    } catch (err: any) {
      setImportError(err?.message || 'Failed to parse JSON annotations.');
    }
  };

  return (
    <aside
      className="no-print flex w-72 shrink-0 flex-col border-l border-slate-200 bg-slate-100 text-xs dark:border-[#3e3e3e] dark:bg-[#262626]"
      data-testid="right-inspector"
    >
      <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2 dark:border-[#3e3e3e]">
        <div className="flex items-center gap-1 rounded-md bg-slate-200/80 p-0.5 dark:bg-[#1c1c1c]">
          <button
            type="button"
            onClick={() => setTab('inspector')}
            data-testid="right-tab-inspector"
            className={`rounded px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
              activeTab === 'inspector'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-[#333333] dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-[#9ea4b0] dark:hover:text-white'
            }`}
          >
            Inspector
          </button>
          <button
            type="button"
            onClick={() => setTab('comments')}
            data-testid="right-tab-comments"
            className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
              activeTab === 'comments'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-[#333333] dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-[#9ea4b0] dark:hover:text-white'
            }`}
          >
            <span>Comments</span>
            {doc.annotations.length > 0 && (
              <span className="rounded bg-[var(--accent-soft)] px-1 font-mono text-[9.5px] text-[var(--accent-color)]">
                {doc.annotations.length}
              </span>
            )}
          </button>
        </div>
        <span className="font-mono-tabular text-[10px] text-slate-500 dark:text-[#8f96a3]">
          PDF {doc.metadata.pdfVersion}
        </span>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-3">
        {activeTab === 'comments' ? (
          <CommentsReviewHub
            doc={doc}
            defaultAuthorName={defaultAuthorName}
            selectedAnnotationId={selectedAnnotationId}
            onSelectAnnotation={onSelectAnnotation}
            onUpdateAnnotation={onUpdateAnnotation}
            onDeleteAnnotation={onDeleteAnnotation}
            onImportAnnotations={onImportAnnotations}
            onNotice={onNotice}
          />
        ) : (
        <>
        {/* Document Properties */}
        <section>
          <div className="mb-2 flex items-center justify-between gap-1.5 font-semibold text-slate-700 dark:text-[#d4d4d4]">
            <div className="flex items-center gap-1.5">
              <Info className="h-3.5 w-3.5 text-[var(--accent-color)]" />
              <span>Properties</span>
            </div>
            {onOpenMetadataEditor && (
              <button
                type="button"
                onClick={onOpenMetadataEditor}
                data-testid="inspector-edit-metadata-btn"
                className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-color)] hover:bg-[var(--accent-soft)] cursor-pointer"
              >
                Edit
              </button>
            )}
          </div>
          <dl className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-2.5 dark:border-[#3e3e3e] dark:bg-[#2c2c2c]">
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-[#8f96a3]">Title</dt>
              <dd className="truncate font-medium text-slate-800 dark:text-[#e6e8ec]">
                {doc.metadata.title || doc.fileName}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-[#8f96a3]">Author</dt>
              <dd className="truncate text-slate-700 dark:text-[#cbd0d8]">
                {doc.metadata.author || '—'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-[#8f96a3]">Pages</dt>
              <dd className="font-mono-tabular text-slate-700 dark:text-[#cbd0d8]">
                {doc.pageCount}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-[#8f96a3]">Page Size</dt>
              <dd className="font-mono-tabular text-slate-700 dark:text-[#cbd0d8]">
                {Math.round(currentDim.width)} × {Math.round(currentDim.height)} pt
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-[#8f96a3]">File Size</dt>
              <dd className="font-mono-tabular text-slate-700 dark:text-[#cbd0d8]">
                {formatFileSize(doc.metadata.fileSize)}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-[#8f96a3]">Form Fields</dt>
              <dd className="font-mono-tabular text-slate-700 dark:text-[#cbd0d8]">
                {doc.formFields.length > 0 ? `${doc.formFields.length} interactive` : 'None'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-[#8f96a3]">Security</dt>
              <dd className="text-slate-700 dark:text-[#cbd0d8]">
                {doc.metadata.isEncrypted ? 'Password Decrypted' : 'Standard'}
              </dd>
            </div>
          </dl>
        </section>

        {/* Export & Page Actions */}
        <section>
          <div className="mb-2 flex items-center gap-1.5 font-semibold text-slate-700 dark:text-[#c7ccd4]">
            <FileImage className="h-3.5 w-3.5 text-[var(--accent-color)]" />
            <span>Page Actions</span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => onExportPageImage('png')}
              className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-[#444444] dark:bg-[#2c2c2c] dark:text-[#d5d9e0] dark:hover:bg-[#3a3a3a] cursor-pointer"
            >
              Export Page PNG
            </button>
            <button
              type="button"
              onClick={() => onExportPageImage('jpeg')}
              className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-[#444444] dark:bg-[#2c2c2c] dark:text-[#d5d9e0] dark:hover:bg-[#3a3a3a] cursor-pointer"
            >
              Export Page JPEG
            </button>
            {onExportDocumentText && (
              <>
                <button
                  type="button"
                  onClick={() => onExportDocumentText('txt')}
                  data-testid="export-doc-txt"
                  className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-[#444444] dark:bg-[#2c2c2c] dark:text-[#d5d9e0] dark:hover:bg-[#3a3a3a] cursor-pointer"
                >
                  <FileText className="h-3 w-3 text-[var(--accent-color)]" />
                  Text (.txt)
                </button>
                <button
                  type="button"
                  onClick={() => onExportDocumentText('md')}
                  data-testid="export-doc-md"
                  className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-[#444444] dark:bg-[#2c2c2c] dark:text-[#d5d9e0] dark:hover:bg-[#3a3a3a] cursor-pointer"
                >
                  <FileText className="h-3 w-3 text-[var(--accent-color)]" />
                  Markdown (.md)
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onOpenPageTools}
              className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-md bg-[var(--accent-soft)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--accent-color)] transition-colors hover:brightness-110 cursor-pointer"
            >
              <Wrench className="h-3.5 w-3.5" />
              Organize, Crop, Split & Tools
            </button>
          </div>
        </section>

        {/* Selected Annotation Editor */}
        {selectedAnn && (
          <section className="rounded-lg border border-[var(--accent-color)]/40 bg-white p-2.5 dark:bg-[#2c2c2c]">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-semibold capitalize text-slate-800 dark:text-[#f1f3f6]">
                Selected: {selectedAnn.type} (p.{selectedAnn.pageNumber})
              </span>
              <button
                type="button"
                onClick={() => onDeleteAnnotation(selectedAnn.id)}
                aria-label="Delete selected annotation"
                className="rounded p-1 text-red-500 hover:bg-red-500/15 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
            {(selectedAnn.type === 'note' || selectedAnn.type === 'text') && (
              <textarea
                rows={3}
                value={selectedAnn.text || ''}
                onChange={(e) => onUpdateAnnotation(selectedAnn.id, { text: e.target.value })}
                className="mb-2 w-full rounded border border-slate-300 bg-slate-50 p-1.5 text-xs text-slate-900 dark:border-[#383e4c] dark:bg-[#181b20] dark:text-[#f1f3f6]"
                placeholder="Annotation text..."
              />
            )}
            {selectedAnn.type === 'stamp' && (
              <div className="mb-2 space-y-1.5">
                <input
                  type="text"
                  value={selectedAnn.stampLabel || ''}
                  onChange={(e) =>
                    onUpdateAnnotation(selectedAnn.id, { stampLabel: e.target.value.toUpperCase() })
                  }
                  placeholder="Stamp label"
                  className="h-7 w-full rounded border border-slate-300 bg-slate-50 px-2 text-xs font-semibold uppercase text-slate-900 dark:border-[#383e4c] dark:bg-[#181b20] dark:text-[#f1f3f6]"
                />
                <input
                  type="text"
                  value={selectedAnn.stampSubtext || ''}
                  onChange={(e) => onUpdateAnnotation(selectedAnn.id, { stampSubtext: e.target.value })}
                  placeholder="Optional date / subtext"
                  className="h-7 w-full rounded border border-slate-300 bg-slate-50 px-2 text-[11px] text-slate-900 dark:border-[#383e4c] dark:bg-[#181b20] dark:text-[#f1f3f6]"
                />
              </div>
            )}
            {selectedAnn.type === 'signature' && selectedAnn.imageDataUrl && (
              <div className="mb-2 rounded border border-slate-200 bg-white p-1.5">
                <img
                  src={selectedAnn.imageDataUrl}
                  alt="Signature preview"
                  className="mx-auto max-h-12 object-contain"
                />
              </div>
            )}
            {(selectedAnn.type === 'text' || selectedAnn.type === 'stamp') && (
              <div className="mb-2 space-y-2 text-[11px] text-slate-600 dark:text-[#9ca3af]">
                <div className="flex items-center justify-between gap-2">
                  <span>Font</span>
                  <div className="flex items-center gap-1">
                    <select
                      value={selectedAnn.fontFamily || 'Helvetica'}
                      onChange={(e) =>
                        onUpdateAnnotation(selectedAnn.id, { fontFamily: e.target.value })
                      }
                      aria-label="Selected Annotation Font"
                      className="h-6 max-w-[140px] rounded border border-slate-300 bg-slate-50 px-1.5 text-[11px] text-slate-900 dark:border-[#383e4c] dark:bg-[#181b20] dark:text-[#f1f3f6]"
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
                        title="Detect computer fonts"
                        className="rounded border border-slate-300 p-1 text-slate-600 hover:bg-slate-100 dark:border-[#383e4c] dark:text-[#9ca3af] cursor-pointer"
                      >
                        <RefreshCw className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>

                {selectedAnn.type === 'text' && (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span>Size &amp; Style</span>
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          min={8}
                          max={48}
                          aria-label="Text box font size"
                          data-testid="inspector-text-font-size"
                          value={selectedAnn.fontSize ?? 12}
                          onChange={(e) =>
                            onUpdateAnnotation(selectedAnn.id, {
                              fontSize: Math.min(48, Math.max(8, Number(e.target.value) || 12)),
                            })
                          }
                          className="h-6 w-12 rounded border border-slate-300 bg-slate-50 px-1.5 text-center font-mono-tabular text-[11px] text-slate-900 dark:border-[#383e4c] dark:bg-[#181b20] dark:text-[#f1f3f6]"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateAnnotation(selectedAnn.id, {
                              fontBold: !selectedAnn.fontBold,
                            })
                          }
                          aria-label="Toggle bold text"
                          aria-pressed={Boolean(selectedAnn.fontBold)}
                          data-testid="inspector-text-bold"
                          className={`inline-flex h-6 w-6 items-center justify-center rounded border cursor-pointer ${
                            selectedAnn.fontBold
                              ? 'border-[var(--accent-color)] bg-[var(--accent-soft)] text-[var(--accent-color)]'
                              : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-[#383e4c] dark:bg-[#181b20] dark:text-[#d1d5db]'
                          }`}
                        >
                          <Bold className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateAnnotation(selectedAnn.id, {
                              fontItalic: !selectedAnn.fontItalic,
                            })
                          }
                          aria-label="Toggle italic text"
                          aria-pressed={Boolean(selectedAnn.fontItalic)}
                          data-testid="inspector-text-italic"
                          className={`inline-flex h-6 w-6 items-center justify-center rounded border cursor-pointer ${
                            selectedAnn.fontItalic
                              ? 'border-[var(--accent-color)] bg-[var(--accent-soft)] text-[var(--accent-color)]'
                              : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-[#383e4c] dark:bg-[#181b20] dark:text-[#d1d5db]'
                          }`}
                        >
                          <Italic className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span>Align</span>
                      <div className="flex items-center gap-0.5 rounded border border-slate-300 bg-slate-50 p-0.5 dark:border-[#383e4c] dark:bg-[#181b20]">
                        {(
                          [
                            { id: 'left', label: 'Align left', icon: AlignLeft },
                            { id: 'center', label: 'Align center', icon: AlignCenter },
                            { id: 'right', label: 'Align right', icon: AlignRight },
                          ] as const
                        ).map((al) => {
                          const Icon = al.icon;
                          const active = (selectedAnn.textAlign || 'left') === al.id;
                          return (
                            <button
                              key={al.id}
                              type="button"
                              aria-label={al.label}
                              aria-pressed={active}
                              data-testid={`inspector-text-align-${al.id}`}
                              onClick={() =>
                                onUpdateAnnotation(selectedAnn.id, { textAlign: al.id })
                              }
                              className={`inline-flex h-5 w-6 items-center justify-center rounded cursor-pointer ${
                                active
                                  ? 'bg-[var(--accent-color)] text-white'
                                  : 'text-slate-600 hover:bg-slate-200 dark:text-[#9ca3af] dark:hover:bg-[#3a3a3a]'
                              }`}
                            >
                              <Icon className="h-3 w-3" />
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span>Box Fill</span>
                      <div className="flex items-center gap-1">
                        {['#fef08a', '#ffffff', '#e0f2fe', '#fce7f3', '#1e293b'].map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            onClick={() =>
                              onUpdateAnnotation(selectedAnn.id, { backgroundColor: hex })
                            }
                            aria-label={`Set text box fill ${hex}`}
                            style={{ backgroundColor: hex }}
                            className={`h-3.5 w-3.5 rounded border border-slate-400/60 cursor-pointer ${
                              selectedAnn.backgroundColor?.toLowerCase() === hex
                                ? 'ring-1 ring-[var(--accent-color)] scale-110'
                                : ''
                            }`}
                          />
                        ))}
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateAnnotation(selectedAnn.id, { backgroundColor: '' })
                          }
                          title="Transparent background"
                          data-testid="inspector-text-fill-clear"
                          className={`rounded border px-1.5 py-0.5 text-[10px] cursor-pointer ${
                            !selectedAnn.backgroundColor
                              ? 'border-[var(--accent-color)] bg-[var(--accent-soft)] text-[var(--accent-color)]'
                              : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-[#383e4c] dark:text-[#9ca3af]'
                          }`}
                        >
                          None
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
            {selectedAnn.type !== 'signature' && (
              <div className="mb-2 flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-[#9ca3af]">
                <span>Color</span>
                <div className="flex items-center gap-1">
                  {['#facc15', '#fb7185', '#38bdf8', '#34d399', '#a78bfa', '#f97316', '#1e293b'].map(
                    (hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => onUpdateAnnotation(selectedAnn.id, { color: hex })}
                        aria-label={`Set color ${hex}`}
                        style={{ backgroundColor: hex }}
                        className={`h-3.5 w-3.5 rounded-full border border-white/30 cursor-pointer ${
                          selectedAnn.color.toLowerCase() === hex ? 'ring-1 ring-white scale-110' : ''
                        }`}
                      />
                    )
                  )}
                </div>
              </div>
            )}
            <label className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-[#9ca3af]">
              <span>Opacity</span>
              <input
                type="range"
                min={0.2}
                max={1}
                step={0.05}
                value={selectedAnn.opacity}
                onChange={(e) =>
                  onUpdateAnnotation(selectedAnn.id, { opacity: Number(e.target.value) })
                }
                className="w-28 accent-[var(--accent-color)]"
              />
            </label>
          </section>
        )}

        {/* Filterable Annotations List & JSON/Markdown Backup Export */}
        <section>
          <div className="mb-2 flex items-center justify-between gap-1 font-semibold text-slate-700 dark:text-[#c7ccd4]">
            <div className="flex items-center gap-1.5">
              <MessageSquare className="h-3.5 w-3.5 text-[var(--accent-color)]" />
              <span>Annotations</span>
              <span className="font-mono-tabular text-[11px] font-normal text-slate-500 dark:text-[#8f96a3]">
                {filteredAnnotations.length === doc.annotations.length
                  ? doc.annotations.length
                  : `${filteredAnnotations.length}/${doc.annotations.length}`}
              </span>
            </div>
            <div className="flex items-center gap-1">
              {onImportAnnotations && (
                <>
                  <input
                    ref={jsonInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={handleImportJsonFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => jsonInputRef.current?.click()}
                    title="Import annotations from JSON backup"
                    data-testid="import-annotations-json"
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#444444] dark:bg-[#2c2c2c] dark:text-[#e6e8ec] dark:hover:bg-[#3a3a3a] cursor-pointer"
                  >
                    <Upload className="h-3 w-3 text-[var(--accent-color)]" />
                    Import
                  </button>
                </>
              )}
              {doc.annotations.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={handleExportJson}
                    title="Export annotation backup as JSON"
                    data-testid="export-annotations-json"
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#444444] dark:bg-[#2c2c2c] dark:text-[#e6e8ec] dark:hover:bg-[#3a3a3a] cursor-pointer"
                  >
                    <FileJson className="h-3 w-3 text-[var(--accent-color)]" />
                    JSON
                  </button>
                  <button
                    type="button"
                    onClick={handleExportMarkdown}
                    title="Export annotation summary as Markdown (.md)"
                    data-testid="export-annotations-md"
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#444444] dark:bg-[#2c2c2c] dark:text-[#e6e8ec] dark:hover:bg-[#3a3a3a] cursor-pointer"
                  >
                    <Download className="h-3 w-3 text-[var(--accent-color)]" />
                    MD
                  </button>
                </>
              )}
            </div>
          </div>

          {importError && (
            <div className="mb-2 rounded border border-red-500/40 bg-red-500/10 px-2 py-1 text-[11px] text-red-500">
              {importError}
            </div>
          )}

          {doc.annotations.length > 0 && (
            <div className="mb-2 flex gap-1.5">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-2 left-2 h-3 w-3 text-slate-400" />
                <input
                  type="text"
                  value={annQuery}
                  onChange={(e) => setAnnQuery(e.target.value)}
                  placeholder="Filter annotations..."
                  aria-label="Filter annotations"
                  className="h-7 w-full rounded border border-slate-300 bg-white pr-2 pl-6 text-[11px] text-slate-800 placeholder:text-slate-400 focus:border-[var(--accent-color)] focus:outline-none dark:border-[#444444] dark:bg-[#1e1e1e] dark:text-[#e6e8ec]"
                />
              </div>
              <select
                value={annTypeFilter}
                onChange={(e) => setAnnTypeFilter(e.target.value as any)}
                aria-label="Filter annotation type"
                className="h-7 rounded border border-slate-300 bg-white px-1.5 text-[11px] text-slate-700 dark:border-[#444444] dark:bg-[#1e1e1e] dark:text-[#e6e8ec]"
              >
                <option value="all">All</option>
                <option value="markup">Markup</option>
                <option value="notes">Notes/Text</option>
                <option value="stamps">Stamps/Sign</option>
                <option value="shapes">Shapes</option>
                <option value="redact">Redact</option>
              </select>
            </div>
          )}

          {doc.annotations.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-300 px-3 py-5 text-center text-[11px] text-slate-500 dark:border-[#444444] dark:text-[#7f8794]">
              No annotations yet. Enable the Annotate toolbar to highlight, sketch, redact, or attach sticky notes.
            </p>
          ) : filteredAnnotations.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-300 px-3 py-4 text-center text-[11px] text-slate-500 dark:border-[#444444] dark:text-[#7f8794]">
              No annotations match your current filter.
            </p>
          ) : (
            <div className="space-y-1.5">
              {filteredAnnotations.map((ann) => (
                <div
                  key={ann.id}
                  className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 transition-colors ${
                    ann.id === selectedAnnotationId
                      ? 'border-[var(--accent-color)] bg-[var(--accent-soft)]'
                      : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-[#303542] dark:bg-[#2c2c2c] dark:hover:bg-[#3a3a3a]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectAnnotation(ann)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                  >
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: ann.type === 'redact' ? '#111827' : ann.color }}
                    />
                    <div className="min-w-0">
                      <p className="truncate font-medium capitalize text-slate-800 dark:text-[#e6e8ec]">
                        {ann.stampLabel
                          ? `Stamp: ${ann.stampLabel}`
                          : ann.text
                          ? ann.text
                          : ann.type === 'redact'
                          ? 'Redaction box'
                          : ann.type}
                      </p>
                      <p className="font-mono-tabular text-[10px] text-slate-500 dark:text-[#8f96a3]">
                        Page {ann.pageNumber} · {ann.type}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteAnnotation(ann.id)}
                    aria-label={`Delete ${ann.type} on page ${ann.pageNumber}`}
                    className="rounded p-1 text-slate-400 hover:bg-red-500/15 hover:text-red-500 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
        </>
        )}
      </div>
    </aside>
  );
};
