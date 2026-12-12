import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Edit3,
  HelpCircle,
  PencilLine,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AnalysisResult,
  BriefFieldState,
  BriefState,
  ProjectType,
  ReviewItem,
  TextSegment,
  UniversalFieldKey,
} from '../types/brief.ts';
import {
  getBriefFieldCounts,
  UNIVERSAL_KEY_TO_BRIEF_FIELD,
} from '../utils/briefState.ts';
import {
  BRIEF_FIELD_PLACEHOLDERS,
  validateBriefFieldValue,
} from '../utils/briefFieldValidation.ts';
import { buildHighlightedSegments } from '../utils/quoteVerifier.ts';
import { AnimatedCounter } from './AnimatedCounter.tsx';

interface ReviewStepProps {
  requestText: string;
  replyText: string;
  result: AnalysisResult;
  briefState: BriefState;
  activeItemId: string | null;
  onSelectItem: (id: string | null) => void;
  missingAnswers: Record<string, string>;
  onChangeMissingAnswer: (
    itemId: string,
    universalKey: UniversalFieldKey | null | undefined,
    value: string,
    options?: { forceKeepAnyway?: boolean },
  ) => void;
  onEditMessage: () => void;
  onContinueToBrief: () => void;
  isDemoActive: boolean;
  showHighlightsInDemo: boolean;
  showListsInDemo: boolean;
  readOnly?: boolean;
  sourceLabel?: string;
}

const PROJECT_TYPE_LABELS: Record<ProjectType, string> = {
  web: 'Website / Digital',
  design: 'Design / Branding',
  event: 'Event Planning',
  video: 'Video Production',
  translation: 'Translation',
  other: 'General Project',
};

function HighlightedMessagePane({
  segments,
  activeItemId,
  glowItemId,
  onSelectQuote,
  quoteElementRefs,
  emptyFallback,
}: {
  segments: TextSegment[];
  activeItemId: string | null;
  glowItemId: string | null;
  onSelectQuote: (id: string) => void;
  quoteElementRefs: React.MutableRefObject<Record<string, HTMLElement | null>>;
  emptyFallback: string;
}) {
  const prefersReducedMotion = useReducedMotion();

  if (segments.length === 0) {
    return (
      <p className="text-[15px] leading-[1.9] text-[var(--ink)] whitespace-pre-wrap">
        {emptyFallback}
      </p>
    );
  }

  let markOrder = 0;

  return (
    <div className="text-[15px] leading-[2] text-[var(--ink)] whitespace-pre-wrap break-words">
      {segments.map((seg, idx) => {
        if (seg.spans.length === 0) {
          return <span key={idx}>{seg.text}</span>;
        }

        const currentOrder = markOrder;
        markOrder += 1;
        const activeSpan = seg.spans.find((s) => s.itemId === activeItemId);
        const primarySpan = activeSpan ?? seg.spans[0];
        const isHighlightedActive = Boolean(activeSpan);
        const isPulsing = seg.spans.some((s) => s.itemId === glowItemId);
        const isClear = primarySpan.status === 'clear';

        const markerBg = isClear
          ? isHighlightedActive
            ? 'rgba(30, 122, 70, 0.30)'
            : 'rgba(30, 122, 70, 0.18)'
          : isHighlightedActive
            ? 'rgba(201, 138, 11, 0.34)'
            : 'rgba(201, 138, 11, 0.22)';

        const underlineBorder = isClear
          ? '2px solid var(--status-clear)'
          : '2px solid var(--status-unclear)';

        return (
          <mark
            key={idx}
            ref={(el) => {
              for (const sp of seg.spans) {
                if (el && !quoteElementRefs.current[sp.itemId]) {
                  quoteElementRefs.current[sp.itemId] = el;
                }
              }
            }}
            tabIndex={0}
            role="button"
            aria-label={`${isClear ? 'Clear' : 'Unclear'}: ${primarySpan.point}`}
            title={`${isClear ? 'Clear' : 'Unclear'} · ${primarySpan.point}`}
            onClick={() => onSelectQuote(primarySpan.itemId)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectQuote(primarySpan.itemId);
              }
            }}
            className={`relative inline bg-transparent px-0.5 cursor-pointer text-[var(--ink)] rounded-[2px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
              isPulsing ? 'quote-glow-pulse' : ''
            }`}
          >
            <motion.span
              key={isPulsing ? `sweep-${idx}-pulse` : `sweep-${idx}`}
              aria-hidden="true"
              initial={prefersReducedMotion ? { scaleX: 1 } : { scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={
                prefersReducedMotion
                  ? { duration: 0 }
                  : {
                      duration: 0.42,
                      delay: isPulsing ? 0 : Math.min(currentOrder * 0.08, 0.72),
                      ease: [0.16, 1, 0.3, 1],
                    }
              }
              style={{
                originX: 0,
                backgroundColor: markerBg,
                borderBottom: underlineBorder,
              }}
              className="absolute inset-x-0 bottom-0 top-0.5 rounded-[2px] pointer-events-none"
            />
            <span className="relative z-[1]">{seg.text}</span>
          </mark>
        );
      })}
    </div>
  );
}

const FINDING_LIST_VARIANTS = {
  hidden: {},
  visible: {
    transition: {
      staggerChildren: 0.08,
    },
  },
};

const FINDING_ITEM_VARIANTS = {
  hidden: { opacity: 0, y: 12 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.32,
      ease: [0.16, 1, 0.3, 1] as const,
    },
  },
};

function MissingBlankSlot({
  item,
  value,
  fieldState,
  onChange,
  readOnly = false,
}: {
  item: ReviewItem;
  value: string;
  fieldState?: BriefFieldState;
  onChange: (val: string, options?: { forceKeepAnyway?: boolean }) => void;
  readOnly?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [gibberishMessage, setGibberishMessage] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const briefFieldKey = item.universalKey
    ? UNIVERSAL_KEY_TO_BRIEF_FIELD[item.universalKey]
    : undefined;
  const placeholderText = briefFieldKey
    ? BRIEF_FIELD_PLACEHOLDERS[briefFieldKey]
    : `Type ${item.point.toLowerCase()}...`;

  const isNeedsCheck =
    fieldState?.status === 'unclear' &&
    fieldState?.source === 'user-entered' &&
    Boolean(fieldState?.needsCheck);
  const isClearUser =
    fieldState?.status === 'clear' && fieldState?.source === 'user-entered';

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  const startEditing = () => {
    setDraft(value);
    setGibberishMessage(null);
    setEditing(true);
  };

  const handleConfirm = () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      setGibberishMessage(null);
      setEditing(false);
      onChange('');
      return;
    }

    if (briefFieldKey) {
      const validation = validateBriefFieldValue(briefFieldKey, trimmed);
      if (validation.outcome === 'gibberish') {
        setGibberishMessage(
          validation.inlineMessage ??
            `That doesn't look like a clear answer. Try something like: ${validation.example}.`,
        );
        return;
      }
    }

    setGibberishMessage(null);
    setEditing(false);
    onChange(trimmed);
  };

  const handleCancel = () => {
    setGibberishMessage(null);
    setEditing(false);
  };

  const handleKeepAnyway = () => {
    const trimmed = draft.trim();
    setGibberishMessage(null);
    setEditing(false);
    if (trimmed) {
      onChange(trimmed, { forceKeepAnyway: true });
    }
  };

  return (
    <div className="rounded-[6px] border border-dashed border-[var(--status-missing)] bg-[var(--bg-card)] p-4 space-y-2.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="text-[15px] font-semibold text-[var(--ink)] leading-snug">
          {item.point}
        </p>
        <div className="flex items-center gap-2 shrink-0">
          {item.unverifiedNotice && (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--status-missing-text)]">
              <ShieldAlert className="w-3.5 h-3.5 text-[var(--status-missing)]" aria-hidden="true" />
              <span>{item.unverifiedNotice}</span>
            </span>
          )}
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--status-missing-text)]">
            <AlertCircle className="w-3.5 h-3.5 text-[var(--status-missing)]" aria-hidden="true" />
            <span>Missing</span>
          </span>
        </div>
      </div>

      <p className="text-xs text-[var(--ink-muted)] leading-relaxed">{item.why}</p>

      {/* Dashed vermilion fill-in blank */}
      <div className="space-y-2">
        {editing ? (
          <>
            <input
              ref={inputRef}
              type="text"
              value={draft}
              aria-label={`Fill in missing detail for ${item.point}`}
              placeholder={placeholderText}
              onChange={(e) => {
                setDraft(e.target.value);
                if (gibberishMessage) setGibberishMessage(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleConfirm();
                } else if (e.key === 'Escape') {
                  handleCancel();
                }
              }}
              className="w-full rounded-[4px] border border-[var(--ink)] bg-[var(--bg-paper)] px-3 py-2 text-sm text-[var(--ink)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleConfirm}
                className="neo-btn-primary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-[4px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <Check className="w-3 h-3" aria-hidden="true" />
                <span>Confirm</span>
              </button>
              <button
                type="button"
                onClick={handleCancel}
                className="neo-btn-secondary inline-flex items-center px-2.5 py-1 text-xs font-semibold rounded-[4px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <span>Cancel</span>
              </button>
            </div>
            {gibberishMessage && (
              <div
                role="alert"
                className="rounded-[4px] border border-[var(--status-unclear)] bg-[var(--bg-paper)] px-3 py-2 text-xs text-[var(--ink)] space-y-2"
              >
                <p className="font-medium text-[var(--status-unclear-text)]">
                  {gibberishMessage}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setGibberishMessage(null);
                      inputRef.current?.focus();
                    }}
                    className="neo-btn-secondary inline-flex items-center px-2.5 py-1 text-xs font-semibold rounded-[4px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={handleKeepAnyway}
                    className="inline-flex items-center px-2.5 py-1 text-xs font-semibold rounded-[4px] border border-[var(--status-unclear)] bg-[var(--bg-card)] text-[var(--status-unclear-text)] hover:bg-[var(--bg-subtle)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    Keep anyway
                  </button>
                </div>
              </div>
            )}
          </>
        ) : (
          <button
            type="button"
            disabled={readOnly}
            onClick={() => {
              if (!readOnly) startEditing();
            }}
            className={`w-full text-left rounded-[4px] border border-dashed px-3 py-2 min-h-[38px] text-xs sm:text-sm flex items-center justify-between gap-2 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${readOnly ? 'cursor-default' : ''} ${
              isNeedsCheck
                ? 'border-[var(--status-unclear)] bg-[var(--bg-paper)] text-[var(--ink)]'
                : isClearUser || value.trim()
                  ? 'border-[var(--status-clear)] bg-[var(--bg-paper)] text-[var(--status-clear)] font-semibold'
                  : 'border-[var(--status-missing)] bg-[var(--bg-paper)] text-[var(--status-missing-text)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            <span className="truncate">
              {value.trim() ? value : 'Click to fill in this blank...'}
            </span>
            <span className="inline-flex items-center gap-1.5 shrink-0">
              {isNeedsCheck ? (
                <>
                  <span className="text-[11px] font-semibold text-[var(--status-unclear-text)]">
                    Needs a check
                  </span>
                  <span className="text-[11px] font-medium text-[var(--ink-muted)]">
                    {fieldState?.userUnchecked ? 'Entered by you (unchecked)' : 'Entered by you'}
                  </span>
                </>
              ) : (
                value.trim() && (
                  <span className="text-[11px] font-medium text-[var(--ink-muted)]">
                    Entered by you
                  </span>
                )
              )}
              {!readOnly && <PencilLine className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

export function ReviewStep({
  requestText,
  replyText,
  result,
  briefState,
  activeItemId,
  onSelectItem,
  missingAnswers,
  onChangeMissingAnswer,
  onEditMessage,
  onContinueToBrief,
  isDemoActive,
  showHighlightsInDemo,
  showListsInDemo,
  readOnly = false,
  sourceLabel,
}: ReviewStepProps) {
  const prefersReducedMotion = useReducedMotion();
  const [glowItemId, setGlowItemId] = useState<string | null>(null);
  const glowTimeoutRef = useRef<number | null>(null);

  const quoteRefs = useRef<Record<string, HTMLElement | null>>({});
  const resultCardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  quoteRefs.current = {};

  useEffect(() => {
    return () => {
      if (glowTimeoutRef.current) {
        window.clearTimeout(glowTimeoutRef.current);
      }
    };
  }, []);

  const items: ReviewItem[] = result.items;
  const clearItems = items.filter((i) => i.status === 'clear');
  const unclearItems = items.filter((i) => i.status === 'unclear');
  const missingItems = items.filter((i) => i.status === 'missing');

  const showHighlights = !isDemoActive || showHighlightsInDemo;
  const showLists = !isDemoActive || showListsInDemo;

  const originalSegments = useMemo(
    () =>
      showHighlights
        ? buildHighlightedSegments(requestText, items, 'original')
        : [],
    [showHighlights, requestText, items],
  );

  const replySegments = useMemo(
    () =>
      showHighlights && replyText.trim() && result.version >= 2
        ? buildHighlightedSegments(replyText, items, 'reply')
        : [],
    [showHighlights, result.version, replyText, items],
  );

  const triggerSweepForItem = useCallback(
    (itemId: string) => {
      onSelectItem(itemId);
      setGlowItemId(itemId);
      if (glowTimeoutRef.current) {
        window.clearTimeout(glowTimeoutRef.current);
      }
      glowTimeoutRef.current = window.setTimeout(() => {
        setGlowItemId(null);
      }, 1500);

      const targetEl = quoteRefs.current[itemId];
      if (targetEl) {
        targetEl.scrollIntoView({
          behavior: prefersReducedMotion ? 'auto' : 'smooth',
          block: 'center',
        });
      }
    },
    [onSelectItem, prefersReducedMotion],
  );

  const handleQuoteClicked = useCallback(
    (itemId: string) => {
      onSelectItem(itemId);
      const cardEl = resultCardRefs.current[itemId];
      if (cardEl) {
        cardEl.scrollIntoView({
          behavior: prefersReducedMotion ? 'auto' : 'smooth',
          block: 'nearest',
        });
      }
    },
    [onSelectItem, prefersReducedMotion],
  );

  const { verifiedCount, attemptedCount, downgradedCount } = result.verification ?? {
    verifiedCount: 0,
    attemptedCount: 0,
    downgradedCount: 0,
  };
  const { confirmedCount, clientVerifiedCount, userEnteredCount } =
    getBriefFieldCounts(briefState);

  return (
    <section aria-labelledby="review-step-heading" className="space-y-6">
      {/* Top Health Summary Card */}
      <div className="neo-card p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-5">
          <div>
            <div className="font-serif text-3xl text-[var(--ink)] tabular-nums leading-none">
              <AnimatedCounter value={confirmedCount} /> / 8
            </div>
            <div className="text-xs font-medium text-[var(--ink-muted)] mt-1 tabular-nums">
              fields confirmed · {clientVerifiedCount} in client&apos;s words · {userEnteredCount} entered by you
            </div>
          </div>

          <div className="hidden sm:block h-10 w-[1px] bg-[var(--ink)]/25" aria-hidden="true" />

          <div className="min-w-0">
            <h2
              id="review-step-heading"
              className="font-serif font-normal text-[34px] sm:text-[clamp(34px,5vw,60px)] leading-[1.1] tracking-[-0.01em] text-[#1A1A1A]"
            >
              Message markup
            </h2>
            <p className="text-xs sm:text-sm text-[var(--ink-muted)] tabular-nums">
              Version {result.version} · {PROJECT_TYPE_LABELS[result.projectType] ?? PROJECT_TYPE_LABELS.other} ·{' '}
              <span className="text-[var(--status-clear)] font-semibold">
                <AnimatedCounter value={clearItems.length} /> clear
              </span>
              {' · '}
              <span className="text-[var(--status-unclear-text)] font-semibold">
                <AnimatedCounter value={unclearItems.length} /> unclear
              </span>
              {' · '}
              <span className="text-[var(--status-missing-text)] font-semibold">
                <AnimatedCounter value={missingItems.length} /> missing
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {sourceLabel && (
            <div className="inline-flex items-center gap-1.5 rounded-[4px] border border-[var(--ink)]/25 bg-[var(--bg-paper)] px-2.5 py-1.5 text-xs font-semibold text-[var(--ink)]">
              <span>{sourceLabel}</span>
            </div>
          )}

          {result.mode === 'basic' && (
            <div className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--status-unclear)] bg-[var(--bg-paper)] px-3 py-2 text-xs font-semibold text-[var(--status-unclear-text)]">
              <AlertTriangle className="w-3.5 h-3.5 text-[var(--status-unclear)] shrink-0" aria-hidden="true" />
              <span>Basic scan, AI quota used up</span>
            </div>
          )}

          <div className="inline-flex items-center gap-2 rounded-[6px] border border-[var(--status-clear)] bg-[var(--bg-paper)] px-4 py-2 text-xs sm:text-sm font-medium text-[var(--ink)] tabular-nums">
            <ShieldCheck className="w-4 h-4 text-[var(--status-clear)] shrink-0" aria-hidden="true" />
            <span>
              <strong>{verifiedCount}</strong> of <strong>{attemptedCount}</strong> quotes verified in the original
            </span>
            {downgradedCount > 0 && (
              <span className="text-[var(--status-unclear-text)] font-semibold">
                ({downgradedCount} unverified)
              </span>
            )}
          </div>
        </div>
      </div>

      {result.languageNote && (
        <div className="rounded-[6px] border border-[var(--ink)] bg-[var(--bg-subtle)] px-4 py-3 text-sm text-[var(--ink)]">
          {result.languageNote}
        </div>
      )}

      {/* Two-Panel Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Panel: Original Client Message on Paper */}
        <div className="lg:col-span-5 neo-card p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-[var(--ink)]/20">
            <div>
              <h3 className="font-serif text-2xl text-[var(--ink)]">
                Original message
              </h3>
              <p className="text-xs text-[var(--ink-muted)]">
                Tap any finding on the right to highlight its quote here.
              </p>
            </div>

            {!isDemoActive && !readOnly && (
              <button
                type="button"
                onClick={onEditMessage}
                className="neo-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-semibold whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <Edit3 className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
                <span>Edit</span>
              </button>
            )}
          </div>

          <div className="rounded-[6px] bg-[var(--bg-paper)] border border-[var(--ink)]/25 p-4 sm:p-5">
            <HighlightedMessagePane
              segments={originalSegments}
              activeItemId={activeItemId}
              glowItemId={glowItemId}
              onSelectQuote={handleQuoteClicked}
              quoteElementRefs={quoteRefs}
              emptyFallback={requestText}
            />
          </div>

          {result.version >= 2 && replyText.trim() && (
            <div className="rounded-[6px] bg-[var(--bg-paper)] border border-[var(--ink)]/25 p-4 space-y-2">
              <div className="text-xs font-semibold text-[var(--status-clear)] flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Client reply (Version {result.version} evidence)</span>
              </div>
              <HighlightedMessagePane
                segments={replySegments}
                activeItemId={activeItemId}
                glowItemId={glowItemId}
                onSelectQuote={handleQuoteClicked}
                quoteElementRefs={quoteRefs}
                emptyFallback={replyText}
              />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-5 text-xs text-[var(--ink-muted)] pt-1">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-[var(--status-clear)]" aria-hidden="true" />
              <span>Clear quote</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <HelpCircle className="w-3.5 h-3.5 text-[var(--status-unclear)]" aria-hidden="true" />
              <span>Unclear quote</span>
            </span>
          </div>
        </div>

        {/* Right Panel: Findings Grouped Clear / Unclear / Missing */}
        <div className="lg:col-span-7 space-y-5">
          {!showLists ? (
            <div className="neo-card p-8 text-center text-sm text-[var(--ink-muted)]">
              Scanning quotes before grouping Clear, Unclear, and Missing findings...
            </div>
          ) : (
            <>
              {/* Group 1: Clear */}
              <div className="neo-card p-5 space-y-3.5">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--ink)]/20">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-5 h-5 text-[var(--status-clear)]" aria-hidden="true" />
                    <h3 className="font-serif text-2xl text-[var(--ink)]">Clear</h3>
                    <span className="text-xs text-[var(--ink-muted)]">· Verified from client text</span>
                  </div>
                  <span className="text-sm font-bold text-[var(--status-clear)] tabular-nums">
                    <AnimatedCounter value={clearItems.length} />
                  </span>
                </div>

                {clearItems.length === 0 ? (
                  <p className="text-sm text-[var(--ink-muted)]">No clear points were verified yet.</p>
                ) : (
                  <motion.ul
                    variants={FINDING_LIST_VARIANTS}
                    initial={prefersReducedMotion ? false : 'hidden'}
                    animate="visible"
                    className="space-y-2.5"
                  >
                    {clearItems.map((item) => {
                      const isActive = activeItemId === item.id;
                      return (
                        <motion.li
                          key={item.id}
                          variants={prefersReducedMotion ? undefined : FINDING_ITEM_VARIANTS}
                        >
                          <div
                            ref={(el) => {
                              resultCardRefs.current[item.id] = el;
                            }}
                            role="button"
                            tabIndex={0}
                            onClick={() => triggerSweepForItem(item.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                triggerSweepForItem(item.id);
                              }
                            }}
                            className={`rounded-[6px] border p-4 cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                              isActive
                                ? 'border-[var(--status-clear)] bg-[var(--status-clear-bg)]'
                                : 'border-[var(--ink)]/25 bg-[var(--bg-paper)] hover:border-[var(--status-clear)]'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-[15px] font-semibold text-[var(--ink)] leading-snug">
                                {item.point}
                              </p>
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--status-clear)] shrink-0">
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Clear</span>
                              </span>
                            </div>

                            {item.quote && (
                              <div className="mt-2 inline-flex items-start gap-1.5 font-mono text-xs text-[var(--ink)] bg-[var(--bg-card)] border border-[var(--ink)]/20 rounded-[4px] px-2.5 py-1">
                                <Check
                                  className="w-3.5 h-3.5 text-[var(--status-clear)] mt-0.5 shrink-0"
                                  aria-label="Verified quote"
                                />
                                <span>“{item.quote}”</span>
                              </div>
                            )}
                            {item.secondaryQuote && (
                              <div className="mt-1.5 inline-flex items-start gap-1.5 font-mono text-xs text-[var(--ink)] bg-[var(--bg-card)] border border-[var(--ink)]/20 rounded-[4px] px-2.5 py-1 ml-0 sm:ml-2">
                                <Check
                                  className="w-3.5 h-3.5 text-[var(--status-clear)] mt-0.5 shrink-0"
                                  aria-label="Verified quote"
                                />
                                <span>“{item.secondaryQuote}”</span>
                              </div>
                            )}
                          </div>
                        </motion.li>
                      );
                    })}
                  </motion.ul>
                )}
              </div>

              {/* Group 2: Unclear */}
              <div className="neo-card p-5 space-y-3.5">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--ink)]/20">
                  <div className="flex items-center gap-2">
                    <HelpCircle className="w-5 h-5 text-[var(--status-unclear)]" aria-hidden="true" />
                    <h3 className="font-serif text-2xl text-[var(--ink)]">Unclear</h3>
                    <span className="text-xs text-[var(--ink-muted)]">· Needs specifics</span>
                  </div>
                  <span className="text-sm font-bold text-[var(--status-unclear-text)] tabular-nums">
                    <AnimatedCounter value={unclearItems.length} />
                  </span>
                </div>

                {unclearItems.length === 0 ? (
                  <p className="text-sm text-[var(--status-clear)] font-medium">
                    No vague or conflicting points found.
                  </p>
                ) : (
                  <motion.ul
                    variants={FINDING_LIST_VARIANTS}
                    initial={prefersReducedMotion ? false : 'hidden'}
                    animate="visible"
                    className="space-y-2.5"
                  >
                    {unclearItems.map((item) => {
                      const isActive = activeItemId === item.id;
                      return (
                        <motion.li
                          key={item.id}
                          variants={prefersReducedMotion ? undefined : FINDING_ITEM_VARIANTS}
                        >
                          <div
                            ref={(el) => {
                              resultCardRefs.current[item.id] = el;
                            }}
                            role="button"
                            tabIndex={0}
                            onClick={() => triggerSweepForItem(item.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                triggerSweepForItem(item.id);
                              }
                            }}
                            className={`rounded-[6px] border p-4 cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                              isActive
                                ? 'border-[var(--status-unclear)] bg-[var(--status-unclear-bg)]'
                                : 'border-[var(--ink)]/25 bg-[var(--bg-paper)] hover:border-[var(--status-unclear)]'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-[15px] font-semibold text-[var(--ink)] leading-snug">
                                {item.point}
                              </p>
                              <div className="flex items-center gap-2 shrink-0">
                                {item.isContradiction && (
                                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--status-missing-text)]">
                                    <AlertTriangle className="w-3.5 h-3.5 text-[var(--status-missing)]" aria-hidden="true" />
                                    <span>Contradiction</span>
                                  </span>
                                )}
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--status-unclear-text)]">
                                  <HelpCircle className="w-3.5 h-3.5 text-[var(--status-unclear)]" aria-hidden="true" />
                                  <span>Unclear</span>
                                </span>
                              </div>
                            </div>

                            {item.quote && (
                              <div className="mt-2 inline-flex items-start gap-1.5 font-mono text-xs text-[var(--ink)] bg-[var(--bg-card)] border border-[var(--ink)]/20 rounded-[4px] px-2.5 py-1">
                                <Check
                                  className="w-3.5 h-3.5 text-[var(--status-clear)] mt-0.5 shrink-0"
                                  aria-label="Verified quote"
                                />
                                <span>“{item.quote}”</span>
                              </div>
                            )}
                            {item.secondaryQuote && (
                              <div className="mt-1.5 inline-flex items-start gap-1.5 font-mono text-xs text-[var(--ink)] bg-[var(--bg-card)] border border-[var(--ink)]/20 rounded-[4px] px-2.5 py-1 ml-0 sm:ml-2">
                                <Check
                                  className="w-3.5 h-3.5 text-[var(--status-clear)] mt-0.5 shrink-0"
                                  aria-label="Verified quote"
                                />
                                <span>“{item.secondaryQuote}”</span>
                              </div>
                            )}

                            <p className="mt-2 text-xs text-[var(--ink-muted)] leading-relaxed">
                              {item.why}
                            </p>
                          </div>
                        </motion.li>
                      );
                    })}
                  </motion.ul>
                )}
              </div>

              {/* Group 3: Missing (Dashed Vermilion Fill-in Blanks) */}
              <div className="neo-card p-5 space-y-3.5">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--ink)]/20">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-5 h-5 text-[var(--status-missing)]" aria-hidden="true" />
                    <h3 className="font-serif text-2xl text-[var(--ink)]">Missing</h3>
                    <span className="text-xs text-[var(--ink-muted)]">· Click any blank to fill in</span>
                  </div>
                  <span className="text-sm font-bold text-[var(--status-missing-text)] tabular-nums">
                    <AnimatedCounter value={missingItems.length} />
                  </span>
                </div>

                {missingItems.length === 0 ? (
                  <p className="text-sm text-[var(--status-clear)] font-medium">
                    No missing items remain.
                  </p>
                ) : (
                  <motion.ul
                    variants={FINDING_LIST_VARIANTS}
                    initial={prefersReducedMotion ? false : 'hidden'}
                    animate="visible"
                    className="space-y-3"
                  >
                    {missingItems.map((item) => {
                      const mappedBriefKey = item.universalKey
                        ? UNIVERSAL_KEY_TO_BRIEF_FIELD[item.universalKey]
                        : undefined;
                      const mappedFieldState = mappedBriefKey
                        ? briefState[mappedBriefKey]
                        : undefined;
                      const briefFieldValue =
                        mappedFieldState?.source === 'user-entered' &&
                        (mappedFieldState.status === 'clear' ||
                          Boolean(mappedFieldState.needsCheck))
                          ? mappedFieldState.value
                          : undefined;
                      const slotValue = briefFieldValue ?? missingAnswers[item.id] ?? '';

                      return (
                        <motion.li
                          key={item.id}
                          variants={prefersReducedMotion ? undefined : FINDING_ITEM_VARIANTS}
                        >
                          <MissingBlankSlot
                            item={item}
                            value={slotValue}
                            fieldState={mappedFieldState}
                            readOnly={readOnly}
                            onChange={(val, opts) =>
                              onChangeMissingAnswer(item.id, item.universalKey, val, opts)
                            }
                          />
                        </motion.li>
                      );
                    })}
                  </motion.ul>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* What Onpoint did NOT assume */}
      {showLists && (
        <motion.section
          aria-labelledby="not-assumed-heading"
          initial={prefersReducedMotion ? false : { opacity: 0, y: 14 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 'some' }}
          transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
          className="neo-card p-6 space-y-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--ink)]/20">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-5 h-5 text-[var(--accent)]" aria-hidden="true" />
              <h3
                id="not-assumed-heading"
                className="font-serif text-2xl sm:text-3xl text-[var(--ink)]"
              >
                What Onpoint did NOT assume
              </h3>
            </div>
            <span className="text-xs font-semibold text-[var(--accent-text)] tabular-nums">
              {missingItems.length} unassumed {missingItems.length === 1 ? 'gap' : 'gaps'}
            </span>
          </div>

          <p className="text-sm text-[var(--ink-muted)]">
            Onpoint refuses to invent missing scope, budget, or ownership details. Every item below stays visibly unconfirmed until answered.
          </p>

          {missingItems.length === 0 ? (
            <p className="text-sm font-medium text-[var(--status-clear)]">
              Nothing left unassumed — every major point has been answered.
            </p>
          ) : (
            <ul className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              {missingItems.map((item) => (
                <li
                  key={`not-assumed-${item.id}`}
                  className="rounded-[6px] border border-dashed border-[var(--status-missing)] bg-[var(--bg-paper)] px-4 py-3 text-sm"
                >
                  <div className="flex items-center gap-2 font-semibold text-[var(--ink)]">
                    <AlertCircle className="w-4 h-4 text-[var(--status-missing)] shrink-0" aria-hidden="true" />
                    <span>Did not assume: {item.point}</span>
                  </div>
                  <p className="text-xs text-[var(--ink-muted)] mt-1">{item.why}</p>
                </li>
              ))}
            </ul>
          )}
        </motion.section>
      )}

      {!isDemoActive && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onContinueToBrief}
            className="neo-btn-primary inline-flex items-center gap-2 px-5 py-3 min-h-[46px] text-sm font-semibold whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-paper)]"
          >
            <span>Open brief document</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </section>
  );
}
