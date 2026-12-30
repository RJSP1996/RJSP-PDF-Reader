import React, { useMemo, useState } from 'react';
import {
  BookMarked,
  Camera,
  Crop,
  EyeOff,
  FilePlus2,
  FileSignature,
  FolderPlus,
  FormInput,
  GitCompareArrows,
  Highlighter,
  ImageDown,
  ImagePlus,
  Layers,
  LayoutGrid,
  Lock,
  MessageSquare,
  MessageSquarePlus,
  Printer,
  Scissors,
  Search,
  Settings2,
  ShieldCheck,
  Stamp,
  Type,
  X,
} from 'lucide-react';

export interface AllToolsDrawerProps {
  hasDoc: boolean;
  onClose: () => void;
  onSelectAction: (
    actionId:
      | 'comment'
      | 'comments-hub'
      | 'text'
      | 'highlight'
      | 'image'
      | 'stamp'
      | 'snapshot'
      | 'forms'
      | 'export'
      | 'print'
      | 'sign'
      | 'organize'
      | 'crop'
      | 'split'
      | 'merge'
      | 'create'
      | 'compare'
      | 'metadata'
      | 'search'
      | 'security'
      | 'privacy'
      | 'watermark'
      | 'preferences'
  ) => void;
}

type ToolItem = {
  id: Parameters<AllToolsDrawerProps['onSelectAction']>[0];
  label: string;
  desc: string;
  icon: React.FC<{ className?: string }>;
  color: string;
  needsDoc: boolean;
};

const GROUPS: Array<{ title: string; items: ToolItem[] }> = [
  {
    title: 'Edit & Markup',
    items: [
      { id: 'comment', label: 'Comment', desc: 'Notes, shapes & pencil', icon: MessageSquarePlus, color: '#f59e0b', needsDoc: true },
      { id: 'comments-hub', label: 'Comments Hub', desc: 'Threads, status, CSV & PDF', icon: MessageSquare, color: '#fbbf24', needsDoc: true },
      { id: 'text', label: 'Add Text Box', desc: 'Rich formatted text', icon: Type, color: '#e14d3b', needsDoc: true },
      { id: 'highlight', label: 'Highlight', desc: 'Snap markup to text', icon: Highlighter, color: '#facc15', needsDoc: true },
      { id: 'snapshot', label: 'Area Snapshot', desc: 'Copy or save PDF region', icon: Camera, color: '#38bdf8', needsDoc: true },
      { id: 'image', label: 'Insert Image', desc: 'Place PNG or JPEG', icon: ImagePlus, color: '#a78bfa', needsDoc: true },
      { id: 'stamp', label: 'Stamp', desc: 'Approved / Draft / Custom', icon: Stamp, color: '#fb7185', needsDoc: true },
    ],
  },
  {
    title: 'Forms & Sign',
    items: [
      { id: 'forms', label: 'Prepare Form', desc: 'Add text, checkbox & dropdowns', icon: FormInput, color: '#60a5fa', needsDoc: true },
      { id: 'sign', label: 'Fill & Sign', desc: 'Draw, type or image signature', icon: FileSignature, color: '#34d399', needsDoc: true },
    ],
  },
  {
    title: 'Organize & Create',
    items: [
      { id: 'organize', label: 'Organize Pages', desc: 'Reorder, rotate, duplicate, compress', icon: Layers, color: '#10b981', needsDoc: true },
      { id: 'crop', label: 'Crop Pages', desc: 'Trim margins visually', icon: Crop, color: '#f97316', needsDoc: true },
      { id: 'split', label: 'Split & Extract', desc: 'Extract custom ranges', icon: Scissors, color: '#22d3ee', needsDoc: true },
      { id: 'merge', label: 'Combine Files', desc: 'Merge multiple PDFs', icon: FolderPlus, color: '#818cf8', needsDoc: false },
      { id: 'create', label: 'Create PDF', desc: 'From PNG, JPEG or TXT', icon: FilePlus2, color: '#c084fc', needsDoc: false },
      { id: 'export', label: 'Export & Flatten', desc: 'PNG, JPEG, ZIP, TXT, MD', icon: ImageDown, color: '#38bdf8', needsDoc: true },
      { id: 'print', label: 'Print Preview', desc: 'Size, Poster, N-up & Booklet', icon: Printer, color: '#94a3b8', needsDoc: true },
    ],
  },
  {
    title: 'Inspect & Compare',
    items: [
      { id: 'compare', label: 'Compare Files', desc: 'Side-by-side & Pixel Diff', icon: GitCompareArrows, color: '#2dd4bf', needsDoc: false },
      { id: 'metadata', label: 'Properties & Outline', desc: 'Edit metadata & bookmarks', icon: BookMarked, color: '#fbbf24', needsDoc: true },
      { id: 'search', label: 'Find Text', desc: 'Full-document search', icon: Search, color: '#94a3b8', needsDoc: true },
    ],
  },
  {
    title: 'Protect & Redact',
    items: [
      { id: 'security', label: 'Protect & Unlock', desc: 'RC4 passwords & permissions', icon: Lock, color: '#ef4444', needsDoc: false },
      { id: 'privacy', label: 'Sanitize & Redact', desc: 'Flatten & burn redactions', icon: ShieldCheck, color: '#f43f5e', needsDoc: true },
      { id: 'watermark', label: 'Watermark & #', desc: 'Headers, footers, page numbers', icon: EyeOff, color: '#e879f9', needsDoc: true },
    ],
  },
  {
    title: 'Workspace',
    items: [
      { id: 'preferences', label: 'Preferences', desc: 'Acrobat-style settings', icon: Settings2, color: '#cbd5e1', needsDoc: false },
    ],
  },
];

export const AllToolsDrawer: React.FC<AllToolsDrawerProps> = ({
  hasDoc,
  onClose,
  onSelectAction,
}) => {
  const [filter, setFilter] = useState('');

  const filteredGroups = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return GROUPS;
    return GROUPS.map((g) => ({
      ...g,
      items: g.items.filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.desc.toLowerCase().includes(q) ||
          g.title.toLowerCase().includes(q)
      ),
    })).filter((g) => g.items.length > 0);
  }, [filter]);

  return (
    <aside
      aria-label="All Tools"
      data-testid="all-tools-drawer"
      className="no-print flex w-60 shrink-0 flex-col border-r border-[#d4d4d4] bg-[#f4f4f4] text-[#1f1f1f] shadow-lg dark:border-[#3c3c3c] dark:bg-[#262626] dark:text-[#ececec]"
    >
      <div className="flex items-center justify-between border-b border-[#dadada] px-3 py-2.5 dark:border-[#3c3c3c]">
        <div className="flex items-center gap-2">
          <LayoutGrid className="h-4 w-4 text-[var(--accent-color)]" />
          <span className="font-display text-xs font-semibold tracking-wide">All Tools</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close All Tools drawer"
          className="rounded p-1 text-[#555555] hover:bg-[#e2e2e2] dark:text-[#a8a8a8] dark:hover:bg-[#383838] cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="border-b border-[#dadada] p-2.5 dark:border-[#3c3c3c]">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#777777] dark:text-[#8f8f8f]" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Find a tool..."
            aria-label="Find a tool"
            data-testid="all-tools-search"
            className="h-7 w-full rounded border border-[#cccccc] bg-white pr-2 pl-8 text-[11.5px] text-[#1f1f1f] placeholder:text-[#888888] focus:border-[var(--accent-color)] focus:outline-none dark:border-[#444444] dark:bg-[#1c1c1c] dark:text-[#efefef]"
          />
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-2.5">
        {filteredGroups.map((group) => (
          <div key={group.title} className="space-y-1">
            <div className="px-1.5 text-[10px] font-semibold tracking-wider text-[#6e6e6e] uppercase dark:text-[#8f8f8f]">
              {group.title}
            </div>
            {group.items.map((item) => {
              const Icon = item.icon;
              const disabled = item.needsDoc && !hasDoc;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={disabled}
                  data-testid={`all-tool-${item.id}`}
                  onClick={() => onSelectAction(item.id)}
                  className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-[#e4e4e4] active:scale-[0.99] disabled:opacity-40 disabled:hover:bg-transparent dark:hover:bg-[#353535] cursor-pointer"
                >
                  <span
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded"
                    style={{ backgroundColor: `${item.color}22`, color: item.color }}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[11.5px] font-medium">{item.label}</div>
                    <div className="truncate text-[10px] text-[#6a6a6a] dark:text-[#9c9c9c]">
                      {item.desc}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        ))}
        {filteredGroups.length === 0 && (
          <div className="py-6 text-center text-[11px] text-[#777777] dark:text-[#8f8f8f]">
            No matching tools
          </div>
        )}
      </div>
    </aside>
  );
};
