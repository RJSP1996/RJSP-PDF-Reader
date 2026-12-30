import React, { useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Download,
  Eye,
  FileCheck2,
  Info,
  Keyboard,
  MessageSquareText,
  Palette,
  RotateCcw,
  Search,
  Settings2,
  Upload,
  X,
} from 'lucide-react';
import {
  DEFAULT_SETTINGS,
  type AccentColorId,
  type PageFilterMode,
  type PageGapMode,
  type ReaderSettings,
  type SystemFontOption,
  type ThemeMode,
  type UiDensityMode,
  type ViewMode,
  type ZoomPreset,
} from '../types/pdf';
import { desktopBridge, triggerBrowserDownload } from '../services/desktopBridge';
import type { RecentCacheStats } from '../services/recentFilesCache';
import { formatFileSize } from '../engine/pdfUtils';
import {
  parseImportedSettingsJson,
  serializeSettingsBackup,
} from '../utils/settingsUtils';

interface PreferencesModalProps {
  settings: ReaderSettings;
  appVersion: string;
  isDesktop: boolean;
  systemFonts: SystemFontOption[];
  recentCacheStats?: RecentCacheStats | null;
  onClearRecentCache?: () => void;
  onUpdate: (patch: Partial<ReaderSettings>) => void;
  onReplaceAll: (next: ReaderSettings) => void;
  onClose: () => void;
  onNotice?: (msg: string) => void;
}

type CategoryId =
  | 'general'
  | 'display'
  | 'reading'
  | 'commenting'
  | 'appearance'
  | 'documents'
  | 'shortcuts'
  | 'about';

const CATEGORIES: Array<{
  id: CategoryId;
  label: string;
  icon: React.FC<{ className?: string }>;
  keywords: string;
}> = [
  {
    id: 'general',
    label: 'General',
    icon: Settings2,
    keywords: 'startup tool hand select hud rail tabs recent auto-scroll session close confirm',
  },
  {
    id: 'display',
    label: 'Page Display',
    icon: BookOpen,
    keywords: 'zoom layout continuous single spread gap shadow grid smooth scroll gpu thumbnail',
  },
  {
    id: 'reading',
    label: 'Reading & Accessibility',
    icon: Eye,
    keywords: 'tint filter night invert sepia ruler focus height opacity read aloud speed voice contrast',
  },
  {
    id: 'commenting',
    label: 'Commenting & Markup',
    icon: MessageSquareText,
    keywords: 'author color highlight opacity font size stroke annotation bar markup',
  },
  {
    id: 'appearance',
    label: 'Appearance',
    icon: Palette,
    keywords: 'theme dark light system accent density compact comfortable font scale dpi',
  },
  {
    id: 'documents',
    label: 'Documents & Security',
    icon: FileCheck2,
    keywords: 'save location external link warn windows associate explorer right click context menu',
  },
  {
    id: 'shortcuts',
    label: 'Keyboard Shortcuts',
    icon: Keyboard,
    keywords: 'hotkeys keys ctrl f5 f11 zoom undo redo',
  },
  {
    id: 'about',
    label: 'About',
    icon: Info,
    keywords: 'version offline backup export import reset defaults author',
  },
];

const ACCENT_OPTIONS: Array<{ id: AccentColorId; label: string; color: string }> = [
  { id: 'coral', label: 'Acrobat Coral', color: '#e14d3b' },
  { id: 'cobalt', label: 'Cobalt Blue', color: '#3b82f6' },
  { id: 'emerald', label: 'Emerald', color: '#10b981' },
  { id: 'amber', label: 'Warm Amber', color: '#f59e0b' },
  { id: 'slate', label: 'Steel Slate', color: '#64748b' },
];

const HIGHLIGHT_PRESETS = ['#facc15', '#4ade80', '#60a5fa', '#f472b6', '#fb923c', '#c084fc'];

const ToggleRow: React.FC<{
  label: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ label, description, checked, onChange }) => (
  <label className="flex items-start justify-between gap-4 py-2 cursor-pointer">
    <div className="min-w-0">
      <div className="text-xs font-medium text-[#1e1e1e] dark:text-[#ececec]">{label}</div>
      {description && (
        <div className="mt-0.5 text-[11px] text-[#666666] dark:text-[#9c9c9c]">{description}</div>
      )}
    </div>
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent-color)] cursor-pointer"
    />
  </label>
);

const SectionHeader: React.FC<{ title: string; subtitle?: string }> = ({ title, subtitle }) => (
  <div className="border-b border-[#e0e0e0] pb-2 dark:border-[#3e3e3e]">
    <h3 className="text-xs font-semibold tracking-wide text-[#1a1a1a] uppercase dark:text-[#f0f0f0]">
      {title}
    </h3>
    {subtitle && (
      <p className="mt-0.5 text-[11px] text-[#666666] dark:text-[#9e9e9e]">{subtitle}</p>
    )}
  </div>
);

export const PreferencesModal: React.FC<PreferencesModalProps> = ({
  settings,
  appVersion,
  isDesktop,
  systemFonts,
  recentCacheStats,
  onClearRecentCache,
  onUpdate,
  onReplaceAll,
  onClose,
  onNotice,
}) => {
  const [category, setCategory] = useState<CategoryId>('general');
  const [query, setQuery] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  const filteredCategories = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return CATEGORIES;
    return CATEGORIES.filter(
      (c) => c.label.toLowerCase().includes(q) || c.keywords.toLowerCase().includes(q)
    );
  }, [query]);

  const activeCategory: CategoryId = filteredCategories.some((c) => c.id === category)
    ? category
    : filteredCategories[0]?.id ?? 'general';

  const uniqueFontFamilies = useMemo(() => {
    const seen = new Set<string>(['Helvetica', 'Times-Roman', 'Courier']);
    for (const f of systemFonts) {
      if (f.family?.trim()) seen.add(f.family.trim());
    }
    return Array.from(seen).sort((a, b) => a.localeCompare(b));
  }, [systemFonts]);

  const flash = (msg: string) => {
    setStatusMsg(msg);
    onNotice?.(msg);
  };

  const handleExportPreferences = () => {
    const json = serializeSettingsBackup(settings, appVersion);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    triggerBrowserDownload(blob, `RJSP-PDF-Preferences-v${appVersion}.json`);
    flash('Preferences exported to JSON.');
  };

  const handleImportPreferencesFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseImportedSettingsJson(text);
      if (!parsed.ok) {
        flash(parsed.error);
        return;
      }
      onReplaceAll(parsed.settings);
      flash('Preferences imported and applied.');
    } catch {
      flash('Failed to read preferences file.');
    }
  };

  const handleResetDefaults = () => {
    onReplaceAll(DEFAULT_SETTINGS);
    flash('All preferences reset to defaults.');
  };

  const selectClass =
    'h-8 w-full rounded border border-[#c8c8c8] bg-white px-2.5 text-xs text-[#1e1e1e] focus:border-[var(--accent-color)] focus:outline-none dark:border-[#474747] dark:bg-[#1e1e1e] dark:text-[#ececec]';
  const inputClass =
    'h-8 w-full rounded border border-[#c8c8c8] bg-white px-2.5 text-xs text-[#1e1e1e] focus:border-[var(--accent-color)] focus:outline-none dark:border-[#474747] dark:bg-[#1e1e1e] dark:text-[#ececec]';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="RJSP PDF Reader Preferences"
      data-testid="preferences-modal"
    >
      <div className="flex h-[min(86vh,680px)] w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-[#c8c8c8] bg-[#f7f7f7] text-[#1f1f1f] shadow-2xl dark:border-[#444444] dark:bg-[#2b2b2b] dark:text-[#efefef]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#d4d4d4] bg-[#ececec] px-4 py-2.5 dark:border-[#3e3e3e] dark:bg-[#242424]">
          <div className="flex items-center gap-2">
            <Settings2 className="h-4 w-4 text-[var(--accent-color)]" />
            <h2 className="font-display text-sm font-semibold">Preferences</h2>
            <span className="hidden text-[11px] text-[#666666] sm:inline dark:text-[#9c9c9c]">
              Customize reading, commenting, appearance, and desktop integration
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preferences"
            className="rounded p-1 text-[#555555] hover:bg-[#dadada] dark:text-[#b0b0b0] dark:hover:bg-[#3c3c3c] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Two-Pane Body (Acrobat Preferences Layout) */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left Category Sidebar */}
          <aside className="flex w-52 shrink-0 flex-col border-r border-[#d4d4d4] bg-[#efefef] p-2.5 dark:border-[#3e3e3e] dark:bg-[#232323]">
            <div className="relative mb-2">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#777777] dark:text-[#8f8f8f]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search preferences..."
                aria-label="Search preferences"
                data-testid="preferences-search-input"
                className="h-8 w-full rounded border border-[#cccccc] bg-white pr-2 pl-8 text-[11.5px] text-[#1f1f1f] placeholder:text-[#888888] focus:border-[var(--accent-color)] focus:outline-none dark:border-[#444444] dark:bg-[#1a1a1a] dark:text-[#ececec]"
              />
            </div>

            <div className="flex-1 space-y-0.5 overflow-y-auto" role="tablist" aria-label="Preference Categories">
              {filteredCategories.map((cat) => {
                const Icon = cat.icon;
                const active = activeCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-testid={`pref-cat-${cat.id}`}
                    onClick={() => setCategory(cat.id)}
                    className={`flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-[12px] font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--accent-color)] text-white shadow-xs'
                        : 'text-[#333333] hover:bg-[#e1e1e1] dark:text-[#d0d0d0] dark:hover:bg-[#323232]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{cat.label}</span>
                  </button>
                );
              })}
              {filteredCategories.length === 0 && (
                <div className="px-2 py-4 text-center text-[11px] text-[#777777] dark:text-[#909090]">
                  No matching categories
                </div>
              )}
            </div>
          </aside>

          {/* Right Settings Pane */}
          <div className="flex-1 space-y-5 overflow-y-auto bg-white p-5 text-xs dark:bg-[#2b2b2b]">
            {activeCategory === 'general' && (
              <>
                <SectionHeader
                  title="Basic Tools & Navigation"
                  subtitle="Configure default cursor behavior and Acrobat-style workspace rails."
                />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="font-medium">Default Cursor Tool</span>
                    <select
                      value={settings.defaultTool}
                      onChange={(e) => onUpdate({ defaultTool: e.target.value as 'select' | 'hand' })}
                      className={selectClass}
                    >
                      <option value="select">Select Text & Annotations</option>
                      <option value="hand">Hand Tool (Click & Drag Pan)</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium">Default Auto-Scroll Speed</span>
                    <select
                      value={String(settings.autoScrollDefaultSpeed)}
                      onChange={(e) =>
                        onUpdate({
                          autoScrollDefaultSpeed: Number(e.target.value) as 0.5 | 1 | 2 | 3,
                        })
                      }
                      className={selectClass}
                    >
                      <option value="0.5">0.5× (Slow Reading)</option>
                      <option value="1">1× (Standard)</option>
                      <option value="2">2× (Fast Skim)</option>
                      <option value="3">3× (Rapid Scan)</option>
                    </select>
                  </label>
                </div>

                <div className="divide-y divide-[#e6e6e6] rounded border border-[#dcdcdc] px-3.5 dark:divide-[#3a3a3a] dark:border-[#3f3f3f] dark:bg-[#252525]">
                  <ToggleRow
                    label="Show floating bottom reader HUD"
                    description="Quick page navigation, zoom, rotate, and full-screen bar over the PDF canvas."
                    checked={settings.showFloatingHud}
                    onChange={(v) => onUpdate({ showFloatingHud: v })}
                  />
                  <ToggleRow
                    label="Show left vertical Quick-Tools rail"
                    description="One-click access to Comment, Text, Highlight, Sign, Redact, Crop, Organize, Compare, and Security."
                    checked={settings.showLeftToolRail}
                    onChange={(v) => onUpdate({ showLeftToolRail: v })}
                  />
                  <ToggleRow
                    label="Show right vertical Document Panels rail"
                    description="Thumbnails, Outline, Bookmarks, Attachments, Inspector, and Find shortcuts."
                    checked={settings.showRightNavRail}
                    onChange={(v) => onUpdate({ showRightNavRail: v })}
                  />
                </div>

                <SectionHeader title="Startup & Session" />
                <div className="divide-y divide-[#e6e6e6] rounded border border-[#dcdcdc] px-3.5 dark:divide-[#3a3a3a] dark:border-[#3f3f3f] dark:bg-[#252525]">
                  <ToggleRow
                    label="Remember last opened page per document"
                    checked={settings.rememberLastPage}
                    onChange={(v) => onUpdate({ rememberLastPage: v })}
                  />
                  <ToggleRow
                    label="Restore previously open PDF tabs on launch"
                    checked={settings.restoreSession}
                    onChange={(v) => onUpdate({ restoreSession: v })}
                  />
                  <ToggleRow
                    label="Prompt to save before closing modified documents"
                    checked={settings.confirmOnCloseDirty}
                    onChange={(v) => onUpdate({ confirmOnCloseDirty: v })}
                  />
                </div>
              </>
            )}

            {activeCategory === 'display' && (
              <>
                <SectionHeader
                  title="Default Layout & Zoom"
                  subtitle="Applied automatically whenever you open a new PDF document."
                />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="font-medium">Default Page Layout</span>
                    <select
                      value={settings.defaultLayout}
                      onChange={(e) => onUpdate({ defaultLayout: e.target.value as ViewMode })}
                      className={selectClass}
                    >
                      <option value="continuous">Continuous Scroll</option>
                      <option value="single">Single Page</option>
                      <option value="two-page">Two-Page Spread</option>
                      <option value="two-page-cover">Two-Page Cover</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium">Default Zoom</span>
                    <select
                      value={settings.defaultZoom}
                      onChange={(e) => onUpdate({ defaultZoom: e.target.value as ZoomPreset })}
                      className={selectClass}
                    >
                      <option value="fit-width">Fit Width</option>
                      <option value="fit-page">Fit Page</option>
                      <option value="actual">Actual Size (100%)</option>
                      <option value="custom">Custom Percentage</option>
                    </select>
                  </label>
                  {settings.defaultZoom === 'custom' && (
                    <label className="space-y-1">
                      <span className="font-medium">Custom Zoom (%)</span>
                      <input
                        type="number"
                        min={25}
                        max={400}
                        step={5}
                        value={Math.round(settings.defaultZoomScale * 100)}
                        onChange={(e) =>
                          onUpdate({
                            defaultZoomScale: Math.min(
                              4,
                              Math.max(0.25, Number(e.target.value) / 100)
                            ),
                          })
                        }
                        className={`${inputClass} font-mono-tabular`}
                      />
                    </label>
                  )}
                  <label className="space-y-1">
                    <span className="font-medium">Page Spacing Gap</span>
                    <select
                      value={settings.pageGap}
                      onChange={(e) => onUpdate({ pageGap: e.target.value as PageGapMode })}
                      className={selectClass}
                    >
                      <option value="compact">Compact (12px)</option>
                      <option value="standard">Standard (20px)</option>
                      <option value="relaxed">Relaxed (32px)</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium">Thumbnail Rendering Quality</span>
                    <select
                      value={settings.thumbnailQuality}
                      onChange={(e) =>
                        onUpdate({ thumbnailQuality: e.target.value as 'standard' | 'high' })
                      }
                      className={selectClass}
                    >
                      <option value="standard">Standard (Fastest, Low RAM)</option>
                      <option value="high">High Resolution (Retina / 4K)</option>
                    </select>
                  </label>
                </div>

                <SectionHeader title="Rendering & Visual Guides" />
                <div className="divide-y divide-[#e6e6e6] rounded border border-[#dcdcdc] px-3.5 dark:divide-[#3a3a3a] dark:border-[#3f3f3f] dark:bg-[#252525]">
                  <ToggleRow
                    label="Show page drop shadows"
                    description="Elevate PDF sheets over the workspace backdrop."
                    checked={settings.showPageShadows}
                    onChange={(v) => onUpdate({ showPageShadows: v })}
                  />
                  <ToggleRow
                    label="Show alignment grid overlay on pages"
                    description="Display subtle Acrobat-style measurement grid lines for precise markup and layout review."
                    checked={settings.showPageGrid}
                    onChange={(v) => onUpdate({ showPageGrid: v })}
                  />
                  <ToggleRow
                    label="Smooth scrolling animations"
                    checked={settings.smoothScrolling}
                    onChange={(v) => onUpdate({ smoothScrolling: v })}
                  />
                  <ToggleRow
                    label="GPU hardware-accelerated canvas compositing"
                    checked={settings.hardwareAcceleration}
                    onChange={(v) => onUpdate({ hardwareAcceleration: v })}
                  />
                </div>
              </>
            )}

            {activeCategory === 'reading' && (
              <>
                <SectionHeader
                  title="Page Colors & Accessibility"
                  subtitle="Apply non-destructive reading tints to the PDF page canvas without affecting exported files."
                />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="font-medium">Page Display Tint</span>
                    <select
                      value={settings.pageFilter}
                      onChange={(e) => onUpdate({ pageFilter: e.target.value as PageFilterMode })}
                      className={selectClass}
                    >
                      <option value="none">Standard (Original White)</option>
                      <option value="invert">Night Mode Invert</option>
                      <option value="sepia">Warm Sepia Reading Tint</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium">Default Read Aloud Speed</span>
                    <select
                      value={String(settings.readAloudRate)}
                      onChange={(e) => onUpdate({ readAloudRate: Number(e.target.value) })}
                      className={selectClass}
                    >
                      <option value="0.75">0.75× (Relaxed)</option>
                      <option value="1">1.0× (Normal)</option>
                      <option value="1.25">1.25× (Crisp)</option>
                      <option value="1.5">1.5× (Fast)</option>
                      <option value="1.75">1.75× (Speed)</option>
                    </select>
                  </label>
                </div>

                <SectionHeader title="Reading Focus Ruler" />
                <div className="grid grid-cols-1 gap-4 rounded border border-[#dcdcdc] p-3.5 sm:grid-cols-2 dark:border-[#3f3f3f] dark:bg-[#252525]">
                  <label className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">Focus Band Height</span>
                      <span className="font-mono-tabular text-[11px] text-[#666666] dark:text-[#a8a8a8]">
                        {settings.readingRulerHeight}px
                      </span>
                    </div>
                    <input
                      type="range"
                      min={24}
                      max={120}
                      step={4}
                      value={settings.readingRulerHeight}
                      onChange={(e) =>
                        onUpdate({ readingRulerHeight: Number(e.target.value) })
                      }
                      className="w-full accent-[var(--accent-color)]"
                    />
                  </label>

                  <label className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">Backdrop Dimming Opacity</span>
                      <span className="font-mono-tabular text-[11px] text-[#666666] dark:text-[#a8a8a8]">
                        {Math.round(settings.readingRulerOpacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.15}
                      max={0.75}
                      step={0.05}
                      value={settings.readingRulerOpacity}
                      onChange={(e) =>
                        onUpdate({ readingRulerOpacity: Number(e.target.value) })
                      }
                      className="w-full accent-[var(--accent-color)]"
                    />
                  </label>
                </div>
              </>
            )}

            {activeCategory === 'commenting' && (
              <>
                <SectionHeader
                  title="Default Annotation Identity & Style"
                  subtitle="Used when creating new highlights, sticky notes, text boxes, drawings, and stamps."
                />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="font-medium">Reviewer / Author Name</span>
                    <input
                      type="text"
                      value={settings.defaultAuthorName}
                      onChange={(e) => onUpdate({ defaultAuthorName: e.target.value })}
                      placeholder="RJSP User"
                      data-testid="pref-author-input"
                      className={inputClass}
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="font-medium">Default Font Family</span>
                    <select
                      value={settings.defaultAnnotationFontFamily}
                      onChange={(e) =>
                        onUpdate({ defaultAnnotationFontFamily: e.target.value })
                      }
                      className={selectClass}
                    >
                      {uniqueFontFamilies.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="space-y-1">
                    <span className="block font-medium">Default Highlight Color</span>
                    <div className="flex h-8 items-center gap-2">
                      {HIGHLIGHT_PRESETS.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => onUpdate({ defaultHighlightColor: hex })}
                          aria-label={`Highlight color ${hex}`}
                          style={{ backgroundColor: hex }}
                          className={`h-6 w-6 rounded-full cursor-pointer transition-transform hover:scale-110 ${
                            settings.defaultHighlightColor.toLowerCase() === hex
                              ? 'ring-2 ring-offset-2 ring-[#222222] dark:ring-white dark:ring-offset-[#2b2b2b]'
                              : ''
                          }`}
                        />
                      ))}
                      <input
                        type="color"
                        value={settings.defaultHighlightColor}
                        onChange={(e) => onUpdate({ defaultHighlightColor: e.target.value })}
                        aria-label="Custom highlight color"
                        className="h-6 w-7 cursor-pointer rounded border border-[#c8c8c8] bg-transparent p-0"
                      />
                    </div>
                  </div>

                  <label className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">Default Text Size</span>
                      <span className="font-mono-tabular text-[11px] text-[#666666] dark:text-[#a8a8a8]">
                        {settings.defaultAnnotationFontSize} pt
                      </span>
                    </div>
                    <input
                      type="range"
                      min={8}
                      max={36}
                      step={1}
                      value={settings.defaultAnnotationFontSize}
                      onChange={(e) =>
                        onUpdate({ defaultAnnotationFontSize: Number(e.target.value) })
                      }
                      className="w-full accent-[var(--accent-color)]"
                    />
                  </label>

                  <label className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">Default Markup Opacity</span>
                      <span className="font-mono-tabular text-[11px] text-[#666666] dark:text-[#a8a8a8]">
                        {Math.round(settings.defaultAnnotationOpacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.25}
                      max={1}
                      step={0.05}
                      value={settings.defaultAnnotationOpacity}
                      onChange={(e) =>
                        onUpdate({ defaultAnnotationOpacity: Number(e.target.value) })
                      }
                      className="w-full accent-[var(--accent-color)]"
                    />
                  </label>

                  <label className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">Default Stroke Width</span>
                      <span className="font-mono-tabular text-[11px] text-[#666666] dark:text-[#a8a8a8]">
                        {settings.defaultStrokeWidth.toFixed(1)} px
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={6}
                      step={0.5}
                      value={settings.defaultStrokeWidth}
                      onChange={(e) => onUpdate({ defaultStrokeWidth: Number(e.target.value) })}
                      className="w-full accent-[var(--accent-color)]"
                    />
                  </label>
                </div>

                <div className="rounded border border-[#dcdcdc] px-3.5 dark:border-[#3f3f3f] dark:bg-[#252525]">
                  <ToggleRow
                    label="Automatically show Annotation toolbar when selecting a markup tool"
                    checked={settings.autoOpenAnnotationBar}
                    onChange={(v) => onUpdate({ autoOpenAnnotationBar: v })}
                  />
                </div>
              </>
            )}

            {activeCategory === 'appearance' && (
              <>
                <SectionHeader
                  title="Theme & Interface Scaling"
                  subtitle="Shared identically between the Web Preview and the native Windows desktop executable."
                />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="font-medium">UI Color Theme</span>
                    <select
                      value={settings.theme}
                      onChange={(e) => onUpdate({ theme: e.target.value as ThemeMode })}
                      className={selectClass}
                    >
                      <option value="dark">Dark Gray (Adobe Acrobat Default)</option>
                      <option value="light">Light Gray Paper</option>
                      <option value="system">Use System Setting</option>
                    </select>
                  </label>

                  <div className="space-y-1">
                    <span className="block font-medium">Accent Color</span>
                    <div className="flex h-8 items-center gap-2">
                      {ACCENT_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          title={opt.label}
                          aria-label={opt.label}
                          onClick={() => onUpdate({ accent: opt.id })}
                          style={{ backgroundColor: opt.color }}
                          className={`h-6 w-6 rounded-full cursor-pointer transition-transform hover:scale-110 ${
                            settings.accent === opt.id
                              ? 'ring-2 ring-offset-2 ring-[#1e1e1e] dark:ring-white dark:ring-offset-[#2b2b2b]'
                              : ''
                          }`}
                        />
                      ))}
                    </div>
                  </div>

                  <label className="space-y-1">
                    <span className="font-medium">Toolbar Density</span>
                    <select
                      value={settings.uiDensity}
                      onChange={(e) => onUpdate({ uiDensity: e.target.value as UiDensityMode })}
                      className={selectClass}
                    >
                      <option value="comfortable">Comfortable (Standard)</option>
                      <option value="compact">Compact (More Canvas Space)</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="font-medium">Interface Text Scale</span>
                    <select
                      value={String(settings.uiFontScale)}
                      onChange={(e) =>
                        onUpdate({ uiFontScale: Number(e.target.value) as 90 | 100 | 110 })
                      }
                      className={selectClass}
                    >
                      <option value="90">90% (Compact)</option>
                      <option value="100">100% (Default)</option>
                      <option value="110">110% (Larger Labels)</option>
                    </select>
                  </label>
                </div>

                <div className="rounded border border-[#dcdcdc] px-3.5 dark:border-[#3f3f3f] dark:bg-[#252525]">
                  <ToggleRow
                    label="Enhanced border contrast"
                    description="Strengthen panel dividers and toolbar borders for bright office lighting or accessibility."
                    checked={settings.highContrastUi}
                    onChange={(v) => onUpdate({ highContrastUi: v })}
                  />
                </div>
              </>
            )}

            {activeCategory === 'documents' && (
              <>
                <SectionHeader title="Files, History & Links" />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="font-medium">Default Save Location</span>
                    <input
                      type="text"
                      value={settings.defaultSaveLocation}
                      onChange={(e) => onUpdate({ defaultSaveLocation: e.target.value })}
                      className={`${inputClass} font-mono-tabular`}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium">Recent Files Limit</span>
                    <select
                      value={String(settings.maxRecentFiles)}
                      onChange={(e) => onUpdate({ maxRecentFiles: Number(e.target.value) })}
                      className={selectClass}
                    >
                      <option value="5">5 recent files</option>
                      <option value="12">12 recent files</option>
                      <option value="20">20 recent files</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium">Offline Recent Cache Quota</span>
                    <select
                      value={String(settings.recentCacheQuotaMb)}
                      onChange={(e) => onUpdate({ recentCacheQuotaMb: Number(e.target.value) })}
                      className={selectClass}
                    >
                      <option value="50">50 MB</option>
                      <option value="100">100 MB (Default)</option>
                      <option value="250">250 MB</option>
                      <option value="500">500 MB</option>
                    </select>
                  </label>
                </div>

                {recentCacheStats && (
                  <div className="rounded border border-[#dcdcdc] bg-[#f7f7f7] p-3 dark:border-[#3f3f3f] dark:bg-[#252525]">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                      <div>
                        <div className="font-medium">Local IndexedDB Document Cache</div>
                        <div className="mt-0.5 font-mono-tabular text-[11px] text-[#666666] dark:text-[#a0a0a0]">
                          {recentCacheStats.cachedCount} PDF{recentCacheStats.cachedCount === 1 ? '' : 's'} cached · {formatFileSize(recentCacheStats.totalBytes)} of {formatFileSize(recentCacheStats.quotaBytes)}
                        </div>
                      </div>
                      {onClearRecentCache && (
                        <button
                          type="button"
                          onClick={onClearRecentCache}
                          disabled={recentCacheStats.count === 0}
                          className="h-7 rounded border border-[#c8c8c8] bg-white px-2.5 text-[11px] font-medium text-[#333333] hover:bg-[#ececec] disabled:opacity-45 dark:border-[#4b4b4b] dark:bg-[#2e2e2e] dark:text-[#ececec] dark:hover:bg-[#3a3a3a] cursor-pointer"
                        >
                          Clear Cached PDFs
                        </button>
                      )}
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#e0e0e0] dark:bg-[#3a3a3a]">
                      <div
                        className="h-full rounded-full bg-[var(--accent-color)] transition-all"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round((recentCacheStats.totalBytes / Math.max(1, recentCacheStats.quotaBytes)) * 100)
                          )}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                <div className="divide-y divide-[#e6e6e6] rounded border border-[#dcdcdc] px-3.5 dark:divide-[#3a3a3a] dark:border-[#3f3f3f] dark:bg-[#252525]">
                  <ToggleRow
                    label="Warn before opening external links inside PDFs"
                    description="Protects against accidental navigation to external http/https/mailto targets."
                    checked={settings.warnExternalLinks}
                    onChange={(v) => onUpdate({ warnExternalLinks: v })}
                  />
                  <ToggleRow
                    label="Associate .pdf files with RJSP PDF Reader (Windows)"
                    checked={settings.associatePdfFiles}
                    onChange={(v) => {
                      onUpdate({ associatePdfFiles: v });
                      if (isDesktop) desktopBridge.registerFileAssociation(v);
                    }}
                  />
                  <ToggleRow
                    label='Enable Windows Explorer "Open with RJSP PDF Reader"'
                    checked={settings.explorerContextMenu}
                    onChange={(v) => {
                      onUpdate({ explorerContextMenu: v });
                      if (isDesktop) desktopBridge.registerContextMenu(v);
                    }}
                  />
                </div>
              </>
            )}

            {activeCategory === 'shortcuts' && (
              <>
                <SectionHeader title="Keyboard Shortcuts" />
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
                      className="flex items-center justify-between rounded border border-[#dcdcdc] px-3 py-1.5 dark:border-[#3e3e3e] dark:bg-[#252525]"
                    >
                      <span className="text-[#444444] dark:text-[#c4c4c4]">{desc}</span>
                      <kbd className="rounded bg-[#ededed] px-1.5 py-0.5 font-mono-tabular text-[11px] font-medium text-[#1e1e1e] dark:bg-[#383838] dark:text-[#f0f0f0]">
                        {keys}
                      </kbd>
                    </div>
                  ))}
                </div>
              </>
            )}

            {activeCategory === 'about' && (
              <div className="space-y-4">
                <div className="space-y-3 rounded border border-[#dcdcdc] p-4 dark:border-[#3e3e3e] dark:bg-[#252525]">
                  <div className="flex items-center gap-3">
                    <img
                      src="./icon.svg"
                      alt="RJSP PDF Reader"
                      className="h-12 w-12 rounded-xl"
                      referrerPolicy="no-referrer"
                    />
                    <div>
                      <h3 className="font-display text-base font-bold">RJSP PDF Reader</h3>
                      <p className="text-[#666666] dark:text-[#a8a8a8]">
                        Version {appVersion} · 100% Offline Desktop Architecture
                      </p>
                    </div>
                  </div>
                  <p className="text-[#444444] dark:text-[#cccccc]">
                    Made by: <strong className="text-[#111111] dark:text-white">RJSP (Rodney Jan S. Parian)</strong>
                  </p>
                  <p className="text-[#666666] dark:text-[#9c9c9c]">
                    Zero telemetry, zero cloud uploads, zero internet requirement. All PDF rendering, text search, annotations, comparison, metadata editing, encryption/decryption, and exports execute locally on your machine.
                  </p>
                </div>

                <SectionHeader
                  title="Preferences Backup"
                  subtitle="Export or restore your customized workspace settings as JSON."
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportPreferences}
                    className="inline-flex h-8 items-center gap-1.5 rounded border border-[#c8c8c8] bg-[#f4f4f4] px-3 text-xs font-medium hover:bg-[#e5e5e5] dark:border-[#484848] dark:bg-[#353535] dark:hover:bg-[#404040] cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export Preferences JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => importInputRef.current?.click()}
                    className="inline-flex h-8 items-center gap-1.5 rounded border border-[#c8c8c8] bg-[#f4f4f4] px-3 text-xs font-medium hover:bg-[#e5e5e5] dark:border-[#484848] dark:bg-[#353535] dark:hover:bg-[#404040] cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Import Preferences JSON
                  </button>
                  <button
                    type="button"
                    onClick={handleResetDefaults}
                    className="inline-flex h-8 items-center gap-1.5 rounded border border-rose-500/40 bg-rose-500/10 px-3 text-xs font-medium text-rose-600 hover:bg-rose-500/20 dark:text-rose-300 cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset Defaults
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#d4d4d4] bg-[#ececec] px-4 py-2.5 dark:border-[#3e3e3e] dark:bg-[#242424]">
          <div className="flex items-center gap-2">
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={handleImportPreferencesFile}
            />
            <button
              type="button"
              onClick={handleExportPreferences}
              className="inline-flex h-7 items-center gap-1 rounded border border-[#c8c8c8] bg-white px-2.5 text-[11px] font-medium hover:bg-[#e5e5e5] dark:border-[#484848] dark:bg-[#323232] dark:hover:bg-[#3d3d3d] cursor-pointer"
            >
              <Download className="h-3 w-3" />
              Export
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex h-7 items-center gap-1 rounded border border-[#c8c8c8] bg-white px-2.5 text-[11px] font-medium hover:bg-[#e5e5e5] dark:border-[#484848] dark:bg-[#323232] dark:hover:bg-[#3d3d3d] cursor-pointer"
            >
              <Upload className="h-3 w-3" />
              Import
            </button>
            <button
              type="button"
              onClick={handleResetDefaults}
              className="inline-flex h-7 items-center gap-1 rounded border border-[#c8c8c8] bg-white px-2.5 text-[11px] font-medium hover:bg-[#e5e5e5] dark:border-[#484848] dark:bg-[#323232] dark:hover:bg-[#3d3d3d] cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
            {statusMsg && (
              <span className="text-[11px] text-[var(--accent-color)]" data-testid="preferences-status">
                {statusMsg}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-7 items-center rounded bg-[var(--accent-color)] px-4 text-xs font-semibold text-white transition-all hover:brightness-110 active:scale-95 cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
