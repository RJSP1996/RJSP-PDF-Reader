export type ViewMode = 'continuous' | 'single' | 'two-page' | 'two-page-cover';

export type ZoomPreset = 'custom' | 'fit-page' | 'fit-width' | 'actual';

export type ThemeMode = 'dark' | 'light' | 'system';

export type SidebarTab = 'thumbnails' | 'outline' | 'bookmarks' | 'attachments';

export type AnnotationTool =
  | 'select'
  | 'hand'
  | 'snapshot'
  | 'highlight'
  | 'underline'
  | 'strikethrough'
  | 'note'
  | 'text'
  | 'freehand'
  | 'rectangle'
  | 'circle'
  | 'arrow'
  | 'line'
  | 'stamp'
  | 'redact'
  | 'image'
  | 'signature';

export type PageFilterMode = 'none' | 'invert' | 'sepia';

export type AccentColorId = 'coral' | 'cobalt' | 'emerald' | 'amber' | 'slate';

export interface PdfPoint {
  x: number; // Normalized 0..1 relative to page width
  y: number; // Normalized 0..1 relative to page height (top-down)
}

export interface PdfRect {
  x: number; // Normalized 0..1
  y: number; // Normalized 0..1
  width: number; // Normalized 0..1
  height: number; // Normalized 0..1
}

export type AnnotationReviewStatus =
  | 'open'
  | 'accepted'
  | 'rejected'
  | 'completed'
  | 'cancelled';

export interface AnnotationReply {
  id: string;
  author: string;
  text: string;
  createdAt: string;
}

export interface PdfAnnotation {
  id: string;
  pageNumber: number; // 1-indexed
  type: Exclude<AnnotationTool, 'select' | 'hand' | 'snapshot'>;
  color: string; // Hex color e.g. #F59E0B
  opacity: number; // 0.1..1
  strokeWidth: number;
  x: number; // Normalized 0..1
  y: number; // Normalized 0..1
  width: number; // Normalized 0..1
  height: number; // Normalized 0..1
  rects?: PdfRect[]; // Multi-line normalized rects for text-snapped markup
  points?: PdfPoint[]; // For freehand, line, arrow
  text?: string; // For note, text comment
  stampLabel?: string; // For rubber stamp (e.g. APPROVED, CONFIDENTIAL)
  stampSubtext?: string; // Optional date/author line on rubber stamp
  imageDataUrl?: string; // For signature PNG stamp
  fontFamily?: string; // Installed or standard font family for text/stamp annotations
  fontSize?: number; // Pt size for text annotations (default 11, clamped 8..48)
  fontBold?: boolean;
  fontItalic?: boolean;
  textAlign?: 'left' | 'center' | 'right';
  backgroundColor?: string; // Hex fill color or empty/transparent
  resolved?: boolean; // Checkmark resolved state in Comments Review Hub
  status?: AnnotationReviewStatus; // Acrobat-style review status
  replies?: AnnotationReply[]; // Threaded comment replies
  author: string;
  createdAt: string;
}

export interface SystemFontOption {
  id: string;
  family: string;
  fullName: string;
  style: string;
  source: 'desktop' | 'browser' | 'uploaded' | 'standard';
  filePath?: string;
  postscriptName?: string;
}

export type PdfFormFieldType = 'text' | 'checkbox' | 'radio' | 'select';

export interface PdfFormField {
  id: string;
  pageNumber: number; // 1-indexed
  fieldName: string;
  fieldType: PdfFormFieldType;
  rect: PdfRect; // Normalized 0..1 top-down
  value: string | boolean;
  options?: string[];
  exportValue?: string;
  multiline?: boolean;
  readOnly?: boolean;
}

export interface PdfOutlineNode {
  id: string;
  title: string;
  pageNumber: number | null;
  children: PdfOutlineNode[];
}

export interface PdfPageLink {
  id: string;
  rect: PdfRect; // Normalized 0..1 top-down
  url?: string;
  destPage?: number;
  title?: string;
}

export interface PdfAttachmentItem {
  name: string;
  size: number;
  content: Uint8Array;
}

export interface PdfDocumentMetadata {
  title: string;
  author: string;
  subject: string;
  keywords: string;
  creator: string;
  producer: string;
  creationDate: string;
  modificationDate: string;
  pdfVersion: string;
  fileSize: number;
  pageCount: number;
  isEncrypted: boolean;
}

export interface UserBookmark {
  id: string;
  pageNumber: number;
  label: string;
  createdAt: string;
}

export interface SearchMatch {
  id: string;
  pageNumber: number;
  snippet: string;
  matchIndexInPage: number;
  query: string;
}

export interface OpenDocumentTab {
  id: string;
  fileName: string;
  filePath?: string; // Native path when running inside Windows desktop
  bytes: Uint8Array;
  pageCount: number;
  currentPage: number;
  zoom: number; // 0.25 .. 64.0
  zoomPreset: ZoomPreset;
  viewMode: ViewMode;
  rotation: number; // Global display rotation or per-page map
  pageRotations: Record<number, number>; // 1-indexed page -> 0 | 90 | 180 | 270
  annotations: PdfAnnotation[];
  bookmarks: UserBookmark[];
  formFields: PdfFormField[];
  formValues: Record<string, string | boolean>;
  outline: PdfOutlineNode[];
  attachments: PdfAttachmentItem[];
  metadata: PdfDocumentMetadata;
  dirty: boolean;
  loading: boolean;
  error?: string;
  passwordRequired?: boolean;
  pageDimensions: Array<{ width: number; height: number }>;
}

export interface RecentFileEntry {
  id: string;
  cacheKey?: string;
  fileName: string;
  filePath?: string;
  pageCount: number;
  lastPage: number;
  fileSize: number;
  lastOpenedAt: string;
  thumbnailDataUrl?: string;
  isCached?: boolean;
  cachedBytes?: number;
}

export type PageGapMode = 'compact' | 'standard' | 'relaxed';
export type UiDensityMode = 'compact' | 'comfortable';

export interface ReaderSettings {
  // Appearance & Theme
  theme: ThemeMode;
  accent: AccentColorId;
  uiDensity: UiDensityMode;
  uiFontScale: 90 | 100 | 110;
  highContrastUi: boolean;

  // General & Workspace
  defaultTool: 'select' | 'hand';
  showFloatingHud: boolean;
  showLeftToolRail: boolean;
  showRightNavRail: boolean;
  rememberLastPage: boolean;
  restoreSession: boolean;
  confirmOnCloseDirty: boolean;
  maxRecentFiles: number;
  recentCacheQuotaMb: number;
  autoScrollDefaultSpeed: 0.5 | 1 | 2 | 3;

  // Page Display & Rendering
  defaultZoom: ZoomPreset;
  defaultZoomScale: number;
  defaultLayout: ViewMode;
  pageGap: PageGapMode;
  showPageShadows: boolean;
  showPageGrid: boolean;
  smoothScrolling: boolean;
  hardwareAcceleration: boolean;
  thumbnailQuality: 'standard' | 'high';

  // Reading & Accessibility
  pageFilter: PageFilterMode;
  readingRulerHeight: number;
  readingRulerOpacity: number;
  readAloudRate: number;

  // Commenting & Markup Defaults
  defaultAuthorName: string;
  defaultHighlightColor: string;
  defaultAnnotationOpacity: number;
  defaultAnnotationFontFamily: string;
  defaultAnnotationFontSize: number;
  defaultStrokeWidth: number;
  autoOpenAnnotationBar: boolean;

  // Documents & Windows Integration
  defaultSaveLocation: string;
  warnExternalLinks: boolean;
  associatePdfFiles: boolean;
  explorerContextMenu: boolean;
}

export const DEFAULT_SETTINGS: ReaderSettings = {
  theme: 'dark',
  accent: 'coral',
  uiDensity: 'comfortable',
  uiFontScale: 100,
  highContrastUi: false,

  defaultTool: 'select',
  showFloatingHud: true,
  showLeftToolRail: true,
  showRightNavRail: true,
  rememberLastPage: true,
  restoreSession: true,
  confirmOnCloseDirty: true,
  maxRecentFiles: 12,
  recentCacheQuotaMb: 100,
  autoScrollDefaultSpeed: 1,

  defaultZoom: 'fit-width',
  defaultZoomScale: 1.0,
  defaultLayout: 'continuous',
  pageGap: 'standard',
  showPageShadows: true,
  showPageGrid: false,
  smoothScrolling: true,
  hardwareAcceleration: true,
  thumbnailQuality: 'standard',

  pageFilter: 'none',
  readingRulerHeight: 40,
  readingRulerOpacity: 0.35,
  readAloudRate: 1.0,

  defaultAuthorName: 'RJSP User',
  defaultHighlightColor: '#facc15',
  defaultAnnotationOpacity: 0.85,
  defaultAnnotationFontFamily: 'Helvetica',
  defaultAnnotationFontSize: 12,
  defaultStrokeWidth: 2.5,
  autoOpenAnnotationBar: true,

  defaultSaveLocation: 'Documents\\RJSP PDF Reader',
  warnExternalLinks: false,
  associatePdfFiles: true,
  explorerContextMenu: true,
};
