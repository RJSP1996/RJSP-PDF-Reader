import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { CheckSquare, ChevronDown, FormInput, Plus, Trash2, Type } from 'lucide-react';
import type { OpenDocumentTab } from '../types/pdf';
import { addAcroFormFieldsToPdf, type FormFieldDraft } from '../engine/pdfEditorService';

interface FormBuilderPanelProps {
  activeDoc: OpenDocumentTab;
  proxy?: PDFDocumentProxy | null;
  onApplyBytes: (newBytes: Uint8Array) => Promise<void>;
  onError: (msg: string) => void;
  onStatus: (msg: string) => void;
}

export const FormBuilderPanel: React.FC<FormBuilderPanelProps> = ({
  activeDoc,
  proxy,
  onApplyBytes,
  onError,
  onStatus,
}) => {
  const [targetPage, setTargetPage] = useState(activeDoc.currentPage);
  const [fieldType, setFieldType] = useState<'text' | 'checkbox' | 'dropdown'>('text');
  const [fieldName, setFieldName] = useState('full_name');
  const [defaultValue, setDefaultValue] = useState('');
  const [multiline, setMultiline] = useState(false);
  const [optionsText, setOptionsText] = useState('Yes, No, Maybe');
  const [checkedDefault, setCheckedDefault] = useState(false);
  const [drafts, setDrafts] = useState<FormFieldDraft[]>([]);
  const [busy, setBusy] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const previewWrapRef = useRef<HTMLDivElement>(null);
  const [previewSize, setPreviewSize] = useState({ width: 280, height: 360 });

  useEffect(() => {
    if (!proxy) return;
    let cancelled = false;
    let task: any = null;
    (async () => {
      try {
        const page = await proxy.getPage(Math.min(Math.max(1, targetPage), activeDoc.pageCount));
        if (cancelled || !canvasRef.current) return;
        const baseVp = page.getViewport({ scale: 1 });
        const scale = Math.min(310 / Math.max(1, baseVp.width), 390 / Math.max(1, baseVp.height));
        const vp = page.getViewport({ scale });
        const w = Math.max(120, Math.floor(vp.width));
        const h = Math.max(120, Math.floor(vp.height));
        setPreviewSize({ width: w, height: h });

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
  }, [proxy, targetPage, activeDoc.pageCount]);

  const addDraftAt = (normX: number, normY: number) => {
    const defaultW = fieldType === 'checkbox' ? 0.045 : 0.34;
    const defaultH = fieldType === 'checkbox' ? 0.036 : multiline ? 0.11 : 0.045;
    const clampedX = Math.min(1 - defaultW, Math.max(0.02, normX));
    const clampedY = Math.min(1 - defaultH, Math.max(0.02, normY));
    const baseName = fieldName.trim() || `${fieldType}_${drafts.length + 1}`;
    const id = `ff-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const next: FormFieldDraft = {
      id,
      fieldType,
      name: `${baseName}_${drafts.length + 1}`,
      pageNumber: targetPage,
      x: Math.round(clampedX * 1000) / 1000,
      y: Math.round(clampedY * 1000) / 1000,
      width: defaultW,
      height: defaultH,
      defaultValue: fieldType !== 'checkbox' ? defaultValue : undefined,
      checked: fieldType === 'checkbox' ? checkedDefault : undefined,
      multiline: fieldType === 'text' ? multiline : false,
      options:
        fieldType === 'dropdown'
          ? optionsText
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined,
    };
    setDrafts((prev) => [...prev, next]);
  };

  const handlePreviewClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = previewWrapRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    addDraftAt(nx, ny);
  };

  const handleApplyFields = async () => {
    if (drafts.length === 0) return;
    setBusy(true);
    try {
      const updated = await addAcroFormFieldsToPdf(activeDoc.bytes, drafts);
      await onApplyBytes(updated);
      onStatus(`Added ${drafts.length} interactive AcroForm field${drafts.length === 1 ? '' : 's'} to ${activeDoc.fileName}.`);
      setDrafts([]);
    } catch (err: any) {
      onError(err?.message || 'Failed to add form fields to PDF.');
    } finally {
      setBusy(false);
    }
  };

  const pageDrafts = drafts.filter((d) => d.pageNumber === targetPage);

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_auto]" data-testid="form-builder-panel">
      {/* Left: Controls & Staged Fields List */}
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-xs dark:border-[#3c3c3c] dark:bg-[#242424]">
          <div className="mb-2 flex items-center gap-2 font-semibold text-slate-800 dark:text-[#f0f0f0]">
            <FormInput className="h-4 w-4 text-[var(--accent-color)]" />
            <span>Interactive PDF Form Field Creator</span>
          </div>
          <p className="mb-3 text-[11px] text-slate-600 dark:text-[#a8a8a8]">
            Choose a field type below, then click anywhere on the page preview (or press Add Center Field) to place fillable AcroForm inputs compatible with Adobe Acrobat, Edge, Chrome, and RJSP PDF Reader.
          </p>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {(
              [
                { id: 'text', label: 'Text Field', icon: Type },
                { id: 'checkbox', label: 'Checkbox', icon: CheckSquare },
                { id: 'dropdown', label: 'Dropdown', icon: ChevronDown },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setFieldType(opt.id);
                    setFieldName(
                      opt.id === 'text' ? 'text_field' : opt.id === 'checkbox' ? 'agree_check' : 'choice_select'
                    );
                  }}
                  className={`inline-flex h-8 items-center justify-center gap-1.5 rounded border text-xs font-medium transition-colors cursor-pointer ${
                    fieldType === opt.id
                      ? 'border-[var(--accent-color)] bg-[var(--accent-soft)] text-[var(--accent-color)]'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-[#444444] dark:bg-[#1e1e1e] dark:text-[#d0d0d0] dark:hover:bg-[#303030]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="font-medium">Field Name Prefix</span>
              <input
                type="text"
                value={fieldName}
                onChange={(e) => setFieldName(e.target.value)}
                data-testid="form-field-name-input"
                className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs dark:border-[#444444] dark:bg-[#1e1e1e]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium">Target Page</span>
              <input
                type="number"
                min={1}
                max={activeDoc.pageCount}
                value={targetPage}
                onChange={(e) =>
                  setTargetPage(Math.min(activeDoc.pageCount, Math.max(1, Number(e.target.value) || 1)))
                }
                className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 font-mono-tabular text-xs dark:border-[#444444] dark:bg-[#1e1e1e]"
              />
            </label>

            {fieldType === 'text' && (
              <>
                <label className="space-y-1">
                  <span className="font-medium">Default Value (optional)</span>
                  <input
                    type="text"
                    value={defaultValue}
                    onChange={(e) => setDefaultValue(e.target.value)}
                    placeholder="Prefilled text..."
                    className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs dark:border-[#444444] dark:bg-[#1e1e1e]"
                  />
                </label>
                <label className="mt-5 flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={multiline}
                    onChange={(e) => setMultiline(e.target.checked)}
                    className="h-4 w-4 accent-[var(--accent-color)]"
                  />
                  <span>Allow multi-line text</span>
                </label>
              </>
            )}

            {fieldType === 'checkbox' && (
              <label className="flex items-center gap-2 pt-4 cursor-pointer">
                <input
                  type="checkbox"
                  checked={checkedDefault}
                  onChange={(e) => setCheckedDefault(e.target.checked)}
                  className="h-4 w-4 accent-[var(--accent-color)]"
                />
                <span>Checked by default</span>
              </label>
            )}

            {fieldType === 'dropdown' && (
              <label className="space-y-1 sm:col-span-2">
                <span className="font-medium">Dropdown Options (comma-separated)</span>
                <input
                  type="text"
                  value={optionsText}
                  onChange={(e) => setOptionsText(e.target.value)}
                  className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs dark:border-[#444444] dark:bg-[#1e1e1e]"
                />
              </label>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="form-add-center-btn"
              onClick={() => addDraftAt(0.32, Math.min(0.8, 0.25 + (pageDrafts.length * 0.08) % 0.5))}
              className="inline-flex h-8 items-center gap-1.5 rounded border border-slate-300 bg-white px-3 text-xs font-medium hover:bg-slate-100 dark:border-[#4a4a4a] dark:bg-[#323232] dark:hover:bg-[#3e3e3e] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Field to Page {targetPage}
            </button>
            <button
              type="button"
              disabled={busy || drafts.length === 0}
              data-testid="form-apply-btn"
              onClick={handleApplyFields}
              className="inline-flex h-8 items-center gap-1.5 rounded bg-[var(--accent-color)] px-3.5 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-45 cursor-pointer"
            >
              {busy ? 'Applying...' : `Apply ${drafts.length || ''} Field${drafts.length === 1 ? '' : 's'} to PDF`}
            </button>
          </div>
        </div>

        {/* Staged Fields Queue */}
        <div className="rounded-lg border border-slate-200 p-3 dark:border-[#3c3c3c] dark:bg-[#242424]">
          <div className="mb-2 flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-[#b4b4b4]">
            <span>Staged Form Fields ({drafts.length})</span>
            {drafts.length > 0 && (
              <button
                type="button"
                onClick={() => setDrafts([])}
                className="text-rose-500 hover:underline cursor-pointer"
              >
                Clear All
              </button>
            )}
          </div>
          {drafts.length === 0 ? (
            <p className="text-[11px] text-slate-500 dark:text-[#8f8f8f]">
              No fields staged yet. Click the page preview on the right or use &ldquo;Add Field to Page {targetPage}&rdquo;.
            </p>
          ) : (
            <div className="max-h-44 space-y-1.5 overflow-y-auto">
              {drafts.map((d) => (
                <div
                  key={d.id}
                  className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] dark:border-[#3e3e3e] dark:bg-[#1e1e1e]"
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-mono-tabular font-semibold">{d.name}</span>
                    <span className="ml-2 text-slate-500 dark:text-[#9c9c9c]">
                      {d.fieldType} · p.{d.pageNumber} ({Math.round(d.x * 100)}%, {Math.round(d.y * 100)}%)
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove ${d.name}`}
                    onClick={() => setDrafts((prev) => prev.filter((item) => item.id !== d.id))}
                    className="rounded p-1 text-slate-400 hover:bg-rose-500/15 hover:text-rose-500 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right: Interactive Click-to-Place Preview */}
      <div className="flex flex-col items-center gap-2 rounded-lg border border-slate-200 bg-slate-100 p-3 dark:border-[#3c3c3c] dark:bg-[#1e1e1e]">
        <div className="text-[11px] font-medium text-slate-600 dark:text-[#b4b4b4]">
          Click anywhere on Page {targetPage} to place field
        </div>
        <div
          ref={previewWrapRef}
          onClick={handlePreviewClick}
          data-testid="form-preview-canvas-wrap"
          style={{ width: previewSize.width, height: previewSize.height }}
          className="relative cursor-crosshair overflow-hidden rounded border border-slate-300 bg-white shadow-md dark:border-[#4a4a4a]"
        >
          <canvas ref={canvasRef} className="block h-full w-full" />
          {pageDrafts.map((d) => (
            <div
              key={d.id}
              style={{
                left: `${d.x * 100}%`,
                top: `${d.y * 100}%`,
                width: `${d.width * 100}%`,
                height: `${d.height * 100}%`,
              }}
              className="pointer-events-none absolute flex items-center justify-center rounded-[2px] border border-sky-500 bg-sky-500/20 px-1 text-[9px] font-semibold text-sky-900"
            >
              <span className="truncate">{d.fieldType === 'checkbox' ? '✓' : d.name}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
