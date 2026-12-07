import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  GitCommitHorizontal,
  HelpCircle,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import type { AnalysisResult, ChangeLogItem, ReviewItem, ReviewStatus } from '../types/brief.ts';
import { AnimatedCounter } from './AnimatedCounter.tsx';

interface VersionTimelineProps {
  resultV1: AnalysisResult;
  resultV2: AnalysisResult;
  activeVersion: 1 | 2;
  onSwitchVersion: (ver: 1 | 2) => void;
}

function StatusLabel({ status }: { status: ReviewStatus }) {
  if (status === 'clear') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--status-clear)]">
        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Clear</span>
      </span>
    );
  }
  if (status === 'unclear') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--status-unclear-text)]">
        <HelpCircle className="w-3.5 h-3.5 text-[var(--status-unclear)]" aria-hidden="true" />
        <span>Unclear</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--status-missing-text)]">
      <AlertCircle className="w-3.5 h-3.5 text-[var(--status-missing)]" aria-hidden="true" />
      <span>Missing</span>
    </span>
  );
}

function findBestMatchingItem(field: string, items: ReviewItem[]): ReviewItem | undefined {
  const words = field
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);
  if (words.length === 0) return undefined;

  let best: ReviewItem | undefined;
  let bestScore = 0;

  for (const item of items) {
    const haystack = `${item.point} ${item.quote} ${item.why}`.toLowerCase();
    let score = 0;
    for (const w of words) {
      if (haystack.includes(w)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return bestScore > 0 ? best : undefined;
}

function getBeforeAfterText(
  change: ChangeLogItem,
  resultV1: AnalysisResult,
  resultV2: AnalysisResult,
): { beforeText: string; afterText: string } {
  const v1Match = findBestMatchingItem(change.field, resultV1.items);
  const v2Match = findBestMatchingItem(change.field, resultV2.items);

  let beforeText = 'To be confirmed';
  if (change.from !== 'missing') {
    if (v1Match?.quote) {
      const quotedVague = v1Match.point.match(/'([^']+)'/);
      if (quotedVague?.[1]) {
        beforeText = quotedVague[1];
      } else {
        beforeText = v1Match.quote;
      }
    } else if (v1Match?.point) {
      beforeText = v1Match.point;
    } else {
      beforeText = change.from;
    }
  }

  let afterText = change.summary;
  if (v2Match?.quote) {
    const cleaned = v2Match.quote.replace(/^modern means\s+/i, '');
    afterText = cleaned;
  }

  return { beforeText, afterText };
}

export function VersionTimeline({
  resultV1,
  resultV2,
  activeVersion,
  onSwitchVersion,
}: VersionTimelineProps) {
  const prefersReducedMotion = useReducedMotion();
  const changes = resultV2.whatChanged ?? [];
  const clarifiedCount = changes.filter((c) => c.to === 'clear').length;

  return (
    <section
      aria-labelledby="version-timeline-heading"
      className="neo-card p-5 sm:p-6 space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <h2
              id="version-timeline-heading"
              className="font-serif text-2xl sm:text-3xl text-[var(--ink)]"
            >
              Before &amp; after (Version 1 → Version 2)
            </h2>
            <p className="text-xs sm:text-sm text-[var(--ink-muted)]">
              Red strike-through shows what was vague or missing before your client replied.
            </p>
          </div>

          {clarifiedCount > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-[var(--status-clear)] bg-[var(--bg-paper)] px-3 py-1 text-xs sm:text-sm font-bold text-[var(--status-clear)] tabular-nums">
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              <span>
                +<AnimatedCounter value={clarifiedCount} /> clarified
              </span>
            </span>
          )}
        </div>

        <div
          role="group"
          aria-label="Switch brief version"
          className="inline-flex items-center p-1 bg-[var(--bg-paper)] border border-[var(--ink)] rounded-[6px]"
        >
          <button
            type="button"
            onClick={() => onSwitchVersion(1)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-[4px] transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
              activeVersion === 1
                ? 'bg-[var(--accent)] text-white'
                : 'text-[var(--ink)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            v1
          </button>
          <button
            type="button"
            onClick={() => onSwitchVersion(2)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-[4px] transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
              activeVersion === 2
                ? 'bg-[var(--status-clear)] text-white'
                : 'text-[var(--ink)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            v2
          </button>
        </div>
      </div>

      {/* Timeline Track v1 -> v2 */}
      <div className="grid grid-cols-1 md:grid-cols-11 gap-3 items-center">
        <button
          type="button"
          onClick={() => onSwitchVersion(1)}
          className={`md:col-span-5 text-left rounded-[6px] border p-4 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
            activeVersion === 1
              ? 'border-[var(--accent)] bg-[var(--bg-paper)]'
              : 'border-[var(--ink)]/30 bg-[var(--bg-card)] hover:border-[var(--ink)]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--ink-muted)]">
              v1 · Initial message
            </span>
            {activeVersion === 1 && (
              <span className="text-[11px] font-semibold text-[var(--accent-text)]">Viewing</span>
            )}
          </div>
          <div className="mt-1 text-base font-semibold text-[var(--ink)] tabular-nums">
            {resultV1.confirmedUniversalCount} of 8 confirmed
          </div>
          <div className="mt-0.5 text-xs text-[var(--ink-muted)] tabular-nums">
            {resultV1.items.filter((i) => i.status === 'clear').length} clear ·{' '}
            {resultV1.items.filter((i) => i.status === 'unclear').length} unclear ·{' '}
            {resultV1.items.filter((i) => i.status === 'missing').length} missing
          </div>
        </button>

        <div className="md:col-span-1 flex items-center justify-center text-[var(--accent)] py-1">
          <GitCommitHorizontal className="w-6 h-6 rotate-90 md:rotate-0" aria-hidden="true" />
        </div>

        <button
          type="button"
          onClick={() => onSwitchVersion(2)}
          className={`md:col-span-5 text-left rounded-[6px] border p-4 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
            activeVersion === 2
              ? 'border-[var(--status-clear)] bg-[var(--bg-paper)]'
              : 'border-[var(--ink)]/30 bg-[var(--bg-card)] hover:border-[var(--status-clear)]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--status-clear)]">
              v2 · After client reply
            </span>
            {activeVersion === 2 && (
              <span className="text-[11px] font-semibold text-[var(--status-clear)]">Viewing</span>
            )}
          </div>
          <div className="mt-1 text-base font-semibold text-[var(--ink)] tabular-nums">
            {resultV2.confirmedUniversalCount} of 8 confirmed
          </div>
          <div className="mt-0.5 text-xs text-[var(--ink-muted)] tabular-nums">
            {resultV2.items.filter((i) => i.status === 'clear').length} clear ·{' '}
            {resultV2.items.filter((i) => i.status === 'unclear').length} unclear ·{' '}
            {resultV2.items.filter((i) => i.status === 'missing').length} missing
          </div>
        </button>
      </div>

      {/* Before -> After Red-Pen Strike-through Diff Rows */}
      {changes.length > 0 && (
        <div className="pt-4 border-t border-[var(--ink)]/20 space-y-3">
          <h3 className="text-xs font-semibold text-[var(--ink-muted)]">
            Red-pen revisions from v1 to v2 ({changes.length})
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {changes.map((change, idx) => {
              const { beforeText, afterText } = getBeforeAfterText(
                change,
                resultV1,
                resultV2,
              );

              return (
                <motion.div
                  key={`${change.field}-${idx}`}
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: 0.25,
                    delay: prefersReducedMotion ? 0 : idx * 0.06,
                    ease: [0.16, 1, 0.3, 1],
                  }}
                  className="rounded-[6px] border border-[var(--ink)]/30 bg-[var(--bg-paper)] px-4 py-3.5 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[var(--ink)]">
                      {change.field}
                    </span>
                    <div className="inline-flex items-center gap-1.5">
                      <StatusLabel status={change.from} />
                      <ArrowRight className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                      <StatusLabel status={change.to} />
                    </div>
                  </div>

                  {/* Old text struck through in red + new confirmed text beside it */}
                  <div className="flex flex-wrap items-baseline gap-2 text-sm leading-relaxed">
                    <span className="font-mono text-xs text-[var(--ink-muted)] line-through decoration-[#D93A22] decoration-2">
                      “{beforeText}”
                    </span>
                    <ArrowRight
                      className="w-3.5 h-3.5 text-[var(--accent)] shrink-0 self-center"
                      aria-hidden="true"
                    />
                    <span className="font-mono text-xs font-semibold text-[var(--status-clear)]">
                      “{afterText}”
                    </span>
                  </div>

                  {change.summary && (
                    <p className="text-xs text-[var(--ink-muted)]">{change.summary}</p>
                  )}
                </motion.div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
