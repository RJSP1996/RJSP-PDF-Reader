import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Command,
  CornerDownLeft,
  Search,
  X,
} from 'lucide-react';

export interface CommandPaletteAction {
  id: string;
  label: string;
  category: string;
  shortcut?: string;
  keywords?: string;
  disabled?: boolean;
  run: () => void;
}

interface CommandPaletteModalProps {
  actions: CommandPaletteAction[];
  pageCount: number | null;
  onJumpToPage: (page: number) => void;
  onClose: () => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  actions,
  pageCount,
  onJumpToPage,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const items = useMemo(() => {
    const trimmed = query.trim();
    const list: CommandPaletteAction[] = [];

    if (pageCount && pageCount > 0 && /^\d+$/.test(trimmed)) {
      const targetPage = Math.min(pageCount, Math.max(1, Number.parseInt(trimmed, 10)));
      list.push({
        id: `jump-page-${targetPage}`,
        label: `Jump to Page ${targetPage} of ${pageCount}`,
        category: 'Navigation',
        shortcut: 'Enter',
        run: () => onJumpToPage(targetPage),
      });
    }

    const q = trimmed.toLowerCase();
    for (const act of actions) {
      if (act.disabled) continue;
      if (!q) {
        list.push(act);
      } else {
        const hay = `${act.label} ${act.category} ${act.keywords || ''} ${act.shortcut || ''}`.toLowerCase();
        if (hay.includes(q)) list.push(act);
      }
    }
    return list;
  }, [actions, query, pageCount, onJumpToPage]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const executeItem = (item: CommandPaletteAction | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (items.length > 0 ? (prev + 1) % items.length : 0));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (items.length > 0 ? (prev - 1 + items.length) % items.length : 0));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      executeItem(items[activeIndex]);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-4 pt-[12vh] backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      data-testid="command-palette-modal"
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-[#343a47] dark:bg-[#1e2128]"
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-2 border-b border-slate-200 px-3.5 py-2.5 dark:border-[#2d323d]">
          <Search className="h-4 w-4 shrink-0 text-[var(--accent-color)]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              pageCount
                ? `Type a command or page number (1-${pageCount})...`
                : 'Type a command...'
            }
            aria-label="Command palette search"
            data-testid="command-palette-input"
            className="h-7 flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-[#eef0f3]"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Command Palette"
            className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-800 dark:hover:bg-[#2c313c] dark:hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[52vh] overflow-y-auto p-1.5" role="listbox">
          {items.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-[#8f96a3]">
              No matching commands found.
            </div>
          ) : (
            items.map((item, idx) => {
              const selected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => executeItem(item)}
                  className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                    selected
                      ? 'bg-[var(--accent-color)] text-white'
                      : 'text-slate-700 hover:bg-slate-100 dark:text-[#d5d9e0] dark:hover:bg-[#262a34]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                        selected
                          ? 'bg-white/20 text-white'
                          : 'bg-slate-200/80 text-slate-600 dark:bg-[#2b303c] dark:text-[#9aa1ae]'
                      }`}
                    >
                      {item.category}
                    </span>
                    <span className="truncate font-medium">{item.label}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {item.shortcut && (
                      <kbd
                        className={`rounded px-1.5 py-0.5 font-mono-tabular text-[10px] ${
                          selected
                            ? 'bg-white/20 text-white'
                            : 'border border-slate-300 bg-slate-50 text-slate-500 dark:border-[#39404e] dark:bg-[#17191e] dark:text-[#9aa1ae]'
                        }`}
                      >
                        {item.shortcut}
                      </kbd>
                    )}
                    {selected && <CornerDownLeft className="h-3 w-3 opacity-85" />}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-3.5 py-1.5 text-[10px] text-slate-500 dark:border-[#2d323d] dark:bg-[#17191e] dark:text-[#8f96a3]">
          <span className="inline-flex items-center gap-1">
            <Command className="h-3 w-3" />
            Quick actions & page jump
          </span>
          <span className="inline-flex items-center gap-2 font-mono-tabular">
            <span>↑↓ Navigate</span>
            <ArrowRight className="h-2.5 w-2.5" />
            <span>Enter Run</span>
            <span>Esc Close</span>
          </span>
        </div>
      </div>
    </div>
  );
};
