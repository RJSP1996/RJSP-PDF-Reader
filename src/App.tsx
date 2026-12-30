import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  AlertCircle,
  BookMarked,
  Bookmark,
  Camera,
  ChevronLeft,
  ChevronRight,
  ChevronsDown,
  Copy,
  Crop,
  EyeOff,
  FileSignature,
  FileText,
  FolderTree,
  FormInput,
  GitCompareArrows,
  Grid,
  Hand,
  Highlighter,
  ImageDown,
  Info,
  Layers,
  LayoutGrid,
  Lock,
  Maximize,
  MessageSquare,
  MessageSquarePlus,
  MousePointer2,
  Paperclip,
  Pause,
  Play,
  Plus,
  Printer,
  RotateCw,
  Search,
  StickyNote,
  Strikethrough,
  Type,
  Underline,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  DEFAULT_SETTINGS,
  type AccentColorId,
  type AnnotationTool,
  type OpenDocumentTab,
  type PageFilterMode,
  type PdfAnnotation,
  type PdfRect,
  type ReaderSettings,
  type RecentFileEntry,
  type SearchMatch,
  type SidebarTab,
  type SystemFontOption,
  type ViewMode,
  type ZoomPreset,
} from './types/pdf';
import {
  buildPageRows,
  clampZoom,
  computeBoundingRect,
  computeFitScale,
  computeVisiblePageWindow,
  exportAnnotationsToMarkdown,
  formatDocumentTextExport,
  formatPagePaperSize,
  mergeLineRects,
  searchPagesText,
  stepZoom,
} from './engine/pdfUtils';
import {
  createEmptyHistory,
  pushHistorySnapshot,
  redoHistory,
  undoHistory,
  type AnnotationHistoryState,
} from './engine/annotationHistory';
import {
  PdfPasswordRequiredError,
  exportPageAsImage,
  extractRemainingSearchText,
  loadPdfDocument,
  renderPageThumbnailDataUrl,
} from './engine/pdfDocumentService';
import { extractEmbeddedRjspState, savePdfWithEdits } from './engine/pdfEditorService';
import {
  clearRecentFileEntries,
  desktopBridge,
  getLastPageForDoc,
  loadPersistedSettings,
  loadRecentFiles,
  recordRecentFile,
  removeRecentFileEntry,
  saveLastPageForDoc,
  savePersistedSettings,
  triggerBrowserDownload,
  type DesktopWindowState,
} from './services/desktopBridge';
import {
  MB,
  clearRecentFilesCache,
  getCachedRecentPdfBytes,
  getRecentCacheStats,
  listCachedRecentMeta,
  makeRecentDocKey,
  putCachedRecentPdf,
  removeCachedRecentFile,
  updateCachedRecentLastPage,
  type RecentCacheStats,
} from './services/recentFilesCache';
import {
  collectFontBytesForAnnotations,
  detectInstalledFonts,
  getCachedSystemFonts,
  registerUploadedFontFile,
} from './services/systemFontService';
import { TitleBar, type MenuGroup } from './components/TitleBar';
import { MainToolbar } from './components/MainToolbar';
import { LeftSidebar } from './components/LeftSidebar';
import { PdfPageView } from './components/PdfPageView';
import { RightInspector } from './components/RightInspector';
import { WelcomeView } from './components/WelcomeView';
import { SignatureModal } from './components/SignatureModal';
import { PresentationView } from './components/PresentationView';
import { ReadAloudBar } from './components/ReadAloudBar';
import {
  CommandPaletteModal,
  type CommandPaletteAction,
} from './components/CommandPaletteModal';
import { ComparePdfModal } from './components/ComparePdfModal';
import {
  ConfirmCloseModal,
  PageToolsModal,
  PasswordModal,
} from './components/Modals';
import { PreferencesModal } from './components/PreferencesModal';
import { AllToolsDrawer } from './components/AllToolsDrawer';
import { PrintPreviewModal } from './components/PrintPreviewModal';
import { getPageGapClass, mergeReaderSettings } from './utils/settingsUtils';

import {
  BUILD_KIT_MANIFEST,
  fetchVerifiedBuildKit,
  formatArchiveSize,
} from './utils/downloadVerifier';

const ACCENT_PALETTES: Record<AccentColorId, { main: string; hover: string; soft: string }> = {
  coral: { main: '#e14d3b', hover: '#c93e2d', soft: 'rgba(225, 77, 59, 0.16)' },
  cobalt: { main: '#3b82f6', hover: '#2563eb', soft: 'rgba(59, 130, 246, 0.18)' },
  emerald: { main: '#10b981', hover: '#059669', soft: 'rgba(16, 185, 129, 0.16)' },
  amber: { main: '#f59e0b', hover: '#d97706', soft: 'rgba(245, 158, 11, 0.16)' },
  slate: { main: '#64748b', hover: '#475569', soft: 'rgba(100, 116, 139, 0.2)' },
};

export default function App() {
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_SETTINGS);
  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>(() => loadRecentFiles());
  const [recentCacheStats, setRecentCacheStats] = useState<RecentCacheStats | null>(null);
  const [tabs, setTabs] = useState<OpenDocumentTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);

  // Store PDFDocumentProxy + extracted search text per tab ID in refs to keep React state lean & serializable
  const proxyMapRef = useRef<Map<string, PDFDocumentProxy>>(new Map());
  const searchTextMapRef = useRef<Map<string, Array<{ pageNumber: number; text: string }>>>(
    new Map()
  );
  const historyMapRef = useRef<Map<string, AnnotationHistoryState>>(new Map());
  const [, setHistoryTick] = useState(0);
  const bumpHistory = useCallback(() => setHistoryTick((n) => n + 1), []);
  const sessionRestoredRef = useRef(false);

  // Workspace UI panels
  const [showLeftSidebar, setShowLeftSidebar] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('thumbnails');
  const [showRightPanel, setShowRightPanel] = useState(false);
  const [rightPanelTab, setRightPanelTab] = useState<'inspector' | 'comments'>('inspector');
  const [showAnnotationBar, setShowAnnotationBar] = useState(false);
  const [showSearchBar, setShowSearchBar] = useState(false);
  const [showReadAloud, setShowReadAloud] = useState(false);
  const [showAutoScroll, setShowAutoScroll] = useState(false);
  const [autoScrollPlaying, setAutoScrollPlaying] = useState(true);
  const [autoScrollSpeed, setAutoScrollSpeed] = useState<0.5 | 1 | 2 | 3>(1);
  const [showReadingRuler, setShowReadingRuler] = useState(false);
  const [rulerOverlay, setRulerOverlay] = useState<{
    top: number;
    left: number;
    width: number;
    height: number;
    y: number;
  } | null>(null);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [isPresenting, setIsPresenting] = useState(false);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [windowState, setWindowState] = useState<DesktopWindowState>({
    isMaximized: false,
    isFullScreen: false,
  });

  // Annotation tool & Computer Font state
  const [activeTool, setActiveTool] = useState<AnnotationTool>('select');
  const [annotationColor, setAnnotationColor] = useState('#facc15');
  const [annotationOpacity, setAnnotationOpacity] = useState(0.85);
  const [annotationStroke, setAnnotationStroke] = useState(2.5);
  const [annotationFontFamily, setAnnotationFontFamily] = useState<string>('Helvetica');
  const [annotationFontSize, setAnnotationFontSize] = useState<number>(12);
  const [annotationFontBold, setAnnotationFontBold] = useState<boolean>(false);
  const [annotationFontItalic, setAnnotationFontItalic] = useState<boolean>(false);
  const [annotationTextAlign, setAnnotationTextAlign] = useState<'left' | 'center' | 'right'>('left');
  const [annotationBgColor, setAnnotationBgColor] = useState<string>('');
  const [systemFonts, setSystemFonts] = useState<SystemFontOption[]>(() => getCachedSystemFonts());
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [searchMatches, setSearchMatches] = useState<SearchMatch[]>([]);
  const [searchMatchIdx, setSearchMatchIdx] = useState(0);

  // Modals & transient states
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showSignatureModal, setShowSignatureModal] = useState(false);
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [showAllToolsDrawer, setShowAllToolsDrawer] = useState(false);
  const [showPrintPreview, setShowPrintPreview] = useState(false);
  const [capturedSnapshot, setCapturedSnapshot] = useState<{
    pageNumber: number;
    blob: Blob;
    url: string;
    widthPx: number;
    heightPx: number;
  } | null>(null);
  const [pageToolsInitialTab, setPageToolsInitialTab] = useState<
    | 'organize'
    | 'crop'
    | 'forms'
    | 'export'
    | 'merge'
    | 'split'
    | 'create'
    | 'watermark'
    | 'privacy'
    | 'metadata'
    | 'security'
    | null
  >(null);
  const [passwordPrompt, setPasswordPrompt] = useState<{
    fileName: string;
    filePath?: string;
    bytes: Uint8Array;
    incorrect: boolean;
  } | null>(null);
  const [confirmCloseTabId, setConfirmCloseTabId] = useState<string | null>(null);
  const [pendingExternalUrl, setPendingExternalUrl] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [selectionFloatingText, setSelectionFloatingText] = useState<string>('');
  const [selectionSnap, setSelectionSnap] = useState<{
    pageNumber: number;
    rects: PdfRect[];
  } | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [spacePanning, setSpacePanning] = useState(false);
  const panRef = useRef<{
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);
  const [buildKitProgress, setBuildKitProgress] = useState<string | null>(null);
  const buildKitSizeLabel = formatArchiveSize(BUILD_KIT_MANIFEST.byteLength);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [viewportSize, setViewportSize] = useState({ width: 960, height: 720 });
  const viewportSizeRef = useRef(viewportSize);
  viewportSizeRef.current = viewportSize;
  const autostartTriggeredRef = useRef(false);

  const activeDoc = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? null,
    [tabs, activeTabId]
  );

  const showNotice = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 3200);
    return () => clearTimeout(t);
  }, [toastMsg]);

  // Load settings, detect installed OS fonts silently, & subscribe to desktop window events
  useEffect(() => {
    loadPersistedSettings().then((loaded) => {
      setSettings(loaded);
      setActiveTool(loaded.defaultTool);
      setAutoScrollSpeed(loaded.autoScrollDefaultSpeed);
      setAnnotationColor(loaded.defaultHighlightColor);
      setAnnotationOpacity(loaded.defaultAnnotationOpacity);
      setAnnotationStroke(loaded.defaultStrokeWidth);
      setAnnotationFontFamily(loaded.defaultAnnotationFontFamily);
      setAnnotationFontSize(loaded.defaultAnnotationFontSize);
    });
    detectInstalledFonts({ interactive: false }).then((res) => {
      if (res.fonts.length > 0) setSystemFonts(res.fonts);
    });
    const unsubWin = desktopBridge.onWindowStateChange((state) => {
      setWindowState(state);
      setIsFullScreen(state.isFullScreen);
    });
    return () => {
      unsubWin();
    };
  }, []);

  const handleDetectSystemFonts = useCallback(async () => {
    const res = await detectInstalledFonts({ interactive: true });
    setSystemFonts(res.fonts);
    if (res.permissionDenied) {
      showNotice('Local font access blocked in iframe — load any .ttf/.otf font file instead.');
    } else if (res.detectedCount > 0) {
      showNotice(`Detected ${res.detectedCount} installed computer fonts`);
    } else {
      showNotice(`Loaded ${res.fonts.length} standard fonts (load .ttf/.otf for custom fonts)`);
    }
  }, [showNotice]);

  const handleUploadFontFile = useCallback(
    async (file: File) => {
      try {
        const option = await registerUploadedFontFile(file);
        setSystemFonts(getCachedSystemFonts());
        setAnnotationFontFamily(option.family);
        showNotice(`Loaded font "${option.family}" for editing & creation`);
      } catch (err: any) {
        showNotice(err?.message || 'Could not load font file.');
      }
    },
    [showNotice]
  );

  // Resolve Dark/Light theme + CSS accent variables
  const [systemPrefersDark, setSystemPrefersDark] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true
      : true
  );

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return;
    const listener = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mq.addEventListener('change', listener);
    return () => mq.removeEventListener('change', listener);
  }, []);

  const resolvedDark =
    settings.theme === 'dark' || (settings.theme === 'system' && systemPrefersDark);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', resolvedDark);
    const palette = ACCENT_PALETTES[settings.accent] ?? ACCENT_PALETTES.coral;
    root.style.setProperty('--accent-color', palette.main);
    root.style.setProperty('--accent-hover', palette.hover);
    root.style.setProperty('--accent-soft', palette.soft);
  }, [resolvedDark, settings.accent]);

  // Observe viewport size for automatic resolution & DPI adaptation
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) {
        setViewportSize({ width: rect.width, height: rect.height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeTabId, showLeftSidebar, showRightPanel, showAnnotationBar, showSearchBar]);

  // Recalculate zoom whenever Fit Page / Fit Width is active and viewport resizes
  useEffect(() => {
    if (!activeDoc) return;
    if (activeDoc.zoomPreset === 'fit-page' || activeDoc.zoomPreset === 'fit-width') {
      const dim = activeDoc.pageDimensions[activeDoc.currentPage - 1] ?? {
        width: 612,
        height: 792,
      };
      const rot = activeDoc.pageRotations[activeDoc.currentPage] ?? 0;
      const w = rot % 180 !== 0 ? dim.height : dim.width;
      const h = rot % 180 !== 0 ? dim.width : dim.height;
      const nextZoom = computeFitScale(
        activeDoc.zoomPreset,
        viewportSize.width,
        viewportSize.height,
        w,
        h,
        activeDoc.viewMode,
        activeDoc.zoom
      );
      if (Math.abs(nextZoom - activeDoc.zoom) > 0.005) {
        setTabs((prev) =>
          prev.map((t) => (t.id === activeDoc.id ? { ...t, zoom: nextZoom } : t))
        );
      }
    }
  }, [
    activeDoc?.id,
    activeDoc?.zoomPreset,
    activeDoc?.viewMode,
    activeDoc?.currentPage,
    viewportSize.width,
    viewportSize.height,
  ]);

  // Open a PDF buffer into a tab
  const openPdfFromBytes = useCallback(
    async (
      bytes: Uint8Array,
      fileName: string,
      options?: { filePath?: string; password?: string; replaceTabId?: string }
    ) => {
      const id = options?.replaceTabId || `doc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      try {
        const loaded = await loadPdfDocument(bytes, { password: options?.password });
        // Clean previous proxy if replacing
        if (options?.replaceTabId) {
          proxyMapRef.current.get(options.replaceTabId)?.cleanup?.();
        }
        proxyMapRef.current.set(id, loaded.proxy);
        searchTextMapRef.current.set(id, loaded.pagesText);

        // Background extraction for large docs > 300 pages
        if (loaded.pageCount > loaded.pagesText.length) {
          extractRemainingSearchText(loaded.proxy, loaded.pagesText).then((full) => {
            searchTextMapRef.current.set(id, full);
          });
        }

        const embedded = extractEmbeddedRjspState(loaded.metadata.subject || '');
        const rememberedPage = settings.rememberLastPage
          ? getLastPageForDoc(options?.filePath || fileName)
          : null;
        const startPage =
          rememberedPage && rememberedPage >= 1 && rememberedPage <= loaded.pageCount
            ? rememberedPage
            : 1;

        const firstDim = loaded.pageDimensions[0] ?? { width: 612, height: 792 };
        const curViewport = viewportSizeRef.current;
        const initialZoom = computeFitScale(
          settings.defaultZoom,
          curViewport.width,
          curViewport.height,
          firstDim.width,
          firstDim.height,
          settings.defaultLayout,
          settings.defaultZoomScale
        );

        const newTab: OpenDocumentTab = {
          id,
          fileName,
          filePath: options?.filePath,
          bytes,
          pageCount: loaded.pageCount,
          currentPage: startPage,
          zoom: initialZoom,
          zoomPreset: settings.defaultZoom,
          viewMode: settings.defaultLayout,
          rotation: 0,
          pageRotations: {},
          annotations: embedded?.annotations ?? [],
          bookmarks: embedded?.bookmarks ?? [],
          outline: loaded.outline,
          attachments: loaded.attachments,
          formFields: loaded.formFields,
          formValues: loaded.initialFormValues,
          metadata: loaded.metadata,
          dirty: false,
          loading: false,
          pageDimensions: loaded.pageDimensions,
        };

        setTabs((prev) => {
          if (options?.replaceTabId) {
            return prev.map((t) => (t.id === options.replaceTabId ? newTab : t));
          }
          return [...prev, newTab];
        });
        setActiveTabId(id);
        setPasswordPrompt(null);

        const cacheKey = makeRecentDocKey(fileName, options?.filePath);
        const recentEntry: RecentFileEntry = {
          id,
          cacheKey,
          fileName,
          filePath: options?.filePath,
          pageCount: loaded.pageCount,
          lastPage: startPage,
          fileSize: bytes.byteLength,
          lastOpenedAt: new Date().toISOString(),
        };
        const updatedRecents = recordRecentFile(recentEntry, settings.maxRecentFiles);
        setRecentFiles(updatedRecents);

        // Cache first-page thumbnail + PDF bytes offline in IndexedDB within quota
        void (async () => {
          const thumbnailDataUrl = await renderPageThumbnailDataUrl(loaded.proxy, 1, 220, 0.72);
          const result = await putCachedRecentPdf(recentEntry, bytes, thumbnailDataUrl, {
            quotaMb: settings.recentCacheQuotaMb,
            maxEntries: settings.maxRecentFiles,
          });
          if (result.items.length > 0) {
            setRecentFiles(result.items);
          }
          setRecentCacheStats(result.stats);
          if (result.skipReason === 'too_large') {
            showNotice(`${fileName} exceeds the offline cache single-file limit; thumbnail saved only.`);
          } else if (result.skipReason === 'quota_exceeded') {
            showNotice(`Offline cache quota reached — ${fileName} was added as a reference only.`);
          }
        })();
      } catch (err: any) {
        if (err instanceof PdfPasswordRequiredError) {
          setPasswordPrompt({
            fileName,
            filePath: options?.filePath,
            bytes,
            incorrect: err.incorrectPassword,
          });
          return;
        }
        // Show graceful error tab for corrupted / invalid PDFs
        const errorTab: OpenDocumentTab = {
          id,
          fileName,
          filePath: options?.filePath,
          bytes,
          pageCount: 0,
          currentPage: 1,
          zoom: 1,
          zoomPreset: 'actual',
          viewMode: 'single',
          rotation: 0,
          pageRotations: {},
          annotations: [],
          bookmarks: [],
          outline: [],
          attachments: [],
          formFields: [],
          formValues: {},
          metadata: {
            title: fileName,
            author: '',
            subject: '',
            keywords: '',
            creator: '',
            producer: '',
            creationDate: '—',
            modificationDate: '—',
            pdfVersion: '—',
            fileSize: bytes.byteLength,
            pageCount: 0,
            isEncrypted: false,
          },
          dirty: false,
          loading: false,
          error: err?.message || 'Unable to parse PDF file.',
          pageDimensions: [],
        };
        setTabs((prev) => [...prev, errorTab]);
        setActiveTabId(id);
      }
    },
    [settings, showNotice]
  );

  // Hydrate offline IndexedDB recent file cache & thumbnails on startup and quota changes
  const refreshRecentCache = useCallback(async () => {
    const quotaBytes = settings.recentCacheQuotaMb * MB;
    const [cachedItems, stats] = await Promise.all([
      listCachedRecentMeta(),
      getRecentCacheStats(quotaBytes),
    ]);
    setRecentCacheStats(stats);
    if (cachedItems.length > 0) {
      setRecentFiles((prev) => {
        const byKey = new Map<string, RecentFileEntry>();
        for (const item of cachedItems) {
          byKey.set(item.key, item);
        }
        for (const legacy of prev) {
          const k = legacy.cacheKey || makeRecentDocKey(legacy.fileName, legacy.filePath);
          if (!byKey.has(k)) {
            byKey.set(k, { ...legacy, cacheKey: k });
          }
        }
        return Array.from(byKey.values()).sort(
          (a, b) => (Date.parse(b.lastOpenedAt) || 0) - (Date.parse(a.lastOpenedAt) || 0)
        );
      });
    }
  }, [settings.recentCacheQuotaMb]);

  useEffect(() => {
    void refreshRecentCache();
  }, [refreshRecentCache]);

  // Open built-in offline sample PDFs
  const handleOpenSample = useCallback(
    async (sample: 'manual' | 'report') => {
      const fileName =
        sample === 'manual' ? 'RJSP_Technical_Manual.pdf' : 'Quarterly_Engineering_Report.pdf';
      try {
        const res = await fetch(`./samples/${fileName}`);
        if (!res.ok) throw new Error(`Sample file ${fileName} could not be loaded.`);
        const buf = new Uint8Array(await res.arrayBuffer());
        await openPdfFromBytes(buf, fileName);
      } catch (err: any) {
        showNotice(err?.message || 'Failed to load sample PDF.');
      }
    },
    [openPdfFromBytes, showNotice]
  );

  // Support ?autostart=1 for instant document workspace preview / testing
  useEffect(() => {
    if (autostartTriggeredRef.current) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      autostartTriggeredRef.current = true;
      handleOpenSample('manual');
    }
  }, [handleOpenSample]);

  // Restore previously open native PDF tabs on Windows desktop launch
  useEffect(() => {
    if (!desktopBridge.isDesktop || sessionRestoredRef.current) return;
    if (!settings.restoreSession) {
      sessionRestoredRef.current = true;
      return;
    }
    let cancelled = false;
    desktopBridge.loadSessionTabs().then(async (session) => {
      if (cancelled) return;
      if (session && session.tabs.length > 0) {
        for (const item of session.tabs) {
          const bytes = item.bytes instanceof Uint8Array ? item.bytes : new Uint8Array(item.bytes);
          await openPdfFromBytes(bytes, item.fileName, { filePath: item.filePath });
        }
      }
      sessionRestoredRef.current = true;
    });
    return () => {
      cancelled = true;
    };
  }, [settings.restoreSession, openPdfFromBytes]);

  // Persist open native PDF tabs for next Windows launch
  useEffect(() => {
    if (!desktopBridge.isDesktop || !sessionRestoredRef.current) return;
    const activePath = tabs.find((t) => t.id === activeTabId)?.filePath ?? null;
    desktopBridge.saveSessionTabs(
      tabs.map((t) => ({ filePath: t.filePath, currentPage: t.currentPage })),
      activePath
    );
  }, [tabs, activeTabId]);

  // Listen for native Windows "Open With" external file launch events
  useEffect(() => {
    return desktopBridge.onOpenExternalFile((payload) => {
      const bytes = payload.bytes instanceof Uint8Array ? payload.bytes : new Uint8Array(payload.bytes);
      openPdfFromBytes(bytes, payload.fileName, {
        filePath: payload.filePath,
      });
    });
  }, [openPdfFromBytes]);

  // Open file picker (Native dialog in Electron, HTML file input in Web Preview)
  const handleTriggerOpenFile = useCallback(async () => {
    if (desktopBridge.isDesktop) {
      const picked = await desktopBridge.openPdfDialog();
      if (picked) {
        for (const item of picked) {
          await openPdfFromBytes(item.bytes, item.fileName, { filePath: item.filePath });
        }
      }
      return;
    }
    fileInputRef.current?.click();
  }, [openPdfFromBytes]);

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    for (const file of files) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await openPdfFromBytes(bytes, file.name);
    }
    e.target.value = '';
  };

  // Drag-and-drop PDF opening
  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files || []);
    for (const file of files) {
      if (file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf') {
        const bytes = new Uint8Array(await file.arrayBuffer());
        await openPdfFromBytes(bytes, file.name, {
          filePath: (file as any).path || undefined,
        });
      }
    }
  };

  // Navigation
  const goToPage = useCallback(
    (pageNumber: number) => {
      if (!activeDoc) return;
      const clamped = Math.min(activeDoc.pageCount, Math.max(1, pageNumber));
      setTabs((prev) =>
        prev.map((t) => (t.id === activeDoc.id ? { ...t, currentPage: clamped } : t))
      );
      if (settings.rememberLastPage) {
        const docKey = activeDoc.filePath || activeDoc.fileName;
        saveLastPageForDoc(docKey, clamped);
        void updateCachedRecentLastPage(makeRecentDocKey(activeDoc.fileName, activeDoc.filePath), clamped);
      }
      const el = document.getElementById(`pdf-page-${clamped}`);
      if (el) {
        el.scrollIntoView({
          behavior: settings.smoothScrolling ? 'smooth' : 'auto',
          block: 'start',
        });
      }
    },
    [activeDoc, settings.rememberLastPage, settings.smoothScrolling]
  );

  // Save / Save As
  const saveDocument = useCallback(
    async (tab: OpenDocumentTab, forceSaveAs: boolean) => {
      try {
        const fontBytesMap = await collectFontBytesForAnnotations(tab.annotations);
        const savedBytes = await savePdfWithEdits(tab.bytes, {
          annotations: tab.annotations,
          bookmarks: tab.bookmarks,
          pageRotations: tab.pageRotations,
          formValues: tab.formValues,
          fontBytesMap,
        });
        const res = await desktopBridge.savePdfDialog(
          tab.fileName,
          savedBytes,
          forceSaveAs ? undefined : tab.filePath
        );
        if (res.saved) {
          setTabs((prev) =>
            prev.map((t) =>
              t.id === tab.id
                ? {
                    ...t,
                    bytes: savedBytes,
                    filePath: res.filePath || t.filePath,
                    fileName: res.fileName || t.fileName,
                    dirty: false,
                  }
                : t
            )
          );
          showNotice(`Saved ${res.fileName || tab.fileName}`);
          const savedName = res.fileName || tab.fileName;
          const savedPath = res.filePath || tab.filePath;
          const cacheKey = makeRecentDocKey(savedName, savedPath);
          const proxy = proxyMapRef.current.get(tab.id);
          void (async () => {
            const thumb = proxy ? await renderPageThumbnailDataUrl(proxy, 1, 220, 0.72) : undefined;
            const entry: RecentFileEntry = {
              id: tab.id,
              cacheKey,
              fileName: savedName,
              filePath: savedPath,
              pageCount: tab.pageCount,
              lastPage: tab.currentPage,
              fileSize: savedBytes.byteLength,
              lastOpenedAt: new Date().toISOString(),
            };
            recordRecentFile(entry, settings.maxRecentFiles);
            const result = await putCachedRecentPdf(entry, savedBytes, thumb, {
              quotaMb: settings.recentCacheQuotaMb,
              maxEntries: settings.maxRecentFiles,
            });
            if (result.items.length > 0) setRecentFiles(result.items);
            setRecentCacheStats(result.stats);
          })();
        }
      } catch (err: any) {
        showNotice(err?.message || 'Unable to save PDF.');
      }
    },
    [settings.maxRecentFiles, settings.recentCacheQuotaMb, showNotice]
  );

  const handleOpenRecent = useCallback(
    async (entry: RecentFileEntry) => {
      const key = entry.cacheKey || makeRecentDocKey(entry.fileName, entry.filePath);
      const cached = await getCachedRecentPdfBytes(key);
      if (cached) {
        await openPdfFromBytes(cached.bytes, entry.fileName, { filePath: entry.filePath });
        return;
      }
      if (entry.fileName === 'RJSP_Technical_Manual.pdf') {
        await handleOpenSample('manual');
        return;
      }
      if (entry.fileName === 'Quarterly_Engineering_Report.pdf') {
        await handleOpenSample('report');
        return;
      }
      showNotice(`Cached copy of ${entry.fileName} is unavailable — please select the file.`);
      handleTriggerOpenFile();
    },
    [handleOpenSample, handleTriggerOpenFile, openPdfFromBytes, showNotice]
  );

  const handleRemoveRecent = useCallback(
    async (entry: RecentFileEntry) => {
      const key = entry.cacheKey || makeRecentDocKey(entry.fileName, entry.filePath);
      removeRecentFileEntry(key);
      await removeCachedRecentFile(key);
      const [items, stats] = await Promise.all([
        listCachedRecentMeta(),
        getRecentCacheStats(settings.recentCacheQuotaMb * MB),
      ]);
      setRecentFiles(items);
      setRecentCacheStats(stats);
    },
    [settings.recentCacheQuotaMb]
  );

  const handleClearRecentCache = useCallback(async () => {
    clearRecentFileEntries();
    await clearRecentFilesCache(false);
    setRecentFiles([]);
    setRecentCacheStats(await getRecentCacheStats(settings.recentCacheQuotaMb * MB));
    showNotice('Cleared offline recent document cache.');
  }, [settings.recentCacheQuotaMb, showNotice]);

  // Tab closing with unsaved confirmation
  const closeTabImmediately = useCallback(
    (tabId: string) => {
      proxyMapRef.current.get(tabId)?.cleanup?.();
      proxyMapRef.current.delete(tabId);
      searchTextMapRef.current.delete(tabId);
      historyMapRef.current.delete(tabId);
      setTabs((prev) => {
        const remaining = prev.filter((t) => t.id !== tabId);
        if (activeTabId === tabId) {
          setActiveTabId(remaining.length > 0 ? remaining[remaining.length - 1].id : null);
        }
        return remaining;
      });
    },
    [activeTabId]
  );

  const requestCloseTab = useCallback(
    (tabId: string) => {
      const target = tabs.find((t) => t.id === tabId);
      if (target?.dirty && settings.confirmOnCloseDirty) {
        setConfirmCloseTabId(tabId);
      } else {
        closeTabImmediately(tabId);
      }
    },
    [tabs, closeTabImmediately, settings.confirmOnCloseDirty]
  );

  // Search computation
  useEffect(() => {
    if (!activeDoc || !searchQuery.trim()) {
      setSearchMatches([]);
      setSearchMatchIdx(0);
      return;
    }
    const pagesText = searchTextMapRef.current.get(activeDoc.id) || [];
    const matches = searchPagesText(pagesText, searchQuery, searchCaseSensitive);
    setSearchMatches(matches);
    setSearchMatchIdx(0);
    if (matches.length > 0) {
      goToPage(matches[0].pageNumber);
    }
  }, [activeDoc?.id, searchQuery, searchCaseSensitive]);

  const navigateSearch = useCallback(
    (dir: 'next' | 'prev') => {
      if (searchMatches.length === 0) return;
      const nextIdx =
        dir === 'next'
          ? (searchMatchIdx + 1) % searchMatches.length
          : (searchMatchIdx - 1 + searchMatches.length) % searchMatches.length;
      setSearchMatchIdx(nextIdx);
      goToPage(searchMatches[nextIdx].pageNumber);
    },
    [searchMatches, searchMatchIdx, goToPage]
  );

  // Zoom & View helpers
  const setZoomForActive = useCallback(
    (zoom: number, preset: ZoomPreset) => {
      if (!activeDoc) return;
      const dim = activeDoc.pageDimensions[activeDoc.currentPage - 1] ?? {
        width: 612,
        height: 792,
      };
      const rot = activeDoc.pageRotations[activeDoc.currentPage] ?? 0;
      const w = rot % 180 !== 0 ? dim.height : dim.width;
      const h = rot % 180 !== 0 ? dim.width : dim.height;
      const computed =
        preset === 'custom'
          ? clampZoom(zoom)
          : computeFitScale(
              preset,
              viewportSize.width,
              viewportSize.height,
              w,
              h,
              activeDoc.viewMode,
              zoom
            );

      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeDoc.id ? { ...t, zoom: computed, zoomPreset: preset } : t
        )
      );
    },
    [activeDoc, viewportSize.width, viewportSize.height]
  );

  const stepZoomActive = useCallback(
    (dir: 'in' | 'out') => {
      if (!activeDoc) return;
      const next = stepZoom(activeDoc.zoom, dir);
      setZoomForActive(next, 'custom');
    },
    [activeDoc, setZoomForActive]
  );

  // Annotation CRUD + Undo/Redo History helpers
  const commitAddAnnotation = useCallback(
    (ann: PdfAnnotation) => {
      if (!activeDoc) return;
      const curHistory = historyMapRef.current.get(activeDoc.id) ?? createEmptyHistory();
      historyMapRef.current.set(activeDoc.id, pushHistorySnapshot(curHistory, activeDoc.annotations));
      bumpHistory();
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeDoc.id ? { ...t, dirty: true, annotations: [...t.annotations, ann] } : t
        )
      );
    },
    [activeDoc, bumpHistory]
  );

  const commitUpdateAnnotation = useCallback(
    (annId: string, patch: Partial<PdfAnnotation>, recordHistory = false) => {
      if (!activeDoc) return;
      if (recordHistory) {
        const curHistory = historyMapRef.current.get(activeDoc.id) ?? createEmptyHistory();
        historyMapRef.current.set(
          activeDoc.id,
          pushHistorySnapshot(curHistory, activeDoc.annotations)
        );
        bumpHistory();
      }
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeDoc.id
            ? {
                ...t,
                dirty: true,
                annotations: t.annotations.map((a) => (a.id === annId ? { ...a, ...patch } : a)),
              }
            : t
        )
      );
    },
    [activeDoc, bumpHistory]
  );

  const commitDeleteAnnotation = useCallback(
    (annId: string) => {
      if (!activeDoc) return;
      const curHistory = historyMapRef.current.get(activeDoc.id) ?? createEmptyHistory();
      historyMapRef.current.set(activeDoc.id, pushHistorySnapshot(curHistory, activeDoc.annotations));
      bumpHistory();
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeDoc.id
            ? {
                ...t,
                dirty: true,
                annotations: t.annotations.filter((a) => a.id !== annId),
              }
            : t
        )
      );
      if (selectedAnnotationId === annId) setSelectedAnnotationId(null);
    },
    [activeDoc, selectedAnnotationId, bumpHistory]
  );

  const handleUndo = useCallback(() => {
    if (!activeDoc) return;
    const curHistory = historyMapRef.current.get(activeDoc.id) ?? createEmptyHistory();
    const res = undoHistory(curHistory, activeDoc.annotations);
    if (!res) return;
    historyMapRef.current.set(activeDoc.id, res.history);
    bumpHistory();
    setTabs((prev) =>
      prev.map((t) =>
        t.id === activeDoc.id ? { ...t, dirty: true, annotations: res.annotations } : t
      )
    );
    if (selectedAnnotationId && !res.annotations.some((a) => a.id === selectedAnnotationId)) {
      setSelectedAnnotationId(null);
    }
    showNotice('Undid annotation change');
  }, [activeDoc, selectedAnnotationId, bumpHistory, showNotice]);

  const handleRedo = useCallback(() => {
    if (!activeDoc) return;
    const curHistory = historyMapRef.current.get(activeDoc.id) ?? createEmptyHistory();
    const res = redoHistory(curHistory, activeDoc.annotations);
    if (!res) return;
    historyMapRef.current.set(activeDoc.id, res.history);
    bumpHistory();
    setTabs((prev) =>
      prev.map((t) =>
        t.id === activeDoc.id ? { ...t, dirty: true, annotations: res.annotations } : t
      )
    );
    if (selectedAnnotationId && !res.annotations.some((a) => a.id === selectedAnnotationId)) {
      setSelectedAnnotationId(null);
    }
    showNotice('Redid annotation change');
  }, [activeDoc, selectedAnnotationId, bumpHistory, showNotice]);

  const handleInsertSignature = useCallback(
    (dataUrl: string) => {
      if (!activeDoc) return;
      const id = `sig-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const ann: PdfAnnotation = {
        id,
        pageNumber: activeDoc.currentPage,
        type: 'signature',
        color: '#111827',
        opacity: 1,
        strokeWidth: 2,
        x: 0.34,
        y: 0.72,
        width: 0.32,
        height: 0.09,
        imageDataUrl: dataUrl,
        author: settings.defaultAuthorName,
        createdAt: new Date().toISOString(),
      };
      commitAddAnnotation(ann);
      setActiveTool('select');
      if (settings.autoOpenAnnotationBar) setShowAnnotationBar(true);
      setSelectedAnnotationId(id);
      showNotice('Signature placed — drag or resize corner handle to adjust');
    },
    [activeDoc, commitAddAnnotation, showNotice, settings.defaultAuthorName, settings.autoOpenAnnotationBar]
  );

  const handleInsertStamp = useCallback(
    (label: string, color: string, includeDate: boolean) => {
      if (!activeDoc) return;
      const id = `stamp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const today = new Date().toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: '2-digit',
      });
      const ann: PdfAnnotation = {
        id,
        pageNumber: activeDoc.currentPage,
        type: 'stamp',
        color,
        opacity: 0.92,
        strokeWidth: 2,
        fontFamily: annotationFontFamily,
        x: 0.34,
        y: 0.18,
        width: 0.28,
        height: 0.08,
        stampLabel: label.toUpperCase(),
        stampSubtext: includeDate ? `RJSP Reader · ${today}` : undefined,
        author: settings.defaultAuthorName,
        createdAt: new Date().toISOString(),
      };
      commitAddAnnotation(ann);
      setActiveTool('select');
      if (settings.autoOpenAnnotationBar) setShowAnnotationBar(true);
      setSelectedAnnotationId(id);
      showNotice(`Placed ${label.toUpperCase()} stamp — drag or resize to adjust`);
    },
    [activeDoc, annotationFontFamily, commitAddAnnotation, showNotice, settings.defaultAuthorName, settings.autoOpenAnnotationBar]
  );

  const handleInsertImage = useCallback(
    (dataUrl: string, aspectRatio: number) => {
      if (!activeDoc) return;
      const pageDim = activeDoc.pageDimensions[activeDoc.currentPage - 1] ?? {
        width: 612,
        height: 792,
      };
      const rot = activeDoc.pageRotations[activeDoc.currentPage] ?? 0;
      const pw = rot % 180 !== 0 ? pageDim.height : pageDim.width;
      const ph = rot % 180 !== 0 ? pageDim.width : pageDim.height;
      const normW = 0.34;
      const rawH = (normW * pw) / (Math.max(0.2, aspectRatio) * ph);
      const normH = Math.min(0.65, Math.max(0.06, rawH));
      const id = `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const ann: PdfAnnotation = {
        id,
        pageNumber: activeDoc.currentPage,
        type: 'image',
        color: '#111827',
        opacity: annotationOpacity,
        strokeWidth: 1,
        x: Math.max(0.05, (1 - normW) / 2),
        y: Math.max(0.05, (1 - normH) / 2),
        width: normW,
        height: normH,
        imageDataUrl: dataUrl,
        text: 'Inserted image',
        author: settings.defaultAuthorName,
        createdAt: new Date().toISOString(),
      };
      commitAddAnnotation(ann);
      setActiveTool('select');
      if (settings.autoOpenAnnotationBar) setShowAnnotationBar(true);
      setSelectedAnnotationId(id);
      showNotice(`Placed image on page ${activeDoc.currentPage} — drag or resize corners`);
    },
    [activeDoc, annotationOpacity, commitAddAnnotation, showNotice, settings.defaultAuthorName, settings.autoOpenAnnotationBar]
  );

  const handleImportAnnotations = useCallback(
    (imported: PdfAnnotation[]) => {
      if (!activeDoc || imported.length === 0) return;
      const curHistory = historyMapRef.current.get(activeDoc.id) ?? createEmptyHistory();
      historyMapRef.current.set(activeDoc.id, pushHistorySnapshot(curHistory, activeDoc.annotations));
      bumpHistory();

      const existingIds = new Set(activeDoc.annotations.map((a) => a.id));
      const deduped = imported.map((item, idx) => {
        let nextId = item.id;
        if (existingIds.has(nextId)) {
          nextId = `${item.id}-imp-${Date.now()}-${idx}`;
        }
        existingIds.add(nextId);
        return { ...item, id: nextId };
      });

      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeDoc.id
            ? { ...t, dirty: true, annotations: [...t.annotations, ...deduped] }
            : t
        )
      );
      setShowAnnotationBar(true);
      showNotice(`Imported ${deduped.length} annotation${deduped.length === 1 ? '' : 's'} from JSON`);
    },
    [activeDoc, bumpHistory, showNotice]
  );

  const handleChangeFormValue = useCallback(
    (fieldName: string, value: string | boolean) => {
      if (!activeDoc) return;
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeDoc.id
            ? {
                ...t,
                dirty: true,
                formValues: {
                  ...t.formValues,
                  [fieldName]: value,
                },
              }
            : t
        )
      );
    },
    [activeDoc]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isPresenting) return;
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      if (e.key === 'F5' && activeDoc && !activeDoc.error) {
        e.preventDefault();
        setIsPresenting(true);
        return;
      }

      if (e.key === 'F11') {
        e.preventDefault();
        const next = !isFullScreen;
        setIsFullScreen(next);
        desktopBridge.setFullScreen(next);
        return;
      }

      if (e.key === 'Escape' && isFullScreen) {
        setIsFullScreen(false);
        desktopBridge.setFullScreen(false);
        return;
      }

      if (e.ctrlKey || e.metaKey) {
        const k = e.key.toLowerCase();
        if (k === 'k') {
          e.preventDefault();
          setShowCommandPalette((s) => !s);
        } else if (k === 'o') {
          e.preventDefault();
          handleTriggerOpenFile();
        } else if (k === 'z' && !isTyping && activeDoc) {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
        } else if (k === 'y' && !isTyping && activeDoc) {
          e.preventDefault();
          handleRedo();
        } else if (k === 's' && e.shiftKey && activeDoc) {
          e.preventDefault();
          saveDocument(activeDoc, true);
        } else if (k === 's' && activeDoc) {
          e.preventDefault();
          saveDocument(activeDoc, false);
        } else if (k === 'p' && activeDoc) {
          e.preventDefault();
          setShowPrintPreview(true);
        } else if (k === 'f' && activeDoc) {
          e.preventDefault();
          setShowSearchBar(true);
        } else if ((k === '=' || k === '+') && activeDoc) {
          e.preventDefault();
          stepZoomActive('in');
        } else if (k === '-' && activeDoc) {
          e.preventDefault();
          stepZoomActive('out');
        } else if (k === '0' && activeDoc) {
          e.preventDefault();
          setZoomForActive(1, 'fit-page');
        } else if (k === '1' && activeDoc) {
          e.preventDefault();
          setZoomForActive(1, 'actual');
        } else if (k === '2' && activeDoc) {
          e.preventDefault();
          setZoomForActive(1, 'fit-width');
        } else if (e.key === 'Tab' && tabs.length > 1 && activeTabId) {
          e.preventDefault();
          const idx = tabs.findIndex((t) => t.id === activeTabId);
          const nextIdx = e.shiftKey
            ? (idx - 1 + tabs.length) % tabs.length
            : (idx + 1) % tabs.length;
          setActiveTabId(tabs[nextIdx].id);
        }
        return;
      }

      if (!isTyping && activeDoc && !activeDoc.error) {
        if ((e.key === 'Delete' || e.key === 'Backspace') && selectedAnnotationId) {
          e.preventDefault();
          commitDeleteAnnotation(selectedAnnotationId);
        } else if (e.key === 'Home') {
          e.preventDefault();
          goToPage(1);
        } else if (e.key === 'End') {
          e.preventDefault();
          goToPage(activeDoc.pageCount);
        } else if (e.key === 'PageUp') {
          e.preventDefault();
          goToPage(activeDoc.currentPage - 1);
        } else if (e.key === 'PageDown') {
          e.preventDefault();
          goToPage(activeDoc.currentPage + 1);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeDoc,
    activeTabId,
    tabs,
    isFullScreen,
    isPresenting,
    selectedAnnotationId,
    handleTriggerOpenFile,
    handleUndo,
    handleRedo,
    commitDeleteAnnotation,
    saveDocument,
    stepZoomActive,
    setZoomForActive,
    goToPage,
  ]);

  // Spacebar hold for quick Hand Panning
  useEffect(() => {
    const isInputFocused = (el: HTMLElement | null) =>
      Boolean(
        el &&
          (el.tagName === 'INPUT' ||
            el.tagName === 'TEXTAREA' ||
            el.tagName === 'SELECT' ||
            el.isContentEditable)
      );

    const onKeyDownSpace = (e: KeyboardEvent) => {
      if (e.code === 'Space' && activeDoc && !isPresenting && !isInputFocused(e.target as HTMLElement | null)) {
        e.preventDefault();
        setSpacePanning(true);
      }
    };
    const onKeyUpSpace = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePanning(false);
      }
    };
    window.addEventListener('keydown', onKeyDownSpace);
    window.addEventListener('keyup', onKeyUpSpace);
    return () => {
      window.removeEventListener('keydown', onKeyDownSpace);
      window.removeEventListener('keyup', onKeyUpSpace);
    };
  }, [activeDoc, isPresenting]);

  // Hand tool / Space / Middle-click drag panning listeners
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const pan = panRef.current;
      const el = viewportRef.current;
      if (!pan || !el) return;
      el.scrollLeft = pan.scrollLeft - (e.clientX - pan.startX);
      el.scrollTop = pan.scrollTop - (e.clientY - pan.startY);
    };
    const onPointerUp = () => {
      if (!panRef.current) return;
      panRef.current = null;
      setIsPanning(false);
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  // Text selection detection for quick Copy + Snapped Markup floating bar
  useEffect(() => {
    const onSelectionChange = () => {
      const sel = window.getSelection();
      const text = sel?.toString().trim() || '';
      setSelectionFloatingText(text);

      if (!sel || sel.isCollapsed || !text || sel.rangeCount === 0) {
        setSelectionSnap(null);
        return;
      }

      const range = sel.getRangeAt(0);
      const ancestor =
        range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
          ? (range.commonAncestorContainer as HTMLElement)
          : range.commonAncestorContainer.parentElement;
      const pageEl = ancestor?.closest?.('[data-page-number]') as HTMLElement | null;
      if (!pageEl) {
        setSelectionSnap(null);
        return;
      }

      const pageNumber = Number.parseInt(pageEl.dataset.pageNumber || '0', 10);
      const pageRect = pageEl.getBoundingClientRect();
      if (!Number.isFinite(pageNumber) || pageNumber <= 0 || pageRect.width <= 0 || pageRect.height <= 0) {
        setSelectionSnap(null);
        return;
      }

      const rawRects: PdfRect[] = [];
      for (const cr of Array.from(range.getClientRects())) {
        const left = Math.max(cr.left, pageRect.left);
        const right = Math.min(cr.right, pageRect.right);
        const top = Math.max(cr.top, pageRect.top);
        const bottom = Math.min(cr.bottom, pageRect.bottom);
        if (right - left < 2 || bottom - top < 2) continue;
        rawRects.push({
          x: (left - pageRect.left) / pageRect.width,
          y: (top - pageRect.top) / pageRect.height,
          width: (right - left) / pageRect.width,
          height: (bottom - top) / pageRect.height,
        });
      }

      const merged = mergeLineRects(rawRects);
      setSelectionSnap(merged.length > 0 ? { pageNumber, rects: merged } : null);
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => document.removeEventListener('selectionchange', onSelectionChange);
  }, []);

  const applySelectionQuickMarkup = useCallback(
    (type: 'highlight' | 'underline' | 'strikethrough' | 'note' | 'redact') => {
      if (!activeDoc || !selectionSnap || selectionSnap.rects.length === 0) return;
      const bounds = computeBoundingRect(selectionSnap.rects);
      const id = `ann-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const lastRect = selectionSnap.rects[selectionSnap.rects.length - 1];
      const ann: PdfAnnotation =
        type === 'note'
          ? {
              id,
              pageNumber: selectionSnap.pageNumber,
              type: 'note',
              color: annotationColor,
              opacity: annotationOpacity,
              strokeWidth: annotationStroke,
              x: Math.min(0.95, lastRect.x + lastRect.width + 0.008),
              y: lastRect.y,
              width: 0.035,
              height: 0.035,
              text: selectionFloatingText.slice(0, 200),
              author: settings.defaultAuthorName,
              createdAt: new Date().toISOString(),
            }
          : {
              id,
              pageNumber: selectionSnap.pageNumber,
              type,
              color: type === 'redact' ? '#111827' : annotationColor,
              opacity: type === 'redact' ? 1 : annotationOpacity,
              strokeWidth: annotationStroke,
              x: bounds.x,
              y: bounds.y,
              width: bounds.width,
              height: bounds.height,
              rects: selectionSnap.rects,
              text: type === 'redact' ? 'Redacted text' : selectionFloatingText.slice(0, 140),
              author: settings.defaultAuthorName,
              createdAt: new Date().toISOString(),
            };

      commitAddAnnotation(ann);
      setSelectedAnnotationId(id);
      window.getSelection()?.removeAllRanges();
      setSelectionFloatingText('');
      setSelectionSnap(null);
      showNotice(
        type === 'note'
          ? `Added sticky note on page ${selectionSnap.pageNumber}`
          : type === 'redact'
          ? `Marked selection for redaction on page ${selectionSnap.pageNumber}`
          : `Applied ${type} to selected text`
      );
    },
    [
      activeDoc,
      selectionSnap,
      selectionFloatingText,
      annotationColor,
      annotationOpacity,
      annotationStroke,
      commitAddAnnotation,
      showNotice,
    ]
  );

  // Scroll tracking in continuous mode to keep currentPage synced
  const handleViewportScroll = () => {
    if (!activeDoc || activeDoc.viewMode === 'single' || !viewportRef.current) return;
    const container = viewportRef.current;
    const midY = container.getBoundingClientRect().top + container.clientHeight * 0.35;
    let closestPage = activeDoc.currentPage;
    let bestDist = Infinity;

    const nodes = container.querySelectorAll<HTMLElement>('[data-page-number]');
    nodes.forEach((node) => {
      const rect = node.getBoundingClientRect();
      const dist = Math.abs(rect.top + rect.height * 0.35 - midY);
      if (dist < bestDist) {
        bestDist = dist;
        const p = Number.parseInt(node.dataset.pageNumber || '1', 10);
        if (Number.isFinite(p)) closestPage = p;
      }
    });

    if (closestPage !== activeDoc.currentPage) {
      setTabs((prev) =>
        prev.map((t) => (t.id === activeDoc.id ? { ...t, currentPage: closestPage } : t))
      );
    }
  };

  // Mouse wheel zoom (Ctrl + Wheel)
  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey && activeDoc) {
      e.preventDefault();
      stepZoomActive(e.deltaY < 0 ? 'in' : 'out');
    }
  };

  const handleDownloadBuildKit = async () => {
    if (buildKitProgress) return;
    setBuildKitProgress('Preparing...');
    try {
      const result = await fetchVerifiedBuildKit(BUILD_KIT_MANIFEST, (loaded, total) => {
        if (total > 0) {
          const pct = Math.min(100, Math.round((loaded / total) * 100));
          setBuildKitProgress(`Downloading ${pct}%`);
        } else {
          setBuildKitProgress(`Downloading ${formatArchiveSize(loaded)}`);
        }
      });
      triggerBrowserDownload(result.blob, result.fileName);
      showNotice(
        `Verified Build Kit downloaded (${formatArchiveSize(result.byteLength)}, ${BUILD_KIT_MANIFEST.fileCount} files).`
      );
    } catch (err: any) {
      showNotice(err?.message || 'Build Kit download verification failed.');
    } finally {
      setBuildKitProgress(null);
    }
  };

  const applyAnnotationDefaults = (next: ReaderSettings) => {
    setAnnotationColor(next.defaultHighlightColor);
    setAnnotationOpacity(next.defaultAnnotationOpacity);
    setAnnotationStroke(next.defaultStrokeWidth);
    setAnnotationFontFamily(next.defaultAnnotationFontFamily);
    setAnnotationFontSize(next.defaultAnnotationFontSize);
    setAutoScrollSpeed(next.autoScrollDefaultSpeed);
  };

  const updateSettings = (patch: Partial<ReaderSettings>) => {
    setSettings((prev) => {
      const next = mergeReaderSettings(prev, patch);
      savePersistedSettings(next);
      if ('defaultHighlightColor' in patch) setAnnotationColor(next.defaultHighlightColor);
      if ('defaultAnnotationOpacity' in patch) setAnnotationOpacity(next.defaultAnnotationOpacity);
      if ('defaultStrokeWidth' in patch) setAnnotationStroke(next.defaultStrokeWidth);
      if ('defaultAnnotationFontFamily' in patch)
        setAnnotationFontFamily(next.defaultAnnotationFontFamily);
      if ('defaultAnnotationFontSize' in patch)
        setAnnotationFontSize(next.defaultAnnotationFontSize);
      if ('autoScrollDefaultSpeed' in patch) setAutoScrollSpeed(next.autoScrollDefaultSpeed);
      if ('defaultTool' in patch) setActiveTool(next.defaultTool);
      return next;
    });
  };

  const replaceAllSettings = (next: ReaderSettings) => {
    const clean = mergeReaderSettings(DEFAULT_SETTINGS, next);
    setSettings(clean);
    savePersistedSettings(clean);
    applyAnnotationDefaults(clean);
    setActiveTool(clean.defaultTool);
  };

  const cyclePageFilter = () => {
    const order: PageFilterMode[] = ['none', 'invert', 'sepia'];
    const next = order[(order.indexOf(settings.pageFilter) + 1) % order.length];
    updateSettings({ pageFilter: next });
    showNotice(
      next === 'invert'
        ? 'Night Mode Invert enabled'
        : next === 'sepia'
        ? 'Sepia Reading Tint enabled'
        : 'Standard page colors restored'
    );
  };

  // Auto-Scroll reading mode animation loop
  useEffect(() => {
    if (!showAutoScroll || !autoScrollPlaying || !activeDoc || activeDoc.error || isPresenting) {
      return;
    }
    let rafId = 0;
    let lastTs = performance.now();
    let carry = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      const el = viewportRef.current;
      if (el) {
        const pxPerSec = autoScrollSpeed * 42;
        carry += pxPerSec * dt;
        const step = Math.floor(carry);
        if (step >= 1) {
          carry -= step;
          const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
          if (el.scrollTop >= maxScroll - 1) {
            setAutoScrollPlaying(false);
            return;
          }
          el.scrollTop = Math.min(maxScroll, el.scrollTop + step);
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [showAutoScroll, autoScrollPlaying, autoScrollSpeed, activeDoc?.id, activeDoc?.error, isPresenting]);

  const activeProxy = activeDoc ? proxyMapRef.current.get(activeDoc.id) ?? null : null;

  const handleExportDocumentText = useCallback(
    async (format: 'txt' | 'md') => {
      if (!activeDoc) return;
      try {
        let pages = searchTextMapRef.current.get(activeDoc.id) || [];
        if (activeProxy && pages.length < activeDoc.pageCount) {
          pages = await extractRemainingSearchText(activeProxy, pages);
          searchTextMapRef.current.set(activeDoc.id, pages);
        }
        const content = formatDocumentTextExport(activeDoc.fileName, pages, format);
        const base = activeDoc.fileName.replace(/\.pdf$/i, '');
        const outName = `${base}_text.${format}`;
        const mime = format === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
        triggerBrowserDownload(new Blob([content], { type: mime }), outName);
        showNotice(`Exported ${outName}`);
      } catch (err: any) {
        showNotice(err?.message || 'Failed to export document text.');
      }
    },
    [activeDoc, activeProxy, showNotice]
  );

  const activeHistory = activeDoc
    ? historyMapRef.current.get(activeDoc.id) ?? createEmptyHistory()
    : createEmptyHistory();
  const activePageText = activeDoc
    ? searchTextMapRef.current
        .get(activeDoc.id)
        ?.find((p) => p.pageNumber === activeDoc.currentPage)?.text ?? ''
    : '';

  const pageRows = useMemo(() => {
    if (!activeDoc || activeDoc.pageCount === 0) return [];
    return buildPageRows(activeDoc.pageCount, activeDoc.viewMode, activeDoc.currentPage);
  }, [activeDoc?.pageCount, activeDoc?.viewMode, activeDoc?.currentPage]);

  const visibleWindow = useMemo(() => {
    if (!activeDoc) return new Set<number>();
    return computeVisiblePageWindow(activeDoc.currentPage, activeDoc.pageCount, 2);
  }, [activeDoc?.currentPage, activeDoc?.pageCount]);

  const focusedSearchPage =
    searchMatches.length > 0 ? searchMatches[searchMatchIdx]?.pageNumber ?? null : null;

  const commandPaletteActions: CommandPaletteAction[] = useMemo(
    () => [
      {
        id: 'open-pdf',
        label: 'Open PDF File',
        category: 'File',
        shortcut: 'Ctrl+O',
        keywords: 'browse load document',
        run: handleTriggerOpenFile,
      },
      {
        id: 'create-pdf',
        label: 'Create Blank or Image PDF',
        category: 'File',
        keywords: 'new pdf builder',
        run: () => setPageToolsInitialTab('create'),
      },
      {
        id: 'save-pdf',
        label: 'Save PDF',
        category: 'File',
        shortcut: 'Ctrl+S',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => activeDoc && saveDocument(activeDoc, false),
      },
      {
        id: 'save-pdf-as',
        label: 'Save PDF As...',
        category: 'File',
        shortcut: 'Ctrl+Shift+S',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => activeDoc && saveDocument(activeDoc, true),
      },
      {
        id: 'print-pdf',
        label: 'Print Preview (Size, Poster, N-Up & Booklet)',
        category: 'File',
        shortcut: 'Ctrl+P',
        keywords: 'print preview n-up booklet poster tile saddle stitch duplex grayscale sheets',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => setShowPrintPreview(true),
      },
      {
        id: 'toggle-annotate',
        label: showAnnotationBar ? 'Hide Annotation Bar' : 'Show Annotation Bar',
        category: 'Annotate',
        keywords: 'markup highlight stamp sign redact image',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => setShowAnnotationBar((s) => !s),
      },
      {
        id: 'toggle-hand',
        label: activeTool === 'hand' ? 'Switch to Select Tool' : 'Enable Hand Pan Tool',
        category: 'View',
        shortcut: 'Space',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => setActiveTool((t) => (t === 'hand' ? 'select' : 'hand')),
      },
      {
        id: 'toggle-reading-ruler',
        label: showReadingRuler ? 'Disable Reading Focus Ruler' : 'Enable Reading Focus Ruler',
        category: 'View',
        keywords: 'guide line highlight band dyslexic focus',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () =>
          setShowReadingRuler((s) => {
            if (s) setRulerOverlay(null);
            return !s;
          }),
      },
      {
        id: 'cycle-page-filter',
        label: 'Cycle Page Color Filter (Normal / Night Invert / Sepia)',
        category: 'View',
        keywords: 'dark mode invert sepia contrast',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: cyclePageFilter,
      },
      {
        id: 'toggle-search',
        label: 'Find Text in Document',
        category: 'Navigate',
        shortcut: 'Ctrl+F',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => setShowSearchBar(true),
      },
      {
        id: 'toggle-read-aloud',
        label: showReadAloud ? 'Hide Read Aloud' : 'Read Current Page Aloud',
        category: 'Read',
        keywords: 'tts speech voice',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => setShowReadAloud((s) => !s),
      },
      {
        id: 'toggle-auto-scroll',
        label: showAutoScroll ? 'Close Auto-Scroll Mode' : 'Start Auto-Scroll Reading Mode',
        category: 'Read',
        keywords: 'scroll teleprompter handsfree speed',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => {
          setShowAutoScroll((s) => !s);
          setAutoScrollPlaying(true);
        },
      },
      {
        id: 'detect-computer-fonts',
        label: 'Detect Installed Computer Fonts',
        category: 'Annotate',
        keywords: 'fonts system ttf otf typography',
        run: handleDetectSystemFonts,
      },
      {
        id: 'presentation',
        label: 'Start Presentation Slideshow',
        category: 'View',
        shortcut: 'F5',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => setIsPresenting(true),
      },
      {
        id: 'organize-pages',
        label: 'Organize, Duplicate & Insert Blank Pages',
        category: 'Toolkit',
        keywords: 'reorder blank duplicate rotate compress',
        run: () => setPageToolsInitialTab(activeDoc ? 'organize' : 'merge'),
      },
      {
        id: 'crop-pages',
        label: 'Crop PDF Pages',
        category: 'Toolkit',
        keywords: 'trim margins cropbox resize',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => setPageToolsInitialTab('crop'),
      },
      {
        id: 'watermark-pages',
        label: 'Watermark, Header, Footer & Page Numbers',
        category: 'Toolkit',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => setPageToolsInitialTab('watermark'),
      },
      {
        id: 'compare-pdfs',
        label: 'Compare Two PDFs Side by Side',
        category: 'Toolkit',
        keywords: 'diff compare side-by-side sync scroll',
        run: () => setShowCompareModal(true),
      },
      {
        id: 'sanitize-redact',
        label: 'Sanitize, Flatten & Redact PDF',
        category: 'Privacy',
        keywords: 'metadata scrub flatten redact attachments',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => setPageToolsInitialTab('privacy'),
      },
      {
        id: 'edit-metadata',
        label: 'Edit PDF Metadata & Outline Bookmarks',
        category: 'File',
        keywords: 'metadata title author subject keywords outline bookmarks toc',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => setPageToolsInitialTab('metadata'),
      },
      {
        id: 'protect-pdf',
        label: 'Password Protect & Encrypt PDF',
        category: 'Privacy',
        keywords: 'password encrypt lock permissions security rc4',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => setPageToolsInitialTab('security'),
      },
      {
        id: 'unlock-pdf',
        label: 'Unlock / Remove PDF Password',
        category: 'Privacy',
        keywords: 'unlock decrypt remove password security rc4',
        run: () => setPageToolsInitialTab('security'),
      },
      {
        id: 'export-doc-txt',
        label: 'Export Full Document Text (.txt)',
        category: 'File',
        keywords: 'plain text extract dump',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => handleExportDocumentText('txt'),
      },
      {
        id: 'export-doc-md',
        label: 'Export Full Document Markdown (.md)',
        category: 'File',
        keywords: 'markdown extract dump',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => handleExportDocumentText('md'),
      },
      {
        id: 'toggle-all-tools',
        label: showAllToolsDrawer ? 'Hide All Tools Drawer' : 'Open All Tools Drawer',
        category: 'View',
        keywords: 'acrobat tools menu home drawer',
        run: () => setShowAllToolsDrawer((s) => !s),
      },
      {
        id: 'form-builder',
        label: 'Prepare Form (Add Interactive Form Fields)',
        category: 'Tools',
        keywords: 'acroform create field text checkbox dropdown',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => setPageToolsInitialTab('forms'),
      },
      {
        id: 'export-convert',
        label: 'Export & Flatten (PNG, JPEG, ZIP, TXT)',
        category: 'Tools',
        keywords: 'export convert png jpeg jpg zip archive flatten lock',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => setPageToolsInitialTab('export'),
      },
      {
        id: 'area-snapshot',
        label: 'Area Snapshot Tool (Copy / Save Region)',
        category: 'Tools',
        keywords: 'screenshot snip capture copy image region',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => {
          setActiveTool('snapshot');
          showNotice('Drag across any PDF region to capture a snapshot');
        },
      },
      {
        id: 'comments-hub',
        label: 'Open Comments Review Hub (Threads & Export)',
        category: 'Annotate',
        keywords: 'comments review resolve replies status csv pdf summary',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => {
          setRightPanelTab('comments');
          setShowRightPanel(true);
        },
      },
      {
        id: 'toggle-inspector',
        label: showRightPanel ? 'Hide Document Inspector' : 'Open Document Inspector',
        category: 'View',
        keywords: 'annotations json markdown metadata export import',
        disabled: !activeDoc || Boolean(activeDoc.error),
        run: () => {
          if (showRightPanel && rightPanelTab === 'inspector') {
            setShowRightPanel(false);
          } else {
            setRightPanelTab('inspector');
            setShowRightPanel(true);
          }
        },
      },
      {
        id: 'export-annotations-json',
        label: 'Export Annotations Backup (JSON)',
        category: 'Annotate',
        disabled: !activeDoc || activeDoc.annotations.length === 0,
        run: () => {
          if (!activeDoc) return;
          const base = activeDoc.fileName.replace(/\.pdf$/i, '');
          const payload = {
            app: 'RJSP PDF Reader',
            version: desktopBridge.appVersion,
            fileName: activeDoc.fileName,
            pageCount: activeDoc.pageCount,
            exportedAt: new Date().toISOString(),
            annotations: activeDoc.annotations,
          };
          triggerBrowserDownload(
            new Blob([JSON.stringify(payload, null, 2)], {
              type: 'application/json;charset=utf-8',
            }),
            `${base}_annotations.json`
          );
          showNotice('Exported annotations JSON backup');
        },
      },
      {
        id: 'export-annotations-md',
        label: 'Export Annotations Summary (Markdown)',
        category: 'Annotate',
        disabled: !activeDoc || activeDoc.annotations.length === 0,
        run: () => {
          if (!activeDoc) return;
          const md = exportAnnotationsToMarkdown(
            activeDoc.fileName,
            activeDoc.pageCount,
            activeDoc.annotations
          );
          const base = activeDoc.fileName.replace(/\.pdf$/i, '');
          triggerBrowserDownload(
            new Blob([md], { type: 'text/markdown;charset=utf-8' }),
            `${base}_annotations.md`
          );
          showNotice('Exported annotations Markdown summary');
        },
      },
      {
        id: 'open-settings',
        label: 'Reader Settings & Shortcuts',
        category: 'Settings',
        run: () => setShowSettingsModal(true),
      },
    ],
    [
      activeDoc,
      activeTool,
      showAnnotationBar,
      showReadingRuler,
      showReadAloud,
      showAutoScroll,
      showRightPanel,
      handleTriggerOpenFile,
      handleDetectSystemFonts,
      handleExportDocumentText,
      saveDocument,
      cyclePageFilter,
      showNotice,
    ]
  );

  const acrobatMenus: MenuGroup[] = useMemo(
    () => [
      {
        id: 'file',
        label: 'File',
        items: [
          { label: 'Open PDF...', shortcut: 'Ctrl+O', onSelect: handleTriggerOpenFile },
          {
            label: 'Create PDF from Files...',
            onSelect: () => setPageToolsInitialTab('create'),
          },
          {
            label: 'Save',
            shortcut: 'Ctrl+S',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => activeDoc && saveDocument(activeDoc, false),
            separatorBefore: true,
          },
          {
            label: 'Save As...',
            shortcut: 'Ctrl+Shift+S',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => activeDoc && saveDocument(activeDoc, true),
          },
          {
            label: 'Print...',
            shortcut: 'Ctrl+P',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => setShowPrintPreview(true),
          },
          {
            label: 'Document Properties & Outline...',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => setPageToolsInitialTab('metadata'),
            separatorBefore: true,
          },
          {
            label: 'Export Text (.txt)',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => handleExportDocumentText('txt'),
          },
          {
            label: 'Export Markdown (.md)',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => handleExportDocumentText('md'),
          },
          {
            label: 'Close Tab',
            disabled: !activeDoc,
            onSelect: () => activeDoc && requestCloseTab(activeDoc.id),
            separatorBefore: true,
          },
        ],
      },
      {
        id: 'edit',
        label: 'Edit',
        items: [
          {
            label: 'Undo Annotation',
            shortcut: 'Ctrl+Z',
            disabled: activeHistory.past.length === 0,
            onSelect: handleUndo,
          },
          {
            label: 'Redo Annotation',
            shortcut: 'Ctrl+Y',
            disabled: activeHistory.future.length === 0,
            onSelect: handleRedo,
          },
          {
            label: 'Find in Document...',
            shortcut: 'Ctrl+F',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => setShowSearchBar(true),
            separatorBefore: true,
          },
          {
            label: 'Command Palette...',
            shortcut: 'Ctrl+K',
            onSelect: () => setShowCommandPalette(true),
          },
          {
            label: 'Preferences & Shortcuts...',
            onSelect: () => setShowSettingsModal(true),
            separatorBefore: true,
          },
        ],
      },
      {
        id: 'view',
        label: 'View',
        items: [
          {
            label: 'Zoom In',
            shortcut: 'Ctrl++',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => stepZoomActive('in'),
          },
          {
            label: 'Zoom Out',
            shortcut: 'Ctrl+-',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => stepZoomActive('out'),
          },
          {
            label: 'Fit Page',
            shortcut: 'Ctrl+0',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => setZoomForActive(1, 'fit-page'),
          },
          {
            label: 'Fit Width',
            shortcut: 'Ctrl+2',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => setZoomForActive(1, 'fit-width'),
          },
          {
            label: 'Continuous Scrolling',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () =>
              activeDoc &&
              setTabs((prev) =>
                prev.map((t) => (t.id === activeDoc.id ? { ...t, viewMode: 'continuous' } : t))
              ),
            separatorBefore: true,
          },
          {
            label: 'Single Page View',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () =>
              activeDoc &&
              setTabs((prev) =>
                prev.map((t) => (t.id === activeDoc.id ? { ...t, viewMode: 'single' } : t))
              ),
          },
          {
            label: 'Two-Page Spread',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () =>
              activeDoc &&
              setTabs((prev) =>
                prev.map((t) => (t.id === activeDoc.id ? { ...t, viewMode: 'two-page' } : t))
              ),
          },
          {
            label: 'Cycle Reading Tint (Standard / Invert / Sepia)',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: cyclePageFilter,
            separatorBefore: true,
          },
          {
            label: 'Presentation Slideshow',
            shortcut: 'F5',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => setIsPresenting(true),
          },
          {
            label: isFullScreen ? 'Exit Full Screen' : 'Enter Full Screen',
            shortcut: 'F11',
            onSelect: () => {
              const next = !isFullScreen;
              setIsFullScreen(next);
              desktopBridge.setFullScreen(next);
            },
          },
        ],
      },
      {
        id: 'tools',
        label: 'Tools',
        items: [
          {
            label: showAllToolsDrawer ? 'Hide All Tools Drawer' : 'All Tools Drawer',
            onSelect: () => setShowAllToolsDrawer((s) => !s),
          },
          {
            label: 'Prepare Form (Add Form Fields)...',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => setPageToolsInitialTab('forms'),
            separatorBefore: true,
          },
          {
            label: 'Export & Flatten (PNG / JPEG / ZIP)...',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => setPageToolsInitialTab('export'),
          },
          {
            label: 'Print Preview (N-Up Layout)...',
            shortcut: 'Ctrl+P',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => setShowPrintPreview(true),
          },
          {
            label: 'Area Snapshot Tool',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => {
              setActiveTool('snapshot');
              showNotice('Drag across any PDF region to capture a snapshot');
            },
          },
          {
            label: 'Organize & Compress Pages...',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => setPageToolsInitialTab('organize'),
            separatorBefore: true,
          },
          {
            label: 'Crop Pages...',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => setPageToolsInitialTab('crop'),
          },
          {
            label: 'Split / Extract Pages...',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => setPageToolsInitialTab('split'),
          },
          {
            label: 'Merge PDFs...',
            onSelect: () => setPageToolsInitialTab('merge'),
          },
          {
            label: 'Watermark, Header & Page Numbers...',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => setPageToolsInitialTab('watermark'),
            separatorBefore: true,
          },
          {
            label: 'Compare PDFs (Side-by-Side & Pixel Diff)...',
            onSelect: () => setShowCompareModal(true),
          },
          {
            label: 'Metadata & Outline Bookmarks...',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => setPageToolsInitialTab('metadata'),
          },
          {
            label: 'Protect / Unlock Password...',
            onSelect: () => setPageToolsInitialTab('security'),
            separatorBefore: true,
          },
          {
            label: 'Sanitize, Redact & Flatten...',
            disabled: !activeDoc || Boolean(activeDoc.error),
            onSelect: () => setPageToolsInitialTab('privacy'),
          },
          {
            label: 'Detect Installed Computer Fonts',
            onSelect: () => {
              void handleDetectSystemFonts();
            },
            separatorBefore: true,
          },
        ],
      },
      {
        id: 'help',
        label: 'Help',
        items: [
          {
            label: 'Command Palette',
            shortcut: 'Ctrl+K',
            onSelect: () => setShowCommandPalette(true),
          },
          {
            label: 'Keyboard Shortcuts & About...',
            onSelect: () => setShowSettingsModal(true),
          },
        ],
      },
    ],
    [
      activeDoc,
      activeHistory.past.length,
      activeHistory.future.length,
      isFullScreen,
      handleTriggerOpenFile,
      handleExportDocumentText,
      handleUndo,
      handleRedo,
      handleDetectSystemFonts,
      saveDocument,
      stepZoomActive,
      setZoomForActive,
      cyclePageFilter,
    ]
  );

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
      style={{ fontSize: settings.uiFontScale === 100 ? undefined : `${settings.uiFontScale}%` }}
      className={`relative flex h-screen w-screen flex-col overflow-hidden bg-[#ececec] text-[#1f1f1f] dark:bg-[#1e1e1e] dark:text-[#ebebeb] ${
        settings.uiDensity === 'compact' ? 'ui-density-compact' : ''
      } ${settings.highContrastUi ? 'ui-high-contrast' : ''}`}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        multiple
        onChange={handleFileInputChange}
        className="hidden"
      />

      {/* Top Window Title Bar with Acrobat-style Menu Bar */}
      {!isFullScreen && (
        <TitleBar
          activeDoc={activeDoc}
          isDesktop={desktopBridge.isDesktop}
          appVersion={desktopBridge.appVersion}
          buildKitSizeLabel={buildKitSizeLabel}
          buildKitProgress={buildKitProgress}
          windowState={windowState}
          theme={settings.theme}
          resolvedDark={resolvedDark}
          menus={acrobatMenus}
          onCycleTheme={() => {
            const order: ReaderSettings['theme'][] = ['dark', 'light', 'system'];
            const next = order[(order.indexOf(settings.theme) + 1) % order.length];
            updateSettings({ theme: next });
          }}
          onOpenSettings={() => setShowSettingsModal(true)}
          onDownloadBuildKit={handleDownloadBuildKit}
          onMinimize={() => desktopBridge.minimizeWindow()}
          onToggleMaximize={() => desktopBridge.toggleMaximizeWindow()}
          onCloseWindow={() => desktopBridge.closeWindow()}
        />
      )}

      {/* Document Tab Strip */}
      {tabs.length > 0 && !isFullScreen && (
        <div
          className="no-print flex h-8 shrink-0 items-center gap-1 overflow-x-auto border-b border-[#d4d4d4] bg-[#e6e6e6] px-2 dark:border-[#3c3c3c] dark:bg-[#232323]"
          role="tablist"
          aria-label="Open PDF Documents"
        >
          {tabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                className={`group flex h-6.5 max-w-[220px] shrink-0 items-center gap-1.5 rounded-t-md border-b-2 px-2.5 text-xs transition-colors ${
                  isActive
                    ? 'border-[var(--accent-color)] bg-white font-medium text-[#111111] shadow-xs dark:bg-[#323232] dark:text-white'
                    : 'border-transparent text-[#555555] hover:bg-[#dcdcdc] dark:text-[#a8a8a8] dark:hover:bg-[#2c2c2c]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveTabId(tab.id)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-left cursor-pointer"
                >
                  <FileText className="h-3 w-3 shrink-0 text-[var(--accent-color)]" />
                  <span className="truncate">{tab.fileName}</span>
                  {tab.dirty && (
                    <span className="text-[var(--accent-color)]" title="Modified">
                      *
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => requestCloseTab(tab.id)}
                  aria-label={`Close ${tab.fileName}`}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-300/60 hover:text-slate-900 dark:hover:bg-[#353b48] dark:hover:text-white cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            onClick={handleTriggerOpenFile}
            aria-label="Open another PDF in new tab"
            title="Open PDF in New Tab (Ctrl+O)"
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-300/60 dark:text-[#9ca3af] dark:hover:bg-[#252932] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Toolbar + Annotation Bar + Find Bar */}
      <MainToolbar
        activeDoc={activeDoc}
        showLeftSidebar={showLeftSidebar}
        showRightPanel={showRightPanel}
        showAnnotationBar={showAnnotationBar}
        showSearchBar={showSearchBar}
        showReadAloud={showReadAloud}
        showAutoScroll={showAutoScroll}
        showReadingRuler={showReadingRuler}
        isFullScreen={isFullScreen}
        pageFilter={settings.pageFilter}
        canUndo={activeHistory.past.length > 0}
        canRedo={activeHistory.future.length > 0}
        activeTool={activeTool}
        annotationColor={annotationColor}
        annotationOpacity={annotationOpacity}
        annotationStroke={annotationStroke}
        annotationFontFamily={annotationFontFamily}
        annotationFontSize={annotationFontSize}
        annotationFontBold={annotationFontBold}
        annotationFontItalic={annotationFontItalic}
        annotationTextAlign={annotationTextAlign}
        annotationBgColor={annotationBgColor}
        systemFonts={systemFonts}
        selectedAnnotationId={selectedAnnotationId}
        searchQuery={searchQuery}
        searchCaseSensitive={searchCaseSensitive}
        searchMatchIndex={searchMatchIdx}
        searchTotalMatches={searchMatches.length}
        searchMatches={searchMatches}
        onOpenFile={handleTriggerOpenFile}
        onSave={() => activeDoc && saveDocument(activeDoc, false)}
        onSaveAs={() => activeDoc && saveDocument(activeDoc, true)}
        onPrint={() => (activeDoc && !activeDoc.error ? setShowPrintPreview(true) : desktopBridge.printCurrentView())}
        onOpenPageTools={() => setPageToolsInitialTab(activeDoc ? 'organize' : 'merge')}
        onCreatePdf={() => setPageToolsInitialTab('create')}
        onGoToPage={goToPage}
        onZoomStep={stepZoomActive}
        onSetZoom={setZoomForActive}
        onChangeViewMode={(mode: ViewMode) =>
          activeDoc &&
          setTabs((prev) =>
            prev.map((t) => (t.id === activeDoc.id ? { ...t, viewMode: mode } : t))
          )
        }
        onRotate={(delta) => {
          if (!activeDoc) return;
          const p = activeDoc.currentPage;
          const cur = activeDoc.pageRotations[p] ?? 0;
          const nextRot = (cur + delta + 360) % 360;
          setTabs((prev) =>
            prev.map((t) =>
              t.id === activeDoc.id
                ? {
                    ...t,
                    dirty: true,
                    pageRotations: { ...t.pageRotations, [p]: nextRot },
                  }
                : t
            )
          );
        }}
        onCyclePageFilter={cyclePageFilter}
        onToggleLeftSidebar={() => setShowLeftSidebar((s) => !s)}
        onToggleRightPanel={() => setShowRightPanel((s) => !s)}
        onToggleAnnotationBar={() => setShowAnnotationBar((s) => !s)}
        onToggleSearchBar={() => setShowSearchBar((s) => !s)}
        onToggleReadAloud={() => setShowReadAloud((s) => !s)}
        onToggleAutoScroll={() => {
          setShowAutoScroll((s) => {
            const next = !s;
            if (next) setAutoScrollPlaying(true);
            return next;
          });
        }}
        onToggleReadingRuler={() =>
          setShowReadingRuler((s) => {
            if (s) setRulerOverlay(null);
            return !s;
          })
        }
        onOpenCommandPalette={() => setShowCommandPalette(true)}
        onOpenCompare={() => setShowCompareModal(true)}
        onStartPresentation={() => activeDoc && !activeDoc.error && setIsPresenting(true)}
        onToggleFullScreen={() => {
          const next = !isFullScreen;
          setIsFullScreen(next);
          desktopBridge.setFullScreen(next);
        }}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onOpenSignatureModal={() => setShowSignatureModal(true)}
        onInsertImage={handleInsertImage}
        onInsertStamp={handleInsertStamp}
        onSelectTool={setActiveTool}
        onChangeAnnotationColor={setAnnotationColor}
        onChangeAnnotationOpacity={setAnnotationOpacity}
        onChangeAnnotationStroke={setAnnotationStroke}
        onChangeAnnotationFontFamily={setAnnotationFontFamily}
        onChangeAnnotationFontSize={(size) => {
          setAnnotationFontSize(size);
          if (selectedAnnotationId) {
            const sel = activeDoc?.annotations.find((a) => a.id === selectedAnnotationId);
            if (sel?.type === 'text') commitUpdateAnnotation(sel.id, { fontSize: size }, true);
          }
        }}
        onChangeAnnotationFontBold={(bold) => {
          setAnnotationFontBold(bold);
          if (selectedAnnotationId) {
            const sel = activeDoc?.annotations.find((a) => a.id === selectedAnnotationId);
            if (sel?.type === 'text') commitUpdateAnnotation(sel.id, { fontBold: bold }, true);
          }
        }}
        onChangeAnnotationFontItalic={(italic) => {
          setAnnotationFontItalic(italic);
          if (selectedAnnotationId) {
            const sel = activeDoc?.annotations.find((a) => a.id === selectedAnnotationId);
            if (sel?.type === 'text') commitUpdateAnnotation(sel.id, { fontItalic: italic }, true);
          }
        }}
        onChangeAnnotationTextAlign={(align) => {
          setAnnotationTextAlign(align);
          if (selectedAnnotationId) {
            const sel = activeDoc?.annotations.find((a) => a.id === selectedAnnotationId);
            if (sel?.type === 'text') commitUpdateAnnotation(sel.id, { textAlign: align }, true);
          }
        }}
        onChangeAnnotationBgColor={(bg) => {
          setAnnotationBgColor(bg);
          if (selectedAnnotationId) {
            const sel = activeDoc?.annotations.find((a) => a.id === selectedAnnotationId);
            if (sel?.type === 'text') {
              commitUpdateAnnotation(sel.id, { backgroundColor: bg }, true);
            }
          }
        }}
        onDetectSystemFonts={handleDetectSystemFonts}
        onUploadFontFile={handleUploadFontFile}
        onDeleteSelectedAnnotation={() =>
          selectedAnnotationId && commitDeleteAnnotation(selectedAnnotationId)
        }
        onSearchQueryChange={setSearchQuery}
        onToggleCaseSensitive={() => setSearchCaseSensitive((s) => !s)}
        onSearchNavigate={navigateSearch}
        onSelectSearchMatch={(idx) => {
          if (idx >= 0 && idx < searchMatches.length) {
            setSearchMatchIdx(idx);
            goToPage(searchMatches[idx].pageNumber);
          }
        }}
      />

      {showReadAloud && activeDoc && !activeDoc.error && (
        <ReadAloudBar
          pageNumber={activeDoc.currentPage}
          pageCount={activeDoc.pageCount}
          pageText={activePageText}
          defaultRate={settings.readAloudRate}
          onAdvancePage={goToPage}
          onClose={() => setShowReadAloud(false)}
        />
      )}

      {showAutoScroll && activeDoc && !activeDoc.error && (
        <div
          className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-100 px-3 py-1.5 text-xs dark:border-[#2d323d] dark:bg-[#191c22]"
          data-testid="auto-scroll-bar"
        >
          <div className="flex items-center gap-2">
            <ChevronsDown className="h-3.5 w-3.5 text-[var(--accent-color)]" />
            <span className="font-semibold text-slate-800 dark:text-[#eef0f3]">Auto-Scroll</span>
            <button
              type="button"
              onClick={() => setAutoScrollPlaying((p) => !p)}
              className="inline-flex h-6 items-center gap-1 rounded bg-[var(--accent-color)] px-2.5 text-[11px] font-semibold text-white cursor-pointer"
            >
              {autoScrollPlaying ? (
                <>
                  <Pause className="h-3 w-3" /> Pause
                </>
              ) : (
                <>
                  <Play className="h-3 w-3" /> Resume
                </>
              )}
            </button>
            <div className="flex items-center gap-1">
              {([0.5, 1, 2, 3] as const).map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => setAutoScrollSpeed(spd)}
                  className={`h-6 rounded px-2 font-mono-tabular text-[11px] cursor-pointer ${
                    autoScrollSpeed === spd
                      ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-color)] ring-1 ring-[var(--accent-color)]/40'
                      : 'text-slate-600 hover:bg-slate-200 dark:text-[#9ca3af] dark:hover:bg-[#2a2f3a]'
                  }`}
                >
                  {spd}x
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowAutoScroll(false)}
            aria-label="Close Auto-Scroll"
            className="rounded p-1 text-slate-500 hover:bg-slate-200 dark:text-[#9ca3af] dark:hover:bg-[#2a2f3a] cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Split Workspace (Adobe Acrobat 3-Column Layout with Vertical Tool Rails) */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Acrobat Far-Left Vertical Quick-Tools Rail */}
        {activeDoc && !isFullScreen && !activeDoc.error && settings.showLeftToolRail && (
          <nav
            aria-label="Quick PDF Tools"
            data-testid="acrobat-left-rail"
            className="no-print flex w-11 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-[#d4d4d4] bg-[#f4f4f4] py-2 dark:border-[#3c3c3c] dark:bg-[#262626]"
          >
            {[
              {
                id: 'all-tools',
                title: 'All Tools Drawer',
                icon: LayoutGrid,
                active: showAllToolsDrawer,
                onClick: () => setShowAllToolsDrawer((s) => !s),
              },
              {
                id: 'select',
                title: 'Select Tool',
                icon: MousePointer2,
                active: activeTool === 'select',
                onClick: () => setActiveTool('select'),
                dividerBefore: true,
              },
              {
                id: 'hand',
                title: 'Hand Pan Tool (Space)',
                icon: Hand,
                active: activeTool === 'hand',
                onClick: () => setActiveTool('hand'),
              },
              {
                id: 'snapshot',
                title: 'Area Snapshot (Copy / Save Region)',
                icon: Camera,
                active: activeTool === 'snapshot',
                onClick: () => {
                  setActiveTool('snapshot');
                  showNotice('Drag across any PDF region to capture a snapshot');
                },
              },
              {
                id: 'comment',
                title: 'Comment & Annotate',
                icon: MessageSquarePlus,
                active: showAnnotationBar,
                onClick: () => setShowAnnotationBar((s) => !s),
                dividerBefore: true,
              },
              {
                id: 'text',
                title: 'Add Rich Text Box',
                icon: Type,
                active: activeTool === 'text',
                onClick: () => {
                  setShowAnnotationBar(true);
                  setActiveTool('text');
                },
              },
              {
                id: 'highlight',
                title: 'Highlight Text',
                icon: Highlighter,
                active: activeTool === 'highlight',
                onClick: () => {
                  setShowAnnotationBar(true);
                  setActiveTool('highlight');
                },
              },
              {
                id: 'forms',
                title: 'Prepare Form (Add Form Fields)',
                icon: FormInput,
                active: pageToolsInitialTab === 'forms',
                onClick: () => setPageToolsInitialTab('forms'),
                dividerBefore: true,
              },
              {
                id: 'sign',
                title: 'Fill & Sign',
                icon: FileSignature,
                active: showSignatureModal,
                onClick: () => setShowSignatureModal(true),
              },
              {
                id: 'redact',
                title: 'Mark for Redaction',
                icon: EyeOff,
                active: activeTool === 'redact',
                onClick: () => {
                  setShowAnnotationBar(true);
                  setActiveTool('redact');
                },
              },
              {
                id: 'crop',
                title: 'Crop Pages',
                icon: Crop,
                active: pageToolsInitialTab === 'crop',
                onClick: () => setPageToolsInitialTab('crop'),
                dividerBefore: true,
              },
              {
                id: 'organize',
                title: 'Organize & Compress Pages',
                icon: Layers,
                active: pageToolsInitialTab === 'organize',
                onClick: () => setPageToolsInitialTab('organize'),
              },
              {
                id: 'export',
                title: 'Export & Flatten (PNG, JPEG, ZIP)',
                icon: ImageDown,
                active: pageToolsInitialTab === 'export',
                onClick: () => setPageToolsInitialTab('export'),
              },
              {
                id: 'print-preview',
                title: 'Print Preview (Poster, N-Up & Booklet)',
                icon: Printer,
                active: showPrintPreview,
                onClick: () => setShowPrintPreview(true),
              },
              {
                id: 'compare',
                title: 'Compare PDFs (Side-by-Side & Pixel Diff)',
                icon: GitCompareArrows,
                active: showCompareModal,
                onClick: () => setShowCompareModal(true),
              },
              {
                id: 'metadata',
                title: 'Edit Metadata & Outline Bookmarks',
                icon: BookMarked,
                active: pageToolsInitialTab === 'metadata',
                onClick: () => setPageToolsInitialTab('metadata'),
              },
              {
                id: 'security',
                title: 'Protect & Unlock PDF',
                icon: Lock,
                active: pageToolsInitialTab === 'security',
                onClick: () => setPageToolsInitialTab('security'),
              },
            ].map((tool) => {
              const Icon = tool.icon;
              return (
                <React.Fragment key={tool.id}>
                  {tool.dividerBefore && (
                    <div className="my-1 h-px w-6 bg-[#d4d4d4] dark:bg-[#3e3e3e]" />
                  )}
                  <button
                    type="button"
                    title={tool.title}
                    aria-label={tool.title}
                    aria-pressed={tool.active}
                    onClick={tool.onClick}
                    className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-all duration-150 active:scale-95 cursor-pointer ${
                      tool.active
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-color)]'
                        : 'text-[#525252] hover:bg-[#e2e2e2] hover:text-[#111111] dark:text-[#b4b4b4] dark:hover:bg-[#363636] dark:hover:text-white'
                    }`}
                  >
                    {tool.active && (
                      <span className="absolute top-1.5 bottom-1.5 -left-[6px] w-[3px] rounded-r bg-[var(--accent-color)]" />
                    )}
                    <Icon className="h-4 w-4" />
                  </button>
                </React.Fragment>
              );
            })}
          </nav>
        )}

        {/* Left Navigation Sidebar */}
        {/* Acrobat-style Collapsible All Tools Drawer */}
        {showAllToolsDrawer && !isFullScreen && (
          <AllToolsDrawer
            hasDoc={Boolean(activeDoc && !activeDoc.error)}
            onClose={() => setShowAllToolsDrawer(false)}
            onSelectAction={(actionId) => {
              setShowAllToolsDrawer(false);
              switch (actionId) {
                case 'comment':
                  setShowAnnotationBar(true);
                  setRightPanelTab('comments');
                  setShowRightPanel(true);
                  break;
                case 'comments-hub':
                  setRightPanelTab('comments');
                  setShowRightPanel(true);
                  break;
                case 'text':
                  setShowAnnotationBar(true);
                  setActiveTool('text');
                  break;
                case 'highlight':
                  setShowAnnotationBar(true);
                  setActiveTool('highlight');
                  break;
                case 'image':
                  setShowAnnotationBar(true);
                  setActiveTool('image');
                  break;
                case 'stamp':
                  setShowAnnotationBar(true);
                  setActiveTool('stamp');
                  break;
                case 'snapshot':
                  setActiveTool('snapshot');
                  showNotice('Drag across any PDF region to capture a snapshot');
                  break;
                case 'forms':
                  setPageToolsInitialTab('forms');
                  break;
                case 'export':
                  setPageToolsInitialTab('export');
                  break;
                case 'print':
                  setShowPrintPreview(true);
                  break;
                case 'sign':
                  setShowSignatureModal(true);
                  break;
                case 'organize':
                case 'crop':
                case 'split':
                case 'merge':
                case 'create':
                case 'metadata':
                case 'security':
                case 'privacy':
                case 'watermark':
                  setPageToolsInitialTab(actionId);
                  break;
                case 'compare':
                  setShowCompareModal(true);
                  break;
                case 'search':
                  setShowSearchBar(true);
                  break;
                case 'preferences':
                  setShowSettingsModal(true);
                  break;
              }
            }}
          />
        )}

        {activeDoc && showLeftSidebar && !isFullScreen && !activeDoc.error && (
          <LeftSidebar
            doc={activeDoc}
            proxy={activeProxy}
            activeTab={sidebarTab}
            thumbnailQuality={settings.thumbnailQuality}
            onChangeTab={setSidebarTab}
            onSelectPage={goToPage}
            onAddBookmark={() => {
              const label = `Section · Page ${activeDoc.currentPage}`;
              const bm = {
                id: `bm-${Date.now()}`,
                pageNumber: activeDoc.currentPage,
                label,
                createdAt: new Date().toISOString(),
              };
              setTabs((prev) =>
                prev.map((t) =>
                  t.id === activeDoc.id
                    ? { ...t, dirty: true, bookmarks: [...t.bookmarks, bm] }
                    : t
                )
              );
              showNotice(`Bookmarked page ${activeDoc.currentPage}`);
            }}
            onRenameBookmark={(bmId, newLabel) => {
              setTabs((prev) =>
                prev.map((t) =>
                  t.id === activeDoc.id
                    ? {
                        ...t,
                        dirty: true,
                        bookmarks: t.bookmarks.map((b) =>
                          b.id === bmId ? { ...b, label: newLabel } : b
                        ),
                      }
                    : t
                )
              );
              showNotice('Bookmark renamed');
            }}
            onDeleteBookmark={(bmId) => {
              setTabs((prev) =>
                prev.map((t) =>
                  t.id === activeDoc.id
                    ? { ...t, dirty: true, bookmarks: t.bookmarks.filter((b) => b.id !== bmId) }
                    : t
                )
              );
            }}
          />
        )}

        {/* Center Document Viewport OR Welcome View */}
        {!activeDoc ? (
          <WelcomeView
            isDesktop={desktopBridge.isDesktop}
            appVersion={desktopBridge.appVersion}
            buildKitSizeLabel={buildKitSizeLabel}
            buildKitFileCount={BUILD_KIT_MANIFEST.fileCount}
            buildKitProgress={buildKitProgress}
            recentFiles={recentFiles}
            recentCacheStats={recentCacheStats}
            onOpenFile={handleTriggerOpenFile}
            onOpenSample={handleOpenSample}
            onOpenCreatePdf={() => setPageToolsInitialTab('create')}
            onOpenPageTools={() => setPageToolsInitialTab('merge')}
            onDownloadBuildKit={handleDownloadBuildKit}
            onOpenRecentHint={handleOpenRecent}
            onRemoveRecent={handleRemoveRecent}
            onClearRecentCache={handleClearRecentCache}
          />
        ) : activeDoc.error ? (
          <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            <AlertCircle className="mb-3 h-10 w-10 text-red-500" />
            <h2 className="font-display text-base font-semibold">Unable to Open Document</h2>
            <p className="mt-1 max-w-md text-xs text-slate-600 dark:text-[#9ca3af]">
              {activeDoc.error}
            </p>
            <button
              type="button"
              onClick={() => closeTabImmediately(activeDoc.id)}
              className="mt-4 rounded-lg bg-[var(--accent-color)] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              Close Tab
            </button>
          </div>
        ) : (
          <div className="relative flex min-w-0 flex-1 overflow-hidden">
          <main
            ref={viewportRef}
            onScroll={handleViewportScroll}
            onWheel={handleWheel}
            onPointerMove={(e) => {
              if (!showReadingRuler || !viewportRef.current) return;
              const rect = viewportRef.current.getBoundingClientRect();
              const clampedY = Math.max(rect.top, Math.min(rect.bottom, e.clientY));
              setRulerOverlay({
                top: rect.top,
                left: rect.left,
                width: rect.width,
                height: rect.height,
                y: clampedY,
              });
            }}
            onPointerLeave={() => {
              if (showReadingRuler) setRulerOverlay(null);
            }}
            onPointerDown={(e) => {
              const shouldPan =
                e.button === 1 || ((activeTool === 'hand' || spacePanning) && e.button === 0);
              if (!shouldPan || !viewportRef.current) return;
              e.preventDefault();
              panRef.current = {
                startX: e.clientX,
                startY: e.clientY,
                scrollLeft: viewportRef.current.scrollLeft,
                scrollTop: viewportRef.current.scrollTop,
              };
              setIsPanning(true);
            }}
            onClick={() => setSelectedAnnotationId(null)}
            data-testid="pdf-viewport"
            className={`print-only-container relative flex-1 overflow-auto bg-[#e3e3e3] p-6 pb-20 dark:bg-[#1e1e1e] ${
              isPanning
                ? 'cursor-grabbing select-none'
                : activeTool === 'hand' || spacePanning
                ? 'cursor-grab select-none'
                : ''
            }`}
          >
            {/* Reading Focus Ruler Overlay */}
            {showReadingRuler && rulerOverlay && (
              <div
                className="no-print pointer-events-none fixed z-30 overflow-hidden"
                data-testid="reading-focus-ruler"
                style={{
                  top: rulerOverlay.top,
                  left: rulerOverlay.left,
                  width: rulerOverlay.width,
                  height: rulerOverlay.height,
                }}
              >
                <div
                  className="absolute inset-x-0 top-0"
                  style={{
                    height: Math.max(
                      0,
                      rulerOverlay.y - rulerOverlay.top - settings.readingRulerHeight / 2
                    ),
                    backgroundColor: `rgba(0,0,0,${settings.readingRulerOpacity})`,
                  }}
                />
                <div
                  className="absolute inset-x-0 border-y border-[var(--accent-color)]/70 bg-[var(--accent-color)]/10"
                  style={{
                    top: Math.max(
                      0,
                      rulerOverlay.y - rulerOverlay.top - settings.readingRulerHeight / 2
                    ),
                    height: settings.readingRulerHeight,
                  }}
                />
                <div
                  className="absolute inset-x-0 bottom-0"
                  style={{
                    top: Math.min(
                      rulerOverlay.height,
                      rulerOverlay.y - rulerOverlay.top + settings.readingRulerHeight / 2
                    ),
                    backgroundColor: `rgba(0,0,0,${settings.readingRulerOpacity})`,
                  }}
                />
              </div>
            )}
            {/* Copy + Quick Markup Selected Text Floating Bar */}
            {selectionFloatingText && (
              <div
                className="no-print sticky top-2 z-30 mx-auto mb-2 flex w-fit flex-wrap items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs shadow-lg dark:border-[#39404e] dark:bg-[#242831]"
                data-testid="selection-quick-bar"
              >
                <span className="max-w-[160px] truncate text-slate-600 dark:text-[#b4bac4]">
                  {selectionFloatingText}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(selectionFloatingText);
                    showNotice('Copied selected text');
                  }}
                  className="inline-flex items-center gap-1 rounded bg-[var(--accent-color)] px-2 py-0.5 text-[11px] font-semibold text-white cursor-pointer"
                >
                  <Copy className="h-3 w-3" />
                  Copy
                </button>
                {selectionSnap && (
                  <>
                    <div className="h-3.5 w-px bg-slate-300 dark:bg-[#3a4150]" />
                    <button
                      type="button"
                      onClick={() => applySelectionQuickMarkup('highlight')}
                      title="Highlight selected text"
                      className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-amber-400/20 dark:text-[#e2e5ea] cursor-pointer"
                    >
                      <Highlighter className="h-3 w-3 text-amber-400" />
                      Highlight
                    </button>
                    <button
                      type="button"
                      onClick={() => applySelectionQuickMarkup('underline')}
                      title="Underline selected text"
                      className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-sky-400/20 dark:text-[#e2e5ea] cursor-pointer"
                    >
                      <Underline className="h-3 w-3 text-sky-400" />
                      Underline
                    </button>
                    <button
                      type="button"
                      onClick={() => applySelectionQuickMarkup('strikethrough')}
                      title="Strikethrough selected text"
                      className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-rose-400/20 dark:text-[#e2e5ea] cursor-pointer"
                    >
                      <Strikethrough className="h-3 w-3 text-rose-400" />
                      Strike
                    </button>
                    <button
                      type="button"
                      onClick={() => applySelectionQuickMarkup('note')}
                      title="Attach sticky note to selection"
                      className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-emerald-400/20 dark:text-[#e2e5ea] cursor-pointer"
                    >
                      <StickyNote className="h-3 w-3 text-emerald-400" />
                      Note
                    </button>
                    <button
                      type="button"
                      onClick={() => applySelectionQuickMarkup('redact')}
                      title="Mark selected text for redaction"
                      className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-rose-500 hover:bg-rose-500/15 cursor-pointer"
                    >
                      <EyeOff className="h-3 w-3" />
                      Redact
                    </button>
                  </>
                )}
              </div>
            )}

            <div className={`mx-auto flex min-h-full w-fit flex-col items-center ${getPageGapClass(settings.pageGap)}`}>
              {activeProxy &&
                pageRows.map((row, rIdx) => (
                  <div key={`row-${rIdx}-${row.join('-')}`} className={`flex items-start ${getPageGapClass(settings.pageGap)}`}>
                    {row.map((pageNum) => {
                      const dim = activeDoc.pageDimensions[pageNum - 1] ?? {
                        width: 612,
                        height: 792,
                      };
                      return (
                        <PdfPageView
                          key={`${activeDoc.id}-p${pageNum}`}
                          proxy={activeProxy}
                          pageNumber={pageNum}
                          baseWidth={dim.width}
                          baseHeight={dim.height}
                          zoom={activeDoc.zoom}
                          rotation={activeDoc.pageRotations[pageNum] ?? 0}
                          pageFilter={settings.pageFilter}
                          isWithinWindow={
                            activeDoc.viewMode === 'single'
                              ? pageNum === activeDoc.currentPage
                              : visibleWindow.has(pageNum)
                          }
                          activeTool={spacePanning ? 'hand' : activeTool}
                          annotationColor={annotationColor}
                          annotationOpacity={annotationOpacity}
                          annotationStroke={annotationStroke}
                          annotationFontFamily={annotationFontFamily}
                          annotationFontSize={annotationFontSize}
                          annotationFontBold={annotationFontBold}
                          annotationFontItalic={annotationFontItalic}
                          annotationTextAlign={annotationTextAlign}
                          annotationBgColor={annotationBgColor}
                          annotations={activeDoc.annotations.filter(
                            (a) => a.pageNumber === pageNum
                          )}
                          formFields={activeDoc.formFields.filter(
                            (f) => f.pageNumber === pageNum
                          )}
                          formValues={activeDoc.formValues}
                          onChangeFormValue={handleChangeFormValue}
                          selectedAnnotationId={selectedAnnotationId}
                          searchQuery={showSearchBar ? searchQuery : ''}
                          searchCaseSensitive={searchCaseSensitive}
                          isSearchFocusPage={focusedSearchPage === pageNum}
                          onSelectAnnotation={setSelectedAnnotationId}
                          onAddAnnotation={commitAddAnnotation}
                          onUpdateAnnotation={commitUpdateAnnotation}
                          onDeleteAnnotation={commitDeleteAnnotation}
                          onNavigatePage={goToPage}
                          defaultAuthorName={settings.defaultAuthorName}
                          showPageShadows={settings.showPageShadows}
                          showPageGrid={settings.showPageGrid}
                          warnExternalLinks={settings.warnExternalLinks}
                          onRequestExternalLink={(url) => setPendingExternalUrl(url)}
                          onSnapshotCaptured={(pageNumber, blob, widthPx, heightPx) => {
                            setCapturedSnapshot((prev) => {
                              if (prev?.url) URL.revokeObjectURL(prev.url);
                              return {
                                pageNumber,
                                blob,
                                url: URL.createObjectURL(blob),
                                widthPx,
                                heightPx,
                              };
                            });
                            setActiveTool('select');
                          }}
                        />
                      );
                    })}
                  </div>
                ))}
            </div>
            {/* Adobe Acrobat-style Floating Bottom-Center Reader HUD */}
            {!isFullScreen && settings.showFloatingHud && (
              <div
                data-testid="acrobat-floating-hud"
                onClick={(e) => e.stopPropagation()}
                className="no-print sticky bottom-3 z-25 mx-auto mt-6 flex w-fit items-center gap-1 rounded-full border border-[#c8c8c8] bg-white/95 px-2.5 py-1 text-[11px] text-[#222222] shadow-2xl backdrop-blur-sm dark:border-[#474747] dark:bg-[#2b2b2b]/95 dark:text-[#e6e6e6]"
              >
                <button
                  type="button"
                  title="Select Tool"
                  aria-label="HUD Select Tool"
                  onClick={() => setActiveTool('select')}
                  className={`rounded-full p-1.5 transition-colors cursor-pointer ${
                    activeTool === 'select'
                      ? 'bg-[var(--accent-color)] text-white'
                      : 'text-[#555555] hover:bg-[#e5e5e5] dark:text-[#bcbcbc] dark:hover:bg-[#3d3d3d]'
                  }`}
                >
                  <MousePointer2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="Hand Pan Tool"
                  aria-label="HUD Hand Pan Tool"
                  onClick={() => setActiveTool('hand')}
                  className={`rounded-full p-1.5 transition-colors cursor-pointer ${
                    activeTool === 'hand'
                      ? 'bg-[var(--accent-color)] text-white'
                      : 'text-[#555555] hover:bg-[#e5e5e5] dark:text-[#bcbcbc] dark:hover:bg-[#3d3d3d]'
                  }`}
                >
                  <Hand className="h-3.5 w-3.5" />
                </button>
                <div className="mx-1 h-4 w-px bg-[#d6d6d6] dark:bg-[#464646]" />
                <button
                  type="button"
                  disabled={activeDoc.currentPage <= 1}
                  onClick={() => goToPage(activeDoc.currentPage - 1)}
                  aria-label="HUD Previous Page"
                  className="rounded-full p-1 hover:bg-[#e5e5e5] disabled:opacity-35 dark:hover:bg-[#3d3d3d] cursor-pointer"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[44px] text-center font-mono-tabular font-medium">
                  {activeDoc.currentPage} / {activeDoc.pageCount}
                </span>
                <button
                  type="button"
                  disabled={activeDoc.currentPage >= activeDoc.pageCount}
                  onClick={() => goToPage(activeDoc.currentPage + 1)}
                  aria-label="HUD Next Page"
                  className="rounded-full p-1 hover:bg-[#e5e5e5] disabled:opacity-35 dark:hover:bg-[#3d3d3d] cursor-pointer"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
                <div className="mx-1 h-4 w-px bg-[#d6d6d6] dark:bg-[#464646]" />
                <button
                  type="button"
                  onClick={() => stepZoomActive('out')}
                  aria-label="HUD Zoom Out"
                  className="rounded-full p-1 hover:bg-[#e5e5e5] dark:hover:bg-[#3d3d3d] cursor-pointer"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="w-10 text-center font-mono-tabular font-medium">
                  {Math.round(activeDoc.zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => stepZoomActive('in')}
                  aria-label="HUD Zoom In"
                  className="rounded-full p-1 hover:bg-[#e5e5e5] dark:hover:bg-[#3d3d3d] cursor-pointer"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <div className="mx-1 h-4 w-px bg-[#d6d6d6] dark:bg-[#464646]" />
                <button
                  type="button"
                  title="Rotate Clockwise 90°"
                  aria-label="HUD Rotate Clockwise"
                  onClick={() => {
                    const p = activeDoc.currentPage;
                    const cur = activeDoc.pageRotations[p] ?? 0;
                    const nextRot = (cur + 90) % 360;
                    setTabs((prev) =>
                      prev.map((t) =>
                        t.id === activeDoc.id
                          ? { ...t, dirty: true, pageRotations: { ...t.pageRotations, [p]: nextRot } }
                          : t
                      )
                    );
                  }}
                  className="rounded-full p-1.5 hover:bg-[#e5e5e5] dark:hover:bg-[#3d3d3d] cursor-pointer"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="Full Screen (F11)"
                  aria-label="HUD Full Screen"
                  onClick={() => {
                    const next = !isFullScreen;
                    setIsFullScreen(next);
                    desktopBridge.setFullScreen(next);
                  }}
                  className="rounded-full p-1.5 hover:bg-[#e5e5e5] dark:hover:bg-[#3d3d3d] cursor-pointer"
                >
                  <Maximize className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </main>
          {!isFullScreen && (() => {
            const dim = activeDoc.pageDimensions[activeDoc.currentPage - 1] ?? {
              width: 612,
              height: 792,
            };
            const rot =
              ((activeDoc.rotation || 0) + (activeDoc.pageRotations[activeDoc.currentPage] ?? 0)) %
              360;
            const paper = formatPagePaperSize(dim.width, dim.height, rot);
            return (
              <div
                data-testid="paper-size-overlay"
                title={paper.detail}
                className="no-print absolute right-4 bottom-3 z-20 flex items-center gap-1.5 rounded border border-[#c8c8c8] bg-white/90 px-2 py-1 font-mono-tabular text-[11px] font-medium text-[#333333] shadow-md backdrop-blur-sm dark:border-[#474747] dark:bg-[#2b2b2b]/90 dark:text-[#dcdcdc]"
              >
                <span>{paper.label}</span>
              </div>
            );
          })()}
          </div>
        )}

        {/* Right Inspector Panel */}
        {activeDoc && showRightPanel && !isFullScreen && !activeDoc.error && (
          <RightInspector
            doc={activeDoc}
            selectedAnnotationId={selectedAnnotationId}
            systemFonts={systemFonts}
            defaultAuthorName={settings.defaultAuthorName}
            activeTab={rightPanelTab}
            onTabChange={setRightPanelTab}
            onNotice={showNotice}
            onDetectSystemFonts={handleDetectSystemFonts}
            onSelectAnnotation={(ann) => {
              setSelectedAnnotationId(ann.id);
              goToPage(ann.pageNumber);
            }}
            onUpdateAnnotation={(annId, patch) => commitUpdateAnnotation(annId, patch, true)}
            onDeleteAnnotation={commitDeleteAnnotation}
            onImportAnnotations={handleImportAnnotations}
            onExportPageImage={async (format) => {
              if (!activeProxy) return;
              try {
                const blob = await exportPageAsImage(
                  activeProxy,
                  activeDoc.currentPage,
                  format,
                  activeDoc.pageRotations[activeDoc.currentPage] ?? 0
                );
                const outName = `${activeDoc.fileName.replace(/\.pdf$/i, '')}_page_${
                  activeDoc.currentPage
                }.${format}`;
                triggerBrowserDownload(blob, outName);
                showNotice(`Exported ${outName}`);
              } catch (err: any) {
                showNotice(err?.message || 'Image export failed.');
              }
            }}
            onExportDocumentText={handleExportDocumentText}
            onOpenPageTools={() => setPageToolsInitialTab('organize')}
            onOpenMetadataEditor={() => setPageToolsInitialTab('metadata')}
          />
        )}

        {/* Acrobat Far-Right Vertical Navigation Rail */}
        {activeDoc && !isFullScreen && !activeDoc.error && settings.showRightNavRail && (
          <nav
            aria-label="Document Panels"
            data-testid="acrobat-right-rail"
            className="no-print flex w-10 shrink-0 flex-col items-center gap-1 border-l border-[#d4d4d4] bg-[#f4f4f4] py-2 dark:border-[#3c3c3c] dark:bg-[#262626]"
          >
            {[
              {
                id: 'thumbnails',
                title: 'Page Thumbnails',
                icon: Grid,
                active: showLeftSidebar && sidebarTab === 'thumbnails',
                onClick: () => {
                  if (showLeftSidebar && sidebarTab === 'thumbnails') {
                    setShowLeftSidebar(false);
                  } else {
                    setSidebarTab('thumbnails');
                    setShowLeftSidebar(true);
                  }
                },
              },
              {
                id: 'outline',
                title: 'Outline & Table of Contents',
                icon: FolderTree,
                active: showLeftSidebar && sidebarTab === 'outline',
                onClick: () => {
                  if (showLeftSidebar && sidebarTab === 'outline') {
                    setShowLeftSidebar(false);
                  } else {
                    setSidebarTab('outline');
                    setShowLeftSidebar(true);
                  }
                },
              },
              {
                id: 'bookmarks',
                title: 'Custom Bookmarks',
                icon: Bookmark,
                active: showLeftSidebar && sidebarTab === 'bookmarks',
                onClick: () => {
                  if (showLeftSidebar && sidebarTab === 'bookmarks') {
                    setShowLeftSidebar(false);
                  } else {
                    setSidebarTab('bookmarks');
                    setShowLeftSidebar(true);
                  }
                },
              },
              {
                id: 'attachments',
                title: 'Embedded Attachments',
                icon: Paperclip,
                active: showLeftSidebar && sidebarTab === 'attachments',
                onClick: () => {
                  if (showLeftSidebar && sidebarTab === 'attachments') {
                    setShowLeftSidebar(false);
                  } else {
                    setSidebarTab('attachments');
                    setShowLeftSidebar(true);
                  }
                },
              },
              {
                id: 'comments',
                title: 'Comments Review Hub',
                icon: MessageSquare,
                active: showRightPanel && rightPanelTab === 'comments',
                onClick: () => {
                  if (showRightPanel && rightPanelTab === 'comments') {
                    setShowRightPanel(false);
                  } else {
                    setRightPanelTab('comments');
                    setShowRightPanel(true);
                  }
                },
                dividerBefore: true,
              },
              {
                id: 'inspector',
                title: 'Properties & Annotations Inspector',
                icon: Info,
                active: showRightPanel && rightPanelTab === 'inspector',
                onClick: () => {
                  if (showRightPanel && rightPanelTab === 'inspector') {
                    setShowRightPanel(false);
                  } else {
                    setRightPanelTab('inspector');
                    setShowRightPanel(true);
                  }
                },
              },
              {
                id: 'search',
                title: 'Find in PDF (Ctrl+F)',
                icon: Search,
                active: showSearchBar,
                onClick: () => setShowSearchBar((s) => !s),
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <React.Fragment key={item.id}>
                  {item.dividerBefore && (
                    <div className="my-1 h-px w-5 bg-[#d4d4d4] dark:bg-[#3e3e3e]" />
                  )}
                  <button
                    type="button"
                    title={item.title}
                    aria-label={item.title}
                    aria-pressed={item.active}
                    onClick={item.onClick}
                    className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-all duration-150 active:scale-95 cursor-pointer ${
                      item.active
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-color)]'
                        : 'text-[#525252] hover:bg-[#e2e2e2] hover:text-[#111111] dark:text-[#b4b4b4] dark:hover:bg-[#363636] dark:hover:text-white'
                    }`}
                  >
                    {item.active && (
                      <span className="absolute top-1.5 bottom-1.5 -right-[4px] w-[3px] rounded-l bg-[var(--accent-color)]" />
                    )}
                    <Icon className="h-4 w-4" />
                  </button>
                </React.Fragment>
              );
            })}
          </nav>
        )}
      </div>

      {/* Bottom Status Bar */}
      {!isFullScreen && (
        <footer
          className="no-print flex h-7 shrink-0 items-center justify-between border-t border-[#d4d4d4] bg-[#f0f0f0] px-3 text-[11px] text-[#555555] dark:border-[#3c3c3c] dark:bg-[#262626] dark:text-[#a2a2a2]"
          data-testid="status-bar"
        >
          <div className="flex items-center gap-3 font-mono-tabular">
            {activeDoc && !activeDoc.error ? (
              <>
                <span>
                  Page {activeDoc.currentPage} of {activeDoc.pageCount}
                </span>
                <span aria-hidden="true">·</span>
                <span>{Math.round(activeDoc.zoom * 100)}%</span>
                <span aria-hidden="true">·</span>
                <span className="capitalize">{activeDoc.viewMode.replace('-', ' ')}</span>
                <span aria-hidden="true">·</span>
                <span>{activeDoc.dirty ? 'Modified' : 'Ready'}</span>
              </>
            ) : (
              <span>No document open · 100% Offline</span>
            )}
          </div>

          <div className="flex items-center gap-3">
            {toastMsg && (
              <span className="font-medium text-[var(--accent-color)]">{toastMsg}</span>
            )}
            <span className="hidden sm:inline">
              Made by RJSP (Rodney Jan S. Parian)
            </span>
          </div>
        </footer>
      )}

      {/* Drag & Drop Overlay */}
      {dragOver && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[#14161a]/80 backdrop-blur-xs">
          <div className="rounded-2xl border-2 border-dashed border-[var(--accent-color)] bg-[#20232b] px-10 py-8 text-center text-white shadow-2xl">
            <p className="font-display text-base font-semibold">Drop PDF to Open</p>
            <p className="mt-1 text-xs text-slate-400">Processed 100% locally offline</p>
          </div>
        </div>
      )}

      {/* Modals */}
      {pageToolsInitialTab && (
        <PageToolsModal
          activeDoc={activeDoc}
          proxy={activeProxy}
          initialTab={pageToolsInitialTab}
          systemFonts={systemFonts}
          onDetectSystemFonts={handleDetectSystemFonts}
          onUploadFontFile={handleUploadFontFile}
          onClose={() => setPageToolsInitialTab(null)}
          onReplaceActiveDocBytes={async (newBytes, newFileName) => {
            if (!activeDoc) return;
            await openPdfFromBytes(newBytes, newFileName || activeDoc.fileName, {
              filePath: activeDoc.filePath,
              replaceTabId: activeDoc.id,
            });
            setTabs((prev) =>
              prev.map((t) => (t.id === activeDoc.id ? { ...t, dirty: true } : t))
            );
          }}
          onOpenNewDocBytes={async (bytes, fileName) => {
            await openPdfFromBytes(bytes, fileName);
          }}
        />
      )}

      {capturedSnapshot && (
        <div
          className="no-print fixed right-5 bottom-11 z-40 flex items-center gap-3 rounded-lg border border-[#4a4a4a] bg-[#2b2b2b] p-3 text-xs text-[#f0f0f0] shadow-2xl"
          data-testid="snapshot-result-bar"
          role="dialog"
          aria-label="Captured Snapshot"
        >
          <img
            src={capturedSnapshot.url}
            alt="Captured PDF region"
            className="h-14 max-w-[110px] rounded border border-[#555555] bg-white object-contain"
          />
          <div className="space-y-1">
            <div className="font-semibold">
              Snapshot · Page {capturedSnapshot.pageNumber}
            </div>
            <div className="font-mono-tabular text-[11px] text-[#a8a8a8]">
              {capturedSnapshot.widthPx} × {capturedSnapshot.heightPx} px
            </div>
            <div className="flex items-center gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={async () => {
                  try {
                    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
                      await navigator.clipboard.write([
                        new ClipboardItem({ 'image/png': capturedSnapshot.blob }),
                      ]);
                      showNotice('Snapshot copied to clipboard!');
                    } else {
                      showNotice('Clipboard image copy unavailable here — use Save PNG.');
                    }
                  } catch {
                    showNotice('Could not copy image — use Save PNG instead.');
                  }
                }}
                className="rounded bg-[var(--accent-color)] px-2.5 py-1 text-[11px] font-semibold text-white hover:brightness-110 cursor-pointer"
              >
                Copy Image
              </button>
              <button
                type="button"
                onClick={() => {
                  const base = (activeDoc?.fileName || 'document').replace(/\.pdf$/i, '');
                  triggerBrowserDownload(
                    capturedSnapshot.blob,
                    `${base}_p${capturedSnapshot.pageNumber}_snapshot.png`
                  );
                  showNotice('Snapshot saved as PNG');
                }}
                className="rounded border border-[#555555] bg-[#363636] px-2.5 py-1 text-[11px] font-medium hover:bg-[#444444] cursor-pointer"
              >
                Save PNG
              </button>
              <button
                type="button"
                aria-label="Dismiss snapshot"
                onClick={() => {
                  URL.revokeObjectURL(capturedSnapshot.url);
                  setCapturedSnapshot(null);
                }}
                className="rounded p-1 text-[#a0a0a0] hover:bg-[#3e3e3e] hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {showSettingsModal && (
        <PreferencesModal
          settings={settings}
          appVersion={desktopBridge.appVersion}
          isDesktop={desktopBridge.isDesktop}
          systemFonts={systemFonts}
          recentCacheStats={recentCacheStats}
          onClearRecentCache={handleClearRecentCache}
          onUpdate={updateSettings}
          onReplaceAll={replaceAllSettings}
          onClose={() => setShowSettingsModal(false)}
          onNotice={showNotice}
        />
      )}

      {showPrintPreview && activeDoc && !activeDoc.error && (
        <PrintPreviewModal
          doc={activeDoc}
          proxy={activeProxy}
          onClose={() => setShowPrintPreview(false)}
          onNotice={showNotice}
        />
      )}

      {pendingExternalUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="External Link Confirmation"
        >
          <div className="w-full max-w-md rounded-lg border border-[#c8c8c8] bg-white p-5 text-xs text-[#1f1f1f] shadow-2xl dark:border-[#444444] dark:bg-[#2b2b2b] dark:text-[#efefef]">
            <h3 className="font-display text-sm font-semibold">Open External Link?</h3>
            <p className="mt-2 text-[#555555] dark:text-[#b4b4b4]">
              This PDF document is attempting to navigate to the following external address:
            </p>
            <div className="mt-2 break-all rounded border border-[#dcdcdc] bg-[#f4f4f4] px-2.5 py-2 font-mono-tabular text-[11px] dark:border-[#444444] dark:bg-[#1e1e1e]">
              {pendingExternalUrl}
            </div>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingExternalUrl(null)}
                className="h-8 rounded border border-[#c8c8c8] px-3 text-xs font-medium hover:bg-[#e5e5e5] dark:border-[#484848] dark:hover:bg-[#383838] cursor-pointer"
              >
                Cancel
              </button>
              <a
                href={pendingExternalUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setPendingExternalUrl(null)}
                className="inline-flex h-8 items-center rounded bg-[var(--accent-color)] px-3 text-xs font-semibold text-white hover:brightness-110"
              >
                Open Link
              </a>
            </div>
          </div>
        </div>
      )}

      {passwordPrompt && (
        <PasswordModal
          fileName={passwordPrompt.fileName}
          incorrect={passwordPrompt.incorrect}
          onSubmit={(pw) =>
            openPdfFromBytes(passwordPrompt.bytes, passwordPrompt.fileName, {
              filePath: passwordPrompt.filePath,
              password: pw,
            })
          }
          onCancel={() => setPasswordPrompt(null)}
        />
      )}

      {confirmCloseTabId && (
        <ConfirmCloseModal
          fileName={tabs.find((t) => t.id === confirmCloseTabId)?.fileName || 'Document'}
          onSaveAndClose={async () => {
            const target = tabs.find((t) => t.id === confirmCloseTabId);
            if (target) await saveDocument(target, false);
            closeTabImmediately(confirmCloseTabId);
            setConfirmCloseTabId(null);
          }}
          onDiscardAndClose={() => {
            closeTabImmediately(confirmCloseTabId);
            setConfirmCloseTabId(null);
          }}
          onCancel={() => setConfirmCloseTabId(null)}
        />
      )}

      {showSignatureModal && (
        <SignatureModal
          systemFonts={systemFonts}
          onDetectFonts={handleDetectSystemFonts}
          onInsert={handleInsertSignature}
          onClose={() => setShowSignatureModal(false)}
        />
      )}

      {showCommandPalette && (
        <CommandPaletteModal
          actions={commandPaletteActions}
          pageCount={activeDoc && !activeDoc.error ? activeDoc.pageCount : null}
          onJumpToPage={goToPage}
          onClose={() => setShowCommandPalette(false)}
        />
      )}

      {showCompareModal && (
        <ComparePdfModal
          activeDoc={activeDoc}
          openTabs={tabs}
          getTabProxy={(id) => proxyMapRef.current.get(id) ?? null}
          getTabPagesText={(id) => searchTextMapRef.current.get(id) ?? []}
          onClose={() => setShowCompareModal(false)}
        />
      )}

      {isPresenting && activeDoc && activeProxy && (
        <PresentationView
          proxy={activeProxy}
          fileName={activeDoc.fileName}
          currentPage={activeDoc.currentPage}
          pageCount={activeDoc.pageCount}
          pageRotation={activeDoc.pageRotations[activeDoc.currentPage] ?? 0}
          pageFilter={settings.pageFilter}
          onChangePage={goToPage}
          onCyclePageFilter={cyclePageFilter}
          onExit={() => setIsPresenting(false)}
        />
      )}
    </div>
  );
}
