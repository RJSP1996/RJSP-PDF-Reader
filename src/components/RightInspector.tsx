import React, { useMemo, useState } from 'react';
import { Download, FileImage, Info, MessageSquare, Search, Trash2, Wrench } from 'lucide-react';
import type { OpenDocumentTab, PdfAnnotation } from '../types/pdf';
import { exportAnnotationsToMarkdown, formatFileSize } from '../engine/pdfUtils';
import { triggerBrowserDownload } from '../services/desktopBridge';

interface RightInspectorProps {
  doc: OpenDocumentTab;
  selectedAnnotationId: string | null;
  onSelectAnnotation: (ann: PdfAnnotation) => void;
  onUpdateAnnotation: (id: string, patch: Partial<PdfAnnotation>) => void;
  onDeleteAnnotation: (id: string) => void;
  onExportPageImage: (format: 'png' | 'jpeg') => void;
  onOpenPageTools: () => void;
}

export const RightInspector: React.FC<RightInspectorProps> = ({
  doc,
  selectedAnnotationId,
  onSelectAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onExportPageImage,
  onOpenPageTools,
}) => {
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
        if (!['stamp', 'signature'].includes(ann.type)) return false;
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

  return (
    <aside
      className="no-print flex w-72 shrink-0 flex-col border-l border-slate-200 bg-slate-100 text-xs dark:border-[#2d323d] dark:bg-[#1e2128]"
      data-testid="right-inspector"
    >
      <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2.5 dark:border-[#2d323d]">
        <span className="font-display text-xs font-semibold text-slate-900 dark:text-[#f1f3f6]">
          Document Inspector
        </span>
        <span className="font-mono-tabular text-[11px] text-slate-500 dark:text-[#8f96a3]">
          PDF {doc.metadata.pdfVersion}
        </span>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-3">
        {/* Document Properties */}
        <section>
          <div className="mb-2 flex items-center gap-1.5 font-semibold text-slate-700 dark:text-[#c7ccd4]">
            <Info className="h-3.5 w-3.5 text-[var(--accent-color)]" />
            <span>Properties</span>
          </div>
          <dl className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-2.5 dark:border-[#2f3542] dark:bg-[#242831]">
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
              className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-[#343a47] dark:bg-[#242831] dark:text-[#d5d9e0] dark:hover:bg-[#2d323e] cursor-pointer"
            >
              Export Page PNG
            </button>
            <button
              type="button"
              onClick={() => onExportPageImage('jpeg')}
              className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-[#343a47] dark:bg-[#242831] dark:text-[#d5d9e0] dark:hover:bg-[#2d323e] cursor-pointer"
            >
              Export Page JPEG
            </button>
            <button
              type="button"
              onClick={onOpenPageTools}
              className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-md bg-[var(--accent-soft)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--accent-color)] transition-colors hover:brightness-110 cursor-pointer"
            >
              <Wrench className="h-3.5 w-3.5" />
              Organize, Split, Merge & Compress
            </button>
          </div>
        </section>

        {/* Selected Annotation Editor */}
        {selectedAnn && (
          <section className="rounded-lg border border-[var(--accent-color)]/40 bg-white p-2.5 dark:bg-[#242831]">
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

        {/* Filterable Annotations List & Markdown Export */}
        <section>
          <div className="mb-2 flex items-center justify-between font-semibold text-slate-700 dark:text-[#c7ccd4]">
            <div className="flex items-center gap-1.5">
              <MessageSquare className="h-3.5 w-3.5 text-[var(--accent-color)]" />
              <span>Annotations</span>
              <span className="font-mono-tabular text-[11px] font-normal text-slate-500 dark:text-[#8f96a3]">
                {filteredAnnotations.length === doc.annotations.length
                  ? doc.annotations.length
                  : `${filteredAnnotations.length}/${doc.annotations.length}`}
              </span>
            </div>
            {doc.annotations.length > 0 && (
              <button
                type="button"
                onClick={handleExportMarkdown}
                title="Export annotation summary as Markdown (.md)"
                data-testid="export-annotations-md"
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#343a47] dark:bg-[#242831] dark:text-[#e6e8ec] dark:hover:bg-[#2d323e] cursor-pointer"
              >
                <Download className="h-3 w-3 text-[var(--accent-color)]" />
                Export MD
              </button>
            )}
          </div>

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
                  className="h-7 w-full rounded border border-slate-300 bg-white pr-2 pl-6 text-[11px] text-slate-800 placeholder:text-slate-400 focus:border-[var(--accent-color)] focus:outline-none dark:border-[#343a47] dark:bg-[#17191e] dark:text-[#e6e8ec]"
                />
              </div>
              <select
                value={annTypeFilter}
                onChange={(e) => setAnnTypeFilter(e.target.value as any)}
                aria-label="Filter annotation type"
                className="h-7 rounded border border-slate-300 bg-white px-1.5 text-[11px] text-slate-700 dark:border-[#343a47] dark:bg-[#17191e] dark:text-[#e6e8ec]"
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
            <p className="rounded-lg border border-dashed border-slate-300 px-3 py-5 text-center text-[11px] text-slate-500 dark:border-[#323744] dark:text-[#7f8794]">
              No annotations yet. Enable the Annotate toolbar to highlight, sketch, redact, or attach sticky notes.
            </p>
          ) : filteredAnnotations.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-300 px-3 py-4 text-center text-[11px] text-slate-500 dark:border-[#323744] dark:text-[#7f8794]">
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
                      : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-[#303542] dark:bg-[#242831] dark:hover:bg-[#2a2f3a]'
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
      </div>
    </aside>
  );
};
