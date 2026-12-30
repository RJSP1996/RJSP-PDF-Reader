import { DEFAULT_SETTINGS, type ReaderSettings, type RecentFileEntry } from '../types/pdf';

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
  onOpenExternalFile: (cb: (payload: { fileName: string; filePath: string; bytes: number[] }) => void) => () => void;
  openPdfDialog: () => Promise<Array<{ fileName: string; filePath: string; bytes: Uint8Array }> | null>;
  savePdfDialog: (
    defaultFileName: string,
    bytes: Uint8Array,
    existingPath?: string
  ) => Promise<{ saved: boolean; filePath?: string; fileName?: string }>;
  printCurrentView: () => Promise<void>;
  registerFileAssociation: (associate: boolean) => Promise<boolean>;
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
      onOpenFile: (cb: (payload: { fileName: string; filePath: string; bytes: number[] }) => void) => () => void;
      openPdfDialog: () => Promise<Array<{ fileName: string; filePath: string; bytes: number[] }> | null>;
      savePdfFile: (payload: {
        fileName: string;
        filePath?: string;
        bytes: number[];
      }) => Promise<{ saved: boolean; filePath?: string; fileName?: string }>;
      printWindow: () => Promise<void>;
      loadSettings: () => Promise<Partial<ReaderSettings> | null>;
      saveSettings: (settings: ReaderSettings) => Promise<void>;
      setFileAssociation: (enabled: boolean) => Promise<boolean>;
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
      if (native) return { ...DEFAULT_SETTINGS, ...native };
    }
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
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

export function recordRecentFile(entry: RecentFileEntry): RecentFileEntry[] {
  const existing = loadRecentFiles().filter(
    (item) => item.fileName !== entry.fileName || item.filePath !== entry.filePath
  );
  const updated = [entry, ...existing].slice(0, 12);
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage error
  }
  return updated;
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
    return (typeof window !== 'undefined' && window.rjspDesktop?.appVersion) || '1.0.0';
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
        bytes: new Uint8Array(item.bytes),
      }));
    }
    return null;
  },
  async savePdfDialog(defaultFileName, bytes, existingPath) {
    if (isDesktopRuntime() && window.rjspDesktop?.savePdfFile) {
      return window.rjspDesktop.savePdfFile({
        fileName: defaultFileName,
        filePath: existingPath,
        bytes: Array.from(bytes),
      });
    }
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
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
};
