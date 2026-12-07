import { ClipboardPaste, FileCheck2, FileText, MessageSquare } from 'lucide-react';
import type { WorkspaceStep } from '../types/brief.ts';

interface MobileBottomTabBarProps {
  activeStep: WorkspaceStep;
  onSelectStep: (step: WorkspaceStep) => void;
  hasResult: boolean;
}

const MOBILE_TABS: {
  id: WorkspaceStep;
  label: string;
  Icon: typeof ClipboardPaste;
}[] = [
  { id: 'paste', label: 'Message', Icon: ClipboardPaste },
  { id: 'review', label: 'Review', Icon: FileCheck2 },
  { id: 'brief', label: 'Brief', Icon: FileText },
  { id: 'questions', label: 'Questions', Icon: MessageSquare },
];

export function MobileBottomTabBar({
  activeStep,
  onSelectStep,
  hasResult,
}: MobileBottomTabBarProps) {
  return (
    <nav
      aria-label="Mobile workspace tabs"
      className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-[var(--bg-paper)] border-t border-[var(--ink)] px-2 py-1.5"
    >
      <div className="grid grid-cols-4 gap-1.5 max-w-md mx-auto">
        {MOBILE_TABS.map(({ id, label, Icon }) => {
          const isCurrent = activeStep === id;
          const isDisabled = id !== 'paste' && !hasResult;

          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectStep(id)}
              disabled={isDisabled}
              aria-current={isCurrent ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 py-1.5 min-h-[46px] rounded-[6px] text-[11px] font-semibold transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                isCurrent
                  ? 'bg-[var(--accent)] text-[var(--ink-on-accent)] border border-[var(--ink)]'
                  : isDisabled
                    ? 'text-[var(--ink-muted)] cursor-not-allowed'
                    : 'text-[var(--ink)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
