import {
  DEFAULT_SETTINGS,
  type AccentColorId,
  type PageFilterMode,
  type PageGapMode,
  type ReaderSettings,
  type ThemeMode,
  type UiDensityMode,
  type ViewMode,
  type ZoomPreset,
} from '../types/pdf';

const THEMES = new Set<ThemeMode>(['dark', 'light', 'system']);
const ACCENTS = new Set<AccentColorId>(['coral', 'cobalt', 'emerald', 'amber', 'slate']);
const DENSITIES = new Set<UiDensityMode>(['compact', 'comfortable']);
const FONT_SCALES = new Set<number>([90, 100, 110]);
const TOOLS = new Set<'select' | 'hand'>(['select', 'hand']);
const ZOOMS = new Set<ZoomPreset>(['custom', 'fit-page', 'fit-width', 'actual']);
const LAYOUTS = new Set<ViewMode>(['continuous', 'single', 'two-page', 'two-page-cover']);
const GAPS = new Set<PageGapMode>(['compact', 'standard', 'relaxed']);
const FILTERS = new Set<PageFilterMode>(['none', 'invert', 'sepia']);
const THUMB_QUALS = new Set<'standard' | 'high'>(['standard', 'high']);
const AUTO_SPEEDS = new Set<number>([0.5, 1, 2, 3]);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.min(max, Math.max(min, val));
}

function asBool(val: unknown, fallback: boolean): boolean {
  return typeof val === 'boolean' ? val : fallback;
}

function asString(val: unknown, fallback: string, maxLen = 160): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

export function mergeReaderSettings(
  base: ReaderSettings,
  patch: Partial<Record<keyof ReaderSettings, unknown>>
): ReaderSettings {
  const pickEnum = <T extends string>(val: unknown, allowed: Set<T>, fallback: T): T =>
    typeof val === 'string' && allowed.has(val as T) ? (val as T) : fallback;

  const rawFontScale = Number(patch.uiFontScale);
  const rawAutoSpeed = Number(patch.autoScrollDefaultSpeed);

  return {
    theme: pickEnum(patch.theme, THEMES, base.theme),
    accent: pickEnum(patch.accent, ACCENTS, base.accent),
    uiDensity: pickEnum(patch.uiDensity, DENSITIES, base.uiDensity),
    uiFontScale: (FONT_SCALES.has(rawFontScale) ? rawFontScale : base.uiFontScale) as 90 | 100 | 110,
    highContrastUi: asBool(patch.highContrastUi, base.highContrastUi),

    defaultTool: pickEnum(patch.defaultTool, TOOLS, base.defaultTool),
    showFloatingHud: asBool(patch.showFloatingHud, base.showFloatingHud),
    showLeftToolRail: asBool(patch.showLeftToolRail, base.showLeftToolRail),
    showRightNavRail: asBool(patch.showRightNavRail, base.showRightNavRail),
    rememberLastPage: asBool(patch.rememberLastPage, base.rememberLastPage),
    restoreSession: asBool(patch.restoreSession, base.restoreSession),
    confirmOnCloseDirty: asBool(patch.confirmOnCloseDirty, base.confirmOnCloseDirty),
    maxRecentFiles: Math.round(clampNum(patch.maxRecentFiles, 3, 30, base.maxRecentFiles)),
    recentCacheQuotaMb: Math.round(clampNum(patch.recentCacheQuotaMb, 25, 500, base.recentCacheQuotaMb)),
    autoScrollDefaultSpeed: (AUTO_SPEEDS.has(rawAutoSpeed)
      ? rawAutoSpeed
      : base.autoScrollDefaultSpeed) as 0.5 | 1 | 2 | 3,

    defaultZoom: pickEnum(patch.defaultZoom, ZOOMS, base.defaultZoom),
    defaultZoomScale: clampNum(patch.defaultZoomScale, 0.25, 4.0, base.defaultZoomScale),
    defaultLayout: pickEnum(patch.defaultLayout, LAYOUTS, base.defaultLayout),
    pageGap: pickEnum(patch.pageGap, GAPS, base.pageGap),
    showPageShadows: asBool(patch.showPageShadows, base.showPageShadows),
    showPageGrid: asBool(patch.showPageGrid, base.showPageGrid),
    smoothScrolling: asBool(patch.smoothScrolling, base.smoothScrolling),
    hardwareAcceleration: asBool(patch.hardwareAcceleration, base.hardwareAcceleration),
    thumbnailQuality: pickEnum(patch.thumbnailQuality, THUMB_QUALS, base.thumbnailQuality),

    pageFilter: pickEnum(patch.pageFilter, FILTERS, base.pageFilter),
    readingRulerHeight: Math.round(clampNum(patch.readingRulerHeight, 24, 140, base.readingRulerHeight)),
    readingRulerOpacity:
      Math.round(clampNum(patch.readingRulerOpacity, 0.1, 0.8, base.readingRulerOpacity) * 100) / 100,
    readAloudRate:
      Math.round(clampNum(patch.readAloudRate, 0.5, 2.0, base.readAloudRate) * 100) / 100,

    defaultAuthorName: asString(patch.defaultAuthorName, base.defaultAuthorName, 80),
    defaultHighlightColor:
      typeof patch.defaultHighlightColor === 'string' && HEX_COLOR_RE.test(patch.defaultHighlightColor)
        ? patch.defaultHighlightColor
        : base.defaultHighlightColor,
    defaultAnnotationOpacity:
      Math.round(
        clampNum(patch.defaultAnnotationOpacity, 0.2, 1.0, base.defaultAnnotationOpacity) * 100
      ) / 100,
    defaultAnnotationFontFamily: asString(
      patch.defaultAnnotationFontFamily,
      base.defaultAnnotationFontFamily,
      100
    ),
    defaultAnnotationFontSize: Math.round(
      clampNum(patch.defaultAnnotationFontSize, 8, 48, base.defaultAnnotationFontSize)
    ),
    defaultStrokeWidth:
      Math.round(clampNum(patch.defaultStrokeWidth, 1, 8, base.defaultStrokeWidth) * 10) / 10,
    autoOpenAnnotationBar: asBool(patch.autoOpenAnnotationBar, base.autoOpenAnnotationBar),

    defaultSaveLocation: asString(patch.defaultSaveLocation, base.defaultSaveLocation, 240),
    warnExternalLinks: asBool(patch.warnExternalLinks, base.warnExternalLinks),
    associatePdfFiles: asBool(patch.associatePdfFiles, base.associatePdfFiles),
    explorerContextMenu: asBool(patch.explorerContextMenu, base.explorerContextMenu),
  };
}

export function serializeSettingsBackup(settings: ReaderSettings, appVersion: string): string {
  return JSON.stringify(
    {
      schema: 'rjsp-pdf-preferences-v1',
      appVersion,
      exportedAt: new Date().toISOString(),
      settings,
    },
    null,
    2
  );
}

export function parseImportedSettingsJson(
  rawJson: string
): { ok: true; settings: ReaderSettings } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: 'Preferences file must be a valid JSON object.' };
    }
    const candidate =
      parsed.schema === 'rjsp-pdf-preferences-v1' && parsed.settings && typeof parsed.settings === 'object'
        ? (parsed.settings as Partial<Record<keyof ReaderSettings, unknown>>)
        : (parsed as Partial<Record<keyof ReaderSettings, unknown>>);

    if (!('theme' in candidate) && !('defaultZoom' in candidate) && !('defaultLayout' in candidate) && !('accent' in candidate)) {
      return {
        ok: false,
        error: 'Unrecognized preferences JSON format. Export a backup from Preferences first.',
      };
    }

    return {
      ok: true,
      settings: mergeReaderSettings(DEFAULT_SETTINGS, candidate),
    };
  } catch {
    return { ok: false, error: 'Could not parse JSON file. Ensure the file is valid JSON.' };
  }
}

export function getPageGapClass(gap: PageGapMode): string {
  if (gap === 'compact') return 'gap-3';
  if (gap === 'relaxed') return 'gap-8';
  return 'gap-5';
}
