import type { PdfAnnotation, SystemFontOption } from '../types/pdf';
import { desktopBridge } from './desktopBridge';

const STANDARD_FALLBACK_FONTS: SystemFontOption[] = [
  {
    id: 'std-helvetica',
    family: 'Helvetica',
    fullName: 'Helvetica (Standard PDF)',
    style: 'Regular',
    source: 'standard',
  },
  {
    id: 'std-times',
    family: 'Times New Roman',
    fullName: 'Times New Roman (Standard Serif)',
    style: 'Regular',
    source: 'standard',
  },
  {
    id: 'std-courier',
    family: 'Courier New',
    fullName: 'Courier New (Standard Mono)',
    style: 'Regular',
    source: 'standard',
  },
];

// In-memory caches so repeated saves, previews, and PDF creation stay fast & 100% offline
const fontBytesCache = new Map<string, Uint8Array>();
const browserFontDataCache = new Map<string, any>();
const fontOptionByKey = new Map<string, SystemFontOption>();
let cachedDetectedList: SystemFontOption[] = [...STANDARD_FALLBACK_FONTS];

function normalizeKey(name: string): string {
  return name.trim().toLowerCase();
}

function registerCssFontFace(family: string, bytes: Uint8Array): void {
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') return;
  try {
    const exact = new Uint8Array(bytes);
    const face = new FontFace(family, exact.buffer);
    face
      .load()
      .then((loaded) => {
        (document.fonts as any)?.add?.(loaded);
      })
      .catch(() => {
        // Ignore font-face decode failures for unusual legacy TTFs
      });
  } catch {
    // Ignore FontFace runtime errors
  }
}

export function getCachedSystemFonts(): SystemFontOption[] {
  return cachedDetectedList;
}

export async function detectInstalledFonts(options?: {
  interactive?: boolean;
}): Promise<{
  fonts: SystemFontOption[];
  detectedCount: number;
  sourceLabel: 'desktop' | 'browser' | 'fallback';
  permissionDenied?: boolean;
}> {
  const discovered: SystemFontOption[] = [];
  const seenKeys = new Set<string>();
  let sourceLabel: 'desktop' | 'browser' | 'fallback' = 'fallback';
  let permissionDenied = false;

  // 1. Desktop Electron native OS font scan (C:\Windows\Fonts, user Fonts, etc.)
  if (desktopBridge.isDesktop) {
    try {
      const desktopFonts = await desktopBridge.listSystemFonts();
      if (desktopFonts.length > 0) {
        sourceLabel = 'desktop';
        for (const f of desktopFonts) {
          const key = normalizeKey(f.fullName || f.family);
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          discovered.push(f);
          fontOptionByKey.set(key, f);
          fontOptionByKey.set(normalizeKey(f.family), fontOptionByKey.get(normalizeKey(f.family)) || f);
        }
      }
    } catch {
      // Fallback gracefully
    }
  }

  // 2. Web Preview Chromium Local Font Access API (window.queryLocalFonts)
  if (
    sourceLabel === 'fallback' &&
    typeof window !== 'undefined' &&
    typeof (window as any).queryLocalFonts === 'function'
  ) {
    let canQuery = Boolean(options?.interactive);
    if (!canQuery && typeof navigator !== 'undefined' && navigator.permissions?.query) {
      try {
        const perm = await navigator.permissions.query({ name: 'local-fonts' as PermissionName });
        canQuery = perm.state === 'granted';
      } catch {
        canQuery = false;
      }
    }

    if (canQuery) {
      try {
        const localFonts: any[] = await (window as any).queryLocalFonts();
        if (Array.isArray(localFonts) && localFonts.length > 0) {
          sourceLabel = 'browser';
          for (const fd of localFonts) {
            const family = String(fd.family || fd.fullName || '').trim();
            const fullName = String(fd.fullName || family).trim();
            const style = String(fd.style || 'Regular').trim();
            const ps = fd.postscriptName ? String(fd.postscriptName) : undefined;
            if (!family) continue;

            const key = normalizeKey(fullName);
            browserFontDataCache.set(key, fd);
            if (!browserFontDataCache.has(normalizeKey(family))) {
              browserFontDataCache.set(normalizeKey(family), fd);
            }

            if (seenKeys.has(key)) continue;
            seenKeys.add(key);
            const opt: SystemFontOption = {
              id: `loc-${discovered.length}-${key.replace(/[^a-z0-9]+/g, '-')}`,
              family,
              fullName,
              style,
              source: 'browser',
              postscriptName: ps,
            };
            discovered.push(opt);
            fontOptionByKey.set(key, opt);
            if (!fontOptionByKey.has(normalizeKey(family))) {
              fontOptionByKey.set(normalizeKey(family), opt);
            }
          }
          discovered.sort((a, b) => a.fullName.localeCompare(b.fullName));
        }
      } catch (err: any) {
        if (err?.name === 'NotAllowedError' || err?.name === 'SecurityError') {
          permissionDenied = true;
        }
      }
    }
  }

  // 3. Preserve any manually uploaded .ttf/.otf fonts in this session
  for (const prev of cachedDetectedList) {
    if (prev.source === 'uploaded') {
      const key = normalizeKey(prev.fullName);
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        discovered.unshift(prev);
      }
    }
  }

  // 4. Always keep built-in PDF standard options available at top/bottom
  const merged = [...discovered];
  for (const std of STANDARD_FALLBACK_FONTS) {
    if (!seenKeys.has(normalizeKey(std.family)) && !seenKeys.has(normalizeKey(std.fullName))) {
      merged.push(std);
    }
  }

  cachedDetectedList = merged;
  return {
    fonts: merged,
    detectedCount: discovered.length,
    sourceLabel,
    permissionDenied,
  };
}

export async function registerUploadedFontFile(file: File): Promise<SystemFontOption> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const cleanName = file.name.replace(/\.(ttf|otf|woff2?)$/i, '').replace(/[_-]+/g, ' ').trim();
  const family = cleanName || 'Custom Font';
  const key = normalizeKey(family);
  fontBytesCache.set(key, bytes);
  registerCssFontFace(family, bytes);

  const option: SystemFontOption = {
    id: `up-${Date.now()}-${key.replace(/[^a-z0-9]+/g, '-')}`,
    family,
    fullName: `${family} (Loaded Font)`,
    style: 'Regular',
    source: 'uploaded',
  };
  fontOptionByKey.set(key, option);
  fontOptionByKey.set(normalizeKey(option.fullName), option);
  cachedDetectedList = [
    option,
    ...cachedDetectedList.filter((f) => normalizeKey(f.family) !== key),
  ];
  return option;
}

export async function getSystemFontBytes(fontName: string | undefined): Promise<Uint8Array | null> {
  if (!fontName) return null;
  const key = normalizeKey(fontName);
  if (!key) return null;

  const cached = fontBytesCache.get(key);
  if (cached) return cached;

  // Check Desktop path
  const opt = fontOptionByKey.get(key);
  if (opt?.source === 'desktop' && opt.filePath) {
    const bytes = await desktopBridge.readSystemFont(opt.filePath);
    if (bytes && bytes.byteLength > 0) {
      fontBytesCache.set(key, bytes);
      fontBytesCache.set(normalizeKey(opt.family), bytes);
      return bytes;
    }
  }

  // Check Browser Local Font Access FontData.blob()
  const fd = browserFontDataCache.get(key);
  if (fd && typeof fd.blob === 'function') {
    try {
      const blob = await fd.blob();
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (bytes.byteLength > 0) {
        fontBytesCache.set(key, bytes);
        if (fd.family) fontBytesCache.set(normalizeKey(String(fd.family)), bytes);
        return bytes;
      }
    } catch {
      // Ignore permission or blob read failure
    }
  }

  return null;
}

export async function collectFontBytesForAnnotations(
  annotations: PdfAnnotation[]
): Promise<Record<string, Uint8Array>> {
  const families = new Set<string>();
  for (const ann of annotations) {
    if (ann.fontFamily && (ann.type === 'text' || ann.type === 'stamp' || ann.type === 'note')) {
      families.add(ann.fontFamily);
    }
  }
  const map: Record<string, Uint8Array> = {};
  for (const fam of families) {
    const bytes = await getSystemFontBytes(fam);
    if (bytes) {
      map[fam] = bytes;
    }
  }
  return map;
}
