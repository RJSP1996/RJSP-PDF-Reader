import {
  DEFAULT_SETTINGS,
  type ReaderSettings,
  type RecentFileEntry,
  type SystemFontOption,
} from '../types/pdf';
import { mergeReaderSettings } from '../utils/settingsUtils';

export interface DesktopWindowState {
  isMaximized: boolean;
  isFullScreen: boolean;
}

export interface DesktopBridgeApi {
  isDesktop: boolean;
  appVersion: string;
  platform: string;
  minimizeWindow: () => void;
  toggleMaximizeWindow: () => void;
  closeWindow: () => void;
  setFullScreen: (fullScreen: boolean) => void;
  onWindowStateChange: (cb: (state: DesktopWindowState) => void) => () => void;
  onOpenExternalFile: (cb: (payload: { fileName: string; filePath: string; bytes: Uint8Array | number[] }) => void) => () => void;
  openPdfDialog: () => Promise<Array<{ fileName: string; filePath: string; bytes: Uint8Array }> | null>;
  savePdfDialog: (
    defaultFileName: string,
    bytes: Uint8Array,
    existingPath?: string
  ) => Promise<{ saved: boolean; filePath?: string; fileName?: string }>;
  printCurrentView: () => Promise<void>;
  registerFileAssociation: (associate: boolean) => Promise<boolean>;
  registerContextMenu: (enabled: boolean) => Promise<boolean>;
  loadSessionTabs: () => Promise<RestoredSessionPayload | null>;
  saveSessionTabs: (tabs: Array<{ filePath?: string; currentPage: number }>, activeFilePath?: string | null) => Promise<void>;
  listSystemFonts: () => Promise<SystemFontOption[]>;
  readSystemFont: (filePath: string) => Promise<Uint8Array | null>;
}

export interface RestoredSessionPayload {
  tabs: Array<{
    filePath: string;
    fileName: string;
    currentPage: number;
    bytes: Uint8Array | number[];
  }>;
  activeFilePath: string | null;
}

declare global {
  interface Window {
    rjspDesktop?: {
      isDesktop: boolean;
      appVersion?: string;
      platform?: string;
      minimizeWindow: () => void;
      toggleMaximizeWindow: () => void;
      closeWindow: () => void;
      setFullScreen: (flag: boolean) => void;
      onWindowStateChange: (cb: (s: DesktopWindowState) => void) => () => void;
      onOpenFile: (cb: (payload: { fileName: string; filePath: string; bytes: Uint8Array | number[] }) => void) => () => void;
      openPdfDialog: () => Promise<Array<{ fileName: string; filePath: string; bytes: Uint8Array | number[] }> | null>;
      savePdfFile: (payload: {
        fileName: string;
        filePath?: string;
        bytes: Uint8Array | number[];
      }) => Promise<{ saved: boolean; filePath?: string; fileName?: string }>;
      printWindow: () => Promise<void>;
      loadSettings: () => Promise<Partial<ReaderSettings> | null>;
      saveSettings: (settings: ReaderSettings) => Promise<void>;
      setFileAssociation: (enabled: boolean) => Promise<boolean>;
      setContextMenu?: (enabled: boolean) => Promise<boolean>;
      loadSessionTabs?: () => Promise<RestoredSessionPayload | null>;
      saveSessionTabs?: (session: {
        tabs: Array<{ filePath: string; currentPage: number }>;
        activeFilePath: string | null;
      }) => Promise<void>;
      listSystemFonts?: () => Promise<SystemFontOption[]>;
      readSystemFont?: (filePath: string) => Promise<Uint8Array | number[] | null>;
    };
  }
}

const SETTINGS_KEY = 'rjsp_pdf_reader_settings_v1';
const RECENTS_KEY = 'rjsp_pdf_reader_recents_v1';
const LAST_PAGES_KEY = 'rjsp_pdf_reader_last_pages_v1';

export function isDesktopRuntime(): boolean {
  return Boolean(typeof window !== 'undefined' && window.rjspDesktop?.isDesktop);
}

export function triggerBrowserDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function loadPersistedSettings(): Promise<ReaderSettings> {
  try {
    if (isDesktopRuntime() && window.rjspDesktop?.loadSettings) {
      const native = await window.rjspDesktop.loadSettings();
      if (native) return mergeReaderSettings(DEFAULT_SETTINGS, native);
    }
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return mergeReaderSettings(DEFAULT_SETTINGS, JSON.parse(raw));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function savePersistedSettings(settings: ReaderSettings): Promise<void> {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    if (isDesktopRuntime() && window.rjspDesktop?.saveSettings) {
      await window.rjspDesktop.saveSettings(settings);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function loadRecentFiles(): RecentFileEntry[] {
  try {
    const raw = localStorage.getItem(RECENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function recordRecentFile(entry: RecentFileEntry, maxItems = 12): RecentFileEntry[] {
  const entryKey = entry.cacheKey || `${entry.filePath ? `path:${entry.filePath.trim()}` : `name:${entry.fileName.trim().toLowerCase()}`}`;
  const existing = loadRecentFiles().filter((item) => {
    const itemKey = item.cacheKey || `${item.filePath ? `path:${item.filePath.trim()}` : `name:${item.fileName.trim().toLowerCase()}`}`;
    return itemKey !== entryKey;
  });
  const limit = Math.min(30, Math.max(3, Math.round(maxItems)));
  // Keep localStorage lightweight — thumbnails and PDF bytes live in IndexedDB
  const slimEntry: RecentFileEntry = {
    id: entry.id,
    cacheKey: entryKey,
    fileName: entry.fileName,
    filePath: entry.filePath,
    pageCount: entry.pageCount,
    lastPage: entry.lastPage,
    fileSize: entry.fileSize,
    lastOpenedAt: entry.lastOpenedAt,
  };
  const updated = [slimEntry, ...existing].slice(0, limit);
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage error
  }
  return updated;
}

export function removeRecentFileEntry(cacheKey: string): RecentFileEntry[] {
  const updated = loadRecentFiles().filter((item) => {
    const itemKey = item.cacheKey || `${item.filePath ? `path:${item.filePath.trim()}` : `name:${item.fileName.trim().toLowerCase()}`}`;
    return itemKey !== cacheKey;
  });
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(updated));
  } catch {
    // Ignore
  }
  return updated;
}

export function clearRecentFileEntries(): void {
  try {
    localStorage.removeItem(RECENTS_KEY);
  } catch {
    // Ignore
  }
}

export function saveLastPageForDoc(docKey: string, page: number): void {
  try {
    const raw = localStorage.getItem(LAST_PAGES_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[docKey] = page;
    localStorage.setItem(LAST_PAGES_KEY, JSON.stringify(map));
  } catch {
    // Ignore
  }
}

export function getLastPageForDoc(docKey: string): number | null {
  try {
    const raw = localStorage.getItem(LAST_PAGES_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw);
    return typeof map[docKey] === 'number' ? map[docKey] : null;
  } catch {
    return null;
  }
}

export const desktopBridge: DesktopBridgeApi = {
  get isDesktop() {
    return isDesktopRuntime();
  },
  get appVersion() {
    return (typeof window !== 'undefined' && window.rjspDesktop?.appVersion) || '2.1.0';
  },
  get platform() {
    return (typeof window !== 'undefined' && window.rjspDesktop?.platform) || 'web-preview';
  },
  minimizeWindow() {
    window.rjspDesktop?.minimizeWindow();
  },
  toggleMaximizeWindow() {
    window.rjspDesktop?.toggleMaximizeWindow();
  },
  closeWindow() {
    window.rjspDesktop?.closeWindow();
  },
  setFullScreen(fullScreen: boolean) {
    if (isDesktopRuntime()) {
      window.rjspDesktop?.setFullScreen(fullScreen);
    } else if (typeof document !== 'undefined') {
      if (fullScreen && !document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else if (!fullScreen && document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
    }
  },
  onWindowStateChange(cb) {
    if (isDesktopRuntime() && window.rjspDesktop?.onWindowStateChange) {
      return window.rjspDesktop.onWindowStateChange(cb);
    }
    return () => {};
  },
  onOpenExternalFile(cb) {
    if (isDesktopRuntime() && window.rjspDesktop?.onOpenFile) {
      return window.rjspDesktop.onOpenFile(cb);
    }
    return () => {};
  },
  async openPdfDialog() {
    if (isDesktopRuntime() && window.rjspDesktop?.openPdfDialog) {
      const res = await window.rjspDesktop.openPdfDialog();
      if (!res) return null;
      return res.map((item) => ({
        fileName: item.fileName,
        filePath: item.filePath,
        bytes: item.bytes instanceof Uint8Array ? item.bytes : new Uint8Array(item.bytes),
      }));
    }
    return null;
  },
  async savePdfDialog(defaultFileName, bytes, existingPath) {
    if (isDesktopRuntime() && window.rjspDesktop?.savePdfFile) {
      return window.rjspDesktop.savePdfFile({
        fileName: defaultFileName,
        filePath: existingPath,
        bytes,
      });
    }
    const exactCopy = new Uint8Array(bytes);
    const blob = new Blob([exactCopy], { type: 'application/pdf' });
    triggerBrowserDownload(blob, defaultFileName);
    return { saved: true, fileName: defaultFileName };
  },
  async printCurrentView() {
    if (isDesktopRuntime() && window.rjspDesktop?.printWindow) {
      await window.rjspDesktop.printWindow();
      return;
    }
    window.print();
  },
  async registerFileAssociation(associate: boolean) {
    if (isDesktopRuntime() && window.rjspDesktop?.setFileAssociation) {
      return window.rjspDesktop.setFileAssociation(associate);
    }
    return true;
  },
  async registerContextMenu(enabled: boolean) {
    if (isDesktopRuntime() && window.rjspDesktop?.setContextMenu) {
      return window.rjspDesktop.setContextMenu(enabled);
    }
    return true;
  },
  async loadSessionTabs() {
    if (isDesktopRuntime() && window.rjspDesktop?.loadSessionTabs) {
      return window.rjspDesktop.loadSessionTabs();
    }
    return null;
  },
  async saveSessionTabs(tabs, activeFilePath = null) {
    if (isDesktopRuntime() && window.rjspDesktop?.saveSessionTabs) {
      const nativeTabs = tabs
        .filter((t): t is { filePath: string; currentPage: number } => Boolean(t.filePath))
        .map((t) => ({ filePath: t.filePath, currentPage: t.currentPage }));
      await window.rjspDesktop.saveSessionTabs({ tabs: nativeTabs, activeFilePath });
    }
  },
  async listSystemFonts() {
    if (isDesktopRuntime() && window.rjspDesktop?.listSystemFonts) {
      return window.rjspDesktop.listSystemFonts();
    }
    return [];
  },
  async readSystemFont(filePath: string) {
    if (isDesktopRuntime() && window.rjspDesktop?.readSystemFont) {
      const res = await window.rjspDesktop.readSystemFont(filePath);
      if (!res) return null;
      return res instanceof Uint8Array ? res : new Uint8Array(res);
    }
    return null;
  },
};
