import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  HelpCircle,
  Loader2,
  MessageSquarePlus,
  Play,
  Search,
  Send,
  StickyNote,
} from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { QuestionItem, ReviewItem } from '../types/brief.ts';
import type {
  ActivityEventRecord,
  ActivityEventType,
  ProjectRecord,
  ProjectVersionRecord,
} from '../types/workspace.ts';
import { buildHighlightedSegments } from '../utils/quoteVerifier.ts';
import {
  exportConversationToMarkdown,
  exportConversationToText,
  formatEventTime,
  formatStickyDateLabel,
} from '../utils/workspaceLogic.ts';
import { truncateAtParagraphBoundary } from '../utils/textIngest.ts';
import { MAX_REQUEST_CHARS } from './PasteStep.tsx';

type ThreadFilter =
  | 'all'
  | 'client_messages'
  | 'questions'
  | 'edits'
  | 'versions'
  | 'scope_changes'
  | 'notes';

const THREAD_FILTERS: { id: ThreadFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'client_messages', label: 'Client messages' },
  { id: 'questions', label: 'Questions' },
  { id: 'edits', label: 'Edits' },
  { id: 'versions', label: 'Versions' },
  { id: 'scope_changes', label: 'Scope changes' },
  { id: 'notes', label: 'Notes' },
];

function matchesThreadFilter(type: ActivityEventType, filter: ThreadFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'client_messages') {
    return type === 'client_message' || type === 'client_reply' || type === 'file_ingested';
  }
  if (filter === 'questions') {
    return (
      type === 'questions_generated' ||
      type === 'questions_copied' ||
      type === 'questions_marked_sent'
    );
  }
  if (filter === 'edits') {
    return (
      type === 'field_edited' ||
      type === 'field_cleared' ||
      type === 'checklist_item_toggled'
    );
  }
  if (filter === 'versions') {
    return (
      type === 'version_created' ||
      type === 'scan_completed' ||
      type === 'scan_failed' ||
      type === 'version_compared' ||
      type === 'version_made_active' ||
      type === 'file_ingested'
    );
  }
  if (filter === 'scope_changes') {
    return type === 'scope_change_detected';
  }
  if (filter === 'notes') {
    return type === 'note_added';
  }
  return true;
}

function renderHighlightedText(text: string, query: string) {
  const q = query.trim();
  if (!q) return text;
  const lower = text.toLowerCase();
  const qLower = q.toLowerCase();
  const parts: Array<{ text: string; match: boolean }> = [];
  let cursor = 0;
  let idx = lower.indexOf(qLower, cursor);
  while (idx !== -1) {
    if (idx > cursor) {
      parts.push({ text: text.slice(cursor, idx), match: false });
    }
    parts.push({ text: text.slice(idx, idx + q.length), match: true });
    cursor = idx + q.length;
    idx = lower.indexOf(qLower, cursor);
  }
  if (cursor < text.length) {
    parts.push({ text: text.slice(cursor), match: false });
  }
  if (parts.length === 0) return text;
  return parts.map((p, i) =>
    p.match ? (
      <mark key={i} className="bg-[var(--marker-unclear)] text-[var(--ink)] rounded-[2px] px-0.5">
        {p.text}
      </mark>
    ) : (
      <Fragment key={i}>{p.text}</Fragment>
    ),
  );
}

function eventMatchesSearch(ev: ActivityEventRecord, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (ev.title.toLowerCase().includes(q)) return true;
  const serialized = JSON.stringify(ev.payload ?? {}).toLowerCase();
  return serialized.includes(q);
}

interface ConversationTabProps {
  project: ProjectRecord;
  events: ActivityEventRecord[];
  versions: ProjectVersionRecord[];
  onOpenVersionReadOnly: (versionNumber: number) => void;
  onMarkQuestionsSent: (copiedEvent: ActivityEventRecord) => Promise<void>;
  onAddClientReply: (replyText: string) => Promise<void>;
  onAddNote: (noteText: string) => Promise<void>;
  onLogExport: (exportType: string, versionNumber?: number) => Promise<void>;
  onGoToPaste: () => void;
  isSubmittingReply: boolean;
  replyError: string | null;
  onClearReplyError: () => void;
  waitingStatusMessage: string;
  onRunOfflineDemo: () => void;
}

const EVENTS_PAGE_SIZE = 50;

export function ConversationTab({
  project,
  events,
  versions,
  onOpenVersionReadOnly,
  onMarkQuestionsSent,
  onAddClientReply,
  onAddNote,
  onLogExport,
  onGoToPaste,
  isSubmittingReply,
  replyError,
  onClearReplyError,
  waitingStatusMessage,
  onRunOfflineDemo,
}: ConversationTabProps) {
  const [threadSearch, setThreadSearch] = useState('');
  const [filter, setFilter] = useState<ThreadFilter>('all');
  const [visibleLimit, setVisibleLimit] = useState(EVENTS_PAGE_SIZE);
  const [expandedChips, setExpandedChips] = useState<Record<string, boolean>>({});
  const [highlightedBubbleVersions, setHighlightedBubbleVersions] = useState<
    Record<string, boolean>
  >({});

  const [composerMode, setComposerMode] = useState<'reply' | 'note'>('reply');
  const [replyDraft, setReplyDraft] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const prevProjectIdRef = useRef<string>(project.id);
  const prevEventCountRef = useRef<number>(events.length);

  // Reset pagination when opening a different project
  useEffect(() => {
    if (prevProjectIdRef.current !== project.id) {
      prevProjectIdRef.current = project.id;
      setVisibleLimit(EVENTS_PAGE_SIZE);
      setExpandedChips({});
      setHighlightedBubbleVersions({});
      setThreadSearch('');
      setFilter('all');
    }
  }, [project.id]);

  // Auto-scroll to latest message when project switches or new events arrive
  useEffect(() => {
    if (events.length >= prevEventCountRef.current || prevProjectIdRef.current === project.id) {
      threadEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
    }
    prevEventCountRef.current = events.length;
  }, [project.id, events.length]);

  const markedSentSourceIds = useMemo(() => {
    const ids = new Set<string>();
    for (const ev of events) {
      if (ev.type === 'questions_marked_sent' && typeof ev.payload?.sourceEventId === 'string') {
        ids.add(ev.payload.sourceEventId);
      }
    }
    return ids;
  }, [events]);

  const versionByNumber = useMemo(() => {
    const map = new Map<number, ProjectVersionRecord>();
    for (const v of versions) {
      map.set(v.number, v);
    }
    return map;
  }, [versions]);

  const filteredEvents = useMemo(() => {
    const sorted = [...events].sort((a, b) => a.seq - b.seq);
    return sorted.filter(
      (ev) => matchesThreadFilter(ev.type, filter) && eventMatchesSearch(ev, threadSearch),
    );
  }, [events, filter, threadSearch]);

  const paginatedEvents = useMemo(() => {
    if (filteredEvents.length <= visibleLimit) return filteredEvents;
    return filteredEvents.slice(filteredEvents.length - visibleLimit);
  }, [filteredEvents, visibleLimit]);

  const hiddenCount = Math.max(0, filteredEvents.length - paginatedEvents.length);

  const triggerDownload = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const slugName =
    project.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'project';

  const handleExportMarkdown = async () => {
    const md = exportConversationToMarkdown(project, events);
    triggerDownload(`${slugName}-conversation.md`, md, 'text/markdown;charset=utf-8');
    await onLogExport('conversation-md', versions[versions.length - 1]?.number);
  };

  const handleExportText = async () => {
    const txt = exportConversationToText(project, events);
    triggerDownload(`${slugName}-conversation.txt`, txt, 'text/plain;charset=utf-8');
    await onLogExport('conversation-txt', versions[versions.length - 1]?.number);
  };

  const toggleChip = (id: string) => {
    setExpandedChips((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleBubbleHighlight = (eventId: string) => {
    setHighlightedBubbleVersions((prev) => ({ ...prev, [eventId]: !prev[eventId] }));
  };

  const isReplyOverLimit = replyDraft.length > MAX_REQUEST_CHARS;
  const replyCutPreview = useMemo(() => {
    if (!isReplyOverLimit) return null;
    const res = truncateAtParagraphBoundary(replyDraft, MAX_REQUEST_CHARS);
    return {
      text: res.text,
      cutChars: Math.max(0, replyDraft.length - res.text.length),
      keptLength: res.text.length,
    };
  }, [isReplyOverLimit, replyDraft]);

  const handleReplySubmit = async () => {
    if (!replyDraft.trim() || isReplyOverLimit || isSubmittingReply) return;
    await onAddClientReply(replyDraft);
    setReplyDraft('');
  };

  const handleNoteSubmit = async () => {
    const clean = noteDraft.trim();
    if (!clean) {
      setNoteError('Type a note first before saving.');
      return;
    }
    setNoteError(null);
    await onAddNote(clean);
    setNoteDraft('');
  };

  let lastDateLabel = '';

  return (
    <div className="space-y-5">
      {/* Search, Filter & Export Toolbar */}
      <div className="neo-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search
              className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={threadSearch}
              onChange={(e) => setThreadSearch(e.target.value)}
              placeholder="Search inside this conversation..."
              aria-label="Search inside conversation"
              className="w-full rounded-[6px] border border-[var(--ink)] bg-[var(--bg-paper)] pl-8 pr-3 py-1.5 text-xs sm:text-sm text-[var(--ink)] placeholder:text-[var(--ink-disabled)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleExportMarkdown()}
              disabled={events.length === 0}
              className="neo-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold disabled:opacity-45 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              <Download className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Export .md</span>
            </button>
            <button
              type="button"
              onClick={() => void handleExportText()}
              disabled={events.length === 0}
              className="neo-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold disabled:opacity-45 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              <FileText className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Export .txt</span>
            </button>
          </div>
        </div>

        {/* Category Filter Buttons */}
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter thread events">
          {THREAD_FILTERS.map((f) => {
            const active = filter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`px-2.5 py-1 rounded-[4px] border text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                  active
                    ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--bg-card)]'
                    : 'border-[var(--ink)]/25 bg-[var(--bg-paper)] text-[var(--ink)] hover:border-[var(--ink)]'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Activity Thread Container */}
      <div className="neo-card p-4 sm:p-6 space-y-4">
        {events.length === 0 ? (
          <div className="py-10 text-center space-y-3">
            <p className="font-serif text-2xl text-[var(--ink)]">
              No conversation activity yet
            </p>
            <p className="text-sm text-[var(--ink-muted)] max-w-md mx-auto">
              Scan the client&apos;s first message to start this project&apos;s permanent activity log and version history.
            </p>
            <button
              type="button"
              onClick={onGoToPaste}
              className="neo-btn-primary inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold"
            >
              <span>Paste client message</span>
            </button>
          </div>
        ) : paginatedEvents.length === 0 ? (
          <div className="py-8 text-center space-y-2">
            <p className="text-sm font-semibold text-[var(--ink)]">
              No events match your current search or filter.
            </p>
            <button
              type="button"
              onClick={() => {
                setThreadSearch('');
                setFilter('all');
              }}
              className="text-xs font-semibold text-[var(--accent-text)] underline"
            >
              Show all events
            </button>
          </div>
        ) : (
          <div className="space-y-4 max-h-[640px] overflow-y-auto pr-1">
            {hiddenCount > 0 && (
              <div className="flex justify-center pb-2">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((prev) => prev + EVENTS_PAGE_SIZE)}
                  className="neo-btn-secondary px-4 py-1.5 text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                  Load earlier ({hiddenCount} older {hiddenCount === 1 ? 'event' : 'events'})
                </button>
              </div>
            )}

            {paginatedEvents.map((ev) => {
              const dateLabel = formatStickyDateLabel(ev.timestamp);
              const showDateDivider = dateLabel !== lastDateLabel;
              lastDateLabel = dateLabel;
              const p = ev.payload ?? {};

              const isClientBubble =
                ev.type === 'client_message' || ev.type === 'client_reply';
              const isQuestionsBubble = ev.type === 'questions_copied';
              const isNoteBubble = ev.type === 'note_added';

              return (
                <Fragment key={ev.id}>
                  {showDateDivider && (
                    <div className="sticky top-0 z-10 flex justify-center py-1">
                      <span className="rounded-[4px] border border-[var(--ink)]/30 bg-[var(--bg-subtle)] px-3 py-0.5 text-[11px] font-semibold text-[var(--ink)] shadow-[2px_2px_0_rgba(26,26,26,0.12)]">
                        {dateLabel}
                      </span>
                    </div>
                  )}

                  {isClientBubble ? (
                    (() => {
                      const rawText = typeof p.text === 'string' ? p.text : '';
                      const verNum = ev.versionNumber;
                      const verObj = verNum ? versionByNumber.get(verNum) : undefined;
                      const highlightOn = Boolean(highlightedBubbleVersions[ev.id]);
                      const targetSource =
                        ev.type === 'client_reply' ? 'reply' : 'original';

                      const segments =
                        highlightOn && verObj
                          ? buildHighlightedSegments(
                              rawText,
                              verObj.analysisResult.items as ReviewItem[],
                              targetSource,
                            )
                          : null;

                      return (
                        <div className="flex justify-start">
                          <div className="max-w-[92%] sm:max-w-[82%] rounded-[8px] border border-[var(--ink)] bg-[var(--bg-paper)] p-4 shadow-[3px_3px_0_var(--ink)] space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)]">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold text-[var(--ink)]">Client</span>
                                {typeof p.source === 'string' && (
                                  <span className="rounded-[4px] border border-[var(--ink)]/25 bg-[var(--bg-card)] px-1.5 py-0.5 font-medium">
                                    {p.source}
                                  </span>
                                )}
                                <span>{formatEventTime(ev.timestamp)}</span>
                              </div>

                              <div className="flex items-center gap-2">
                                {verNum && (
                                  <button
                                    type="button"
                                    onClick={() => toggleBubbleHighlight(ev.id)}
                                    title="Click to highlight verified quotes inside this message"
                                    className={`rounded-[4px] border px-2 py-0.5 text-[11px] font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                                      highlightOn
                                        ? 'border-[var(--status-clear)] bg-[var(--status-clear)] text-white'
                                        : 'border-[var(--ink)] bg-[var(--bg-card)] text-[var(--ink)] hover:bg-[var(--bg-subtle)]'
                                    }`}
                                  >
                                    v{verNum} {highlightOn ? '· Quotes shown' : '· Highlight quotes'}
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="text-sm leading-relaxed text-[var(--ink)] whitespace-pre-wrap break-words">
                              {segments
                                ? segments.map((seg, i) => {
                                    if (seg.spans.length === 0) {
                                      return (
                                        <Fragment key={i}>
                                          {renderHighlightedText(seg.text, threadSearch)}
                                        </Fragment>
                                      );
                                    }
                                    const isClear = seg.spans[0].status === 'clear';
                                    return (
                                      <mark
                                        key={i}
                                        title={`${isClear ? 'Clear' : 'Unclear'}: ${seg.spans[0].point}`}
                                        className={`rounded-[2px] px-0.5 text-[var(--ink)] ${
                                          isClear
                                            ? 'bg-[var(--marker-clear)] border-b-2 border-[var(--status-clear)]'
                                            : 'bg-[var(--marker-unclear)] border-b-2 border-[var(--status-unclear)]'
                                        }`}
                                      >
                                        {renderHighlightedText(seg.text, threadSearch)}
                                      </mark>
                                    );
                                  })
                                : renderHighlightedText(rawText, threadSearch)}
                            </div>

                            {verNum && (
                              <div className="flex justify-end pt-1">
                                <button
                                  type="button"
                                  onClick={() => onOpenVersionReadOnly(verNum)}
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent-text)] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded"
                                >
                                  <span>Open version v{verNum}</span>
                                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })()
                  ) : isQuestionsBubble ? (
                    (() => {
                      const copiedText = typeof p.copiedText === 'string' ? p.copiedText : '';
                      const channel = typeof p.channel === 'string' ? p.channel : 'WhatsApp';
                      const alreadyMarkedSent = markedSentSourceIds.has(ev.id);

                      return (
                        <div className="flex justify-end">
                          <div className="max-w-[92%] sm:max-w-[82%] rounded-[8px] border border-[var(--ink)] bg-[var(--bg-card)] p-4 shadow-[3px_3px_0_var(--ink)] space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)]">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-[var(--ink)]">
                                  You · Questions copied for {channel}
                                </span>
                                <span>{formatEventTime(ev.timestamp)}</span>
                              </div>
                              {ev.versionNumber && (
                                <span className="rounded-[4px] border border-[var(--ink)]/25 bg-[var(--bg-paper)] px-1.5 py-0.5 font-semibold text-[var(--ink)]">
                                  v{ev.versionNumber}
                                </span>
                              )}
                            </div>

                            <div className="text-sm leading-relaxed text-[var(--ink)] whitespace-pre-wrap break-words rounded-[4px] bg-[var(--bg-paper)] border border-[var(--ink)]/20 p-3">
                              {renderHighlightedText(copiedText, threadSearch)}
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              {alreadyMarkedSent ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--status-clear)]">
                                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Marked as sent</span>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => void onMarkQuestionsSent(ev)}
                                  className="neo-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                                >
                                  <Check className="w-3 h-3 text-[var(--status-clear)]" aria-hidden="true" />
                                  <span>Mark as sent</span>
                                </button>
                              )}

                              {ev.versionNumber && (
                                <button
                                  type="button"
                                  onClick={() => onOpenVersionReadOnly(ev.versionNumber!)}
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent-text)] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded"
                                >
                                  <span>Open version v{ev.versionNumber}</span>
                                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })()
                  ) : isNoteBubble ? (
                    <div className="flex justify-end">
                      <div className="max-w-[90%] sm:max-w-[78%] rounded-[8px] border border-[var(--ink)] bg-[var(--bg-subtle)] p-3.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-3 text-[11px] text-[var(--ink-muted)]">
                          <span className="inline-flex items-center gap-1 font-bold text-[var(--ink)]">
                            <StickyNote className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                            <span>Private note (never sent or analysed)</span>
                          </span>
                          <span>{formatEventTime(ev.timestamp)}</span>
                        </div>
                        <p className="text-sm text-[var(--ink)] whitespace-pre-wrap break-words leading-relaxed">
                          {renderHighlightedText(
                            typeof p.text === 'string' ? p.text : ev.title,
                            threadSearch,
                          )}
                        </p>
                      </div>
                    </div>
                  ) : (
                    /* System Chip with Click-to-Expand Full Details + Open Version Link */
                    (() => {
                      const isExpanded = Boolean(expandedChips[ev.id]);
                      const isScopeChange = ev.type === 'scope_change_detected';
                      const isFailure = ev.type === 'scan_failed';

                      return (
                        <div className="flex justify-center">
                          <div
                            className={`w-full max-w-[96%] rounded-[6px] border px-3.5 py-2 text-xs ${
                              isScopeChange || isFailure
                                ? 'border-dashed border-[var(--accent)] bg-[var(--bg-card)]'
                                : 'border-[var(--ink)]/25 bg-[var(--bg-paper)]'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => toggleChip(ev.id)}
                                aria-expanded={isExpanded}
                                className="flex items-center gap-1.5 text-left font-medium text-[var(--ink)] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
                                )}
                                <span>{renderHighlightedText(ev.title, threadSearch)}</span>
                              </button>

                              <div className="flex items-center gap-2.5 text-[11px] text-[var(--ink-muted)] shrink-0">
                                <span>{formatEventTime(ev.timestamp)}</span>
                                {ev.versionNumber && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenVersionReadOnly(ev.versionNumber!)}
                                    className="inline-flex items-center gap-1 font-semibold text-[var(--accent-text)] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded"
                                  >
                                    <span>Open version</span>
                                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                  </button>
                                )}
                              </div>
                            </div>

                            {isExpanded && (
                              <div className="mt-2.5 pt-2.5 border-t border-[var(--ink)]/15 space-y-2 text-xs text-[var(--ink)]">
                                {ev.type === 'field_edited' && (
                                  <div className="space-y-1">
                                    <div>
                                      <span className="font-semibold">Old:</span>{' '}
                                      <span className="line-through decoration-[#D93A22]">
                                        {String(p.oldValue ?? '')}
                                      </span>{' '}
                                      ({String(p.oldStatus ?? '')})
                                    </div>
                                    <div>
                                      <span className="font-semibold">New:</span>{' '}
                                      <span className="font-semibold text-[var(--status-clear)]">
                                        {String(p.newValue ?? '')}
                                      </span>{' '}
                                      ({String(p.newStatus ?? '')} · {String(p.source ?? 'Entered by you')})
                                    </div>
                                    <div className="text-[11px] text-[var(--ink-muted)]">
                                      Validation: {String(p.validationOutcome ?? 'valid')}
                                      {p.userChoseKeepAnyway ? ' (kept anyway)' : ''}
                                    </div>
                                  </div>
                                )}

                                {ev.type === 'field_cleared' && (
                                  <div>
                                    Removed value: <span className="font-mono">“{String(p.removedValue ?? '')}”</span>{' '}
                                    (was {String(p.oldStatus ?? '')})
                                  </div>
                                )}

                                {ev.type === 'scope_change_detected' && (
                                  <div className="space-y-1">
                                    <div>
                                      <span className="font-semibold">
                                        Before (v{String(p.fromVersion ?? '')}):
                                      </span>{' '}
                                      <span className="line-through decoration-[#D93A22]">
                                        {String(p.oldValue ?? '')}
                                      </span>
                                      {typeof p.oldQuote === 'string' && p.oldQuote && (
                                        <span className="ml-1.5 font-mono text-[11px] text-[var(--ink-muted)]">
                                          “{p.oldQuote}”
                                        </span>
                                      )}
                                    </div>
                                    <div>
                                      <span className="font-semibold">
                                        After (v{String(p.toVersion ?? '')}):
                                      </span>{' '}
                                      <span className="font-semibold text-[var(--status-clear)]">
                                        {String(p.newValue ?? '')}
                                      </span>
                                      {typeof p.newQuote === 'string' && p.newQuote && (
                                        <span className="ml-1.5 font-mono text-[11px] text-[var(--ink-muted)]">
                                          “{p.newQuote}”
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                )}

                                {ev.type === 'scan_completed' && (
                                  <div className="space-y-1.5">
                                    <div className="flex flex-wrap gap-3 text-[11px] text-[var(--ink-muted)]">
                                      <span>
                                        Mode:{' '}
                                        <strong className="text-[var(--ink)]">
                                          {p.mode === 'basic' ? 'Basic scan' : 'AI scan'}
                                        </strong>
                                      </span>
                                      <span>
                                        Model: <strong className="font-mono text-[var(--ink)]">{String(p.model ?? '')}</strong>
                                      </span>
                                      <span>
                                        Quotes verified:{' '}
                                        <strong className="text-[var(--ink)]">
                                          {String(p.verifiedQuotesCount ?? 0)} / {String(p.attemptedQuotesCount ?? 0)}
                                        </strong>
                                      </span>
                                    </div>
                                    {Array.isArray(p.findings) && p.findings.length > 0 && (
                                      <ul className="space-y-1 max-h-40 overflow-y-auto">
                                        {(p.findings as Array<{ point: string; status: string; quote?: string }>).map(
                                          (f, i) => (
                                            <li key={i} className="text-[11px]">
                                              <span className="font-semibold">[{f.status}]</span> {f.point}
                                              {f.quote ? (
                                                <span className="ml-1 font-mono text-[var(--ink-muted)]">
                                                  “{f.quote}”
                                                </span>
                                              ) : null}
                                            </li>
                                          ),
                                        )}
                                      </ul>
                                    )}
                                  </div>
                                )}

                                {ev.type === 'questions_generated' && Array.isArray(p.questions) && (
                                  <div className="space-y-1.5">
                                    {([1, 2, 3] as const).map((prio) => {
                                      const grp = (p.questions as QuestionItem[]).filter(
                                        (q) => q.priority === prio,
                                      );
                                      if (grp.length === 0) return null;
                                      const label =
                                        prio === 1
                                          ? 'Ask first'
                                          : prio === 2
                                            ? 'Ask next'
                                            : 'Nice to know';
                                      return (
                                        <div key={prio}>
                                          <div className="text-[11px] font-bold text-[var(--ink-muted)]">
                                            {label}
                                          </div>
                                          <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                                            {grp.map((q) => (
                                              <li key={q.id}>
                                                <span className="font-semibold">{q.resolvesField}:</span>{' '}
                                                {q.question}
                                              </li>
                                            ))}
                                          </ul>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}

                                {ev.type === 'scan_failed' && (
                                  <div className="text-[var(--accent-text)] font-medium">
                                    Reason: {String(p.friendlyReason ?? 'Unable to scan')}
                                  </div>
                                )}

                                {ev.type === 'version_created' && (
                                  <div>{String(p.summaryText ?? '')}</div>
                                )}

                                {ev.type === 'checklist_item_toggled' && (
                                  <div className="space-y-1">
                                    <div>
                                      <span className="font-semibold">Item:</span>{' '}
                                      <span>{String(p.itemText ?? '')}</span>
                                    </div>
                                    <div className="text-[11px] text-[var(--ink-muted)]">
                                      Status:{' '}
                                      <strong
                                        className={
                                          p.checked
                                            ? 'text-[var(--status-clear)]'
                                            : 'text-[var(--ink)]'
                                        }
                                      >
                                        {p.checked ? 'Done' : 'Unchecked'}
                                      </strong>
                                      {typeof p.group === 'string' ? ` · ${p.group}` : ''}
                                    </div>
                                  </div>
                                )}

                                {ev.type === 'file_ingested' && (
                                  <div className="space-y-1 text-[11px] text-[var(--ink-muted)]">
                                    {typeof p.sourceChip === 'string' && p.sourceChip && (
                                      <div>
                                        Source:{' '}
                                        <strong className="text-[var(--ink)]">{p.sourceChip}</strong>
                                      </div>
                                    )}
                                    {typeof p.kind === 'string' && (
                                      <div>
                                        Type: <strong className="text-[var(--ink)]">{p.kind}</strong>
                                        {typeof p.charCount === 'number'
                                          ? ` · ${p.charCount.toLocaleString()} chars extracted`
                                          : ''}
                                      </div>
                                    )}
                                    {typeof p.selectedSender === 'string' && p.selectedSender && (
                                      <div>
                                        Client sender:{' '}
                                        <strong className="text-[var(--ink)]">{p.selectedSender}</strong>
                                      </div>
                                    )}
                                    {Boolean(p.truncated) && (
                                      <div className="text-[var(--status-unclear-text)]">
                                        Truncated to fit limit (cut {String(p.cutChars ?? 0)} characters)
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })()
                  )}
                </Fragment>
              );
            })}
            <div ref={threadEndRef} />
          </div>
        )}
      </div>

      {/* Bottom Thread Composer: Add client reply OR Add note */}
      <div className="neo-card p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--ink)]/20 pb-3">
          <button
            type="button"
            onClick={() => setComposerMode('reply')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[4px] border text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
              composerMode === 'reply'
                ? 'border-[var(--ink)] bg-[var(--accent)] text-white'
                : 'border-[var(--ink)]/30 bg-[var(--bg-paper)] text-[var(--ink)] hover:border-[var(--ink)]'
            }`}
          >
            <MessageSquarePlus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Add client reply</span>
          </button>
          <button
            type="button"
            onClick={() => setComposerMode('note')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[4px] border text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
              composerMode === 'note'
                ? 'border-[var(--ink)] bg-[var(--ink)] text-white'
                : 'border-[var(--ink)]/30 bg-[var(--bg-paper)] text-[var(--ink)] hover:border-[var(--ink)]'
            }`}
          >
            <StickyNote className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Add note</span>
          </button>
          <span className="text-[11px] text-[var(--ink-muted)] ml-auto">
            {composerMode === 'reply'
              ? versions.length === 0
                ? 'Creates Version 1 from your client message'
                : `Creates Version ${versions.length + 1} starting from current brief`
              : 'Saved privately to this thread — never analysed or shared'}
          </span>
        </div>

        {composerMode === 'reply' ? (
          <div className="space-y-3">
            <label htmlFor="thread-reply-composer" className="sr-only">
              Paste client reply
            </label>
            <textarea
              id="thread-reply-composer"
              rows={3}
              value={replyDraft}
              readOnly={isSubmittingReply}
              onChange={(e) => {
                setReplyDraft(e.target.value);
                if (replyError) onClearReplyError();
              }}
              placeholder="Paste the client's reply here to create the next version..."
              className="w-full rounded-[6px] border border-[var(--ink)] bg-[var(--bg-paper)] px-3.5 py-2.5 text-sm text-[var(--ink)] placeholder:text-[var(--ink-disabled)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] resize-y"
            />

            {(replyError || isReplyOverLimit || (replyDraft.length > 0 && !replyDraft.trim())) && (
              <div
                role="alert"
                className="rounded-[6px] border border-dashed border-[var(--accent)] bg-[var(--bg-paper)] px-3.5 py-2.5 text-xs text-[var(--ink)] space-y-2"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="font-semibold text-[var(--accent-text)]">
                    {replyError ||
                      (isReplyOverLimit && replyCutPreview
                        ? `Your reply is ${replyDraft.length.toLocaleString()} characters, over the ${MAX_REQUEST_CHARS.toLocaleString()} limit. Cutting at a paragraph boundary will cut ${replyCutPreview.cutChars.toLocaleString()} characters and keep ${replyCutPreview.keptLength.toLocaleString()}.`
                        : 'Only blank spaces detected — paste written words to create the next version.')}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {isReplyOverLimit && replyCutPreview && (
                    <button
                      type="button"
                      onClick={() => setReplyDraft(replyCutPreview.text)}
                      disabled={isSubmittingReply}
                      className="neo-btn-secondary px-3 py-1 text-xs font-semibold"
                    >
                      Cut at paragraph boundary (-{replyCutPreview.cutChars.toLocaleString()} chars)
                    </button>
                  )}
                  {replyError && (
                    <button
                      type="button"
                      onClick={() => void handleReplySubmit()}
                      disabled={isSubmittingReply || !replyDraft.trim() || isReplyOverLimit}
                      className="neo-btn-secondary px-3 py-1 text-xs font-semibold"
                    >
                      Retry
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onRunOfflineDemo}
                    className="neo-btn-primary inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold"
                  >
                    <Play className="w-3 h-3" aria-hidden="true" />
                    <span>Run the offline bakery demo</span>
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-[var(--ink-muted)] tabular-nums">
                {replyDraft.length.toLocaleString()} / {MAX_REQUEST_CHARS.toLocaleString()}
              </span>
              <button
                type="button"
                onClick={() => void handleReplySubmit()}
                disabled={isSubmittingReply || !replyDraft.trim() || isReplyOverLimit}
                className="neo-btn-primary inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {isSubmittingReply ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>{waitingStatusMessage}</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {versions.length === 0
                        ? 'Scan & create v1'
                        : `Scan reply & create v${versions.length + 1}`}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            <label htmlFor="thread-note-composer" className="sr-only">
              Private note
            </label>
            <textarea
              id="thread-note-composer"
              rows={2}
              value={noteDraft}
              onChange={(e) => {
                setNoteDraft(e.target.value);
                if (noteError) setNoteError(null);
              }}
              placeholder="Write a private call note or reminder (never sent to the client or AI)..."
              className="w-full rounded-[6px] border border-[var(--ink)] bg-[var(--bg-paper)] px-3.5 py-2.5 text-sm text-[var(--ink)] placeholder:text-[var(--ink-disabled)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] resize-y"
            />
            {noteError && (
              <p className="text-xs font-semibold text-[var(--accent-text)]">{noteError}</p>
            )}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void handleNoteSubmit()}
                disabled={!noteDraft.trim()}
                className="neo-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <StickyNote className="w-4 h-4" aria-hidden="true" />
                <span>Save note</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
