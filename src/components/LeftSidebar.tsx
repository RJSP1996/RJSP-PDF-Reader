import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  Bookmark,
  Check,
  Download,
  FileText,
  FolderTree,
  Grid,
  Paperclip,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import type {
  OpenDocumentTab,
  PdfAttachmentItem,
  PdfOutlineNode,
  SidebarTab,
} from '../types/pdf';
import { formatFileSize } from '../engine/pdfUtils';
import { triggerBrowserDownload } from '../services/desktopBridge';

interface ThumbnailTileProps {
  proxy: PDFDocumentProxy;
  pageNumber: number;
  isActive: boolean;
  rotation: number;
  quality: 'standard' | 'high';
  onSelect: (page: number) => void;
}

const ThumbnailTile: React.FC<ThumbnailTileProps> = ({
  proxy,
  pageNumber,
  isActive,
  rotation,
  quality,
  onSelect,
}) => {
  const containerRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let cancelled = false;
    let renderTask: any = null;

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting) return;
        observer.disconnect();

        (async () => {
          try {
            const page = await proxy.getPage(pageNumber);
            if (cancelled || !canvasRef.current) return;
            const vpBase = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
            const targetWidth = quality === 'high' ? 210 : 148;
            const scale = targetWidth / Math.max(1, vpBase.width);
            const vp = page.getViewport({ scale, rotation: (page.rotate + rotation) % 360 });

            const canvas = canvasRef.current;
            canvas.width = Math.max(1, Math.floor(vp.width));
            canvas.height = Math.max(1, Math.floor(vp.height));
            const ctx = canvas.getContext('2d');
            if (!ctx) return;

            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            renderTask = page.render({ canvas, canvasContext: ctx, viewport: vp });
            await renderTask.promise;
            if (!cancelled) setRendered(true);
          } catch {
            // Cancelled or page render skipped gracefully
          }
        })();
      },
      { rootMargin: '180px' }
    );

    observer.observe(el);

    return () => {
      cancelled = true;
      observer.disconnect();
      try {
        renderTask?.cancel();
      } catch {
        // Ignore
      }
    };
  }, [proxy, pageNumber, rotation, quality]);

  return (
    <button
      ref={containerRef}
      type="button"
      onClick={() => onSelect(pageNumber)}
      aria-label={`Jump to page ${pageNumber}`}
      className={`group flex w-full flex-col items-center gap-1.5 rounded-lg p-2 transition-all duration-150 cursor-pointer ${
        isActive
          ? 'bg-[var(--accent-soft)] ring-1 ring-[var(--accent-color)]'
          : 'hover:bg-slate-200/70 dark:hover:bg-[#3a3a3a]'
      }`}
    >
      <div className="relative overflow-hidden rounded border border-slate-300 bg-white shadow-sm dark:border-[#4a4a4a]">
        <canvas
          ref={canvasRef}
          className={`block max-w-[144px] h-auto transition-opacity duration-200 ${
            rendered ? 'opacity-100' : 'opacity-20'
          }`}
        />
        {!rendered && (
          <div className="flex h-36 w-28 items-center justify-center text-[11px] font-mono-tabular text-slate-400">
            {pageNumber}
          </div>
        )}
      </div>
      <span
        className={`text-[11px] font-mono-tabular ${
          isActive
            ? 'font-semibold text-[var(--accent-color)]'
            : 'text-slate-600 dark:text-[#9ca3af]'
        }`}
      >
        Page {pageNumber}
      </span>
    </button>
  );
};

interface LeftSidebarProps {
  doc: OpenDocumentTab;
  proxy: PDFDocumentProxy | null;
  activeTab: SidebarTab;
  thumbnailQuality: 'standard' | 'high';
  onChangeTab: (tab: SidebarTab) => void;
  onSelectPage: (page: number) => void;
  onAddBookmark: () => void;
  onRenameBookmark: (id: string, label: string) => void;
  onDeleteBookmark: (id: string) => void;
}

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  doc,
  proxy,
  activeTab,
  thumbnailQuality,
  onChangeTab,
  onSelectPage,
  onAddBookmark,
  onRenameBookmark,
  onDeleteBookmark,
}) => {
  const [editingBmId, setEditingBmId] = useState<string | null>(null);
  const [editingBmLabel, setEditingBmLabel] = useState('');

  const commitBookmarkRename = () => {
    if (!editingBmId) return;
    const trimmed = editingBmLabel.trim();
    if (trimmed) {
      onRenameBookmark(editingBmId, trimmed);
    }
    setEditingBmId(null);
    setEditingBmLabel('');
  };
  const renderOutlineNodes = (nodes: PdfOutlineNode[], depth = 0) =>
    nodes.map((node) => (
      <div key={node.id}>
        <button
          type="button"
          onClick={() => node.pageNumber && onSelectPage(node.pageNumber)}
          disabled={!node.pageNumber}
          style={{ paddingLeft: `${10 + depth * 14}px` }}
          className="flex w-full items-center justify-between gap-2 rounded-md py-1.5 pr-2 text-left text-xs text-slate-700 transition-colors hover:bg-slate-200/70 disabled:opacity-60 dark:text-[#d1d5db] dark:hover:bg-[#3a3a3a] cursor-pointer"
        >
          <span className="truncate">{node.title}</span>
          {node.pageNumber && (
            <span className="shrink-0 text-[11px] font-mono-tabular text-slate-400 dark:text-[#7f8794]">
              {node.pageNumber}
            </span>
          )}
        </button>
        {node.children.length > 0 && renderOutlineNodes(node.children, depth + 1)}
      </div>
    ));

  const handleSaveAttachment = (att: PdfAttachmentItem) => {
    const blob = new Blob([att.content.buffer as ArrayBuffer]);
    triggerBrowserDownload(blob, att.name);
  };

  return (
    <aside
      className="no-print flex w-64 shrink-0 flex-col border-r border-slate-200 bg-slate-100 dark:border-[#3e3e3e] dark:bg-[#262626]"
      data-testid="left-sidebar"
    >
      {/* Segmented Sidebar Tabs */}
      <div className="grid grid-cols-4 gap-1 border-b border-slate-200 p-1.5 dark:border-[#3e3e3e]">
        {(
          [
            { id: 'thumbnails', label: 'Pages', icon: Grid },
            { id: 'outline', label: 'Outline', icon: FolderTree },
            { id: 'bookmarks', label: 'Marks', icon: Bookmark },
            { id: 'attachments', label: 'Files', icon: Paperclip },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeTab(tab.id)}
              aria-label={tab.label}
              title={tab.label}
              className={`flex flex-col items-center justify-center gap-0.5 rounded-md py-1.5 text-[10px] font-medium transition-all cursor-pointer ${
                active
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-[#3a3a3a] dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-[#9ca3af] dark:hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Panel Body */}
      <div className="flex-1 overflow-y-auto p-2.5">
        {activeTab === 'thumbnails' && proxy && (
          <div className="flex flex-col gap-2">
            {Array.from({ length: doc.pageCount }, (_, i) => i + 1).map((pageNum) => (
              <ThumbnailTile
                key={`${doc.id}-thumb-${pageNum}`}
                proxy={proxy}
                pageNumber={pageNum}
                isActive={doc.currentPage === pageNum}
                rotation={doc.pageRotations[pageNum] ?? 0}
                quality={thumbnailQuality}
                onSelect={onSelectPage}
              />
            ))}
          </div>
        )}

        {activeTab === 'outline' && (
          <div>
            {doc.outline.length > 0 ? (
              <div className="space-y-0.5">{renderOutlineNodes(doc.outline)}</div>
            ) : (
              <div className="flex flex-col items-center justify-center px-3 py-10 text-center">
                <FileText className="mb-2 h-7 w-7 text-slate-400 dark:text-[#5c6473]" />
                <p className="text-xs font-medium text-slate-600 dark:text-[#b4bac4]">
                  No Embedded Outline
                </p>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-[#7f8794]">
                  This PDF does not include an internal table of contents. Use Bookmarks to save quick jumps.
                </p>
              </div>
            )}
          </div>
        )}

        {activeTab === 'bookmarks' && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={onAddBookmark}
              className="flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 dark:border-[#373d4a] dark:bg-[#323232] dark:text-[#e6e8ec] dark:hover:bg-[#3e3e3e] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5 text-[var(--accent-color)]" />
              Bookmark Page {doc.currentPage}
            </button>

            {doc.bookmarks.length === 0 ? (
              <p className="px-2 py-8 text-center text-[11px] text-slate-500 dark:text-[#7f8794]">
                No custom bookmarks yet.
              </p>
            ) : (
              <div className="space-y-1">
                {doc.bookmarks.map((bm) => {
                  const isEditing = editingBmId === bm.id;
                  return (
                    <div
                      key={bm.id}
                      className="flex items-center justify-between gap-1 rounded-md px-2 py-1.5 text-xs hover:bg-slate-200/70 dark:hover:bg-[#3a3a3a]"
                    >
                      {isEditing ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            commitBookmarkRename();
                          }}
                          className="flex min-w-0 flex-1 items-center gap-1"
                        >
                          <input
                            type="text"
                            autoFocus
                            value={editingBmLabel}
                            onChange={(e) => setEditingBmLabel(e.target.value)}
                            onBlur={commitBookmarkRename}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                setEditingBmId(null);
                                setEditingBmLabel('');
                              }
                            }}
                            aria-label="Bookmark label"
                            className="h-6 min-w-0 flex-1 rounded border border-[var(--accent-color)] bg-white px-1.5 text-xs text-slate-900 focus:outline-none dark:bg-[#1e1e1e] dark:text-[#eef0f3]"
                          />
                          <button
                            type="submit"
                            aria-label="Save bookmark name"
                            className="rounded p-1 text-emerald-500 hover:bg-emerald-500/15 cursor-pointer"
                          >
                            <Check className="h-3 w-3" />
                          </button>
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => onSelectPage(bm.pageNumber)}
                            onDoubleClick={() => {
                              setEditingBmId(bm.id);
                              setEditingBmLabel(bm.label);
                            }}
                            title="Click to jump · Double-click to rename"
                            className="flex min-w-0 flex-1 items-center gap-2 text-left text-slate-800 dark:text-[#e2e5ea] cursor-pointer"
                          >
                            <Bookmark className="h-3.5 w-3.5 shrink-0 text-[var(--accent-color)]" />
                            <span className="truncate">{bm.label}</span>
                            <span className="ml-auto shrink-0 font-mono-tabular text-[11px] text-slate-400">
                              p.{bm.pageNumber}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingBmId(bm.id);
                              setEditingBmLabel(bm.label);
                            }}
                            aria-label={`Rename bookmark ${bm.label}`}
                            title="Rename bookmark"
                            className="rounded p-1 text-slate-400 hover:bg-slate-300/60 hover:text-slate-800 dark:hover:bg-[#353b48] dark:hover:text-white cursor-pointer"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteBookmark(bm.id)}
                            aria-label={`Remove bookmark ${bm.label}`}
                            className="rounded p-1 text-slate-400 hover:bg-red-500/15 hover:text-red-500 cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === 'attachments' && (
          <div>
            {doc.attachments.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-3 py-10 text-center">
                <Paperclip className="mb-2 h-7 w-7 text-slate-400 dark:text-[#5c6473]" />
                <p className="text-xs font-medium text-slate-600 dark:text-[#b4bac4]">
                  No Embedded Attachments
                </p>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-[#7f8794]">
                  Attached files inside a PDF will appear here for offline extraction.
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                {doc.attachments.map((att, idx) => (
                  <div
                    key={`${att.name}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-2 dark:border-[#444444] dark:bg-[#323232]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-slate-800 dark:text-[#e6e8ec]">
                        {att.name}
                      </p>
                      <p className="text-[11px] font-mono-tabular text-slate-500 dark:text-[#8f96a3]">
                        {formatFileSize(att.size)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSaveAttachment(att)}
                      aria-label={`Extract ${att.name}`}
                      className="rounded p-1.5 text-slate-600 hover:bg-slate-100 dark:text-[#c7ccd4] dark:hover:bg-[#313644] cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
