import React, { useEffect, useRef, useState } from 'react';
import { Eraser, ImagePlus, PenTool, RefreshCw, Trash2, Type, X } from 'lucide-react';
import type { SystemFontOption } from '../types/pdf';

const SAVED_SIGS_KEY = 'rjsp_saved_signatures_v1';

interface SavedSignature {
  id: string;
  label: string;
  dataUrl: string;
  createdAt: string;
}

interface SignatureModalProps {
  systemFonts?: SystemFontOption[];
  onDetectFonts?: () => void;
  onInsert: (dataUrl: string) => void;
  onClose: () => void;
}

function loadSavedSignatures(): SavedSignature[] {
  try {
    const raw = localStorage.getItem(SAVED_SIGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistSavedSignatures(list: SavedSignature[]): void {
  try {
    localStorage.setItem(SAVED_SIGS_KEY, JSON.stringify(list.slice(0, 6)));
  } catch {
    // Ignore storage quota error
  }
}

const INK_COLORS = [
  { id: 'ink', label: 'Carbon Black', value: '#111827' },
  { id: 'navy', label: 'Executive Navy', value: '#1e3a8a' },
  { id: 'crimson', label: 'Crimson Ink', value: '#991b1b' },
];

export const SignatureModal: React.FC<SignatureModalProps> = ({
  systemFonts = [],
  onDetectFonts,
  onInsert,
  onClose,
}) => {
  const [mode, setMode] = useState<'draw' | 'type' | 'image'>('draw');
  const [inkColor, setInkColor] = useState('#111827');
  const [typedName, setTypedName] = useState('Rodney Jan S. Parian');
  const [typedStyle, setTypedStyle] = useState<'serif-italic' | 'script' | 'clean'>('serif-italic');
  const [typedCustomFont, setTypedCustomFont] = useState<string>('');
  const [uploadedUrl, setUploadedUrl] = useState<string | null>(null);
  const [hasDrawn, setHasDrawn] = useState(false);
  const [saveForReuse, setSaveForReuse] = useState(true);
  const [savedSigs, setSavedSigs] = useState<SavedSignature[]>(() => loadSavedSignatures());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);

  // Initialize crisp drawing canvas
  useEffect(() => {
    if (mode !== 'draw') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasDrawn(false);
  }, [mode]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handleDrawDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pt = getCanvasPoint(e);
    lastPtRef.current = pt;
    ctx.fillStyle = inkColor;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 1.5, 0, Math.PI * 2);
    ctx.fill();
    setHasDrawn(true);
    setErrorMsg(null);
  };

  const handleDrawMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !lastPtRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const pt = getCanvasPoint(e);
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(lastPtRef.current.x, lastPtRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPtRef.current = pt;
  };

  const handleDrawUp = () => {
    drawingRef.current = false;
    lastPtRef.current = null;
  };

  const handleClearDraw = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasDrawn(false);
  };

  const handleImagePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxW = 480;
        const maxH = 160;
        const scale = Math.min(maxW / img.width, maxH / img.height, 1);
        const w = Math.max(40, Math.round(img.width * scale));
        const h = Math.max(20, Math.round(img.height * scale));
        const off = document.createElement('canvas');
        off.width = w;
        off.height = h;
        const ctx = off.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, w, h);
        setUploadedUrl(off.toDataURL('image/png'));
      };
      img.onerror = () => setErrorMsg('Could not decode image. Use a PNG or JPEG file.');
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const renderTypedSignatureDataUrl = (): string | null => {
    const clean = typedName.trim();
    if (!clean) return null;
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 140;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = inkColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const fontFamily = typedCustomFont
      ? `${typedStyle === 'clean' ? '600' : 'italic'} 46px "${typedCustomFont}", serif`
      : typedStyle === 'serif-italic'
      ? 'italic 50px Georgia, "Times New Roman", serif'
      : typedStyle === 'script'
      ? 'italic 52px "Segoe Script", "Brush Script MT", Georgia, cursive'
      : '600 40px "Plus Jakarta Sans", "Segoe UI", sans-serif';
    ctx.font = fontFamily;
    ctx.fillText(clean, canvas.width / 2, canvas.height / 2 + 2, 440);
    return canvas.toDataURL('image/png');
  };

  const handleConfirm = () => {
    let dataUrl: string | null = null;
    let label = 'Signature';

    if (mode === 'draw') {
      if (!hasDrawn || !canvasRef.current) {
        setErrorMsg('Draw your signature in the pad first.');
        return;
      }
      dataUrl = canvasRef.current.toDataURL('image/png');
      label = 'Drawn Signature';
    } else if (mode === 'type') {
      dataUrl = renderTypedSignatureDataUrl();
      if (!dataUrl) {
        setErrorMsg('Enter your name to generate a typed signature.');
        return;
      }
      label = typedName.trim().slice(0, 28);
    } else {
      if (!uploadedUrl) {
        setErrorMsg('Upload a PNG or JPEG signature image.');
        return;
      }
      dataUrl = uploadedUrl;
      label = 'Image Signature';
    }

    if (saveForReuse) {
      const next: SavedSignature[] = [
        {
          id: `sig-${Date.now()}`,
          label,
          dataUrl,
          createdAt: new Date().toISOString(),
        },
        ...savedSigs.filter((s) => s.dataUrl !== dataUrl),
      ].slice(0, 6);
      setSavedSigs(next);
      persistSavedSignatures(next);
    }

    onInsert(dataUrl);
    onClose();
  };

  const handleDeleteSaved = (id: string) => {
    const next = savedSigs.filter((s) => s.id !== id);
    setSavedSigs(next);
    persistSavedSignatures(next);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Create or Insert Signature"
    >
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-[#343a47] dark:bg-[#20232b] dark:text-[#eef0f3]">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-[#2e333e]">
          <h2 className="font-display text-sm font-semibold">Add Signature</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close signature dialog"
            className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:text-[#9ca3af] dark:hover:bg-[#2c313c] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="flex gap-1 border-b border-slate-200 bg-slate-50 px-4 py-2 dark:border-[#2e333e] dark:bg-[#191c22]">
          {(
            [
              { id: 'draw', label: 'Draw', icon: PenTool },
              { id: 'type', label: 'Type', icon: Type },
              { id: 'image', label: 'Upload Image', icon: ImagePlus },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setMode(t.id);
                  setErrorMsg(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  mode === t.id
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

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {errorMsg && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-red-500">
              {errorMsg}
            </div>
          )}

          {/* Ink Color Picker (Draw & Type) */}
          {mode !== 'image' && (
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-600 dark:text-[#a8afbc]">Ink Color</span>
              <div className="flex items-center gap-2">
                {INK_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setInkColor(c.value)}
                    aria-label={c.label}
                    title={c.label}
                    style={{ backgroundColor: c.value }}
                    className={`h-5 w-5 rounded-full border border-white/40 transition-transform hover:scale-110 cursor-pointer ${
                      inkColor === c.value ? 'ring-2 ring-[var(--accent-color)] ring-offset-1 dark:ring-offset-[#20232b]' : ''
                    }`}
                  />
                ))}
              </div>
            </div>
          )}

          {mode === 'draw' && (
            <div className="space-y-2">
              <div className="relative overflow-hidden rounded-lg border border-slate-300 bg-white">
                <canvas
                  ref={canvasRef}
                  width={480}
                  height={160}
                  onPointerDown={handleDrawDown}
                  onPointerMove={handleDrawMove}
                  onPointerUp={handleDrawUp}
                  onPointerCancel={handleDrawUp}
                  className="block h-40 w-full touch-none cursor-crosshair"
                />
                {!hasDrawn && (
                  <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-slate-400">
                    Sign here with mouse, trackpad, or stylus
                  </span>
                )}
                <div className="pointer-events-none absolute right-6 bottom-5 left-6 border-b border-dashed border-slate-300" />
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleClearDraw}
                  className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-200 dark:text-[#9ca3af] dark:hover:bg-[#2c313c] cursor-pointer"
                >
                  <Eraser className="h-3.5 w-3.5" />
                  Clear Pad
                </button>
              </div>
            </div>
          )}

          {mode === 'type' && (
            <div className="space-y-3">
              <input
                type="text"
                value={typedName}
                onChange={(e) => setTypedName(e.target.value)}
                placeholder="Type your full name"
                className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-[var(--accent-color)] focus:outline-none dark:border-[#39404e] dark:bg-[#17191e] dark:text-[#f1f3f6]"
              />
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    { id: 'serif-italic', label: 'Classic Italic' },
                    { id: 'script', label: 'Hand Script' },
                    { id: 'clean', label: 'Modern Print' },
                  ] as const
                ).map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setTypedStyle(st.id)}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                      typedStyle === st.id
                        ? 'border-[var(--accent-color)] bg-[var(--accent-soft)] text-[var(--accent-color)]'
                        : 'border-slate-300 text-slate-600 dark:border-[#39404e] dark:text-[#9ca3af]'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
                {systemFonts.length > 0 && (
                  <div className="ml-auto flex items-center gap-1">
                    <select
                      value={typedCustomFont}
                      onChange={(e) => setTypedCustomFont(e.target.value)}
                      aria-label="Signature Computer Font"
                      className="h-7 max-w-[160px] rounded-md border border-slate-300 bg-white px-2 text-[11px] text-slate-700 dark:border-[#39404e] dark:bg-[#17191e] dark:text-[#e5e7eb]"
                    >
                      <option value="">Preset Style Font</option>
                      {systemFonts.map((f) => (
                        <option key={f.family} value={f.family}>
                          {f.family}
                        </option>
                      ))}
                    </select>
                    {onDetectFonts && (
                      <button
                        type="button"
                        onClick={onDetectFonts}
                        title="Detect installed computer fonts"
                        className="rounded border border-slate-300 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-[#39404e] dark:text-[#9ca3af] dark:hover:bg-[#2a2f3a] cursor-pointer"
                      >
                        <RefreshCw className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                )}
              </div>
              <div className="flex h-32 items-center justify-center rounded-lg border border-slate-300 bg-white px-4">
                <span
                  style={{
                    color: inkColor,
                    fontFamily: typedCustomFont
                      ? `"${typedCustomFont}", serif`
                      : typedStyle === 'serif-italic'
                      ? 'Georgia, "Times New Roman", serif'
                      : typedStyle === 'script'
                      ? '"Segoe Script", "Brush Script MT", Georgia, cursive'
                      : '"Plus Jakarta Sans", "Segoe UI", sans-serif',
                    fontStyle: typedStyle === 'clean' ? 'normal' : 'italic',
                    fontWeight: typedStyle === 'clean' ? 600 : 400,
                  }}
                  className="truncate text-3xl select-none"
                >
                  {typedName.trim() || 'Your Signature'}
                </span>
              </div>
            </div>
          )}

          {mode === 'image' && (
            <div className="space-y-3">
              <label className="flex h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 text-center transition-colors hover:border-[var(--accent-color)] dark:border-[#39404e] dark:bg-[#17191e]">
                {uploadedUrl ? (
                  <img
                    src={uploadedUrl}
                    alt="Uploaded signature preview"
                    className="max-h-28 max-w-[90%] rounded bg-white p-2 object-contain"
                  />
                ) : (
                  <>
                    <ImagePlus className="h-6 w-6 text-slate-400" />
                    <span className="text-slate-600 dark:text-[#a8afbc]">
                      Select a transparent PNG or JPEG signature image
                    </span>
                  </>
                )}
                <input
                  type="file"
                  accept="image/png,image/jpeg,.png,.jpg,.jpeg"
                  onChange={handleImagePick}
                  className="hidden"
                />
              </label>
            </div>
          )}

          {/* Save for reuse */}
          <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-[#a8afbc] cursor-pointer">
            <input
              type="checkbox"
              checked={saveForReuse}
              onChange={(e) => setSaveForReuse(e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--accent-color)]"
            />
            Save signature locally for one-click reuse
          </label>

          {/* Saved Stamp Library */}
          {savedSigs.length > 0 && (
            <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-[#2e333e]">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-[#a8afbc]">
                Saved Signatures
              </span>
              <div className="grid grid-cols-2 gap-2">
                {savedSigs.map((sig) => (
                  <div
                    key={sig.id}
                    className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-1.5 dark:border-[#343a47] dark:bg-[#181b21]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onInsert(sig.dataUrl);
                        onClose();
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2 rounded bg-white px-2 py-1 text-left hover:ring-1 hover:ring-[var(--accent-color)] cursor-pointer"
                    >
                      <img
                        src={sig.dataUrl}
                        alt={sig.label}
                        className="h-8 w-full object-contain"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSaved(sig.id)}
                      aria-label={`Delete ${sig.label}`}
                      className="rounded p-1 text-slate-400 hover:bg-red-500/15 hover:text-red-500 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 dark:border-[#2e333e] dark:bg-[#191c22]">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 px-3.5 py-1.5 text-xs font-medium dark:border-[#39404e] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className="rounded-lg bg-[var(--accent-color)] px-4 py-1.5 text-xs font-semibold text-white transition-all hover:brightness-110 active:scale-[0.97] cursor-pointer"
          >
            Insert on Page
          </button>
        </div>
      </div>
    </div>
  );
};
