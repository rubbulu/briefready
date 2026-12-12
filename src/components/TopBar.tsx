import { Check, Eye, FlaskConical, FolderKanban, Loader2, PenLine } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import type { WorkspaceStep } from '../types/brief.ts';

interface TopBarProps {
  activeStep: WorkspaceStep;
  onSelectStep: (step: WorkspaceStep) => void;
  hasResult: boolean;
  onOpenPreview: () => void;
  saveStatus?: 'idle' | 'saving' | 'saved';
  onOpenProjectsDrawer?: () => void;
  onOpenDevTests?: () => void;
  showWorkspaceStepper?: boolean;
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
  saveStatus = 'idle',
  onOpenProjectsDrawer,
  onOpenDevTests,
  showWorkspaceStepper = true,
}: TopBarProps) {
  const prefersReducedMotion = useReducedMotion();
  const activeIdx = TOP_STEPS.findIndex((s) => s.id === activeStep);

  return (
    <header className="sticky top-0 z-40 bg-[var(--bg-paper)] border-b border-[var(--ink)] text-[var(--ink)]">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3 sm:gap-6">
        {/* Zone 1: Brand wordmark + mobile Projects toggle */}
        <div className="flex items-center gap-2.5 shrink-0">
          {onOpenProjectsDrawer && (
            <button
              type="button"
              onClick={onOpenProjectsDrawer}
              aria-label="Open saved projects"
              className="lg:hidden neo-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              <FolderKanban className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
              <span>Projects</span>
            </button>
          )}
          <a
            href="#top"
            className="inline-flex items-center gap-2 sm:gap-2.5 font-['Playfair_Display',Georgia,serif] font-extrabold text-[26px] sm:text-[32px] leading-none tracking-[0.02em] text-[var(--ink)] whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded"
          >
            <PenLine className="w-5 h-5 sm:w-6 sm:h-6 text-[var(--accent)]" aria-hidden="true" />
            <span>Onpoint</span>
          </a>
        </div>

        {/* Zone 2: Single 4-step workspace stepper (high-contrast, non-faded) */}
        {showWorkspaceStepper ? (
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
        ) : (
          <div className="hidden md:block" />
        )}

        {/* Zone 3: Autosave indicator + Walkthrough + Dev-only tests */}
        <div className="flex items-center gap-2 shrink-0">
          {saveStatus !== 'idle' && (
            <span
              aria-live="polite"
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] border border-[var(--ink)]/25 bg-[var(--bg-card)] text-[11px] font-semibold text-[var(--ink-muted)] whitespace-nowrap"
            >
              {saveStatus === 'saving' ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Check className="w-3 h-3 text-[var(--status-clear)]" aria-hidden="true" />
                  <span className="text-[var(--status-clear)]">Saved</span>
                </>
              )}
            </span>
          )}

          {import.meta.env?.DEV && onOpenDevTests && (
            <button
              type="button"
              onClick={onOpenDevTests}
              className="hidden sm:inline-flex neo-btn-secondary items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-semibold whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              title="Run dev-only storage verification suite"
            >
              <FlaskConical className="w-3.5 h-3.5 text-[var(--status-clear)]" aria-hidden="true" />
              <span>Dev Tests</span>
            </button>
          )}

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
