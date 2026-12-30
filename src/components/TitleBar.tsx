import React, { useEffect, useRef, useState } from 'react';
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

export interface MenuActionItem {
  label: string;
  shortcut?: string;
  disabled?: boolean;
  onSelect: () => void;
  separatorBefore?: boolean;
}

export interface MenuGroup {
  id: string;
  label: string;
  items: MenuActionItem[];
}

interface TitleBarProps {
  activeDoc: OpenDocumentTab | null;
  isDesktop: boolean;
  appVersion: string;
  buildKitSizeLabel: string;
  buildKitProgress: string | null;
  windowState: DesktopWindowState;
  theme: ThemeMode;
  resolvedDark: boolean;
  menus?: MenuGroup[];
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
  menus = [],
  onCycleTheme,
  onOpenSettings,
  onDownloadBuildKit,
  onMinimize,
  onToggleMaximize,
  onCloseWindow,
}) => {
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenuId) return;
    const handleOutside = (e: MouseEvent) => {
      if (!menuContainerRef.current?.contains(e.target as Node)) {
        setOpenMenuId(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuId(null);
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [openMenuId]);

  return (
    <header
      className="no-print app-drag-region relative z-40 flex h-10 shrink-0 items-center justify-between border-b border-[#d9d9d9] bg-[#f0f0f0] px-2.5 text-[#1f1f1f] select-none dark:border-[#3e3e3e] dark:bg-[#2b2b2b] dark:text-[#ebebeb]"
      data-testid="app-titlebar"
    >
      {/* Left: Brand Icon + Adobe Acrobat-style Menu Bar */}
      <div className="app-no-drag flex min-w-0 items-center gap-2">
        <img
          src="./icon.svg"
          alt="RJSP PDF Reader Icon"
          className="h-5 w-5 shrink-0 rounded-[4px]"
          referrerPolicy="no-referrer"
        />
        <span className="font-display text-[13px] font-semibold tracking-normal [word-spacing:0.06em] whitespace-nowrap text-[#1e1e1e] dark:text-[#f5f5f5]">
          RJSP PDF Reader
        </span>
        <span className="hidden text-[10px] font-mono-tabular text-[#6e6e6e] sm:inline dark:text-[#9c9c9c]">
          v{appVersion}
        </span>

        {menus.length > 0 && (
          <nav
            ref={menuContainerRef}
            aria-label="Application Menu"
            className="ml-2 hidden items-center gap-0.5 border-l border-[#d4d4d4] pl-2 md:flex dark:border-[#424242]"
            data-testid="acrobat-menu-bar"
          >
            {menus.map((group) => {
              const isOpen = openMenuId === group.id;
              return (
                <div key={group.id} className="relative">
                  <button
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={isOpen}
                    onClick={() => setOpenMenuId((prev) => (prev === group.id ? null : group.id))}
                    onMouseEnter={() => {
                      if (openMenuId) setOpenMenuId(group.id);
                    }}
                    className={`rounded px-2 py-1 text-[11.5px] font-medium transition-colors cursor-pointer ${
                      isOpen
                        ? 'bg-[#dcdcdc] text-[#111111] dark:bg-[#3f3f3f] dark:text-white'
                        : 'text-[#3c3c3c] hover:bg-[#e2e2e2] dark:text-[#cccccc] dark:hover:bg-[#383838]'
                    }`}
                  >
                    {group.label}
                  </button>

                  {isOpen && (
                    <div
                      role="menu"
                      className="absolute top-full left-0 z-50 mt-1 min-w-[228px] rounded-md border border-[#d0d0d0] bg-white py-1 text-xs shadow-2xl dark:border-[#484848] dark:bg-[#2c2c2c]"
                    >
                      {group.items.map((item, idx) => (
                        <React.Fragment key={`${group.id}-${item.label}-${idx}`}>
                          {item.separatorBefore && (
                            <div className="my-1 h-px bg-[#e4e4e4] dark:bg-[#3f3f3f]" />
                          )}
                          <button
                            type="button"
                            role="menuitem"
                            disabled={item.disabled}
                            onClick={() => {
                              setOpenMenuId(null);
                              item.onSelect();
                            }}
                            className="flex w-full items-center justify-between gap-4 px-3 py-1.5 text-left text-[11.5px] text-[#222222] transition-colors hover:bg-[var(--accent-color)] hover:text-white disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[#999999] dark:text-[#e6e6e6] cursor-pointer"
                          >
                            <span>{item.label}</span>
                            {item.shortcut && (
                              <span className="font-mono-tabular text-[10px] opacity-70">
                                {item.shortcut}
                              </span>
                            )}
                          </button>
                        </React.Fragment>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        )}
      </div>

      {/* Center: Active Document Filename */}
      <div className="mx-3 flex min-w-0 flex-1 items-center justify-center">
        {activeDoc ? (
          <div className="flex max-w-[380px] items-center gap-1.5 truncate text-[11.5px] font-medium text-[#4a4a4a] dark:text-[#c7c7c7]">
            <span className="truncate" title={activeDoc.filePath || activeDoc.fileName}>
              {activeDoc.fileName}
            </span>
            {activeDoc.dirty && (
              <span
                className="shrink-0 text-[11px] font-semibold text-[var(--accent-color)]"
                title="Unsaved changes"
              >
                •
              </span>
            )}
          </div>
        ) : (
          <span className="hidden text-[11px] text-[#6e6e6e] lg:inline dark:text-[#8f8f8f]">
            Offline Desktop Workspace
          </span>
        )}
      </div>

      {/* Right: Build Kit Download (web) + Theme + Settings + Native Window Controls */}
      <div className="app-no-drag flex shrink-0 items-center gap-1">
        {!isDesktop && (
          <button
            type="button"
            disabled={Boolean(buildKitProgress)}
            onClick={onDownloadBuildKit}
            data-testid="download-build-kit-btn"
            title={`Download complete Windows Installer & Build Kit (${buildKitSizeLabel} .zip)`}
            className="mr-1 inline-flex items-center gap-1.5 rounded bg-[var(--accent-color)] px-2.5 py-1 text-[11px] font-semibold text-white shadow-xs transition-all duration-150 hover:brightness-110 active:scale-[0.97] disabled:opacity-75 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">
              {buildKitProgress || `Download Build Kit (${buildKitSizeLabel})`}
            </span>
            <span className="xl:hidden">{buildKitProgress || 'Build Kit'}</span>
          </button>
        )}

        <button
          type="button"
          onClick={onCycleTheme}
          aria-label={`Switch theme (current: ${theme})`}
          title={`Theme: ${theme}`}
          className="inline-flex h-7 w-7 items-center justify-center rounded text-[#4a4a4a] transition-all duration-150 hover:bg-[#e0e0e0] hover:text-[#111111] active:scale-95 dark:text-[#b0b0b0] dark:hover:bg-[#3a3a3a] dark:hover:text-white cursor-pointer"
        >
          {resolvedDark ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Open Settings"
          title="Settings & Shortcuts"
          className="inline-flex h-7 w-7 items-center justify-center rounded text-[#4a4a4a] transition-all duration-150 hover:bg-[#e0e0e0] hover:text-[#111111] active:scale-95 dark:text-[#b0b0b0] dark:hover:bg-[#3a3a3a] dark:hover:text-white cursor-pointer"
        >
          <Settings className="h-3.5 w-3.5" />
        </button>

        {isDesktop && (
          <div className="ml-1.5 flex items-center border-l border-[#d4d4d4] pl-1.5 dark:border-[#424242]">
            <button
              type="button"
              onClick={onMinimize}
              aria-label="Minimize window"
              className="inline-flex h-7 w-8 items-center justify-center rounded text-[#4a4a4a] transition-colors hover:bg-[#e0e0e0] dark:text-[#b8b8b8] dark:hover:bg-[#3a3a3a] cursor-pointer"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onToggleMaximize}
              aria-label={windowState.isMaximized ? 'Restore window' : 'Maximize window'}
              className="inline-flex h-7 w-8 items-center justify-center rounded text-[#4a4a4a] transition-colors hover:bg-[#e0e0e0] dark:text-[#b8b8b8] dark:hover:bg-[#3a3a3a] cursor-pointer"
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
              className="inline-flex h-7 w-8 items-center justify-center rounded text-[#4a4a4a] transition-colors hover:bg-[#e1251b] hover:text-white dark:text-[#b8b8b8] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
