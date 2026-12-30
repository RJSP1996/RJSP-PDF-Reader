import React from 'react';
import {
  BookOpen,
  Clock,
  Download,
  FilePlus2,
  FileText,
  FolderOpen,
  Layers,
  ShieldCheck,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type { RecentFileEntry } from '../types/pdf';
import type { RecentCacheStats } from '../services/recentFilesCache';
import { formatFileSize } from '../engine/pdfUtils';

interface WelcomeViewProps {
  isDesktop: boolean;
  appVersion: string;
  buildKitSizeLabel: string;
  buildKitFileCount: number;
  buildKitProgress: string | null;
  recentFiles: RecentFileEntry[];
  recentCacheStats: RecentCacheStats | null;
  onOpenFile: () => void;
  onOpenSample: (sampleName: 'manual' | 'report') => void;
  onOpenCreatePdf: () => void;
  onOpenPageTools: () => void;
  onDownloadBuildKit: () => void;
  onOpenRecentHint: (entry: RecentFileEntry) => void;
  onRemoveRecent: (entry: RecentFileEntry) => void;
  onClearRecentCache: () => void;
}

export const WelcomeView: React.FC<WelcomeViewProps> = ({
  isDesktop,
  appVersion,
  buildKitSizeLabel,
  buildKitFileCount,
  buildKitProgress,
  recentFiles,
  recentCacheStats,
  onOpenFile,
  onOpenSample,
  onOpenCreatePdf,
  onOpenPageTools,
  onDownloadBuildKit,
  onOpenRecentHint,
  onRemoveRecent,
  onClearRecentCache,
}) => {
  return (
    <div
      className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-8"
      data-testid="welcome-view"
    >
      <div className="w-full max-w-4xl space-y-6">
        {/* Main Hero Action Area */}
        <div className="flex flex-col justify-between gap-6 rounded-xl border border-slate-200 bg-white p-7 shadow-sm md:flex-row md:items-center dark:border-[#3e3e3e] dark:bg-[#22252d]">
          <div className="flex items-start gap-4">
            <img
              src="./icon.svg"
              alt="RJSP PDF Reader Logo"
              className="h-14 w-14 shrink-0 rounded-xl shadow-md"
              referrerPolicy="no-referrer"
            />
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-[#f3f4f6]">
                RJSP PDF Reader
              </h1>
              <p className="mt-1 max-w-lg text-sm text-slate-600 dark:text-[#a2a9b5]">
                Lightweight, 100% offline desktop PDF reader, annotator, and page toolkit. Drag and drop any PDF anywhere in this window to begin.
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-[#868e9c]">
                <span>Version {appVersion}</span>
                <span aria-hidden="true">·</span>
                <span>Made by RJSP (Rodney Jan S. Parian)</span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                  100% Offline Processing
                </span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 flex-col gap-2 sm:flex-row md:flex-col">
            <button
              type="button"
              onClick={onOpenFile}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--accent-color)] px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition-all duration-150 hover:brightness-110 active:scale-[0.97] cursor-pointer whitespace-nowrap"
            >
              <FolderOpen className="h-4 w-4" />
              Open PDF File
            </button>
            <button
              type="button"
              onClick={() => onOpenSample('manual')}
              data-testid="open-sample-manual-btn"
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-4 py-2 text-xs font-medium text-slate-800 transition-all duration-150 hover:bg-slate-100 active:scale-[0.97] dark:border-[#4a4a4a] dark:bg-[#2a2e38] dark:text-[#e6e8ec] dark:hover:bg-[#444444] cursor-pointer whitespace-nowrap"
            >
              <BookOpen className="h-4 w-4 text-[var(--accent-color)]" />
              Open Technical Manual
            </button>
          </div>
        </div>

        {/* Quick Tools Grid */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => onOpenSample('report')}
            className="flex flex-col items-start rounded-xl border border-slate-200 bg-white p-4 text-left transition-all duration-150 hover:border-slate-300 hover:bg-slate-50 active:scale-[0.98] dark:border-[#3e3e3e] dark:bg-[#22252d] dark:hover:border-[#404756] dark:hover:bg-[#272b34] cursor-pointer"
          >
            <Layers className="mb-2.5 h-5 w-5 text-[var(--accent-color)]" />
            <span className="text-xs font-semibold text-slate-900 dark:text-[#f1f3f6]">
              Open Sample Report
            </span>
            <span className="mt-1 text-[11px] text-slate-500 dark:text-[#8f96a3]">
              3-page benchmark PDF for testing spreads and tabs.
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenCreatePdf}
            className="flex flex-col items-start rounded-xl border border-slate-200 bg-white p-4 text-left transition-all duration-150 hover:border-slate-300 hover:bg-slate-50 active:scale-[0.98] dark:border-[#3e3e3e] dark:bg-[#22252d] dark:hover:border-[#404756] dark:hover:bg-[#272b34] cursor-pointer"
          >
            <FilePlus2 className="mb-2.5 h-5 w-5 text-[var(--accent-color)]" />
            <span className="text-xs font-semibold text-slate-900 dark:text-[#f1f3f6]">
              Create PDF From Files
            </span>
            <span className="mt-1 text-[11px] text-slate-500 dark:text-[#8f96a3]">
              Convert local PNG, JPEG, or TXT files into a PDF.
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenPageTools}
            className="flex flex-col items-start rounded-xl border border-slate-200 bg-white p-4 text-left transition-all duration-150 hover:border-slate-300 hover:bg-slate-50 active:scale-[0.98] dark:border-[#3e3e3e] dark:bg-[#22252d] dark:hover:border-[#404756] dark:hover:bg-[#272b34] cursor-pointer"
          >
            <Wrench className="mb-2.5 h-5 w-5 text-[var(--accent-color)]" />
            <span className="text-xs font-semibold text-slate-900 dark:text-[#f1f3f6]">
              Merge & Split Toolkit
            </span>
            <span className="mt-1 text-[11px] text-slate-500 dark:text-[#8f96a3]">
              Combine, reorder, rotate, extract, or compress PDFs.
            </span>
          </button>

          {/* Web-Preview-Only Windows Build Kit Card */}
          {!isDesktop && (
            <button
              type="button"
              disabled={Boolean(buildKitProgress)}
              onClick={onDownloadBuildKit}
              data-testid="welcome-download-build-kit-btn"
              className="flex flex-col items-start rounded-xl border border-[var(--accent-color)]/45 bg-[var(--accent-soft)] p-4 text-left transition-all duration-150 hover:brightness-110 active:scale-[0.98] disabled:opacity-75 cursor-pointer"
            >
              <Download className="mb-2.5 h-5 w-5 text-[var(--accent-color)]" />
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                {buildKitProgress || 'Download Windows Build Kit'}
              </span>
              <span className="mt-1 text-[11px] text-slate-600 dark:text-[#c7ccd4]">
                {buildKitSizeLabel} ZIP · {buildKitFileCount} files — source, runtime, WASM decoders, icons & installer builder.
              </span>
            </button>
          )}
        </div>

        {/* Recent Files */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-[#3e3e3e] dark:bg-[#22252d]">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-[#e6e8ec]">
              <Clock className="h-4 w-4 text-[var(--accent-color)]" />
              <span>Recent Documents</span>
            </div>
            <div className="flex items-center gap-3 text-[11px] font-mono-tabular text-slate-400">
              {recentCacheStats && recentCacheStats.totalBytes > 0 && (
                <span data-testid="recent-cache-usage">
                  {formatFileSize(recentCacheStats.totalBytes)} / {formatFileSize(recentCacheStats.quotaBytes)} cached
                </span>
              )}
              <span>{recentFiles.length} saved</span>
              {recentFiles.length > 0 && (
                <button
                  type="button"
                  onClick={onClearRecentCache}
                  data-testid="clear-recent-cache-btn"
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-sans text-[11px] font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-red-500 dark:text-[#8f96a3] dark:hover:bg-[#2c313b] dark:hover:text-red-400 cursor-pointer"
                  title="Clear offline cached PDFs and recent list"
                >
                  <Trash2 className="h-3 w-3" />
                  Clear
                </button>
              )}
            </div>
          </div>

          {recentFiles.length === 0 ? (
            <p className="py-4 text-center text-xs text-slate-500 dark:text-[#838b98]">
              Documents opened on this device are cached offline with thumbnails for instant reopening.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-[#2c313b]">
              {recentFiles.slice(0, 8).map((item) => {
                const isSample =
                  item.fileName === 'RJSP_Technical_Manual.pdf' ||
                  item.fileName === 'Quarterly_Engineering_Report.pdf';
                const reopenable = Boolean(item.isCached || isSample);
                return (
                  <div
                    key={item.cacheKey || item.id}
                    className="group flex items-center gap-2 rounded px-1 py-1.5 transition-colors hover:bg-slate-50 dark:hover:bg-[#282c36]"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenRecentHint(item)}
                      data-testid="recent-file-row"
                      className="flex min-w-0 flex-1 items-center gap-3 px-1 text-left text-xs cursor-pointer"
                    >
                      <div className="flex h-11 w-9 shrink-0 items-center justify-center overflow-hidden rounded border border-slate-200 bg-slate-50 shadow-xs dark:border-[#3c414d] dark:bg-[#1d2027]">
                        {item.thumbnailDataUrl ? (
                          <img
                            src={item.thumbnailDataUrl}
                            alt={`${item.fileName} page 1 preview`}
                            className="h-full w-full object-cover object-top"
                          />
                        ) : (
                          <FileText className="h-4 w-4 text-slate-400 dark:text-[#6f7785]" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-slate-800 dark:text-[#e2e5ea]">
                          {item.fileName}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[10.5px] text-slate-500 dark:text-[#868e9c]">
                          <span className={reopenable ? 'text-emerald-600 dark:text-emerald-400' : ''}>
                            {item.isCached ? 'Cached offline' : isSample ? 'Built-in sample' : 'Select file to reopen'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular">p.{item.lastPage} / {item.pageCount}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular">{formatFileSize(item.fileSize)}</span>
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveRecent(item)}
                      aria-label={`Remove ${item.fileName} from recent documents`}
                      title="Remove from recent documents"
                      className="shrink-0 rounded p-1.5 text-slate-400 opacity-70 transition-all hover:bg-slate-200 hover:text-slate-700 hover:opacity-100 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 dark:hover:bg-[#343946] dark:hover:text-[#ececec] cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
