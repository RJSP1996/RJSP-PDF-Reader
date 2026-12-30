import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Loader2,
  MessageSquarePlus,
  Search,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AnnotationReply,
  AnnotationReviewStatus,
  OpenDocumentTab,
  PdfAnnotation,
} from '../types/pdf';
import {
  exportAnnotationsToCsv,
  exportAnnotationsToMarkdown,
  filterAndSortReviewAnnotations,
  parseImportedAnnotationsJson,
  type ReviewSortOrder,
  type ReviewStatusFilter,
  type ReviewTypeFilter,
} from '../engine/pdfUtils';
import { buildCommentsSummaryPdf } from '../engine/pdfEditorService';
import { desktopBridge, triggerBrowserDownload } from '../services/desktopBridge';

export interface CommentsReviewHubProps {
  doc: OpenDocumentTab;
  defaultAuthorName: string;
  selectedAnnotationId: string | null;
  onSelectAnnotation: (ann: PdfAnnotation) => void;
  onUpdateAnnotation: (id: string, patch: Partial<PdfAnnotation>) => void;
  onDeleteAnnotation: (id: string) => void;
  onImportAnnotations?: (imported: PdfAnnotation[]) => void;
  onNotice?: (msg: string) => void;
}

const STATUS_BADGE_COLORS: Record<AnnotationReviewStatus, string> = {
  open: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  accepted: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  rejected: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  completed: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  cancelled: 'bg-zinc-500/20 text-zinc-300 border-zinc-500/30',
};

export const CommentsReviewHub: React.FC<CommentsReviewHubProps> = ({
  doc,
  defaultAuthorName,
  selectedAnnotationId,
  onSelectAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onImportAnnotations,
  onNotice,
}) => {
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<ReviewTypeFilter>('all');
  const [statusFilter, setStatusFilter] = useState<ReviewStatusFilter>('all');
  const [sortOrder, setSortOrder] = useState<ReviewSortOrder>('page');
  const [replyOpenId, setReplyOpenId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const filtered = useMemo(
    () =>
      filterAndSortReviewAnnotations(doc.annotations, {
        query,
        typeFilter,
        statusFilter,
        sortOrder,
      }),
    [doc.annotations, query, typeFilter, statusFilter, sortOrder]
  );

  const stats = useMemo(() => {
    const total = doc.annotations.length;
    const resolved = doc.annotations.filter((a) => a.resolved).length;
    const replies = doc.annotations.reduce((s, a) => s + (a.replies?.length ?? 0), 0);
    return { total, open: total - resolved, resolved, replies };
  }, [doc.annotations]);

  const stem = doc.fileName.replace(/\.pdf$/i, '');

  const handleExportCsv = () => {
    const list = filtered.length > 0 ? filtered : doc.annotations;
    const csv = exportAnnotationsToCsv(doc.fileName, list);
    triggerBrowserDownload(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      `${stem}_comments.csv`
    );
    onNotice?.(`Exported ${list.length} comment(s) to ${stem}_comments.csv`);
  };

  const handleExportSummaryPdf = async () => {
    setExportingPdf(true);
    try {
      const list = filtered.length > 0 ? filtered : doc.annotations;
      const bytes = await buildCommentsSummaryPdf(doc.fileName, doc.pageCount, list);
      const ab = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(ab).set(bytes);
      triggerBrowserDownload(
        new Blob([ab], { type: 'application/pdf' }),
        `${stem}_comments_summary.pdf`
      );
      onNotice?.(`Exported formatted Comments Summary PDF (${list.length} items)`);
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportMd = () => {
    const list = filtered.length > 0 ? filtered : doc.annotations;
    const md = exportAnnotationsToMarkdown(doc.fileName, doc.pageCount, list);
    triggerBrowserDownload(
      new Blob([md], { type: 'text/markdown;charset=utf-8' }),
      `${stem}_comments.md`
    );
    onNotice?.(`Exported ${list.length} comment(s) to Markdown`);
  };

  const handleExportJson = () => {
    const list = filtered.length > 0 ? filtered : doc.annotations;
    const payload = {
      app: 'RJSP PDF Reader',
      version: desktopBridge.appVersion,
      fileName: doc.fileName,
      pageCount: doc.pageCount,
      exportedAt: new Date().toISOString(),
      annotations: list,
    };
    triggerBrowserDownload(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }),
      `${stem}_annotations.json`
    );
    onNotice?.(`Exported ${list.length} comment(s) to JSON`);
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    setImportError(null);
    if (!file || !onImportAnnotations) return;
    try {
      const text = await file.text();
      const imported = parseImportedAnnotationsJson(text, doc.pageCount);
      if (imported.length === 0) {
        setImportError('No valid annotations found in JSON file.');
        return;
      }
      onImportAnnotations(imported);
    } catch (err: any) {
      setImportError(err?.message || 'Failed to parse JSON annotations.');
    }
  };

  const handleAddReply = (ann: PdfAnnotation) => {
    const trimmed = replyDraft.trim();
    if (!trimmed) return;
    const nextReply: AnnotationReply = {
      id: `rep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      author: defaultAuthorName || 'Reviewer',
      text: trimmed,
      createdAt: new Date().toISOString(),
    };
    onUpdateAnnotation(ann.id, { replies: [...(ann.replies ?? []), nextReply] });
    setReplyDraft('');
    onNotice?.(`Added reply to ${ann.type} on page ${ann.pageNumber}`);
  };

  const handleDeleteReply = (ann: PdfAnnotation, replyId: string) => {
    onUpdateAnnotation(ann.id, {
      replies: (ann.replies ?? []).filter((r) => r.id !== replyId),
    });
  };

  return (
    <div className="space-y-3" data-testid="comments-review-hub">
      {/* Live Stats Bar */}
      <div className="grid grid-cols-4 gap-1 rounded-lg border border-slate-200 bg-white p-2 text-center dark:border-[#3e3e3e] dark:bg-[#2c2c2c]">
        <div>
          <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
            {stats.total}
          </div>
          <div className="text-[9.5px] text-slate-500 dark:text-[#9a9a9a]">Total</div>
        </div>
        <div>
          <div className="font-mono text-xs font-semibold text-sky-500 dark:text-sky-400">
            {stats.open}
          </div>
          <div className="text-[9.5px] text-slate-500 dark:text-[#9a9a9a]">Open</div>
        </div>
        <div>
          <div className="font-mono text-xs font-semibold text-emerald-500 dark:text-emerald-400">
            {stats.resolved}
          </div>
          <div className="text-[9.5px] text-slate-500 dark:text-[#9a9a9a]">Resolved</div>
        </div>
        <div>
          <div className="font-mono text-xs font-semibold text-amber-500 dark:text-amber-400">
            {stats.replies}
          </div>
          <div className="text-[9.5px] text-slate-500 dark:text-[#9a9a9a]">Replies</div>
        </div>
      </div>

      {/* Export Summary Toolbar */}
      <div className="flex flex-wrap items-center gap-1">
        {doc.annotations.length > 0 && (
          <>
            <button
              type="button"
              disabled={exportingPdf}
              onClick={handleExportSummaryPdf}
              data-testid="comments-export-pdf"
              title="Export formatted Comments Summary PDF"
              className="inline-flex h-6 items-center gap-1 rounded bg-[var(--accent-color)] px-2 text-[10px] font-semibold text-white hover:brightness-110 disabled:opacity-50 cursor-pointer"
            >
              {exportingPdf ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <FileText className="h-3 w-3" />
              )}
              PDF Summary
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              data-testid="comments-export-csv"
              title="Export comments as CSV spreadsheet"
              className="inline-flex h-6 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-[10px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#444] dark:bg-[#2c2c2c] dark:text-[#e6e8ec] dark:hover:bg-[#3a3a3a] cursor-pointer"
            >
              <FileSpreadsheet className="h-3 w-3 text-emerald-400" />
              CSV
            </button>
            <button
              type="button"
              onClick={handleExportMd}
              data-testid="comments-export-md"
              title="Export comments as Markdown"
              className="inline-flex h-6 items-center gap-1 rounded border border-slate-300 bg-white px-1.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#444] dark:bg-[#2c2c2c] dark:text-[#e6e8ec] dark:hover:bg-[#3a3a3a] cursor-pointer"
            >
              <Download className="h-3 w-3 text-[var(--accent-color)]" />
              MD
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              data-testid="comments-export-json"
              title="Export annotations JSON backup"
              className="inline-flex h-6 items-center gap-1 rounded border border-slate-300 bg-white px-1.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#444] dark:bg-[#2c2c2c] dark:text-[#e6e8ec] dark:hover:bg-[#3a3a3a] cursor-pointer"
            >
              <FileJson className="h-3 w-3 text-sky-400" />
              JSON
            </button>
          </>
        )}
        {onImportAnnotations && (
          <>
            <input
              ref={jsonInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportJson}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => jsonInputRef.current?.click()}
              data-testid="comments-import-json"
              className="inline-flex h-6 items-center gap-1 rounded border border-slate-300 bg-white px-1.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#444] dark:bg-[#2c2c2c] dark:text-[#e6e8ec] dark:hover:bg-[#3a3a3a] cursor-pointer"
            >
              <Upload className="h-3 w-3 text-[var(--accent-color)]" />
              Import
            </button>
          </>
        )}
      </div>

      {importError && (
        <div className="rounded border border-red-500/40 bg-red-500/10 px-2 py-1 text-[10.5px] text-red-400">
          {importError}
        </div>
      )}

      {/* Search & Filters */}
      <div className="space-y-1.5">
        <div className="relative">
          <Search className="pointer-events-none absolute top-2 left-2 h-3 w-3 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search comments, authors, replies..."
            data-testid="comments-search-input"
            className="h-7 w-full rounded border border-slate-300 bg-white pr-2 pl-6 text-[11px] text-slate-800 placeholder:text-slate-400 focus:border-[var(--accent-color)] focus:outline-none dark:border-[#444] dark:bg-[#1e1e1e] dark:text-[#e6e8ec]"
          />
        </div>
        <div className="grid grid-cols-3 gap-1">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as ReviewStatusFilter)}
            aria-label="Filter by review status"
            data-testid="comments-status-filter"
            className="h-6 rounded border border-slate-300 bg-white px-1 text-[10px] text-slate-700 dark:border-[#444] dark:bg-[#1e1e1e] dark:text-[#e6e8ec]"
          >
            <option value="all">All Status</option>
            <option value="unresolved">Unresolved</option>
            <option value="resolved">Resolved</option>
            <option value="open">Open</option>
            <option value="accepted">Accepted</option>
            <option value="rejected">Rejected</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </select>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as ReviewTypeFilter)}
            aria-label="Filter by comment type"
            data-testid="comments-type-filter"
            className="h-6 rounded border border-slate-300 bg-white px-1 text-[10px] text-slate-700 dark:border-[#444] dark:bg-[#1e1e1e] dark:text-[#e6e8ec]"
          >
            <option value="all">All Types</option>
            <option value="notes">Notes/Text</option>
            <option value="markup">Markup</option>
            <option value="stamps">Stamps</option>
            <option value="shapes">Shapes</option>
            <option value="redact">Redact</option>
          </select>
          <select
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value as ReviewSortOrder)}
            aria-label="Sort comments"
            data-testid="comments-sort-order"
            className="h-6 rounded border border-slate-300 bg-white px-1 text-[10px] text-slate-700 dark:border-[#444] dark:bg-[#1e1e1e] dark:text-[#e6e8ec]"
          >
            <option value="page">Page Order</option>
            <option value="newest">Newest</option>
            <option value="type">By Type</option>
          </select>
        </div>
      </div>

      {/* Threaded Comment Cards */}
      {doc.annotations.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 px-3 py-6 text-center text-[11px] text-slate-500 dark:border-[#444] dark:text-[#8c8c8c]">
          No comments yet. Use Annotate tools to add highlights, sticky notes, or rich text boxes to review here.
        </p>
      ) : filtered.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 px-3 py-5 text-center text-[11px] text-slate-500 dark:border-[#444] dark:text-[#8c8c8c]">
          No comments match the current filter.
        </p>
      ) : (
        <div className="space-y-2">
          {filtered.map((ann) => {
            const st: AnnotationReviewStatus = ann.status || 'open';
            const replies = ann.replies ?? [];
            const isExpanded = replyOpenId === ann.id;
            const dateStr = ann.createdAt ? ann.createdAt.slice(0, 10) : '';

            return (
              <div
                key={ann.id}
                data-testid={`comment-card-${ann.id}`}
                className={`rounded-lg border p-2.5 transition-colors ${
                  ann.id === selectedAnnotationId
                    ? 'border-[var(--accent-color)] bg-[var(--accent-soft)]'
                    : ann.resolved
                    ? 'border-emerald-500/30 bg-emerald-500/5 dark:bg-[#252d27]'
                    : 'border-slate-200 bg-white dark:border-[#3e3e3e] dark:bg-[#2c2c2c]'
                }`}
              >
                {/* Card Header */}
                <div className="flex items-start justify-between gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSelectAnnotation(ann)}
                    className="flex min-w-0 flex-1 items-start gap-2 text-left cursor-pointer"
                  >
                    <span
                      className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: ann.type === 'redact' ? '#111827' : ann.color }}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="font-semibold capitalize text-slate-800 dark:text-[#f0f0f0]">
                          {ann.type}
                        </span>
                        <span className="rounded bg-slate-200 px-1 py-0.2 font-mono text-[9.5px] text-slate-600 dark:bg-[#3a3a3a] dark:text-[#c7c7c7]">
                          p.{ann.pageNumber}
                        </span>
                        <span
                          className={`rounded border px-1 py-0.2 text-[9px] font-medium capitalize ${STATUS_BADGE_COLORS[st]}`}
                        >
                          {st}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-500 dark:text-[#9a9a9a]">
                        {ann.author || 'Reviewer'}
                        {dateStr ? ` · ${dateStr}` : ''}
                      </div>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateAnnotation(ann.id, {
                          resolved: !ann.resolved,
                          status: !ann.resolved ? 'completed' : 'open',
                        })
                      }
                      title={ann.resolved ? 'Reopen comment' : 'Mark as resolved'}
                      aria-label={ann.resolved ? 'Reopen comment' : 'Mark as resolved'}
                      data-testid={`comment-resolve-${ann.id}`}
                      className={`rounded p-1 cursor-pointer ${
                        ann.resolved
                          ? 'text-emerald-400 hover:bg-emerald-500/15'
                          : 'text-slate-400 hover:bg-slate-200 hover:text-emerald-400 dark:hover:bg-[#3c3c3c]'
                      }`}
                    >
                      {ann.resolved ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        <Circle className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteAnnotation(ann.id)}
                      title="Delete comment"
                      aria-label={`Delete ${ann.type} on page ${ann.pageNumber}`}
                      className="rounded p-1 text-slate-400 hover:bg-red-500/15 hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                {/* Body */}
                <p
                  className={`mt-1.5 text-[11px] leading-snug break-words ${
                    ann.resolved
                      ? 'text-slate-500 line-through dark:text-[#94a398]'
                      : 'text-slate-700 dark:text-[#e2e2e2]'
                  }`}
                >
                  {ann.stampLabel
                    ? `Stamp: ${ann.stampLabel}${ann.stampSubtext ? ` (${ann.stampSubtext})` : ''}`
                    : ann.text?.trim() || (ann.type === 'redact' ? 'Marked for redaction' : `${ann.type} markup`)}
                </p>

                {/* Status Dropdown + Reply Trigger */}
                <div className="mt-2 flex items-center justify-between gap-1.5 border-t border-slate-200/70 pt-1.5 dark:border-[#3e3e3e]">
                  <select
                    value={st}
                    onChange={(e) => {
                      const nextStatus = e.target.value as AnnotationReviewStatus;
                      onUpdateAnnotation(ann.id, {
                        status: nextStatus,
                        resolved: nextStatus === 'completed' || nextStatus === 'accepted',
                      });
                    }}
                    aria-label="Set review status"
                    data-testid={`comment-status-select-${ann.id}`}
                    className="h-6 rounded border border-slate-300 bg-slate-50 px-1 text-[10px] text-slate-700 dark:border-[#4a4a4a] dark:bg-[#1f1f1f] dark:text-[#e0e0e0]"
                  >
                    <option value="open">Open</option>
                    <option value="accepted">Accepted</option>
                    <option value="rejected">Rejected</option>
                    <option value="completed">Completed</option>
                    <option value="cancelled">Cancelled</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => {
                      setReplyOpenId(isExpanded ? null : ann.id);
                      setReplyDraft('');
                    }}
                    data-testid={`comment-reply-toggle-${ann.id}`}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-200 dark:text-[#c7c7c7] dark:hover:bg-[#3a3a3a] cursor-pointer"
                  >
                    <MessageSquarePlus className="h-3 w-3" />
                    <span>{replies.length > 0 ? `Replies (${replies.length})` : 'Reply'}</span>
                  </button>
                </div>

                {/* Threaded Replies */}
                {(replies.length > 0 || isExpanded) && (
                  <div className="mt-2 space-y-1.5 border-l-2 border-[#4b4b4b] pl-2.5">
                    {replies.map((r) => (
                      <div
                        key={r.id}
                        className="group rounded bg-slate-100 px-2 py-1.5 text-[10.5px] dark:bg-[#1f1f1f]"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-semibold text-slate-700 dark:text-[#d8d8d8]">
                            {r.author}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleDeleteReply(ann, r.id)}
                            aria-label="Delete reply"
                            className="opacity-60 hover:text-red-400 hover:opacity-100 cursor-pointer"
                          >
                            <Trash2 className="h-2.5 w-2.5" />
                          </button>
                        </div>
                        <p className="mt-0.5 text-slate-600 dark:text-[#c4c4c4]">{r.text}</p>
                      </div>
                    ))}

                    {isExpanded && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleAddReply(ann);
                        }}
                        className="flex items-center gap-1 pt-0.5"
                      >
                        <input
                          type="text"
                          value={replyDraft}
                          onChange={(e) => setReplyDraft(e.target.value)}
                          placeholder="Add a reply..."
                          data-testid={`comment-reply-input-${ann.id}`}
                          className="h-7 flex-1 rounded border border-slate-300 bg-white px-2 text-[10.5px] text-slate-900 focus:border-[var(--accent-color)] focus:outline-none dark:border-[#4a4a4a] dark:bg-[#1a1a1a] dark:text-[#f0f0f0]"
                        />
                        <button
                          type="submit"
                          disabled={!replyDraft.trim()}
                          aria-label="Post reply"
                          data-testid={`comment-reply-submit-${ann.id}`}
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded bg-[var(--accent-color)] text-white hover:brightness-110 disabled:opacity-40 cursor-pointer"
                        >
                          <Send className="h-3 w-3" />
                        </button>
                      </form>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
