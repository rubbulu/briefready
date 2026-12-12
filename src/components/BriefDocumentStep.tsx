import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  HelpCircle,
  PencilLine,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AnalysisResult,
  BriefFieldKey,
  BriefFieldState,
  BriefState,
  ChecklistGroup,
  ChecklistItem,
  ProjectType,
} from '../types/brief.ts';
import type { ScopeChangeRecord } from '../types/workspace.ts';
import { getBriefFieldCounts } from '../utils/briefState.ts';
import {
  BRIEF_FIELD_PLACEHOLDERS,
  validateBriefFieldValue,
} from '../utils/briefFieldValidation.ts';

interface BriefDocumentStepProps {
  result: AnalysisResult;
  briefState: BriefState;
  checklist: ChecklistItem[];
  onChangeBriefField: (
    key: BriefFieldKey,
    val: string,
    options?: { forceKeepAnyway?: boolean },
  ) => void;
  onToggleChecklistItem: (id: string) => void;
  onChangeChecklistText: (id: string, text: string) => void;
  onCopyBrief: () => void;
  onCopyChecklist: () => void;
  copiedBrief: boolean;
  copiedChecklist: boolean;
  onContinueToQuestions: () => void;
  isDemoActive: boolean;
  highlightSection?: boolean;
  readOnly?: boolean;
  scopeChanges?: ScopeChangeRecord[];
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

const BRIEF_FIELD_DEFS: {
  key: BriefFieldKey;
  label: string;
  multiline?: boolean;
}[] = [
  { key: 'project', label: 'Project' },
  { key: 'deliverables', label: 'Deliverables', multiline: true },
  { key: 'scope', label: 'Scope', multiline: true },
  { key: 'requirements', label: 'Requirements', multiline: true },
  { key: 'deadline', label: 'Deadline' },
  { key: 'budget', label: 'Budget' },
  { key: 'materialsSuppliedBy', label: 'Materials supplied by', multiline: true },
  { key: 'revisionsAndApproval', label: 'Revisions and approval', multiline: true },
  { key: 'definitionOfDone', label: 'Definition of done', multiline: true },
];

const CHECKLIST_GROUPS: {
  group: ChecklistGroup;
  title: string;
  subtitle: string;
  textClass: string;
  iconClass: string;
  cardClass: string;
  statusLabel: string;
  Icon: typeof CheckCircle2;
}[] = [
  {
    group: 'must_have',
    title: 'Must have',
    subtitle: 'Confirmed directly from Clear points',
    textClass: 'text-[var(--status-clear)]',
    iconClass: 'text-[var(--status-clear)]',
    cardClass: 'border border-[var(--ink)]/25 bg-[var(--bg-paper)]',
    statusLabel: 'Clear',
    Icon: CheckCircle2,
  },
  {
    group: 'needs_confirmation',
    title: 'Needs confirmation',
    subtitle: 'Mentioned vaguely — confirm before quoting',
    textClass: 'text-[var(--status-unclear-text)]',
    iconClass: 'text-[var(--status-unclear)]',
    cardClass: 'border border-[var(--status-unclear)] bg-[var(--bg-paper)]',
    statusLabel: 'Unclear',
    Icon: HelpCircle,
  },
  {
    group: 'still_to_decide',
    title: 'Still to decide',
    subtitle: 'Missing details not stated by the client',
    textClass: 'text-[var(--status-missing-text)]',
    iconClass: 'text-[var(--status-missing)]',
    cardClass: 'border border-dashed border-[var(--status-missing)] bg-[var(--bg-card)]',
    statusLabel: 'Missing',
    Icon: AlertCircle,
  },
];

function BriefReadyStamp() {
  const prefersReducedMotion = useReducedMotion();

  return (
    <motion.div
      initial={
        prefersReducedMotion
          ? { scale: 1, opacity: 0.94, rotate: -10 }
          : { scale: 2.1, opacity: 0, rotate: -22 }
      }
      animate={{ scale: 1, opacity: 0.95, rotate: -10 }}
      exit={{ scale: 0.9, opacity: 0 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { type: 'spring', stiffness: 460, damping: 20 }
      }
      aria-label="Brief Ready stamp: all key fields confirmed"
      className="select-none pointer-events-none shrink-0"
    >
      <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-full border-[3px] border-[#D93A22] p-1 flex items-center justify-center bg-[#FBF8F1]/85">
        <div className="w-full h-full rounded-full border border-[#D93A22] flex flex-col items-center justify-center text-center px-1">
          <span className="text-[9px] font-bold tracking-[0.14em] uppercase text-[#B42B16]">
            Confirmed
          </span>
          <span className="font-serif font-normal text-lg sm:text-xl leading-none text-[#D93A22] my-0.5">
            BRIEF
            <br />
            READY
          </span>
          <span className="text-[8px] font-semibold tracking-[0.1em] uppercase text-[#B42B16]">
            No gaps left
          </span>
        </div>
      </div>
    </motion.div>
  );
}

function InlineBriefField({
  fieldKey,
  label,
  fieldState,
  multiline,
  onChange,
  readOnly = false,
  fieldScopeChange,
}: {
  fieldKey: BriefFieldKey;
  label: string;
  fieldState: BriefFieldState;
  multiline?: boolean;
  onChange: (val: string, options?: { forceKeepAnyway?: boolean }) => void;
  readOnly?: boolean;
  fieldScopeChange?: ScopeChangeRecord;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [gibberishMessage, setGibberishMessage] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);

  const value = fieldState.value;
  const isUserNeedsCheck =
    fieldState.status === 'unclear' &&
    fieldState.source === 'user-entered' &&
    Boolean(fieldState.needsCheck);
  const isTbc =
    !isUserNeedsCheck &&
    (fieldState.status !== 'clear' ||
      value.trim().toLowerCase() === 'to be confirmed' ||
      !value.trim());

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
    }
  }, [editing]);

  const startEditing = () => {
    if (readOnly) return;
    const startVal = isTbc ? '' : value;
    setDraft(startVal);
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

    const validation = validateBriefFieldValue(fieldKey, trimmed);
    if (validation.outcome === 'gibberish') {
      setGibberishMessage(
        validation.inlineMessage ??
          `That doesn't look like a clear answer. Try something like: ${validation.example}.`,
      );
      return;
    }

    setGibberishMessage(null);
    setEditing(false);
    onChange(trimmed);
  };

  const handleCancel = () => {
    setGibberishMessage(null);
    setEditing(false);
  };

  const handleEditAfterGibberish = () => {
    setGibberishMessage(null);
    inputRef.current?.focus();
  };

  const handleKeepAnyway = () => {
    const trimmed = draft.trim();
    setGibberishMessage(null);
    setEditing(false);
    if (trimmed) {
      onChange(trimmed, { forceKeepAnyway: true });
    }
  };

  const placeholderText = BRIEF_FIELD_PLACEHOLDERS[fieldKey] || 'Type confirmed detail...';

  return (
    <div className="py-4 border-b border-[var(--ink)]/20 last:border-b-0 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-5 items-start">
      <div className="sm:col-span-4 pt-1 flex flex-wrap items-center gap-2">
        <label
          htmlFor={`brief-doc-${fieldKey}`}
          className="text-xs sm:text-sm font-semibold text-[var(--ink-muted)]"
        >
          {label}
        </label>
        {fieldScopeChange && (
          <span className="rounded-[4px] border border-[var(--accent)] bg-[var(--bg-paper)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--accent-text)]">
            Changed in v{fieldScopeChange.toVersion}
          </span>
        )}
      </div>

      <div className="sm:col-span-8 space-y-2">
        {editing ? (
          <>
            {multiline ? (
              <textarea
                ref={inputRef as React.RefObject<HTMLTextAreaElement>}
                id={`brief-doc-${fieldKey}`}
                rows={2}
                value={draft}
                placeholder={placeholderText}
                onChange={(e) => {
                  setDraft(e.target.value);
                  if (gibberishMessage) setGibberishMessage(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    handleCancel();
                  }
                }}
                className="w-full rounded-[4px] border border-[var(--ink)] bg-[var(--bg-paper)] px-3.5 py-2 text-sm sm:text-[15px] text-[var(--ink)] leading-relaxed focus:outline-none focus:ring-2 focus:ring-[var(--accent)] resize-y"
              />
            ) : (
              <input
                ref={inputRef as React.RefObject<HTMLInputElement>}
                id={`brief-doc-${fieldKey}`}
                type="text"
                value={draft}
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
                className="w-full rounded-[4px] border border-[var(--ink)] bg-[var(--bg-paper)] px-3.5 py-2 text-sm sm:text-[15px] text-[var(--ink)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
              />
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleConfirm}
                className="neo-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-[4px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Confirm</span>
              </button>
              <button
                type="button"
                onClick={handleCancel}
                className="neo-btn-secondary inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-[4px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <span>Cancel</span>
              </button>
            </div>

            {gibberishMessage && (
              <div
                role="alert"
                className="rounded-[4px] border border-[var(--status-unclear)] bg-[var(--bg-paper)] px-3 py-2.5 text-xs text-[var(--ink)] space-y-2"
              >
                <p className="font-medium text-[var(--status-unclear-text)]">
                  {gibberishMessage}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleEditAfterGibberish}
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
        ) : isTbc ? (
          <button
            id={`brief-doc-${fieldKey}`}
            type="button"
            disabled={readOnly}
            onClick={startEditing}
            aria-label={`${label}: To be confirmed.${readOnly ? '' : ' Click to fill in underlined blank.'}`}
            className={`w-full max-w-md inline-flex items-center justify-between gap-3 border-b-2 border-dashed border-[var(--status-unclear)] bg-[var(--bg-paper)] px-3 py-2 min-h-[38px] text-sm font-medium text-[var(--status-unclear-text)] transition-colors text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-t-[4px] ${
              readOnly ? 'cursor-default' : 'hover:bg-[var(--bg-subtle)] cursor-text'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              <HelpCircle className="w-4 h-4 text-[var(--status-unclear)] shrink-0" aria-hidden="true" />
              <span>To be confirmed</span>
            </span>
            {!readOnly && <span className="text-xs text-[var(--ink-muted)]">Click to fill</span>}
          </button>
        ) : isUserNeedsCheck ? (
          <button
            id={`brief-doc-${fieldKey}`}
            type="button"
            disabled={readOnly}
            onClick={startEditing}
            aria-label={readOnly ? `${label}: ${value} (Needs a check)` : `Edit ${label}: ${value} (Needs a check)`}
            className={`group w-full text-left rounded-[4px] px-3 py-2 border border-dashed border-[var(--status-unclear)] bg-[var(--bg-paper)] transition-colors flex items-start justify-between gap-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
              readOnly ? 'cursor-default' : 'hover:bg-[var(--bg-subtle)]'
            }`}
          >
            <div className="min-w-0 flex-1 space-y-1">
              <div className="text-sm sm:text-[15px] text-[var(--ink)] leading-relaxed">
                {value}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium">
                <span className="inline-flex items-center gap-1 font-semibold text-[var(--status-unclear-text)]">
                  <HelpCircle className="w-3 h-3 text-[var(--status-unclear)] shrink-0" aria-hidden="true" />
                  <span>Needs a check</span>
                </span>
                <span className="inline-flex items-center gap-1 text-[var(--ink-muted)]">
                  <PencilLine className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>
                    {fieldState.userUnchecked ? 'Entered by you (unchecked)' : 'Entered by you'}
                  </span>
                </span>
              </div>
            </div>
            {!readOnly && (
              <Edit3
                className="w-3.5 h-3.5 text-[var(--ink-muted)] opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 mt-1 shrink-0 transition-opacity"
                aria-hidden="true"
              />
            )}
          </button>
        ) : (
          <button
            id={`brief-doc-${fieldKey}`}
            type="button"
            disabled={readOnly}
            onClick={startEditing}
            aria-label={readOnly ? `${label}: ${value}` : `Edit ${label}: ${value}`}
            className={`group w-full text-left rounded-[4px] px-3 py-1.5 -mx-3 -my-1.5 border border-transparent transition-colors flex items-start justify-between gap-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
              readOnly ? 'cursor-default' : 'hover:bg-[var(--bg-paper)] hover:border-[var(--ink)]/25'
            }`}
          >
            <div className="min-w-0 flex-1 space-y-1">
              <div className="text-sm sm:text-[15px] text-[var(--ink)] leading-relaxed">
                {value}
              </div>
              {fieldState.source === 'user-entered' ? (
                <div className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--ink-muted)]">
                  <PencilLine className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>Entered by you</span>
                </div>
              ) : fieldState.quote ? (
                <div className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-muted)] font-mono">
                  <Check className="w-3 h-3 text-[var(--status-clear)] shrink-0" aria-hidden="true" />
                  <span className="truncate">“{fieldState.quote}”</span>
                </div>
              ) : null}
            </div>
            {!readOnly && (
              <Edit3
                className="w-3.5 h-3.5 text-[var(--ink-muted)] opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 mt-1 shrink-0 transition-opacity"
                aria-hidden="true"
              />
            )}
          </button>
        )}
      </div>
    </div>
  );
}

export function BriefDocumentStep({
  result,
  briefState,
  checklist,
  onChangeBriefField,
  onToggleChecklistItem,
  onChangeChecklistText,
  onCopyBrief,
  onCopyChecklist,
  copiedBrief,
  copiedChecklist,
  onContinueToQuestions,
  isDemoActive,
  highlightSection = false,
  readOnly = false,
  scopeChanges = [],
  sourceLabel,
}: BriefDocumentStepProps) {
  const prefersReducedMotion = useReducedMotion();
  const [isShaking, setIsShaking] = useState(false);
  const wasConfirmedRef = useRef(false);
  const shakeTimeoutRef = useRef<number | null>(null);

  const { confirmedCount, clientVerifiedCount, userEnteredCount } =
    getBriefFieldCounts(briefState);
  const allBriefFieldsConfirmed = BRIEF_FIELD_DEFS.every(
    ({ key }) => briefState[key]?.status === 'clear',
  );

  const triggerStampImpact = useCallback(() => {
    if (!prefersReducedMotion) {
      setIsShaking(true);
      if (shakeTimeoutRef.current) {
        window.clearTimeout(shakeTimeoutRef.current);
      }
      shakeTimeoutRef.current = window.setTimeout(() => setIsShaking(false), 380);
    }
  }, [prefersReducedMotion]);

  useEffect(() => {
    return () => {
      if (shakeTimeoutRef.current) {
        window.clearTimeout(shakeTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (allBriefFieldsConfirmed && !wasConfirmedRef.current) {
      wasConfirmedRef.current = true;
      const timer = window.setTimeout(() => {
        triggerStampImpact();
      }, 140);
      return () => window.clearTimeout(timer);
    }
    if (!allBriefFieldsConfirmed) {
      wasConfirmedRef.current = false;
    }
  }, [allBriefFieldsConfirmed, triggerStampImpact]);

  const projectTitle = briefState.project.value;

  return (
    <section
      aria-labelledby="brief-doc-heading"
      className={`space-y-8 transition-all ${
        highlightSection ? 'ring-2 ring-[var(--accent)] rounded-[8px]' : ''
      }`}
    >
      {/* Printed Project Brief Document with 4px Stamp Impact Shake */}
      <motion.article
        animate={
          isShaking && !prefersReducedMotion
            ? {
                x: [0, -4, 4, -3, 3, -1, 0],
                y: [0, 3, -3, 2, -2, 0],
              }
            : { x: 0, y: 0 }
        }
        transition={{ duration: 0.34, ease: [0.16, 1, 0.3, 1] }}
        className="neo-card p-6 sm:p-10"
      >
        <header className="flex flex-wrap items-start justify-between gap-4 pb-6 border-b-2 border-[var(--ink)]">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[var(--ink-muted)] mb-2">
              <span>Project Brief</span>
              <span aria-hidden="true">·</span>
              <span>Version {result.version}</span>
              <span aria-hidden="true">·</span>
              <span>{PROJECT_TYPE_LABELS[result.projectType] ?? PROJECT_TYPE_LABELS.other}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {confirmedCount} of 8 fields confirmed · {clientVerifiedCount} verified in the client&apos;s words · {userEnteredCount} entered by you
              </span>
              {sourceLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="rounded-[4px] border border-[var(--ink)]/25 bg-[var(--bg-paper)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink)]">
                    {sourceLabel}
                  </span>
                </>
              )}
            </div>
            <h2
              id="brief-doc-heading"
              className="font-serif font-normal text-[34px] sm:text-[clamp(34px,5vw,60px)] leading-[1.1] tracking-[-0.01em] text-[#1A1A1A] break-words"
            >
              {briefState.project.status !== 'clear' ||
              projectTitle.trim().toLowerCase() === 'to be confirmed'
                ? 'Untitled Project Brief'
                : projectTitle}
            </h2>
            <p className="text-sm text-[var(--ink-muted)] mt-2">
              Underlined blanks remain open until confirmed. Click any line to edit inline.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4 shrink-0">
            <AnimatePresence>
              {allBriefFieldsConfirmed && <BriefReadyStamp key="brief-ready-stamp" />}
            </AnimatePresence>

            <button
              type="button"
              onClick={onCopyBrief}
              className={`inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] text-sm font-semibold rounded-[6px] border border-[var(--ink)] transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                copiedBrief
                  ? 'bg-[var(--status-clear)] text-white'
                  : 'neo-btn-secondary'
              }`}
            >
              {copiedBrief ? (
                <>
                  <Check className="w-4 h-4" aria-hidden="true" />
                  <span>Copied brief</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 text-[var(--ink-muted)]" aria-hidden="true" />
                  <span>Copy brief</span>
                </>
              )}
            </button>
          </div>
        </header>

        <div className="pt-2">
          {BRIEF_FIELD_DEFS.map(({ key, label, multiline }) => {
            const matchingChanges = scopeChanges.filter(
              (sc) => sc.fieldKey === key && sc.toVersion <= result.version,
            );
            const latestFieldChange =
              matchingChanges.length > 0
                ? matchingChanges[matchingChanges.length - 1]
                : undefined;
            return (
              <InlineBriefField
                key={key}
                fieldKey={key}
                label={label}
                fieldState={briefState[key]}
                multiline={multiline}
                readOnly={readOnly}
                fieldScopeChange={latestFieldChange}
                onChange={(val, opts) => onChangeBriefField(key, val, opts)}
              />
            );
          })}
        </div>

        {scopeChanges.filter((sc) => sc.toVersion <= result.version).length > 0 && (
          <div className="mt-6 pt-5 border-t border-[var(--ink)]/20 space-y-2.5">
            <h3 className="font-serif text-xl text-[var(--ink)]">Scope changes</h3>
            <ul className="space-y-2">
              {scopeChanges
                .filter((sc) => sc.toVersion <= result.version)
                .map((sc) => (
                  <li
                    key={sc.id}
                    className="rounded-[6px] border border-dashed border-[var(--accent)] bg-[var(--bg-paper)] px-3.5 py-2.5 text-xs space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--ink)]">
                        {sc.fieldLabel} · Changed in v{sc.toVersion}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-baseline gap-2 font-mono">
                      <span className="line-through decoration-[#D93A22] text-[var(--ink-muted)]">
                        {sc.oldQuote ? `“${sc.oldQuote}”` : sc.oldValue}
                      </span>
                      <span aria-hidden="true">→</span>
                      <span className="font-semibold text-[var(--status-clear)]">
                        {sc.newQuote ? `“${sc.newQuote}”` : sc.newValue}
                      </span>
                    </div>
                  </li>
                ))}
            </ul>
          </div>
        )}
      </motion.article>

      {/* Deliverables & Action Checklist */}
      <div className="neo-card p-6 sm:p-8 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[var(--ink)]/20">
          <div>
            <h3 className="font-serif text-2xl sm:text-3xl text-[var(--ink)]">
              Deliverables &amp; action checklist
            </h3>
            <p className="text-sm text-[var(--ink-muted)] mt-1">
              Check off completed tasks or adjust any wording inline.
            </p>
          </div>

          <button
            type="button"
            onClick={onCopyChecklist}
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] text-sm font-semibold rounded-[6px] border border-[var(--ink)] transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
              copiedChecklist
                ? 'bg-[var(--status-clear)] text-white'
                : 'neo-btn-secondary'
            }`}
          >
            {copiedChecklist ? (
              <>
                <Check className="w-4 h-4" aria-hidden="true" />
                <span>Copied checklist</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4 text-[var(--ink-muted)]" aria-hidden="true" />
                <span>Copy checklist</span>
              </>
            )}
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          {CHECKLIST_GROUPS.map(
            ({
              group,
              title,
              subtitle,
              textClass,
              iconClass,
              cardClass,
              statusLabel,
              Icon,
            }) => {
              const items = checklist.filter((c) => c.group === group);
              return (
                <div key={group} className="space-y-3">
                  <div className="flex items-baseline justify-between gap-2 pb-2 border-b border-[var(--ink)]/20">
                    <div>
                      <h4 className="font-serif text-xl text-[var(--ink)] flex items-center gap-1.5">
                        <Icon className={`w-4 h-4 ${iconClass}`} aria-hidden="true" />
                        <span>{title}</span>
                      </h4>
                      <p className="text-xs text-[var(--ink-muted)] mt-0.5">{subtitle}</p>
                    </div>
                    <span className={`text-xs font-bold tabular-nums ${textClass}`}>
                      {items.length}
                    </span>
                  </div>

                  {items.length === 0 ? (
                    <p className="text-xs text-[var(--ink-muted)] py-2">
                      Nothing in {title.toLowerCase()}.
                    </p>
                  ) : (
                    <ul className="space-y-2.5">
                      {items.map((item, idx) => (
                        <motion.li
                          key={item.id}
                          initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{
                            duration: 0.24,
                            delay: prefersReducedMotion ? 0 : idx * 0.06,
                            ease: [0.16, 1, 0.3, 1],
                          }}
                          className={`flex items-start gap-2.5 rounded-[6px] px-3.5 py-3 transition-colors ${cardClass} ${
                            item.checked
                              ? '!border-l-[3px] !border-l-[#1E7A46] [border-left-style:solid]'
                              : ''
                          }`}
                        >
                          <div className="relative mt-0.5 flex items-center justify-center w-4 h-4 shrink-0">
                            <input
                              type="checkbox"
                              checked={item.checked}
                              disabled={readOnly}
                              aria-label={`Mark checklist item done: ${item.text}`}
                              onChange={() => {
                                if (!readOnly) onToggleChecklistItem(item.id);
                              }}
                              className="peer appearance-none w-4 h-4 rounded-[4px] border border-[var(--ink)] bg-[var(--bg-card)] checked:bg-[#1E7A46] checked:border-[#1E7A46] cursor-pointer disabled:opacity-60 disabled:cursor-default focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg-paper)] transition-colors"
                            />
                            {item.checked && (
                              <Check
                                className="w-3 h-3 text-white pointer-events-none absolute"
                                strokeWidth={3}
                                aria-hidden="true"
                              />
                            )}
                          </div>

                          <div className="flex-1 min-w-0">
                            <input
                              type="text"
                              value={item.text}
                              readOnly={readOnly}
                              aria-label="Edit checklist item"
                              onChange={(e) => {
                                if (!readOnly) onChangeChecklistText(item.id, e.target.value);
                              }}
                              className="w-full bg-transparent text-sm text-[#1A1A1A] font-medium focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)] rounded px-1 -mx-1"
                            />
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--ink-muted)]">
                              <span className={`font-semibold ${textClass}`}>
                                {statusLabel}
                              </span>
                              {item.checked && (
                                <span className="inline-flex items-center rounded-[3px] bg-[#1E7A46] text-white px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide">
                                  Done
                                </span>
                              )}
                              {item.source === 'user-entered' ? (
                                <span className="inline-flex items-center gap-1 text-[var(--ink-muted)]">
                                  <PencilLine className="w-3 h-3" aria-hidden="true" />
                                  <span>Entered by you</span>
                                </span>
                              ) : (
                                item.sourceQuote && (
                                  <span className="inline-flex items-center gap-1 font-mono text-[var(--ink)]">
                                    <Check className="w-3 h-3 text-[var(--status-clear)]" aria-hidden="true" />
                                    <span>“{item.sourceQuote}”</span>
                                  </span>
                                )
                              )}
                            </div>
                          </div>
                        </motion.li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            },
          )}
        </div>
      </div>

      {!isDemoActive && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onContinueToQuestions}
            className="neo-btn-primary inline-flex items-center gap-2 px-5 py-3 min-h-[46px] text-sm font-semibold whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-paper)]"
          >
            <span>Prepare client questions</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </section>
  );
}
