import React from 'react';
import {
  Download,
  Maximize2,
  Minimize2,
  Minus,
  Moon,
  Settings,
  Square,
  Sun,
  X,
} from 'lucide-react';
import type { OpenDocumentTab, ThemeMode } from '../types/pdf';
import type { DesktopWindowState } from '../services/desktopBridge';

interface TitleBarProps {
  activeDoc: OpenDocumentTab | null;
  isDesktop: boolean;
  appVersion: string;
  buildKitSizeLabel: string;
  buildKitProgress: string | null;
  windowState: DesktopWindowState;
  theme: ThemeMode;
  resolvedDark: boolean;
  onCycleTheme: () => void;
  onOpenSettings: () => void;
  onDownloadBuildKit: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onCloseWindow: () => void;
}

export const TitleBar: React.FC<TitleBarProps> = ({
  activeDoc,
  isDesktop,
  appVersion,
  buildKitSizeLabel,
  buildKitProgress,
  windowState,
  theme,
  resolvedDark,
  onCycleTheme,
  onOpenSettings,
  onDownloadBuildKit,
  onMinimize,
  onToggleMaximize,
  onCloseWindow,
}) => {
  return (
    <header
      className="no-print app-drag-region flex h-10 shrink-0 items-center justify-between border-b border-slate-200 bg-slate-100 px-3 text-slate-800 select-none dark:border-[#2d323d] dark:bg-[#1a1d23] dark:text-[#e6e8ec]"
      data-testid="app-titlebar"
    >
      {/* Left: Brand Icon + Application Name */}
      <div className="app-no-drag flex min-w-0 items-center gap-2.5">
        <img
          src="./icon.svg"
          alt="RJSP PDF Reader Icon"
          className="h-5 w-5 shrink-0 rounded-[4px]"
          referrerPolicy="no-referrer"
        />
        <span className="font-display text-[13px] font-semibold tracking-normal [word-spacing:0.08em] whitespace-nowrap text-slate-900 dark:text-[#f1f3f6]">
          RJSP PDF Reader
        </span>
        <span className="hidden text-[11px] font-mono-tabular text-slate-500 sm:inline dark:text-[#8f96a3]">
          v{appVersion}
        </span>
      </div>

      {/* Center: Active Document Filename */}
      <div className="mx-4 flex min-w-0 flex-1 items-center justify-center">
        {activeDoc ? (
          <div className="flex max-w-[460px] items-center gap-1.5 truncate text-xs font-medium text-slate-700 dark:text-[#c7ccd4]">
            <span className="truncate" title={activeDoc.filePath || activeDoc.fileName}>
              {activeDoc.fileName}
            </span>
            {activeDoc.dirty && (
              <span className="shrink-0 text-[11px] font-medium text-[#e14d3b]" title="Unsaved changes">
                · Modified
              </span>
            )}
          </div>
        ) : (
          <span className="text-xs text-slate-500 dark:text-[#7f8794]">
            Offline Desktop Workspace
          </span>
        )}
      </div>

      {/* Right: Web-Only Build Kit Download + Theme + Settings + Native Window Controls */}
      <div className="app-no-drag flex shrink-0 items-center gap-1">
        {!isDesktop && (
          <button
            type="button"
            disabled={Boolean(buildKitProgress)}
            onClick={onDownloadBuildKit}
            data-testid="download-build-kit-btn"
            title={`Download complete Windows Installer & Build Kit (${buildKitSizeLabel} .zip)`}
            className="mr-1 inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-color)] px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm transition-all duration-150 hover:brightness-110 active:scale-[0.97] disabled:opacity-75 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden md:inline">
              {buildKitProgress || `Download Build Kit (${buildKitSizeLabel})`}
            </span>
            <span className="md:hidden">{buildKitProgress || 'Build Kit'}</span>
          </button>
        )}

        <button
          type="button"
          onClick={onCycleTheme}
          aria-label={`Switch theme (current: ${theme})`}
          title={`Theme: ${theme}`}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-600 transition-all duration-150 hover:bg-slate-200 hover:text-slate-900 active:scale-95 dark:text-[#9ca3af] dark:hover:bg-[#2a2f3a] dark:hover:text-white cursor-pointer"
        >
          {resolvedDark ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Open Settings"
          title="Settings & Shortcuts"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-600 transition-all duration-150 hover:bg-slate-200 hover:text-slate-900 active:scale-95 dark:text-[#9ca3af] dark:hover:bg-[#2a2f3a] dark:hover:text-white cursor-pointer"
        >
          <Settings className="h-3.5 w-3.5" />
        </button>

        {isDesktop && (
          <div className="ml-1.5 flex items-center border-l border-slate-300 pl-1.5 dark:border-[#2e333e]">
            <button
              type="button"
              onClick={onMinimize}
              aria-label="Minimize window"
              className="inline-flex h-7 w-8 items-center justify-center rounded text-slate-600 transition-colors hover:bg-slate-200 dark:text-[#a8b0bc] dark:hover:bg-[#2d323e] cursor-pointer"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onToggleMaximize}
              aria-label={windowState.isMaximized ? 'Restore window' : 'Maximize window'}
              className="inline-flex h-7 w-8 items-center justify-center rounded text-slate-600 transition-colors hover:bg-slate-200 dark:text-[#a8b0bc] dark:hover:bg-[#2d323e] cursor-pointer"
            >
              {windowState.isMaximized ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Square className="h-3 w-3" />
              )}
            </button>
            <button
              type="button"
              onClick={onCloseWindow}
              aria-label="Close application"
              className="inline-flex h-7 w-8 items-center justify-center rounded text-slate-600 transition-colors hover:bg-red-600 hover:text-white dark:text-[#a8b0bc] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
