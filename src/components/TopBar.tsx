import { Check, Eye, PenLine } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import type { WorkspaceStep } from '../types/brief.ts';

interface TopBarProps {
  activeStep: WorkspaceStep;
  onSelectStep: (step: WorkspaceStep) => void;
  hasResult: boolean;
  onOpenPreview: () => void;
}

const TOP_STEPS: { id: WorkspaceStep; number: number; label: string }[] = [
  { id: 'paste', number: 1, label: 'Paste' },
  { id: 'review', number: 2, label: 'Review' },
  { id: 'brief', number: 3, label: 'Brief' },
  { id: 'questions', number: 4, label: 'Questions' },
];

export function TopBar({
  activeStep,
  onSelectStep,
  hasResult,
  onOpenPreview,
}: TopBarProps) {
  const prefersReducedMotion = useReducedMotion();
  const activeIdx = TOP_STEPS.findIndex((s) => s.id === activeStep);

  return (
    <header className="sticky top-0 z-40 bg-[var(--bg-paper)] border-b border-[var(--ink)] text-[var(--ink)]">
      <div className="max-w-[1100px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-6">
        {/* Zone 1: Brand wordmark */}
        <a
          href="#top"
          className="inline-flex items-center gap-2 sm:gap-2.5 font-['Playfair_Display',Georgia,serif] font-extrabold text-[26px] sm:text-[32px] leading-none tracking-[0.02em] text-[var(--ink)] whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded"
        >
          <PenLine className="w-5 h-5 sm:w-6 sm:h-6 text-[var(--accent)]" aria-hidden="true" />
          <span>Onpoint</span>
        </a>

        {/* Zone 2: Single 4-step workspace stepper (high-contrast, non-faded) */}
        <nav
          aria-label="Workspace steps"
          className="hidden md:flex items-center gap-1 bg-[var(--bg-card)] border border-[var(--ink)] rounded-[6px] p-1"
        >
          {TOP_STEPS.map((step, idx) => {
            const isCurrent = activeStep === step.id;
            const isDisabled = step.id !== 'paste' && !hasResult;
            const isCompleted = hasResult && idx < activeIdx;

            return (
              <button
                key={step.id}
                type="button"
                onClick={() => onSelectStep(step.id)}
                disabled={isDisabled}
                title={isDisabled ? 'Scan a client message first' : undefined}
                aria-current={isCurrent ? 'step' : undefined}
                className={`relative px-3.5 py-1.5 min-h-[36px] rounded-[4px] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                  isCurrent
                    ? 'text-[var(--ink-on-accent)]'
                    : isDisabled
                      ? 'text-[var(--ink-muted)] cursor-not-allowed'
                      : 'text-[var(--ink)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                {isCurrent && (
                  <motion.span
                    layoutId="topbar-step-pill"
                    transition={
                      prefersReducedMotion
                        ? { duration: 0 }
                        : { type: 'spring', stiffness: 360, damping: 30 }
                    }
                    className="absolute inset-0 bg-[var(--accent)] rounded-[4px]"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-[1] inline-flex items-center gap-1.5">
                  <span className="tabular-nums">
                    {isCompleted ? (
                      <Check
                        className="w-3.5 h-3.5 text-[var(--status-clear)]"
                        aria-hidden="true"
                      />
                    ) : (
                      `${step.number}.`
                    )}
                  </span>
                  <span>{step.label}</span>
                </span>
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single walkthrough action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onOpenPreview}
            className="neo-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-semibold whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            <Eye className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
            <span>Walkthrough</span>
          </button>
        </div>
      </div>
    </header>
  );
}
