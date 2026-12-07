import { ArrowRight, ChevronLeft, ChevronRight, Pause, Play, X } from 'lucide-react';
import { DEMO_STEPS } from '../data/samplesAndScripts.ts';

interface DemoControlBarProps {
  currentStep: number;
  isPlaying: boolean;
  isCompleted: boolean;
  speed: 1 | 1.5 | 2;
  onTogglePlay: () => void;
  onNext: () => void;
  onBack: () => void;
  onCycleSpeed: () => void;
  onExit: () => void;
  onTryOwn: () => void;
}

export function DemoControlBar({
  currentStep,
  isPlaying,
  isCompleted,
  speed,
  onTogglePlay,
  onNext,
  onBack,
  onCycleSpeed,
  onExit,
  onTryOwn,
}: DemoControlBarProps) {
  const stepInfo = DEMO_STEPS.find((s) => s.step === currentStep) ?? DEMO_STEPS[0];

  return (
    <div
      role="region"
      aria-label="Demo playback controls"
      className="neo-card fixed bottom-16 md:bottom-5 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1.5rem)] max-w-3xl px-4 py-3"
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-xs text-[var(--accent-text)] font-semibold tabular-nums">
            <span>Guided Demo</span>
            <span aria-hidden="true">·</span>
            <span>Step {currentStep} of 6</span>
          </div>
          <p className="text-sm font-medium text-[var(--ink)] mt-0.5 leading-snug">
            {isCompleted
              ? 'Demo complete — ready to paste your own client request?'
              : stepInfo.caption}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {isCompleted ? (
            <button
              type="button"
              onClick={onTryOwn}
              className="neo-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-semibold whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              <span>Paste your own</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onBack}
                disabled={currentStep <= 1}
                aria-label="Previous demo step"
                className="neo-btn-secondary inline-flex items-center gap-1 px-2.5 py-2 min-h-[38px] text-xs font-semibold disabled:opacity-40 whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Back</span>
              </button>

              <button
                type="button"
                onClick={onTogglePlay}
                aria-label={isPlaying ? 'Pause demo' : 'Play demo'}
                className="neo-btn-primary inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-semibold whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                {isPlaying ? (
                  <>
                    <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Pause</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Play</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={onNext}
                disabled={currentStep >= 6}
                aria-label="Next demo step"
                className="neo-btn-secondary inline-flex items-center gap-1 px-2.5 py-2 min-h-[38px] text-xs font-semibold disabled:opacity-40 whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={onCycleSpeed}
                aria-label={`Change playback speed, currently ${speed}x`}
                className="neo-btn-secondary px-2.5 py-2 min-h-[38px] text-xs font-semibold tabular-nums whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                {speed}x
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onExit}
            aria-label="Exit demo"
            className="inline-flex items-center gap-1 px-2.5 py-2 min-h-[38px] text-xs font-semibold text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] rounded-[6px] transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Exit</span>
          </button>
        </div>
      </div>
    </div>
  );
}
