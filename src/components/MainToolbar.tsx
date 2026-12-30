import React, { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  Columns2,
  Contrast,
  FilePlus2,
  FileSignature,
  FolderOpen,
  Hand,
  Highlighter,
  Layers,
  Maximize,
  Minimize,
  Minus,
  MousePointer2,
  PanelLeft,
  PanelRight,
  PenTool,
  Presentation,
  Printer,
  Redo2,
  RotateCcw,
  RotateCw,
  Save,
  SaveAll,
  ScrollText,
  Search,
  Square,
  StickyNote,
  Strikethrough,
  Trash2,
  Type,
  Underline,
  Undo2,
  Volume2,
  Wrench,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  AnnotationTool,
  OpenDocumentTab,
  PageFilterMode,
  ViewMode,
  ZoomPreset,
} from '../types/pdf';
import { ZOOM_PRESET_LEVELS } from '../engine/pdfUtils';

interface MainToolbarProps {
  activeDoc: OpenDocumentTab | null;
  showLeftSidebar: boolean;
  showRightPanel: boolean;
  showAnnotationBar: boolean;
  showSearchBar: boolean;
  showReadAloud: boolean;
  isFullScreen: boolean;
  pageFilter: PageFilterMode;
  canUndo: boolean;
  canRedo: boolean;
  activeTool: AnnotationTool;
  annotationColor: string;
  annotationOpacity: number;
  annotationStroke: number;
  selectedAnnotationId: string | null;
  searchQuery: string;
  searchCaseSensitive: boolean;
  searchMatchIndex: number;
  searchTotalMatches: number;
  onOpenFile: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onPrint: () => void;
  onOpenPageTools: () => void;
  onCreatePdf: () => void;
  onGoToPage: (page: number) => void;
  onZoomStep: (dir: 'in' | 'out') => void;
  onSetZoom: (zoom: number, preset: ZoomPreset) => void;
  onChangeViewMode: (mode: ViewMode) => void;
  onRotate: (delta: 90 | -90) => void;
  onCyclePageFilter: () => void;
  onToggleLeftSidebar: () => void;
  onToggleRightPanel: () => void;
  onToggleAnnotationBar: () => void;
  onToggleSearchBar: () => void;
  onToggleReadAloud: () => void;
  onStartPresentation: () => void;
  onToggleFullScreen: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onOpenSignatureModal: () => void;
  onSelectTool: (tool: AnnotationTool) => void;
  onChangeAnnotationColor: (color: string) => void;
  onChangeAnnotationOpacity: (opacity: number) => void;
  onChangeAnnotationStroke: (stroke: number) => void;
  onDeleteSelectedAnnotation: () => void;
  onSearchQueryChange: (q: string) => void;
  onToggleCaseSensitive: () => void;
  onSearchNavigate: (dir: 'next' | 'prev') => void;
}

const ANNOTATION_COLORS = [
  '#facc15', // Warm Yellow
  '#fb7185', // Coral Rose
  '#38bdf8', // Sky Blue
  '#34d399', // Mint Green
  '#a78bfa', // Lavender
  '#f97316', // Amber Orange
  '#1e293b', // Ink Charcoal
];

export const MainToolbar: React.FC<MainToolbarProps> = ({
  activeDoc,
  showLeftSidebar,
  showRightPanel,
  showAnnotationBar,
  showSearchBar,
  showReadAloud,
  isFullScreen,
  pageFilter,
  canUndo,
  canRedo,
  activeTool,
  annotationColor,
  annotationOpacity,
  annotationStroke,
  selectedAnnotationId,
  searchQuery,
  searchCaseSensitive,
  searchMatchIndex,
  searchTotalMatches,
  onOpenFile,
  onSave,
  onSaveAs,
  onPrint,
  onOpenPageTools,
  onCreatePdf,
  onGoToPage,
  onZoomStep,
  onSetZoom,
  onChangeViewMode,
  onRotate,
  onCyclePageFilter,
  onToggleLeftSidebar,
  onToggleRightPanel,
  onToggleAnnotationBar,
  onToggleSearchBar,
  onToggleReadAloud,
  onStartPresentation,
  onToggleFullScreen,
  onUndo,
  onRedo,
  onOpenSignatureModal,
  onSelectTool,
  onChangeAnnotationColor,
  onChangeAnnotationOpacity,
  onChangeAnnotationStroke,
  onDeleteSelectedAnnotation,
  onSearchQueryChange,
  onToggleCaseSensitive,
  onSearchNavigate,
}) => {
  const [pageInput, setPageInput] = useState('1');

  useEffect(() => {
    if (activeDoc) {
      setPageInput(String(activeDoc.currentPage));
    }
  }, [activeDoc?.currentPage, activeDoc?.id]);

  const handlePageSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDoc) return;
    const parsed = Number.parseInt(pageInput, 10);
    if (Number.isFinite(parsed)) {
      onGoToPage(Math.min(activeDoc.pageCount, Math.max(1, parsed)));
    } else {
      setPageInput(String(activeDoc.currentPage));
    }
  };

  const btnBase =
    'inline-flex h-7 items-center justify-center gap-1 rounded-md px-1.5 text-xs font-medium transition-all duration-150 active:scale-[0.96] disabled:opacity-35 disabled:pointer-events-none cursor-pointer whitespace-nowrap shrink-0';
  const btnGhost = `${btnBase} text-slate-700 hover:bg-slate-200/80 dark:text-[#d1d5db] dark:hover:bg-[#2c313c]`;
  const btnActive = `${btnBase} bg-[var(--accent-soft)] text-[var(--accent-color)] ring-1 ring-[var(--accent-color)]/35`;

  const disabledDoc = !activeDoc || Boolean(activeDoc.error) || Boolean(activeDoc.passwordRequired);
  const filterLabel =
    pageFilter === 'invert' ? 'Night Invert' : pageFilter === 'sepia' ? 'Sepia Tint' : 'Standard';

  return (
    <div className="no-print shrink-0 border-b border-slate-200 bg-slate-50 dark:border-[#2d323d] dark:bg-[#20232b]">
      {/* Primary Toolbar (tight sleek spacing) */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-1">
        {/* Left Group: File Actions & Sidebar Toggle */}
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={onToggleLeftSidebar}
            disabled={!activeDoc}
            aria-label="Toggle Left Sidebar"
            title="Toggle Sidebar (Thumbnails, Outline, Bookmarks)"
            className={showLeftSidebar && activeDoc ? btnActive : btnGhost}
          >
            <PanelLeft className="h-4 w-4" />
          </button>

          <div className="mx-1 h-4 w-px bg-slate-300 dark:bg-[#323744]" />

          <button
            type="button"
            onClick={onOpenFile}
            title="Open PDF (Ctrl+O)"
            aria-label="Open PDF"
            className={btnGhost}
          >
            <FolderOpen className="h-4 w-4" />
            <span className="hidden xl:inline">Open</span>
          </button>

          <button
            type="button"
            onClick={onCreatePdf}
            title="Create New PDF from Local Images or Text"
            aria-label="Create PDF"
            className={btnGhost}
          >
            <FilePlus2 className="h-4 w-4" />
            <span className="hidden 2xl:inline">Create</span>
          </button>

          <button
            type="button"
            onClick={onSave}
            disabled={disabledDoc}
            title="Save PDF with Annotations (Ctrl+S)"
            aria-label="Save PDF"
            className={btnGhost}
          >
            <Save className="h-4 w-4" />
            <span className="hidden xl:inline">Save</span>
          </button>

          <button
            type="button"
            onClick={onSaveAs}
            disabled={disabledDoc}
            title="Save As (Ctrl+Shift+S)"
            aria-label="Save As"
            className={btnGhost}
          >
            <SaveAll className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onPrint}
            disabled={disabledDoc}
            title="Print Document (Ctrl+P)"
            aria-label="Print Document"
            className={btnGhost}
          >
            <Printer className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onOpenPageTools}
            title="Page Organizer, Merge, Split, Compress & Export"
            aria-label="PDF Page and File Tools"
            className={btnGhost}
          >
            <Wrench className="h-4 w-4" />
            <span className="hidden lg:inline">Tools</span>
          </button>
        </div>

        {/* Center Group: Page Navigation & Zoom */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => activeDoc && onGoToPage(activeDoc.currentPage - 1)}
            disabled={disabledDoc || (activeDoc?.currentPage ?? 1) <= 1}
            aria-label="Previous Page"
            title="Previous Page (Page Up)"
            className={btnGhost}
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <form onSubmit={handlePageSubmit} className="flex items-center gap-1.5 px-1">
            <label htmlFor="page-jump-input" className="sr-only">
              Current Page Number
            </label>
            <input
              id="page-jump-input"
              type="text"
              inputMode="numeric"
              disabled={disabledDoc}
              value={activeDoc ? pageInput : '—'}
              onChange={(e) => setPageInput(e.target.value)}
              onBlur={handlePageSubmit}
              className="h-7 w-12 rounded border border-slate-300 bg-white px-1.5 text-center text-xs font-mono-tabular text-slate-900 focus:border-[var(--accent-color)] focus:outline-none disabled:opacity-50 dark:border-[#363c4a] dark:bg-[#17191e] dark:text-[#f1f3f6]"
            />
            <span className="text-xs font-mono-tabular text-slate-500 dark:text-[#9097a5]">
              / {activeDoc ? activeDoc.pageCount : 0}
            </span>
          </form>

          <button
            type="button"
            onClick={() => activeDoc && onGoToPage(activeDoc.currentPage + 1)}
            disabled={disabledDoc || !activeDoc || activeDoc.currentPage >= activeDoc.pageCount}
            aria-label="Next Page"
            title="Next Page (Page Down)"
            className={btnGhost}
          >
            <ChevronRight className="h-4 w-4" />
          </button>

          <div className="mx-1 h-4 w-px bg-slate-300 dark:bg-[#323744]" />

          <button
            type="button"
            onClick={() => onZoomStep('out')}
            disabled={disabledDoc}
            aria-label="Zoom Out"
            title="Zoom Out (Ctrl+-)"
            className={btnGhost}
          >
            <ZoomOut className="h-4 w-4" />
          </button>

          <div className="relative">
            <label htmlFor="zoom-select" className="sr-only">
              Zoom Level
            </label>
            <select
              id="zoom-select"
              disabled={disabledDoc}
              value={
                activeDoc
                  ? activeDoc.zoomPreset === 'custom'
                    ? String(activeDoc.zoom)
                    : activeDoc.zoomPreset
                  : '1'
              }
              onChange={(e) => {
                const val = e.target.value;
                if (val === 'fit-page' || val === 'fit-width' || val === 'actual') {
                  onSetZoom(activeDoc?.zoom ?? 1, val);
                } else {
                  onSetZoom(Number(val), 'custom');
                }
              }}
              className="h-7 appearance-none rounded border border-slate-300 bg-white pr-6 pl-2 text-xs font-mono-tabular text-slate-900 focus:border-[var(--accent-color)] focus:outline-none disabled:opacity-50 dark:border-[#363c4a] dark:bg-[#17191e] dark:text-[#f1f3f6]"
            >
              <option value="fit-width">Fit Width ({activeDoc ? Math.round(activeDoc.zoom * 100) : 100}%)</option>
              <option value="fit-page">Fit Page ({activeDoc ? Math.round(activeDoc.zoom * 100) : 100}%)</option>
              <option value="actual">Actual Size (100%)</option>
              {ZOOM_PRESET_LEVELS.map((lvl) => (
                <option key={lvl} value={String(lvl)}>
                  {Math.round(lvl * 100)}%
                </option>
              ))}
              {activeDoc &&
                activeDoc.zoomPreset === 'custom' &&
                !ZOOM_PRESET_LEVELS.includes(activeDoc.zoom) && (
                  <option value={String(activeDoc.zoom)}>
                    {Math.round(activeDoc.zoom * 100)}%
                  </option>
                )}
            </select>
            <ChevronDown className="pointer-events-none absolute top-1.5 right-1.5 h-3.5 w-3.5 text-slate-400" />
          </div>

          <button
            type="button"
            onClick={() => onZoomStep('in')}
            disabled={disabledDoc}
            aria-label="Zoom In"
            title="Zoom In (Ctrl++)"
            className={btnGhost}
          >
            <ZoomIn className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => onSetZoom(1, 'fit-page')}
            disabled={disabledDoc}
            aria-label="Fit Page"
            title="Fit Page (Ctrl+0)"
            className={activeDoc?.zoomPreset === 'fit-page' ? btnActive : btnGhost}
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Fit Page</span>
          </button>

          <button
            type="button"
            onClick={() => onSetZoom(1, 'fit-width')}
            disabled={disabledDoc}
            aria-label="Fit Width"
            title="Fit Width (Ctrl+2)"
            className={activeDoc?.zoomPreset === 'fit-width' ? btnActive : btnGhost}
          >
            <ScrollText className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Fit Width</span>
          </button>
        </div>

        {/* Right Group: Layout, Rotate, Annotate, Search, Inspector */}
        <div className="flex items-center gap-1">
          <div className="flex items-center rounded-md border border-slate-200 bg-slate-100 p-0.5 dark:border-[#323744] dark:bg-[#17191e]">
            {(
              [
                { id: 'continuous', label: 'Continuous', icon: Layers },
                { id: 'single', label: 'Single Page', icon: Square },
                { id: 'two-page', label: 'Two-Page', icon: Columns2 },
                { id: 'two-page-cover', label: 'Two-Page Cover', icon: BookOpen },
              ] as const
            ).map((m) => {
              const Icon = m.icon;
              const active = activeDoc?.viewMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  disabled={disabledDoc}
                  onClick={() => onChangeViewMode(m.id)}
                  aria-label={m.label}
                  title={m.label}
                  className={`inline-flex h-6 w-7 items-center justify-center rounded transition-colors cursor-pointer disabled:opacity-40 ${
                    active
                      ? 'bg-[var(--accent-color)] text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900 dark:text-[#9ca3af] dark:hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => onRotate(-90)}
            disabled={disabledDoc}
            aria-label="Rotate Left"
            title="Rotate Counter-Clockwise 90°"
            className={btnGhost}
          >
            <RotateCcw className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => onRotate(90)}
            disabled={disabledDoc}
            aria-label="Rotate Right"
            title="Rotate Clockwise 90°"
            className={btnGhost}
          >
            <RotateCw className="h-4 w-4" />
          </button>

          <div className="mx-0.5 h-4 w-px bg-slate-300 dark:bg-[#323744]" />

          <button
            type="button"
            onClick={onCyclePageFilter}
            disabled={disabledDoc}
            aria-label={`Page Filter: ${filterLabel}`}
            title={`Page Display: ${filterLabel} (click to cycle Standard / Night Invert / Sepia)`}
            className={pageFilter !== 'none' && !disabledDoc ? btnActive : btnGhost}
          >
            <Contrast className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleReadAloud}
            disabled={disabledDoc}
            aria-label="Read Aloud Offline"
            title="Read Aloud (Offline Text-to-Speech)"
            className={showReadAloud && !disabledDoc ? btnActive : btnGhost}
          >
            <Volume2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onStartPresentation}
            disabled={disabledDoc}
            aria-label="Start Presentation Slideshow"
            title="Presentation Slideshow (F5)"
            className={btnGhost}
          >
            <Presentation className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleAnnotationBar}
            disabled={disabledDoc}
            aria-label="Toggle Annotation Tools"
            title="Annotation, Markup & Signature Tools"
            className={showAnnotationBar && !disabledDoc ? btnActive : btnGhost}
          >
            <Highlighter className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Annotate</span>
          </button>

          <button
            type="button"
            onClick={onToggleSearchBar}
            disabled={disabledDoc}
            aria-label="Search Document"
            title="Find in Document (Ctrl+F)"
            className={showSearchBar && !disabledDoc ? btnActive : btnGhost}
          >
            <Search className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleFullScreen}
            aria-label={isFullScreen ? 'Exit Full Screen' : 'Enter Full Screen'}
            title="Full Screen (F11)"
            className={isFullScreen ? btnActive : btnGhost}
          >
            {isFullScreen ? <Minimize className="h-3.5 w-3.5" /> : <Maximize className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={onToggleRightPanel}
            disabled={!activeDoc}
            aria-label="Toggle Document Inspector"
            title="Document Properties & Annotations Panel"
            className={showRightPanel && activeDoc ? btnActive : btnGhost}
          >
            <PanelRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Secondary Annotation Toolbar */}
      {showAnnotationBar && !disabledDoc && (
        <div
          className="flex flex-wrap items-center justify-between gap-1.5 border-t border-slate-200 bg-slate-100/80 px-2.5 py-1 dark:border-[#2d323d] dark:bg-[#1b1e25]"
          data-testid="annotation-toolbar"
        >
          <div className="flex flex-wrap items-center gap-0.5">
            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
              aria-label="Undo Annotation"
              title="Undo (Ctrl+Z)"
              className={btnGhost}
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onRedo}
              disabled={!canRedo}
              aria-label="Redo Annotation"
              title="Redo (Ctrl+Y)"
              className={btnGhost}
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>

            <div className="mx-1 h-4 w-px bg-slate-300 dark:bg-[#323744]" />

            {(
              [
                { id: 'select', label: 'Select / Edit', icon: MousePointer2 },
                { id: 'hand', label: 'Hand Tool', icon: Hand },
                { id: 'highlight', label: 'Highlight', icon: Highlighter },
                { id: 'underline', label: 'Underline', icon: Underline },
                { id: 'strikethrough', label: 'Strikethrough', icon: Strikethrough },
                { id: 'note', label: 'Sticky Note', icon: StickyNote },
                { id: 'text', label: 'Text Comment', icon: Type },
                { id: 'freehand', label: 'Pencil / Freehand', icon: PenTool },
                { id: 'rectangle', label: 'Rectangle', icon: Square },
                { id: 'circle', label: 'Circle', icon: Circle },
                { id: 'arrow', label: 'Arrow', icon: ArrowUpRight },
                { id: 'line', label: 'Line', icon: Minus },
              ] as const
            ).map((tool) => {
              const Icon = tool.icon;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => onSelectTool(tool.id)}
                  aria-label={tool.label}
                  title={tool.label}
                  className={activeTool === tool.id ? btnActive : btnGhost}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span className="hidden 2xl:inline text-[11px]">{tool.label}</span>
                </button>
              );
            })}

            <div className="mx-1 h-4 w-px bg-slate-300 dark:bg-[#323744]" />

            <button
              type="button"
              onClick={onOpenSignatureModal}
              aria-label="Add Signature"
              title="Draw, Type, or Upload Signature"
              className="inline-flex h-7 items-center gap-1 rounded-md bg-[var(--accent-color)]/15 px-2 text-[11px] font-semibold text-[var(--accent-color)] transition-all hover:bg-[var(--accent-color)]/25 active:scale-[0.96] cursor-pointer"
            >
              <FileSignature className="h-3.5 w-3.5" />
              <span>Sign</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {/* Color Swatches */}
            <div className="flex items-center gap-1" role="group" aria-label="Annotation Colors">
              {ANNOTATION_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => onChangeAnnotationColor(hex)}
                  aria-label={`Color ${hex}`}
                  className={`h-4 w-4 rounded-full border transition-transform hover:scale-110 cursor-pointer ${
                    annotationColor.toLowerCase() === hex.toLowerCase()
                      ? 'scale-110 ring-2 ring-white dark:ring-white ring-offset-1 ring-offset-slate-800'
                      : 'border-black/20 dark:border-white/20'
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>

            <div className="h-4 w-px bg-slate-300 dark:bg-[#323744]" />

            <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-[#9ca3af]">
              <span>Opacity</span>
              <input
                type="range"
                min={0.2}
                max={1}
                step={0.05}
                value={annotationOpacity}
                onChange={(e) => onChangeAnnotationOpacity(Number(e.target.value))}
                className="w-16 accent-[var(--accent-color)]"
              />
              <span className="w-8 text-right font-mono-tabular">
                {Math.round(annotationOpacity * 100)}%
              </span>
            </label>

            <label className="hidden sm:flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-[#9ca3af]">
              <span>Stroke</span>
              <select
                value={annotationStroke}
                onChange={(e) => onChangeAnnotationStroke(Number(e.target.value))}
                className="h-6 rounded border border-slate-300 bg-white px-1 text-[11px] font-mono-tabular dark:border-[#363c4a] dark:bg-[#17191e] dark:text-[#e5e7eb]"
              >
                <option value={1.5}>1.5px</option>
                <option value={2.5}>2.5px</option>
                <option value={4}>4px</option>
                <option value={6}>6px</option>
              </select>
            </label>

            {selectedAnnotationId && (
              <button
                type="button"
                onClick={onDeleteSelectedAnnotation}
                className="inline-flex h-7 items-center gap-1 rounded bg-red-600/15 px-2 text-[11px] font-medium text-red-500 hover:bg-red-600/25 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            )}
          </div>
        </div>
      )}

      {/* Search Bar */}
      {showSearchBar && !disabledDoc && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-100 px-3 py-1.5 dark:border-[#2d323d] dark:bg-[#191c22]"
          data-testid="search-bar"
        >
          <div className="flex flex-1 items-center gap-2 max-w-xl">
            <Search className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  onSearchNavigate(e.shiftKey ? 'prev' : 'next');
                } else if (e.key === 'Escape') {
                  onToggleSearchBar();
                }
              }}
              placeholder="Find words or phrases across document..."
              aria-label="Search document text"
              className="h-7 flex-1 rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[var(--accent-color)] focus:outline-none dark:border-[#363c4a] dark:bg-[#14161b] dark:text-[#f1f3f6]"
            />
            <button
              type="button"
              onClick={onToggleCaseSensitive}
              aria-pressed={searchCaseSensitive}
              title="Match Case"
              className={`h-7 rounded px-2 text-[11px] font-mono-tabular transition-colors cursor-pointer ${
                searchCaseSensitive
                  ? 'bg-[var(--accent-color)] text-white'
                  : 'border border-slate-300 text-slate-600 hover:bg-slate-200 dark:border-[#363c4a] dark:text-[#9ca3af] dark:hover:bg-[#2a2f3a]'
              }`}
            >
              Aa
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="min-w-[74px] text-center text-xs font-mono-tabular text-slate-600 dark:text-[#9ca3af]">
              {searchQuery.trim()
                ? searchTotalMatches > 0
                  ? `${searchMatchIndex + 1} / ${searchTotalMatches}`
                  : '0 matches'
                : 'Type to find'}
            </span>
            <button
              type="button"
              disabled={searchTotalMatches === 0}
              onClick={() => onSearchNavigate('prev')}
              aria-label="Previous Match"
              className={btnGhost}
            >
              <ChevronUp className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={searchTotalMatches === 0}
              onClick={() => onSearchNavigate('next')}
              aria-label="Next Match"
              className={btnGhost}
            >
              <ChevronDown className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onToggleSearchBar}
              aria-label="Close Search"
              className={btnGhost}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
