import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckSquare,
  Flag,
  HelpCircle,
  Loader2,
  Mail,
  MessageCircle,
  Play,
  RotateCcw,
  Send,
  Square,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { QuestionItem } from '../types/brief.ts';
import { truncateAtParagraphBoundary } from '../utils/textIngest.ts';
import { MAX_REQUEST_CHARS, ReviewSkeletonShimmer } from './PasteStep.tsx';

interface QuestionsStepProps {
  questions: QuestionItem[];
  onToggleInclude: (id: string) => void;
  onChangeQuestion: (id: string, value: string) => void;
  onCopyForWhatsApp: () => void;
  onCopyForEmail: () => void;
  copiedWhatsApp: boolean;
  copiedEmail: boolean;
  animateCopyMessage?: boolean;
  highlightSection?: boolean;
  replyText: string;
  onChangeReplyText: (val: string) => void;
  onReplyUpdate: () => void;
  isLoading: boolean;
  isDemoActive: boolean;
  currentVersion: number;
  isRecomputingQuestions?: boolean;
  questionsUpdatedAfterEdit?: boolean;
  questionsRecomputeError?: string | null;
  onRetryRecomputeQuestions?: () => void;
  replyErrorMessage?: string | null;
  onRunOfflineDemo?: () => void;
  waitingStatusMessage?: string;
  readOnly?: boolean;
}

const PRIORITY_GROUPS: {
  priority: 1 | 2 | 3;
  title: string;
  subtitle: string;
  labelClass: string;
  iconClass: string;
  Icon: typeof Flag;
}[] = [
  {
    priority: 1,
    title: 'Ask first',
    subtitle: 'Blockers required before scoping or quoting',
    labelClass: 'text-[var(--status-missing-text)]',
    iconClass: 'text-[var(--status-missing)]',
    Icon: AlertCircle,
  },
  {
    priority: 2,
    title: 'Ask next',
    subtitle: 'Important scope details that prevent rework',
    labelClass: 'text-[var(--status-unclear-text)]',
    iconClass: 'text-[var(--status-unclear)]',
    Icon: HelpCircle,
  },
  {
    priority: 3,
    title: 'Nice to know',
    subtitle: 'Helpful clarifications to smooth delivery',
    labelClass: 'text-[var(--ink)]',
    iconClass: 'text-[var(--ink-muted)]',
    Icon: Flag,
  },
];

export function QuestionsStep({
  questions,
  onToggleInclude,
  onChangeQuestion,
  onCopyForWhatsApp,
  onCopyForEmail,
  copiedWhatsApp,
  copiedEmail,
  animateCopyMessage = false,
  highlightSection = false,
  replyText,
  onChangeReplyText,
  onReplyUpdate,
  isLoading,
  isDemoActive,
  currentVersion,
  isRecomputingQuestions = false,
  questionsUpdatedAfterEdit = false,
  questionsRecomputeError = null,
  onRetryRecomputeQuestions,
  replyErrorMessage = null,
  onRunOfflineDemo,
  waitingStatusMessage = 'Scanning...',
  readOnly = false,
}: QuestionsStepProps) {
  const prefersReducedMotion = useReducedMotion();
  const selectedCount = questions.filter((q) => q.included).length;
  const isReplyOverLimit = replyText.length > MAX_REQUEST_CHARS;
  const replyCutPreview = isReplyOverLimit
    ? (() => {
        const res = truncateAtParagraphBoundary(replyText, MAX_REQUEST_CHARS);
        return {
          text: res.text,
          cutChars: Math.max(0, replyText.length - res.text.length),
          keptLength: res.text.length,
        };
      })()
    : null;

  let runningNumber = 0;

  return (
    <div className="space-y-6">
      <section
        aria-labelledby="questions-step-heading"
        className={`neo-card p-6 sm:p-8 space-y-6 transition-all ${
          highlightSection ? 'ring-2 ring-[var(--accent)]' : ''
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[var(--ink)]/20">
          <div className="min-w-0">
            <h2
              id="questions-step-heading"
              className="font-serif font-normal text-[34px] sm:text-[clamp(34px,5vw,60px)] leading-[1.1] tracking-[-0.01em] text-[#1A1A1A]"
            >
              Questions for the client
            </h2>
            <p className="text-sm text-[var(--ink-muted)] mt-1">
              Check the items to include, edit wording inline, then copy for WhatsApp or email.
            </p>
            {isRecomputingQuestions && (
              <p className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-muted)]">
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>{waitingStatusMessage}</span>
              </p>
            )}
            {!isRecomputingQuestions && questionsUpdatedAfterEdit && !questionsRecomputeError && (
              <p className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-[var(--status-clear)]">
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Questions updated after your edit</span>
              </p>
            )}
            {questionsRecomputeError && (
              <div
                role="status"
                className="mt-2.5 flex flex-wrap items-center gap-2.5 rounded-[4px] border border-[var(--status-unclear)] bg-[var(--bg-paper)] px-3 py-1.5 text-xs text-[var(--ink)]"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-[var(--status-unclear)] shrink-0" aria-hidden="true" />
                <span>{questionsRecomputeError}</span>
                {onRetryRecomputeQuestions && (
                  <button
                    type="button"
                    onClick={onRetryRecomputeQuestions}
                    className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--ink)] bg-[var(--bg-card)] px-2 py-0.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--bg-subtle)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    <span>Retry</span>
                  </button>
                )}
                {onRunOfflineDemo && (
                  <button
                    type="button"
                    onClick={onRunOfflineDemo}
                    className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--ink)] bg-[var(--accent)] px-2 py-0.5 text-xs font-semibold text-white hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    <Play className="w-3 h-3" aria-hidden="true" />
                    <span>Run the offline bakery demo</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {questions.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={onCopyForWhatsApp}
                disabled={selectedCount === 0}
                className={`inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] text-sm font-semibold rounded-[6px] border border-[var(--ink)] transition-all whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-card)] ${
                  copiedWhatsApp
                    ? 'bg-[#1E7A46] text-white shadow-[4px_4px_0_#1A1A1A]'
                    : animateCopyMessage
                      ? 'bg-[#D93A22] text-white shadow-[4px_4px_0_#1A1A1A] ring-2 ring-[#D93A22]'
                      : 'neo-btn-primary'
                }`}
              >
                {copiedWhatsApp ? (
                  <>
                    <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Copied for WhatsApp!</span>
                  </>
                ) : (
                  <>
                    <MessageCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Copy for WhatsApp</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={onCopyForEmail}
                disabled={selectedCount === 0}
                className={`inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] text-sm font-semibold rounded-[6px] border border-[var(--ink)] transition-colors whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                  copiedEmail
                    ? 'bg-[#1E7A46] text-white shadow-[3px_3px_0_#1A1A1A]'
                    : 'neo-btn-secondary'
                }`}
              >
                {copiedEmail ? (
                  <>
                    <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Copied for email</span>
                  </>
                ) : (
                  <>
                    <Mail className="w-4 h-4 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
                    <span>Copy for email</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>

        {questions.length === 0 ? (
          <div className="py-8 text-center text-sm font-semibold text-[var(--status-clear)]">
            No open questions — every key field is already confirmed.
          </div>
        ) : (
          <div className="space-y-8">
            {PRIORITY_GROUPS.map(({ priority, title, subtitle, labelClass, iconClass, Icon }) => {
              const groupQuestions = questions.filter((q) => q.priority === priority);
              if (groupQuestions.length === 0) return null;

              return (
                <div key={priority} className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b border-[var(--ink)]/20">
                    <div>
                      <h3 className={`font-serif text-2xl flex items-center gap-2 ${labelClass}`}>
                        <Icon className={`w-4 h-4 ${iconClass}`} aria-hidden="true" />
                        <span>{title}</span>
                      </h3>
                      <p className="text-xs text-[var(--ink-muted)] mt-0.5">{subtitle}</p>
                    </div>
                    <span className="text-xs font-medium text-[var(--ink-muted)] tabular-nums">
                      {groupQuestions.filter((q) => q.included).length} / {groupQuestions.length} selected
                    </span>
                  </div>

                  {/* Calm Numbered Paper Cards (no pink fills) */}
                  <ul className="space-y-3">
                    <AnimatePresence initial={false}>
                      {groupQuestions.map((q, idx) => {
                        runningNumber += 1;
                        const cardNum = String(runningNumber).padStart(2, '0');

                        return (
                          <motion.li
                            key={q.id}
                            layout={!prefersReducedMotion}
                            initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6, scale: 0.98 }}
                            transition={{
                              duration: 0.24,
                              delay: prefersReducedMotion ? 0 : Math.min(idx * 0.04, 0.2),
                              ease: [0.16, 1, 0.3, 1],
                            }}
                            className={`rounded-[6px] border p-4 transition-colors ${
                              q.included
                                ? 'border-[var(--ink)] bg-[var(--bg-paper)]'
                                : 'border-dashed border-[var(--ink)]/40 bg-[var(--bg-card)] opacity-65'
                            }`}
                          >
                            <div className="flex items-start gap-3">
                              <button
                                type="button"
                                role="checkbox"
                                disabled={readOnly}
                                aria-checked={q.included}
                                aria-label={`Include question ${cardNum} about ${q.resolvesField}`}
                                onClick={() => {
                                  if (!readOnly) onToggleInclude(q.id);
                                }}
                                className="mt-0.5 min-w-[28px] min-h-[28px] flex items-center justify-center text-[var(--accent)] hover:text-[var(--accent-hover)] shrink-0 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded"
                              >
                                {q.included ? (
                                  <CheckSquare className="w-5 h-5" aria-hidden="true" />
                                ) : (
                                  <Square className="w-5 h-5 text-[var(--ink-muted)]" aria-hidden="true" />
                                )}
                              </button>

                              <div className="flex-1 min-w-0 space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-serif font-normal text-lg leading-none text-[var(--ink)] tabular-nums">
                                      {cardNum}.
                                    </span>
                                    <span className={`inline-flex items-center gap-1 font-semibold ${labelClass}`}>
                                      <Icon className={`w-3.5 h-3.5 ${iconClass}`} aria-hidden="true" />
                                      <span>{title}</span>
                                    </span>
                                    <span aria-hidden="true" className="text-[var(--ink-muted)]">·</span>
                                    <span className="font-medium text-[var(--ink)]">
                                      Resolves: <span className="font-semibold">{q.resolvesField}</span>
                                    </span>
                                    {q.needsCheck && (
                                      <>
                                        <span aria-hidden="true" className="text-[var(--ink-muted)]">·</span>
                                        <span className="inline-flex items-center gap-1 font-semibold text-[var(--status-unclear-text)]">
                                          <AlertTriangle className="w-3.5 h-3.5 text-[var(--status-unclear)]" aria-hidden="true" />
                                          <span>Needs a check</span>
                                        </span>
                                      </>
                                    )}
                                  </div>

                                  {q.isProjectTypeSpecific && (
                                    <span className="text-[11px] font-semibold text-[var(--ink-muted)]">
                                      Tailored to project type
                                    </span>
                                  )}
                                </div>

                                {q.needsCheck && q.checkReason && (
                                  <p className="text-xs text-[var(--status-unclear-text)] leading-snug">
                                    {q.checkReason}
                                  </p>
                                )}

                                <label htmlFor={`question-input-${q.id}`} className="sr-only">
                                  Question {cardNum} for {q.resolvesField}
                                </label>
                                <textarea
                                  id={`question-input-${q.id}`}
                                  rows={2}
                                  readOnly={readOnly}
                                  value={q.question}
                                  onChange={(e) => {
                                    if (!readOnly) onChangeQuestion(q.id, e.target.value);
                                  }}
                                  className="w-full rounded-[4px] border border-[var(--ink)]/30 bg-[var(--bg-card)] px-3.5 py-2 text-sm text-[var(--ink)] leading-relaxed focus:outline-none focus:border-[var(--ink)] focus:ring-2 focus:ring-[var(--accent)] resize-y"
                                />
                              </div>
                            </div>
                          </motion.li>
                        );
                      })}
                    </AnimatePresence>
                  </ul>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Client Reply Update -> Version N+1 */}
      {!isDemoActive && !readOnly && (
        <section
          id="section-reply"
          aria-labelledby="reply-update-heading"
          className="neo-card p-6 sm:p-8 space-y-4"
        >
          <div>
            <h3
              id="reply-update-heading"
              className="font-serif text-2xl sm:text-3xl text-[var(--ink)]"
            >
              Got a reply? Update to Version {currentVersion + 1}
            </h3>
            <p className="text-sm text-[var(--ink-muted)] mt-1">
              Paste your client’s reply below to verify new quotes and compare before/after changes.
            </p>
          </div>

          <div>
            <label htmlFor="client-reply-input" className="sr-only">
              Client reply text
            </label>
            <textarea
              id="client-reply-input"
              value={replyText}
              onChange={(e) => onChangeReplyText(e.target.value)}
              readOnly={isLoading}
              rows={4}
              placeholder="Example: Yes to online ordering, cash on delivery only. Photos by 20 October. Budget is Rs 25,000. Two revision rounds..."
              className="w-full rounded-[6px] border border-[var(--ink)] bg-[var(--bg-paper)] px-4 py-3 text-sm leading-relaxed text-[var(--ink)] placeholder:text-[var(--ink-disabled)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] resize-y"
            />
            {(replyErrorMessage || isReplyOverLimit || (replyText.length > 0 && !replyText.trim())) && (
              <div
                role="alert"
                className="mt-3 rounded-[6px] border border-dashed border-[var(--accent)] bg-[var(--bg-paper)] px-4 py-3 text-xs sm:text-sm text-[var(--ink)]"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle
                    className="w-4 h-4 mt-0.5 text-[var(--accent)] shrink-0"
                    aria-hidden="true"
                  />
                  <div className="flex-1">
                    <p className="font-semibold text-[var(--accent-text)]">
                      {replyErrorMessage ||
                        (isReplyOverLimit && replyCutPreview
                          ? `Your reply is ${replyText.length.toLocaleString()} characters, which is over the ${MAX_REQUEST_CHARS.toLocaleString()}-character limit. Cutting at a paragraph boundary will cut ${replyCutPreview.cutChars.toLocaleString()} characters and keep ${replyCutPreview.keptLength.toLocaleString()}.`
                          : 'Only blank spaces detected — paste your client’s written reply to update.')}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {isReplyOverLimit && replyCutPreview && (
                        <button
                          type="button"
                          onClick={() => onChangeReplyText(replyCutPreview.text)}
                          disabled={isLoading}
                          className="neo-btn-secondary px-3 py-1 text-xs font-semibold disabled:opacity-45 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                        >
                          Cut at paragraph boundary (-{replyCutPreview.cutChars.toLocaleString()} chars)
                        </button>
                      )}
                      {replyErrorMessage && (
                        <button
                          type="button"
                          onClick={onReplyUpdate}
                          disabled={isLoading || !replyText.trim() || isReplyOverLimit}
                          className="neo-btn-secondary px-3 py-1 text-xs font-semibold disabled:opacity-45 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                        >
                          Retry
                        </button>
                      )}
                      {onRunOfflineDemo && (
                        <button
                          type="button"
                          onClick={onRunOfflineDemo}
                          disabled={isLoading}
                          className="neo-btn-primary inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold disabled:opacity-45 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                        >
                          <Play className="w-3 h-3" aria-hidden="true" />
                          <span>Run the offline bakery demo</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <span
                className={`text-xs tabular-nums ${
                  isReplyOverLimit
                    ? 'text-[var(--status-missing-text)] font-semibold'
                    : 'text-[var(--ink-muted)]'
                }`}
              >
                {replyText.length.toLocaleString()} / {MAX_REQUEST_CHARS.toLocaleString()}
              </span>

              <button
                type="button"
                onClick={onReplyUpdate}
                disabled={isLoading || !replyText.trim() || isReplyOverLimit}
                className="neo-btn-primary inline-flex items-center gap-2 px-5 py-3 min-h-[46px] text-sm font-semibold disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>{waitingStatusMessage}</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" aria-hidden="true" />
                    <span>
                      Update brief (Version {currentVersion + 1})
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>

          {isLoading && <ReviewSkeletonShimmer />}
        </section>
      )}
    </div>
  );
}
