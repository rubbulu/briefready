import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  HelpCircle,
  MessageSquare,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  DEMO_REQUEST_TEXT,
  DEMO_RESULT_V1,
  PREVIEW_CLIENT_REPLY,
  PREVIEW_RESULT_V2,
  PREVIEW_STEPS,
} from '../data/samplesAndScripts.ts';

interface PreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function PreviewModal({ isOpen, onClose }: PreviewModalProps) {
  const [step, setStep] = useState(1);
  const [showNonAssumptions, setShowNonAssumptions] = useState(false);
  const [previewVersionOverride, setPreviewVersionOverride] = useState<1 | 2 | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    setPreviewVersionOverride(null);
  }, [step]);

  if (!isOpen) return null;

  const currentInfo = PREVIEW_STEPS[step - 1];
  const canSwitchV2 = step >= 6;
  const activeVersion: 1 | 2 = canSwitchV2
    ? previewVersionOverride ?? 2
    : 1;
  const activeResult = activeVersion === 2 ? PREVIEW_RESULT_V2 : DEMO_RESULT_V1;

  const clearItems = activeResult.items.filter((i) => i.status === 'clear');
  const unclearItems = activeResult.items.filter((i) => i.status === 'unclear');
  const missingItems = activeResult.items.filter((i) => i.status === 'missing');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="preview-modal-title"
      className="fixed inset-0 z-50 bg-[var(--bg-paper)] flex flex-col overflow-hidden"
    >
      {/* Top Paper Header */}
      <header className="border-b border-[var(--ink)] bg-[var(--bg-card)] text-[var(--ink)] px-4 sm:px-6 lg:px-8 py-3.5 shrink-0">
        <div className="max-w-[1100px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
              <span className="font-semibold text-[var(--accent-text)] tabular-nums">
                Step {step} of 7
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-[var(--ink)]">
                {currentInfo.actorLabel}
              </span>
            </div>
            <h2
              id="preview-modal-title"
              className="font-serif text-xl sm:text-2xl text-[var(--ink)] truncate"
            >
              How BriefReady is used in real life
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowNonAssumptions((prev) => !prev)}
              aria-pressed={showNonAssumptions}
              className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-semibold rounded-[6px] border border-[var(--ink)] transition-all whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                showNonAssumptions
                  ? 'neo-btn-primary'
                  : 'neo-btn-secondary'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
              <span>What we did NOT assume</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="neo-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-semibold whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              <X className="w-4 h-4" aria-hidden="true" />
              <span>Close</span>
            </button>
          </div>
        </div>
      </header>

      {/* Step Narrator Strip */}
      <div className="border-b border-[var(--ink)] bg-[var(--bg-subtle)] px-4 sm:px-6 lg:px-8 py-2.5 shrink-0">
        <div className="max-w-[1100px] mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <span className="text-sm font-semibold text-[var(--ink)]">
              {currentInfo.title}
            </span>
            <span className="hidden md:inline text-[var(--ink-muted)] mx-2" aria-hidden="true">
              —
            </span>
            <span className="block md:inline text-xs sm:text-sm text-[var(--ink-muted)]">
              {currentInfo.description}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0 w-full sm:w-auto pt-1 sm:pt-0">
            <button
              type="button"
              onClick={() => setStep((s) => Math.max(1, s - 1))}
              disabled={step <= 1}
              className="neo-btn-secondary flex-1 sm:flex-initial inline-flex items-center justify-center gap-1 px-3.5 py-2 sm:py-1.5 min-h-[44px] sm:min-h-[38px] text-xs font-semibold disabled:opacity-40 whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-subtle)]"
            >
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              <span>Back</span>
            </button>

            <button
              type="button"
              onClick={step === 7 ? onClose : () => setStep((s) => Math.min(7, s + 1))}
              aria-label={step === 7 ? 'Finished, close walkthrough' : 'Next step'}
              className="neo-btn-primary flex-1 sm:flex-initial inline-flex items-center justify-center gap-1 px-4 py-2 sm:py-1.5 min-h-[44px] sm:min-h-[38px] text-xs font-semibold whitespace-nowrap cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-subtle)]"
            >
              <span>{step === 7 ? 'Finished' : 'Next'}</span>
              {step === 7 ? (
                <Check className="w-4 h-4" aria-hidden="true" />
              ) : (
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Main Split View */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="max-w-[1100px] mx-auto space-y-5">
          {showNonAssumptions && (
            <div className="neo-card p-4 border-dashed border-[var(--status-missing)]">
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--status-missing-text)]">
                <ShieldAlert className="w-4 h-4 text-[var(--status-missing)]" aria-hidden="true" />
                <span>Missing items BriefReady did NOT assume (Version {activeVersion})</span>
              </div>
              <ul className="mt-2.5 grid sm:grid-cols-2 gap-2 text-xs text-[var(--ink)]">
                {missingItems.map((item) => (
                  <li key={item.id} className="flex items-start gap-2">
                    <AlertCircle className="w-3.5 h-3.5 mt-0.5 text-[var(--status-missing)] shrink-0" aria-hidden="true" />
                    <span>
                      <strong>{item.point}:</strong> {item.why}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left: Chat Window */}
            <section
              aria-label="Client and builder chat"
              className="lg:col-span-5 neo-card overflow-hidden"
            >
              <div className="px-4 py-3 border-b border-[var(--ink)] bg-[var(--bg-subtle)] flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                  <span className="text-sm font-semibold text-[var(--ink)]">
                    Client chat thread
                  </span>
                </div>
                <span className="text-xs text-[var(--ink-muted)]">Meera &amp; You</span>
              </div>

              <div className="p-4 space-y-4">
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-[var(--ink-muted)]">
                    Client (Meera) · 10:04 AM
                  </div>
                  <div className="rounded-[6px] bg-[var(--bg-paper)] border border-[var(--ink)]/30 px-3.5 py-3 text-sm text-[var(--ink)] leading-relaxed">
                    {DEMO_REQUEST_TEXT}
                  </div>
                </div>

                {step >= 4 && (
                  <div className="space-y-1 flex flex-col items-end">
                    <div className="text-xs font-semibold text-[var(--accent-text)]">
                      Builder (You) · 10:09 AM
                    </div>
                    <div className="rounded-[6px] bg-[var(--bg-card)] border border-[var(--ink)] text-[var(--ink)] px-3.5 py-3 text-xs sm:text-sm leading-relaxed max-w-[95%] space-y-1.5">
                      <p className="font-semibold">
                        Hi Meera, thanks for sending this over! Before I begin, could you clarify these points?
                      </p>
                      <ol className="list-decimal list-inside space-y-1 text-[var(--ink)]">
                        {DEMO_RESULT_V1.questions.map((q) => (
                          <li key={q.id}>{q.question}</li>
                        ))}
                      </ol>
                      <p className="text-[var(--ink-muted)] text-xs pt-0.5">Thanks so much!</p>
                    </div>
                  </div>
                )}

                {step >= 5 && (
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-[var(--ink-muted)]">
                      Client (Meera) · 10:22 AM
                    </div>
                    <div className="rounded-[6px] bg-[var(--bg-paper)] border border-[var(--ink)]/30 px-3.5 py-3 text-sm text-[var(--ink)] leading-relaxed">
                      {PREVIEW_CLIENT_REPLY}
                    </div>
                  </div>
                )}

                {step === 7 && (
                  <div className="space-y-1 flex flex-col items-end">
                    <div className="text-xs font-semibold text-[var(--status-clear)]">
                      Builder (You) · 10:26 AM
                    </div>
                    <div className="rounded-[6px] bg-[var(--ink)] text-white px-3.5 py-3 text-xs sm:text-sm leading-relaxed max-w-[95%]">
                      Perfect — here is our Version 2 brief and checklist (7 of 8 confirmed; hosting &amp; domain noted as To be confirmed). Ready to begin!
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Right: BriefReady Workspace Snapshot */}
            <section
              aria-label="BriefReady live interface state"
              className="lg:col-span-7 neo-card p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--ink)]/20">
                <div>
                  <h3 className="font-serif text-2xl text-[var(--ink)]">
                    BriefReady Markup
                  </h3>
                  <p className="text-xs text-[var(--ink-muted)] tabular-nums">
                    {step === 1 && 'Waiting for the builder to paste Meera’s message...'}
                    {step === 2 && 'Original message pasted — ready to scan.'}
                    {step >= 3 && (
                      <span className="inline-flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-[var(--status-clear)]" aria-hidden="true" />
                        <span>
                          {activeResult.confirmedUniversalCount} of 8 confirmed ·{' '}
                          {activeResult.verification.verifiedCount} of{' '}
                          {activeResult.verification.attemptedCount} quotes verified in the original
                        </span>
                      </span>
                    )}
                  </p>
                </div>

                {canSwitchV2 && (
                  <div
                    role="group"
                    aria-label="Switch preview version"
                    className="inline-flex items-center p-0.5 bg-[var(--bg-paper)] border border-[var(--ink)] rounded-[6px]"
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewVersionOverride(1)}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-[4px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                        activeVersion === 1
                          ? 'bg-[var(--accent)] text-white'
                          : 'text-[var(--ink)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      v1
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewVersionOverride(2)}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-[4px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                        activeVersion === 2
                          ? 'bg-[var(--status-clear)] text-white'
                          : 'text-[var(--ink)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      v2
                    </button>
                  </div>
                )}
              </div>

              {step === 1 && (
                <div className="rounded-[6px] border border-dashed border-[var(--ink)]/45 bg-[var(--bg-paper)] p-8 text-center text-sm text-[var(--ink-muted)]">
                  Meera just sent her request in chat. Click <strong>Next</strong> to paste it into BriefReady.
                </div>
              )}

              {step === 2 && (
                <div className="space-y-3">
                  <div className="text-xs font-semibold text-[var(--ink)]">
                    Paste — Original message
                  </div>
                  <div className="rounded-[6px] border border-[var(--ink)]/30 bg-[var(--bg-paper)] p-4 text-xs sm:text-sm text-[var(--ink)] leading-relaxed">
                    {DEMO_REQUEST_TEXT}
                  </div>
                </div>
              )}

              {step >= 3 && (
                <div className="space-y-4">
                  <div className="h-2.5 w-full bg-[var(--bg-paper)] border border-[var(--ink)] rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        activeVersion === 2
                          ? 'bg-[var(--status-clear)]'
                          : 'bg-[var(--accent)]'
                      }`}
                      style={{
                        width: `${Math.round((activeResult.confirmedUniversalCount / 8) * 100)}%`,
                      }}
                    />
                  </div>

                  {step === 7 && activeVersion === 2 && (
                    <div className="rounded-[6px] border border-[var(--status-clear)] bg-[var(--bg-paper)] px-4 py-3 flex items-center gap-3">
                      <CheckCircle2 className="w-5 h-5 text-[var(--status-clear)] shrink-0" aria-hidden="true" />
                      <div>
                        <div className="text-sm font-semibold text-[var(--ink)]">
                          Both sides now agree before work begins.
                        </div>
                        <div className="text-xs text-[var(--ink-muted)]">
                          Version 2 brief is verified against Meera’s exact words.
                        </div>
                      </div>
                    </div>
                  )}

                  {activeVersion === 2 && activeResult.whatChanged && (
                    <div className="rounded-[6px] border border-[var(--ink)]/25 bg-[var(--bg-paper)] p-3.5 space-y-2">
                      <div className="text-xs font-semibold text-[var(--ink)]">
                        Version changes (v1 → v2) · +{activeResult.whatChanged.length} clarified
                      </div>
                      <ul className="space-y-1">
                        {activeResult.whatChanged.map((c, idx) => (
                          <li key={idx} className="text-xs flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-[var(--ink)]">{c.field}:</span>
                            <span className="text-[var(--ink-muted)] line-through decoration-[#D93A22] decoration-2 capitalize">
                              {c.from}
                            </span>
                            <ArrowRight className="w-3 h-3 text-[var(--accent)]" aria-hidden="true" />
                            <span className="text-[var(--status-clear)] font-semibold capitalize">
                              {c.to}
                            </span>
                            <span className="text-[var(--ink-muted)]">— {c.summary}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="grid sm:grid-cols-3 gap-2.5">
                    <div className="rounded-[6px] border border-[var(--status-clear)] bg-[var(--bg-paper)] p-3 space-y-1.5">
                      <div className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--status-clear)]">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Clear ({clearItems.length})</span>
                      </div>
                      <ul className="space-y-1.5 text-xs text-[var(--ink)]">
                        {clearItems.map((item) => (
                          <li key={item.id}>
                            <div className="font-medium">{item.point}</div>
                            <div className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--ink-muted)]">
                              <Check className="w-3 h-3 text-[var(--status-clear)] shrink-0" aria-hidden="true" />
                              <span>“{item.quote}”</span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="rounded-[6px] border border-[var(--status-unclear)] bg-[var(--bg-paper)] p-3 space-y-1.5">
                      <div className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--status-unclear-text)]">
                        <HelpCircle className="w-3.5 h-3.5 text-[var(--status-unclear)]" aria-hidden="true" />
                        <span>Unclear ({unclearItems.length})</span>
                      </div>
                      {unclearItems.length === 0 ? (
                        <p className="text-xs text-[var(--status-clear)]">None left</p>
                      ) : (
                        <ul className="space-y-1.5 text-xs text-[var(--ink)]">
                          {unclearItems.map((item) => (
                            <li key={item.id}>
                              <div className="font-medium">{item.point}</div>
                              <div className="font-mono text-[11px] text-[var(--ink-muted)]">
                                “{item.quote}”
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="rounded-[6px] border border-dashed border-[var(--status-missing)] bg-[var(--bg-card)] p-3 space-y-1.5">
                      <div className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--status-missing-text)]">
                        <AlertCircle className="w-3.5 h-3.5 text-[var(--status-missing)]" aria-hidden="true" />
                        <span>Missing ({missingItems.length})</span>
                      </div>
                      <ul className="space-y-1 text-xs text-[var(--ink)]">
                        {missingItems.map((item) => (
                          <li key={item.id} className="font-medium">
                            {item.point}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
