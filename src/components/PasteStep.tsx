import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Eraser,
  HelpCircle,
  Loader2,
  PenLine,
  Play,
} from 'lucide-react';
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
} from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AnalysisResult, SamplePreset } from '../types/brief.ts';
import { RedPenGraphic } from './RedPenGraphic.tsx';

export const MAX_REQUEST_CHARS = 3000;

interface PasteStepProps {
  requestText: string;
  onChangeRequestText: (val: string) => void;
  samples: SamplePreset[];
  onSelectSample: (sample: SamplePreset) => void;
  onReview: () => void;
  onTryBakeryExample: () => void;
  onClear: () => void;
  onStartDemo: () => void;
  isLoading: boolean;
  isScanning: boolean;
  scanPreviewResult: AnalysisResult | null;
  hasResult: boolean;
  errorMessage: string | null;
  isDemoActive: boolean;
  waitingStatusMessage?: string;
  textareaRef?: React.RefObject<HTMLTextAreaElement | null>;
}

interface ScanToken {
  text: string;
  kind?: 'clear' | 'unclear';
  threshold: number; // 0..1 progress along scan
}

interface ScanMarginNote {
  id: string;
  kind: 'clear' | 'unclear' | 'missing';
  label: string;
  detail: string;
  threshold: number;
}

const VAGUE_WORDS_RE =
  /\b(modern|quickly|simple|professional|maybe|later|soon|asap|nice|clean|fun|flexible|affordable|reasonable|something|around|approx|possibly|some|etc)\b/gi;

const CLEAR_PHRASES_RE =
  /\b(website|bakery|menu page|contact page|online ordering|1 November|November|October|Friday|logo|posters|menus|flyers|video|wedding|subtitles|languages|pages|email|Instagram|Facebook|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*)\b/gi;

function buildScanTokens(text: string): ScanToken[] {
  const source = text.trim() || 'Client message';
  const matches: { start: number; end: number; kind: 'clear' | 'unclear' }[] = [];

  for (const m of source.matchAll(VAGUE_WORDS_RE)) {
    if (m.index !== undefined) {
      matches.push({ start: m.index, end: m.index + m[0].length, kind: 'unclear' });
    }
  }
  for (const m of source.matchAll(CLEAR_PHRASES_RE)) {
    if (m.index !== undefined) {
      const s = m.index;
      const e = s + m[0].length;
      const overlaps = matches.some((ex) => s < ex.end && e > ex.start);
      if (!overlaps) {
        matches.push({ start: s, end: e, kind: 'clear' });
      }
    }
  }

  matches.sort((a, b) => a.start - b.start);

  // If pasted text is custom without typical keywords, split sentence chunks smoothly so scan still shows highlights
  if (matches.length === 0) {
    const words = source.split(/(\s+)/);
    return words.map((w, idx) => {
      const progress = Math.min(0.92, (idx + 1) / Math.max(words.length, 1));
      const trimmed = w.trim();
      const isCandidate = trimmed.length >= 5 && idx % 6 === 0;
      return {
        text: w,
        kind: isCandidate ? (idx % 12 === 0 ? 'clear' : 'unclear') : undefined,
        threshold: progress * 0.85,
      };
    });
  }

  const tokens: ScanToken[] = [];
  let cursor = 0;
  const totalLen = Math.max(source.length, 1);

  for (const m of matches) {
    if (m.start > cursor) {
      tokens.push({
        text: source.slice(cursor, m.start),
        threshold: (cursor / totalLen) * 0.88,
      });
    }
    tokens.push({
      text: source.slice(m.start, m.end),
      kind: m.kind,
      threshold: Math.min(0.88, (m.start / totalLen) * 0.88 + 0.05),
    });
    cursor = m.end;
  }

  if (cursor < source.length) {
    tokens.push({
      text: source.slice(cursor),
      threshold: 0.9,
    });
  }

  return tokens;
}

function buildMarginNotes(
  text: string,
  scanPreviewResult: AnalysisResult | null,
): ScanMarginNote[] {
  if (scanPreviewResult) {
    const notes: ScanMarginNote[] = [];
    const clears = scanPreviewResult.items.filter((i) => i.status === 'clear').slice(0, 2);
    const unclears = scanPreviewResult.items.filter((i) => i.status === 'unclear').slice(0, 2);
    const missings = scanPreviewResult.items.filter((i) => i.status === 'missing').slice(0, 2);

    if (unclears[0]) {
      notes.push({
        id: `n-u0`,
        kind: 'unclear',
        label: 'vague wording',
        detail: unclears[0].point,
        threshold: 0.22,
      });
    }
    if (clears[0]) {
      notes.push({
        id: `n-c0`,
        kind: 'clear',
        label: 'clear fact',
        detail: clears[0].point,
        threshold: 0.42,
      });
    }
    if (unclears[1]) {
      notes.push({
        id: `n-u1`,
        kind: 'unclear',
        label: 'needs specifics',
        detail: unclears[1].point,
        threshold: 0.62,
      });
    }
    if (missings[0]) {
      notes.push({
        id: `n-m0`,
        kind: 'missing',
        label: 'missing gap',
        detail: missings[0].point,
        threshold: 0.78,
      });
    }
    if (missings[1]) {
      notes.push({
        id: `n-m1`,
        kind: 'missing',
        label: 'missing gap',
        detail: missings[1].point,
        threshold: 0.92,
      });
    }
    return notes;
  }

  const lower = text.toLowerCase();
  const hasBudget = /\b(budget|\$|rs|rupee|eur|gbp|usd|price|cost)\b/i.test(lower);
  const hasHosting = /\b(host|domain|server|dns)\b/i.test(lower);

  return [
    {
      id: 'heur-1',
      kind: 'unclear',
      label: 'vague',
      detail: 'subjective words flagged',
      threshold: 0.22,
    },
    {
      id: 'heur-2',
      kind: 'clear',
      label: 'clear',
      detail: 'explicit deliverables found',
      threshold: 0.45,
    },
    {
      id: 'heur-3',
      kind: 'missing',
      label: hasBudget ? 'check budget' : 'missing: budget',
      detail: hasBudget ? 'confirm total & milestones' : 'no price range stated',
      threshold: 0.72,
    },
    {
      id: 'heur-4',
      kind: 'missing',
      label: hasHosting ? 'check ownership' : 'missing: ownership',
      detail: 'approval & done criteria open',
      threshold: 0.9,
    },
  ];
}

export function ReviewSkeletonShimmer() {
  return (
    <div
      role="status"
      aria-label="Marking up client message"
      className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
    >
      <div className="lg:col-span-5 neo-card p-6 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-[var(--ink)]/20">
          <div className="h-5 w-40 rounded skeleton-shimmer" />
          <div className="h-6 w-20 rounded skeleton-shimmer" />
        </div>
        <div className="space-y-2.5 pt-1">
          <div className="h-4 w-full rounded skeleton-shimmer" />
          <div className="h-4 w-11/12 rounded skeleton-shimmer" />
          <div className="h-4 w-4/5 rounded skeleton-shimmer" />
          <div className="h-4 w-10/12 rounded skeleton-shimmer" />
          <div className="h-4 w-2/3 rounded skeleton-shimmer" />
        </div>
      </div>

      <div className="lg:col-span-7 space-y-4">
        {[1, 2, 3].map((n) => (
          <div key={n} className="neo-card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="h-5 w-28 rounded skeleton-shimmer" />
              <div className="h-5 w-10 rounded skeleton-shimmer" />
            </div>
            <div className="h-14 w-full rounded skeleton-shimmer" />
            <div className="h-14 w-full rounded skeleton-shimmer" />
          </div>
        ))}
      </div>
    </div>
  );
}

function TornEdgeTop() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 1200 18"
      preserveAspectRatio="none"
      className="block w-full h-[14px] sm:h-[18px] -mb-[1px]"
    >
      <path
        d="M0 18 L0 9 L28 4 L52 12 L84 3 L115 11 L148 5 L182 13 L216 4 L250 10 L288 3 L324 12 L360 5 L398 11 L436 4 L472 13 L512 5 L550 11 L590 3 L626 12 L664 4 L702 11 L740 5 L778 13 L816 4 L854 11 L892 3 L930 12 L968 5 L1006 11 L1044 4 L1082 13 L1120 5 L1158 11 L1182 4 L1200 9 L1200 18 Z"
        fill="#FFFFFF"
      />
      <path
        d="M0 9 L28 4 L52 12 L84 3 L115 11 L148 5 L182 13 L216 4 L250 10 L288 3 L324 12 L360 5 L398 11 L436 4 L472 13 L512 5 L550 11 L590 3 L626 12 L664 4 L702 11 L740 5 L778 13 L816 4 L854 11 L892 3 L930 12 L968 5 L1006 11 L1044 4 L1082 13 L1120 5 L1158 11 L1182 4 L1200 9"
        fill="none"
        stroke="#1A1A1A"
        strokeWidth="1.25"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export function PasteStep({
  requestText,
  onChangeRequestText,
  samples,
  onSelectSample,
  onReview,
  onTryBakeryExample,
  onClear,
  onStartDemo,
  isLoading,
  isScanning,
  scanPreviewResult,
  hasResult,
  errorMessage,
  isDemoActive,
  waitingStatusMessage = 'Scanning...',
  textareaRef,
}: PasteStepProps) {
  const prefersReducedMotion = useReducedMotion();
  const [sampleOpen, setSampleOpen] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);

  const sampleRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  // Desktop cursor-follow red pen dot inside the paper sheet
  const cursorX = useMotionValue(-40);
  const cursorY = useMotionValue(-40);
  const smoothX = useSpring(cursorX, { stiffness: 460, damping: 32 });
  const smoothY = useSpring(cursorY, { stiffness: 460, damping: 32 });
  const [cursorVisible, setCursorVisible] = useState(false);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (sampleRef.current && !sampleRef.current.contains(e.target as Node)) {
        setSampleOpen(false);
      }
    }
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') setSampleOpen(false);
    }
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);

  // Drive the 2-second scan progress timeline (0 -> 1)
  useEffect(() => {
    if (!isScanning) {
      setScanProgress(0);
      return;
    }
    if (prefersReducedMotion) {
      setScanProgress(1);
      return;
    }

    const start = performance.now();
    const durationMs = 1900;
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - start;
      const p = Math.min(1, elapsed / durationMs);
      setScanProgress(p);
      if (p < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isScanning, prefersReducedMotion]);

  const scanTokens = useMemo(() => buildScanTokens(requestText), [requestText]);
  const marginNotes = useMemo(
    () => buildMarginNotes(requestText, scanPreviewResult),
    [requestText, scanPreviewResult],
  );

  // Target counts for live counter during 2-second scan
  const targetCounts = useMemo(() => {
    if (scanPreviewResult) {
      return {
        clear: scanPreviewResult.items.filter((i) => i.status === 'clear').length,
        unclear: scanPreviewResult.items.filter((i) => i.status === 'unclear').length,
        missing: scanPreviewResult.items.filter((i) => i.status === 'missing').length,
      };
    }
    const tokenClear = Math.max(2, scanTokens.filter((t) => t.kind === 'clear').length);
    const tokenUnclear = Math.max(3, scanTokens.filter((t) => t.kind === 'unclear').length);
    return {
      clear: Math.min(tokenClear, 6),
      unclear: Math.min(tokenUnclear, 6),
      missing: 3,
    };
  }, [scanPreviewResult, scanTokens]);

  const liveClearCount = Math.round(targetCounts.clear * Math.min(1, scanProgress * 1.15));
  const liveUnclearCount = Math.round(targetCounts.unclear * Math.min(1, scanProgress * 1.1));
  const liveMissingCount = Math.round(targetCounts.missing * Math.max(0, (scanProgress - 0.35) / 0.65));

  const charCount = requestText.length;
  const isOverLimit = charCount > MAX_REQUEST_CHARS;
  const busy = isLoading || isScanning;

  const handleSheetMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (prefersReducedMotion || !sheetRef.current) return;
    const rect = sheetRef.current.getBoundingClientRect();
    cursorX.set(e.clientX - rect.left - 5);
    cursorY.set(e.clientY - rect.top - 5);
    if (!cursorVisible) setCursorVisible(true);
  };

  return (
    <section aria-labelledby="paste-step-heading" className="space-y-8">
      {/* Cinematic First-Screen Headline */}
      <div className="w-full pt-2 md:pt-14">
        <div className="mb-[20px]">
          <div className="inline-flex items-center gap-2.5 font-['Playfair_Display',Georgia,serif] font-extrabold text-[32px] sm:text-[44px] leading-[1.1] tracking-[0.02em] text-[var(--ink)]">
            <PenLine className="w-6 h-6 sm:w-7 sm:h-7 text-[var(--accent)] shrink-0" aria-hidden="true" />
            <span>Onpoint</span>
          </div>
          <p className="mt-1 font-sans font-normal text-[13px] text-[#7A7A7A]">
            Onpoint: briefs that never guess.
          </p>
        </div>

        <motion.h1
          id="paste-step-heading"
          initial={prefersReducedMotion ? false : { opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
          className="mb-[14px] text-left max-w-[18ch] font-serif font-normal text-[34px] sm:text-[clamp(34px,5vw,60px)] leading-[1.1] tracking-[-0.01em] text-[#1A1A1A] [text-wrap:balance]"
        >
          Paste the mess.
        </motion.h1>

        <motion.p
          initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
          className="font-sans font-normal text-[17px] md:text-[18px] leading-[1.5] text-[#5B5B5B] max-w-[52ch]"
        >
          We&apos;ll mark up what&apos;s clear, what&apos;s vague, and what&apos;s missing.
        </motion.p>
      </div>

      {/* Large Tilted Paper Sheet + Resting Red Pen */}
      <div className="flex items-center gap-6 lg:gap-10">
        <motion.div
          ref={sheetRef}
          onMouseEnter={() => setIsHovered(true)}
          onMouseLeave={() => {
            setIsHovered(false);
            setCursorVisible(false);
          }}
          onMouseMove={handleSheetMouseMove}
          initial={prefersReducedMotion ? { rotate: 0 } : { rotate: -1 }}
          animate={{
            rotate: prefersReducedMotion
              ? 0
              : isHovered || isFocused || isScanning
                ? 0
                : -1,
          }}
          transition={{ type: 'spring', stiffness: 220, damping: 24 }}
          className="relative flex-1 min-w-0 paper-sheet-shadow rounded-b-[10px]"
        >
          {/* Desktop Cursor-Follow Red Pen Dot */}
          {!prefersReducedMotion && (
            <motion.div
              aria-hidden="true"
              style={{ x: smoothX, y: smoothY }}
              animate={{ opacity: cursorVisible ? 0.92 : 0, scale: isScanning ? 1.35 : 1 }}
              transition={{ duration: 0.14 }}
              className="hidden md:block pointer-events-none absolute top-0 left-0 z-30 w-2.5 h-2.5 rounded-full bg-[#D93A22] ring-4 ring-[#D93A22]/20"
            />
          )}

          {/* Torn-Edge Paper Top */}
          <TornEdgeTop />

          {/* Paper Surface */}
          <div className="bg-[#FFFFFF] border-x border-b border-[var(--ink)] rounded-b-[10px] overflow-hidden">
            {/* Sheet Top Utility Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 sm:px-8 py-4 border-b border-[var(--ink)]/15 bg-[#FBF8F1]/65">
              <div className="flex items-center gap-3">
                <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#D93A22]" aria-hidden="true" />
                <span className="text-xs sm:text-sm font-semibold text-[var(--ink)]">
                  Client message sheet
                </span>
                {isScanning && (
                  <span
                    aria-live="polite"
                    className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold tabular-nums px-2.5 py-0.5 rounded bg-[var(--bg-subtle)] border border-[var(--ink)]/20"
                  >
                    <span className="text-[var(--status-clear)]">{liveClearCount} clear</span>
                    <span className="text-[var(--ink-muted)]">·</span>
                    <span className="text-[var(--status-unclear-text)]">{liveUnclearCount} vague</span>
                    <span className="text-[var(--ink-muted)]">·</span>
                    <span className="text-[var(--accent-text)]">{liveMissingCount} missing</span>
                  </span>
                )}
              </div>

              {!isDemoActive && !busy && (
                <div className="relative flex items-center gap-2" ref={sampleRef}>
                  <button
                    type="button"
                    onClick={() => setSampleOpen((prev) => !prev)}
                    aria-expanded={sampleOpen}
                    aria-haspopup="menu"
                    className="neo-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-semibold whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    <span>Load sample</span>
                    <ChevronDown className="w-3.5 h-3.5 text-[var(--ink)]" aria-hidden="true" />
                  </button>

                  {sampleOpen && (
                    <div
                      role="menu"
                      aria-label="Sample client requests"
                      className="neo-card-sm absolute right-0 top-full mt-2 w-72 py-1.5 z-40"
                    >
                      {samples.map((sample) => (
                        <button
                          key={sample.id}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onSelectSample(sample);
                            setSampleOpen(false);
                          }}
                          className="w-full text-left px-4 py-2.5 hover:bg-[var(--bg-subtle)] transition-colors focus:outline-none focus-visible:bg-[var(--bg-subtle)]"
                        >
                          <div className="text-sm font-semibold text-[var(--ink)]">
                            {sample.label}
                          </div>
                          <div className="text-xs text-[var(--ink-muted)] mt-0.5 line-clamp-2">
                            {sample.text}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Ruled Sheet Body OR Live 2-Second Red-Pen Scan */}
            <div className="relative">
              {/* Vertical Red Margin Line like a real notepad */}
              <div
                aria-hidden="true"
                className="hidden sm:block pointer-events-none absolute top-0 bottom-0 left-12 w-[1px] bg-[#D93A22]/30 z-[1]"
              />

              <AnimatePresence mode="wait">
                {isScanning ? (
                  <motion.div
                    key="scan-overlay"
                    initial={prefersReducedMotion ? false : { opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.18 }}
                    className="relative grid grid-cols-1 md:grid-cols-12 min-h-[290px]"
                  >
                    {/* Sweeping Red Marker Line */}
                    {!prefersReducedMotion && (
                      <motion.div
                        aria-hidden="true"
                        initial={{ top: '0%' }}
                        animate={{ top: '98%' }}
                        transition={{ duration: 1.85, ease: [0.22, 1, 0.36, 1] }}
                        className="pointer-events-none absolute left-0 right-0 z-20 flex items-center"
                      >
                        <div className="h-[2px] w-full bg-[#D93A22] shadow-[0_2px_10px_rgba(217,58,34,0.45)]" />
                      </motion.div>
                    )}

                    {/* Highlighted Text Pane */}
                    <div className="md:col-span-8 ruled-paper-lines px-6 sm:pl-16 sm:pr-8 py-6">
                      <p className="text-[18px] leading-[36px] text-[var(--ink)] whitespace-pre-wrap break-words">
                        {scanTokens.map((tok, idx) => {
                          if (!tok.kind) {
                            return <span key={idx}>{tok.text}</span>;
                          }
                          const lit = scanProgress >= tok.threshold;
                          const isClear = tok.kind === 'clear';
                          return (
                            <span key={idx} className="relative inline">
                              <motion.span
                                aria-hidden="true"
                                initial={false}
                                animate={{
                                  scaleX: lit ? 1 : 0,
                                  opacity: lit ? 1 : 0,
                                }}
                                transition={{
                                  duration: prefersReducedMotion ? 0 : 0.24,
                                  ease: [0.16, 1, 0.3, 1],
                                }}
                                style={{
                                  originX: 0,
                                  backgroundColor: isClear
                                    ? 'var(--marker-clear)'
                                    : 'var(--marker-unclear)',
                                  borderBottom: isClear
                                    ? '2px solid var(--status-clear)'
                                    : '2px solid var(--status-unclear)',
                                }}
                                className="absolute inset-x-0 bottom-0 top-0.5 rounded-[2px]"
                              />
                              <span className="relative z-[1] px-0.5 font-medium">
                                {tok.text}
                              </span>
                            </span>
                          );
                        })}
                      </p>
                    </div>

                    {/* Handwritten-Style Margin Notes Pop-In Column */}
                    <div className="md:col-span-4 border-t md:border-t-0 md:border-l border-[#D93A22]/35 bg-[#FBF8F1]/80 px-5 py-6 space-y-3">
                      <div className="text-xs font-semibold text-[var(--accent-text)] pb-1 border-b border-[#D93A22]/25">
                        Red-pen margin notes
                      </div>
                      <ul className="space-y-2.5">
                        {marginNotes.map((note) => {
                          const visible = scanProgress >= note.threshold;
                          return (
                            <motion.li
                              key={note.id}
                              initial={prefersReducedMotion ? false : { opacity: 0, x: 10 }}
                              animate={
                                visible
                                  ? { opacity: 1, x: 0 }
                                  : { opacity: 0.08, x: 10 }
                              }
                              transition={{
                                duration: prefersReducedMotion ? 0 : 0.24,
                                ease: [0.16, 1, 0.3, 1],
                              }}
                              className={`rounded-[5px] px-3 py-2 bg-[#FFFFFF] ${
                                note.kind === 'missing'
                                  ? 'border border-dashed border-[#D93A22]'
                                  : 'border border-[var(--ink)]/20'
                              }`}
                            >
                              <div className="flex items-center gap-1.5 font-serif italic text-base leading-tight">
                                {note.kind === 'clear' && (
                                  <>
                                    <CheckCircle2 className="w-3.5 h-3.5 text-[var(--status-clear)] shrink-0" aria-hidden="true" />
                                    <span className="text-[var(--status-clear)]">{note.label}</span>
                                  </>
                                )}
                                {note.kind === 'unclear' && (
                                  <>
                                    <HelpCircle className="w-3.5 h-3.5 text-[var(--status-unclear)] shrink-0" aria-hidden="true" />
                                    <span className="text-[var(--status-unclear-text)]">{note.label}</span>
                                  </>
                                )}
                                {note.kind === 'missing' && (
                                  <>
                                    <AlertCircle className="w-3.5 h-3.5 text-[#D93A22] shrink-0" aria-hidden="true" />
                                    <span className="text-[var(--accent-text)]">{note.label}</span>
                                  </>
                                )}
                              </div>
                              <div className="text-xs text-[var(--ink-muted)] mt-0.5 line-clamp-2">
                                {note.detail}
                              </div>
                            </motion.li>
                          );
                        })}
                      </ul>
                    </div>
                  </motion.div>
                ) : (
                  <motion.div
                    key="textarea-pane"
                    initial={false}
                    animate={{ opacity: 1 }}
                    className="ruled-paper-lines px-6 sm:pl-16 sm:pr-8 py-5"
                  >
                    <label htmlFor="client-request-input" className="sr-only">
                      Client project message
                    </label>
                    <textarea
                      ref={textareaRef}
                      id="client-request-input"
                      value={requestText}
                      onFocus={() => setIsFocused(true)}
                      onBlur={() => setIsFocused(false)}
                      onChange={(e) => onChangeRequestText(e.target.value)}
                      readOnly={isDemoActive || busy}
                      rows={7}
                      placeholder="Paste an email, WhatsApp chat, or messy voice-note transcript here..."
                      className="w-full bg-transparent text-[18px] leading-[36px] text-[var(--ink)] placeholder:text-[var(--ink-disabled)] focus:outline-none resize-y"
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Bottom Sheet Footer Controls */}
            <div className="border-t border-[var(--ink)]/15 bg-[#FBF8F1]/65 px-5 sm:px-8 py-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
                <span>
                  Sent only to extract and quote-verify your brief. Nothing is stored.
                </span>
                <span
                  className={`tabular-nums font-medium ${
                    charCount >= MAX_REQUEST_CHARS
                      ? 'text-[var(--status-unclear-text)] font-semibold'
                      : 'text-[var(--ink-muted)]'
                  }`}
                >
                  {charCount.toLocaleString()} / {MAX_REQUEST_CHARS.toLocaleString()}
                </span>
              </div>

              {(errorMessage || isOverLimit || (requestText.length > 0 && !requestText.trim())) && (
                <div
                  role="alert"
                  className="rounded-[6px] border border-dashed border-[var(--accent)] bg-[var(--bg-card)] px-4 py-3.5 text-sm text-[var(--ink)]"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertCircle
                      className="w-4 h-4 mt-0.5 text-[var(--accent)] shrink-0"
                      aria-hidden="true"
                    />
                    <div className="flex-1">
                      <p className="font-semibold text-[var(--accent-text)]">
                        {errorMessage ||
                          (isOverLimit
                            ? `Your message is ${charCount.toLocaleString()} characters, which is over the ${MAX_REQUEST_CHARS.toLocaleString()}-character limit. Please shorten it before scanning.`
                            : 'Only blank spaces detected — paste a client message with written words to scan.')}
                      </p>
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {errorMessage && (
                          <button
                            type="button"
                            onClick={onReview}
                            disabled={busy || !requestText.trim() || isOverLimit}
                            className="neo-btn-secondary px-3.5 py-1.5 text-xs font-semibold disabled:opacity-45 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                          >
                            Retry
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={onTryBakeryExample}
                          disabled={busy}
                          className="neo-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold disabled:opacity-45 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                        >
                          <Play className="w-3 h-3" aria-hidden="true" />
                          <span>Run the offline bakery demo</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {!isDemoActive && (
                <div className="flex flex-wrap items-center gap-3.5">
                  <button
                    type="button"
                    onClick={onReview}
                    disabled={busy || !requestText.trim() || isOverLimit}
                    className="neo-btn-primary inline-flex items-center justify-center gap-2.5 px-8 py-3.5 min-h-[54px] text-base font-semibold disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-paper)]"
                  >
                    {busy ? (
                      <>
                        <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
                        <span>{waitingStatusMessage}</span>
                      </>
                    ) : (
                      <>
                        <PenLine className="w-5 h-5" aria-hidden="true" />
                        <span>Mark it up</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={onTryBakeryExample}
                    disabled={busy}
                    className="neo-btn-secondary inline-flex items-center justify-center gap-2 px-5 py-3.5 min-h-[54px] text-sm sm:text-base font-semibold disabled:opacity-45 whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    <span>Try the bakery example</span>
                    <ArrowRight className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={onClear}
                    disabled={busy || (!requestText && !hasResult)}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-3 min-h-[54px] text-sm font-semibold text-[var(--ink-muted)] hover:text-[var(--ink)] disabled:opacity-35 disabled:cursor-not-allowed whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-[6px]"
                  >
                    <Eraser className="w-4 h-4" aria-hidden="true" />
                    <span>Clear</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </motion.div>

        {/* Red Pen Illustration Resting Beside Paper Sheet */}
        <div className="hidden lg:flex w-20 shrink-0 items-center justify-center">
          <RedPenGraphic active={isHovered || isFocused || isScanning} />
        </div>
      </div>

      {isLoading && !isScanning && <ReviewSkeletonShimmer />}
    </section>
  );
}
