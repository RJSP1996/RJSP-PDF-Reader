import React from 'react';
import { FileImage, Info, MessageSquare, Trash2, Wrench } from 'lucide-react';
import type { OpenDocumentTab, PdfAnnotation } from '../types/pdf';
import { formatFileSize } from '../engine/pdfUtils';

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
  const currentDim = doc.pageDimensions[doc.currentPage - 1] ?? { width: 612, height: 792 };
  const selectedAnn = doc.annotations.find((a) => a.id === selectedAnnotationId) ?? null;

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
                rows={2}
                value={selectedAnn.text || ''}
                onChange={(e) => onUpdateAnnotation(selectedAnn.id, { text: e.target.value })}
                className="mb-2 w-full rounded border border-slate-300 bg-slate-50 p-1.5 text-xs text-slate-900 dark:border-[#383e4c] dark:bg-[#181b20] dark:text-[#f1f3f6]"
                placeholder="Annotation text..."
              />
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

        {/* Annotations List */}
        <section>
          <div className="mb-2 flex items-center justify-between font-semibold text-slate-700 dark:text-[#c7ccd4]">
            <div className="flex items-center gap-1.5">
              <MessageSquare className="h-3.5 w-3.5 text-[var(--accent-color)]" />
              <span>Annotations</span>
            </div>
            <span className="font-mono-tabular text-[11px] text-slate-500 dark:text-[#8f96a3]">
              {doc.annotations.length}
            </span>
          </div>

          {doc.annotations.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-300 px-3 py-5 text-center text-[11px] text-slate-500 dark:border-[#323744] dark:text-[#7f8794]">
              No annotations yet. Enable the Annotate toolbar to highlight, sketch, or attach sticky notes.
            </p>
          ) : (
            <div className="space-y-1.5">
              {doc.annotations.map((ann) => (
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
                      style={{ backgroundColor: ann.color }}
                    />
                    <div className="min-w-0">
                      <p className="truncate font-medium capitalize text-slate-800 dark:text-[#e6e8ec]">
                        {ann.text ? ann.text : ann.type}
                      </p>
                      <p className="font-mono-tabular text-[10px] text-slate-500 dark:text-[#8f96a3]">
                        Page {ann.pageNumber}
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
