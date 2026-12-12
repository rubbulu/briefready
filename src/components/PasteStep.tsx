import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eraser,
  FileUp,
  HelpCircle,
  Loader2,
  Mic,
  PenLine,
  Play,
  Square,
  Upload,
  X,
} from 'lucide-react';
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
} from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AnalysisResult, SamplePreset } from '../types/brief.ts';
import {
  MAX_INGEST_CHARS,
  buildWhatsAppTextForSender,
  truncateAtParagraphBoundary,
  type IngestSuccessPayload,
} from '../utils/textIngest.ts';
import { MAX_SCAN_CHARS } from '../utils/scanLimits.ts';
import type { IngestLogMeta } from '../utils/workspaceLogic.ts';
import { RedPenGraphic } from './RedPenGraphic.tsx';

export const MAX_REQUEST_CHARS = MAX_SCAN_CHARS;
const MAX_CLIENT_DOC_BYTES = 5 * 1024 * 1024;
const MAX_CLIENT_AUDIO_BYTES = 4 * 1024 * 1024;
const MAX_RECORDING_SECONDS = 180;
const ACCEPTED_FILE_EXTENSIONS = new Set([
  '.txt',
  '.eml',
  '.zip',
  '.pdf',
  '.mp3',
  '.wav',
  '.ogg',
  '.webm',
  '.m4a',
]);
const AUDIO_RECORDING_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/ogg',
];

async function collectAndLogMicDiagnostics(
  errorName: string,
  errorMessage: string,
): Promise<string> {
  const inFrame = typeof window !== 'undefined' ? window.self !== window.top : false;

  let permissionState = 'unsupported';
  if (
    typeof navigator !== 'undefined' &&
    navigator.permissions &&
    typeof navigator.permissions.query === 'function'
  ) {
    try {
      const status = await navigator.permissions.query({
        name: 'microphone' as PermissionName,
      });
      permissionState = status.state;
    } catch (permErr) {
      permissionState = permErr instanceof Error ? `error:${permErr.name}` : 'query-error';
    }
  }

  let policyAllows = 'unsupported';
  if (typeof document !== 'undefined') {
    const docWithPolicy = document as Document & {
      permissionsPolicy?: { allowsFeature?: (feature: string) => boolean };
      featurePolicy?: { allowsFeature?: (feature: string) => boolean };
    };
    try {
      if (typeof docWithPolicy.permissionsPolicy?.allowsFeature === 'function') {
        policyAllows = String(docWithPolicy.permissionsPolicy.allowsFeature('microphone'));
      } else if (typeof docWithPolicy.featurePolicy?.allowsFeature === 'function') {
        policyAllows = String(docWithPolicy.featurePolicy.allowsFeature('microphone'));
      }
    } catch (policyErr) {
      policyAllows = policyErr instanceof Error ? `error:${policyErr.name}` : 'policy-error';
    }
  }

  console.warn('[Record voice note] Microphone diagnostics:', {
    errorName,
    errorMessage,
    inFrame,
    permissionState,
    policyAllows,
  });

  return `error.name=${errorName || 'none'} · error.message=${errorMessage || 'none'} · inFrame=${String(inFrame)} · micPermission=${permissionState} · allowsFeature(microphone)=${policyAllows}`;
}

function formatRecordingTimer(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function getFileExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot >= 0 ? fileName.slice(dot).toLowerCase() : '';
}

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
  onApplyIngest?: (
    text: string,
    sourceLabel: string,
    ingestMeta: IngestLogMeta,
    runScanImmediately?: boolean,
  ) => void;
  readOnly?: boolean;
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
        id: 'n-u0',
        kind: 'unclear',
        label: 'vague wording',
        detail: unclears[0].point,
        threshold: 0.22,
      });
    }
    if (clears[0]) {
      notes.push({
        id: 'n-c0',
        kind: 'clear',
        label: 'clear fact',
        detail: clears[0].point,
        threshold: 0.42,
      });
    }
    if (unclears[1]) {
      notes.push({
        id: 'n-u1',
        kind: 'unclear',
        label: 'needs specifics',
        detail: unclears[1].point,
        threshold: 0.62,
      });
    }
    if (missings[0]) {
      notes.push({
        id: 'n-m0',
        kind: 'missing',
        label: 'missing gap',
        detail: missings[0].point,
        threshold: 0.78,
      });
    }
    if (missings[1]) {
      notes.push({
        id: 'n-m1',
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
  isLoading,
  isScanning,
  scanPreviewResult,
  hasResult,
  errorMessage,
  isDemoActive,
  waitingStatusMessage = 'Scanning...',
  textareaRef,
  onApplyIngest,
  readOnly = false,
}: PasteStepProps) {
  const prefersReducedMotion = useReducedMotion();
  const [sampleOpen, setSampleOpen] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);

  // Task B ingestion state
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isIngesting, setIsIngesting] = useState(false);
  const [ingestActionLabel, setIngestActionLabel] = useState<string>('Extracting text...');
  const [ingestError, setIngestError] = useState<string | null>(null);
  const [ingestDebugInfo, setIngestDebugInfo] = useState<string | null>(null);
  const [ingestPayload, setIngestPayload] = useState<IngestSuccessPayload | null>(null);
  const [ingestReviewText, setIngestReviewText] = useState('');
  const [selectedWaSender, setSelectedWaSender] = useState<string>('');
  const [showRemovedParts, setShowRemovedParts] = useState(false);

  // Voice recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);

  const sampleRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const audioUploadInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordedChunksRef = useRef<BlobPart[]>([]);
  const recordingTimerRef = useRef<number | null>(null);
  const recordingStartMsRef = useRef<number>(0);
  const cancelRecordingFlagRef = useRef<boolean>(false);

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

  const cleanupRecordingResources = useCallback(() => {
    if (recordingTimerRef.current) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      cancelRecordingFlagRef.current = true;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore
        }
      }
      cleanupRecordingResources();
    };
  }, [cleanupRecordingResources]);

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
  const liveMissingCount = Math.round(
    targetCounts.missing * Math.max(0, (scanProgress - 0.35) / 0.65),
  );

  const charCount = requestText.length;
  const isOverLimit = charCount > MAX_REQUEST_CHARS;
  const overLimitCutPreview = useMemo(() => {
    if (!isOverLimit) return null;
    const res = truncateAtParagraphBoundary(requestText, MAX_REQUEST_CHARS);
    return {
      text: res.text,
      cutChars: Math.max(0, requestText.length - res.text.length),
      keptLength: res.text.length,
    };
  }, [isOverLimit, requestText]);
  const busy = isLoading || isScanning;
  const controlsDisabled = isDemoActive || busy || readOnly || isIngesting;

  const focusPasteTextarea = useCallback(() => {
    window.setTimeout(() => {
      textareaRef?.current?.focus();
    }, 40);
  }, [textareaRef]);

  const handlePasteTextInstead = useCallback(() => {
    setIngestError(null);
    setIngestDebugInfo(null);
    setIngestPayload(null);
    setIngestReviewText('');
    setSelectedWaSender('');
    setShowRemovedParts(false);
    focusPasteTextarea();
  }, [focusPasteTextarea]);

  const uploadBlobForIngest = useCallback(
    async (file: File | Blob, fileName: string, options?: { durationSec?: number; isAudio?: boolean }) => {
      setIngestDebugInfo(null);
      const ext = getFileExtension(fileName);
      if (!ACCEPTED_FILE_EXTENSIONS.has(ext)) {
        setIngestError(
          'Unsupported file type. Upload .txt, .eml, .zip (WhatsApp export), .pdf, or audio (.mp3, .wav, .ogg, .webm, .m4a).',
        );
        return;
      }

      if (file.size === 0) {
        setIngestError('This file is empty. Please choose another file or paste text instead.');
        return;
      }

      const isAudioFile =
        options?.isAudio || ['.webm', '.ogg', '.mp3', '.wav', '.m4a'].includes(ext);
      if (isAudioFile && file.size > MAX_CLIENT_AUDIO_BYTES) {
        setIngestError(
          'Audio files must be 4 MB or smaller. Record a shorter voice note or paste text instead.',
        );
        return;
      }
      if (!isAudioFile && file.size > MAX_CLIENT_DOC_BYTES) {
        setIngestError(
          'Document files must be 5 MB or smaller. Upload a smaller file or paste text instead.',
        );
        return;
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setIngestError(
          isAudioFile
            ? 'You appear to be offline — voice transcription requires an internet connection. Paste text instead.'
            : 'You appear to be offline. Reconnect or paste text instead.',
        );
        return;
      }

      setIngestError(null);
      setIngestDebugInfo(null);
      setIsIngesting(true);
      setIngestActionLabel(
        isAudioFile ? 'Transcribing voice note...' : `Reading ${fileName}...`,
      );

      try {
        const formData = new FormData();
        formData.append('file', file, fileName);
        if (typeof options?.durationSec === 'number') {
          formData.append('durationSec', String(Math.round(options.durationSec)));
        }

        const res = await fetch('/api/ingest', {
          method: 'POST',
          body: formData,
        });

        const raw = await res.text();
        let data: Record<string, unknown> | null = null;
        if (raw) {
          try {
            data = JSON.parse(raw) as Record<string, unknown>;
          } catch {
            data = null;
          }
        }

        if (!res.ok) {
          const msg =
            typeof data?.message === 'string' && data.message.trim()
              ? data.message.trim()
              : typeof data?.error === 'string' && data.error.trim()
                ? data.error.trim()
                : `Could not read this file (${res.status}). Please paste text instead.`;
          setIngestError(msg);
          return;
        }

        if (!data || data.ok !== true || typeof data.text !== 'string') {
          setIngestError('Received an unexpected response while reading this file. Please paste text instead.');
          return;
        }

        const payload = data as unknown as IngestSuccessPayload;
        setIngestPayload(payload);
        setShowRemovedParts(false);

        if (payload.kind === 'whatsapp' && payload.whatsapp) {
          const onlySender =
            payload.whatsapp.senders.length === 1 ? payload.whatsapp.senders[0] : '';
          setSelectedWaSender(onlySender);
        } else {
          setSelectedWaSender('');
        }
        setIngestReviewText(payload.text);
      } catch (err: unknown) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setIngestError('You appear to be offline. Please paste text instead.');
        } else if (err instanceof TypeError) {
          setIngestError('Network error while uploading the file. Check your connection or paste text instead.');
        } else {
          setIngestError('Could not process this file right now. Please paste text instead.');
        }
      } finally {
        setIsIngesting(false);
      }
    },
    [],
  );

  const stopRecording = useCallback((cancel = false) => {
    cancelRecordingFlagRef.current = cancel;
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        cleanupRecordingResources();
      }
    } else {
      cleanupRecordingResources();
    }
    setIsRecording(false);
  }, [cleanupRecordingResources]);

  const startRecording = useCallback(async () => {
    if (controlsDisabled || isRecording) return;
    setIngestError(null);
    setIngestDebugInfo(null);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      const diag = await collectAndLogMicDiagnostics(
        'MissingMediaDevices',
        'navigator.mediaDevices.getUserMedia is unavailable',
      );
      setIngestDebugInfo(diag);
      setIngestError('Recording needs a secure page. Open the app in its own tab');
      return;
    }

    if (typeof MediaRecorder === 'undefined') {
      const diag = await collectAndLogMicDiagnostics(
        'MissingMediaRecorder',
        'MediaRecorder is not supported in this browser',
      );
      setIngestDebugInfo(diag);
      setIngestError(
        'Voice recording is not supported in this browser. Upload an audio file or paste text instead.',
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const supportedMime = AUDIO_RECORDING_MIME_CANDIDATES.find((m) => {
        try {
          return typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(m);
        } catch {
          return false;
        }
      });

      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);

      recordedChunksRef.current = [];
      cancelRecordingFlagRef.current = false;
      recordingStartMsRef.current = Date.now();
      setRecordingSec(0);
      setIsRecording(true);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };

      recorder.onerror = () => {
        cleanupRecordingResources();
        setIsRecording(false);
        setIngestError('Microphone recording encountered an error. Please try again or paste text instead.');
      };

      recorder.onstop = () => {
        const elapsedSec = Math.max(
          1,
          Math.round((Date.now() - recordingStartMsRef.current) / 1000),
        );
        const wasCancelled = cancelRecordingFlagRef.current;
        const mimeType = recorder.mimeType || supportedMime || 'audio/webm';
        const blob = new Blob(recordedChunksRef.current, { type: mimeType });
        recordedChunksRef.current = [];
        cleanupRecordingResources();
        setIsRecording(false);

        if (wasCancelled) return;
        if (blob.size === 0) {
          setIngestError('No audio was captured from your microphone. Please try again or paste text instead.');
          return;
        }

        const lowerMime = mimeType.toLowerCase();
        const ext = lowerMime.includes('mp4')
          ? '.m4a'
          : lowerMime.includes('ogg')
            ? '.ogg'
            : '.webm';
        void uploadBlobForIngest(blob, `voice-note${ext}`, {
          durationSec: Math.min(elapsedSec, MAX_RECORDING_SECONDS),
          isAudio: true,
        });
      };

      recorder.start(500);
      recordingTimerRef.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - recordingStartMsRef.current) / 1000);
        setRecordingSec(Math.min(MAX_RECORDING_SECONDS, elapsed));
        if (elapsed >= MAX_RECORDING_SECONDS) {
          stopRecording(false);
        }
      }, 250);
    } catch (err: unknown) {
      cleanupRecordingResources();
      setIsRecording(false);
      const errName =
        err instanceof DOMException || err instanceof Error ? err.name : 'UnknownError';
      const errMessage =
        err instanceof Error ? err.message : typeof err === 'string' ? err : '';
      const diag = await collectAndLogMicDiagnostics(errName, errMessage);
      setIngestDebugInfo(diag);

      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setIngestError(
          'Microphone is blocked here. Open the app in its own tab, or click the lock icon, set Microphone to Allow and reload',
        );
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setIngestError('No microphone was found. Connect one or upload an audio file');
      } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
        setIngestError('The microphone is in use by another app');
      } else {
        setIngestError(
          errMessage
            ? `Could not start microphone recording: ${errMessage}`
            : 'Could not start microphone recording. Check your mic settings or paste text instead.',
        );
      }
    }
  }, [cleanupRecordingResources, controlsDisabled, isRecording, stopRecording, uploadBlobForIngest]);

  const handleChangeWhatsAppSender = (sender: string) => {
    setSelectedWaSender(sender);
    if (!ingestPayload?.whatsapp) return;
    const combined = buildWhatsAppTextForSender(
      ingestPayload.whatsapp.messages,
      sender || null,
    );
    const trunc = truncateAtParagraphBoundary(combined, MAX_INGEST_CHARS);
    setIngestReviewText(trunc.text);
  };

  const resolvedSourceChip = useMemo(() => {
    if (!ingestPayload) return '';
    if (ingestPayload.kind === 'whatsapp' && selectedWaSender) {
      return `From WhatsApp export · ${selectedWaSender}`;
    }
    return ingestPayload.sourceChip;
  }, [ingestPayload, selectedWaSender]);

  const reviewWarnings = useMemo(() => {
    if (!ingestPayload) return [];
    const list: string[] = [];
    if (ingestPayload.kind === 'audio') {
      list.push('Transcribed by AI, may contain errors');
    }
    if (ingestPayload.kind === 'whatsapp' && ingestPayload.whatsapp) {
      if (ingestPayload.whatsapp.senders.length > 1 && !selectedWaSender) {
        list.push('Pick which sender is the client below to isolate their messages.');
      }
      if (
        ingestPayload.whatsapp.skippedSystemCount > 0 ||
        ingestPayload.whatsapp.skippedMediaCount > 0
      ) {
        list.push(
          `Skipped ${ingestPayload.whatsapp.skippedSystemCount} system line${ingestPayload.whatsapp.skippedSystemCount === 1 ? '' : 's'} and ${ingestPayload.whatsapp.skippedMediaCount} media placeholder${ingestPayload.whatsapp.skippedMediaCount === 1 ? '' : 's'}.`,
        );
      }
      const rawCombined = buildWhatsAppTextForSender(
        ingestPayload.whatsapp.messages,
        selectedWaSender || null,
      );
      const dynamicTrunc = truncateAtParagraphBoundary(rawCombined, MAX_INGEST_CHARS);
      if (dynamicTrunc.warning) list.push(dynamicTrunc.warning);
      return list;
    }

    for (const w of ingestPayload.warnings) {
      if (ingestPayload.kind === 'audio' && w === 'Transcribed by AI, may contain errors') {
        continue;
      }
      list.push(w);
    }
    return list;
  }, [ingestPayload, selectedWaSender]);

  const applyIngestReview = (runScanImmediately: boolean) => {
    if (!ingestPayload) return;
    const finalText = ingestReviewText.trim();
    if (!finalText) {
      setIngestError('Review text is empty. Paste or keep some text before applying.');
      return;
    }

    const meta: IngestLogMeta = {
      kind: ingestPayload.kind,
      fileName: ingestPayload.fileName,
      sourceChip: resolvedSourceChip,
      charCount: finalText.length,
      truncated: ingestPayload.truncation.truncated,
      cutChars: ingestPayload.truncation.cutChars,
      ...(ingestPayload.kind === 'whatsapp' && selectedWaSender
        ? { selectedSender: selectedWaSender }
        : {}),
      ...(reviewWarnings.length > 0 ? { warnings: reviewWarnings } : {}),
    };

    if (onApplyIngest) {
      onApplyIngest(finalText, resolvedSourceChip, meta, runScanImmediately);
    } else {
      onChangeRequestText(finalText);
      if (runScanImmediately && finalText.length <= MAX_REQUEST_CHARS) {
        onReview();
      }
    }

    setIngestPayload(null);
    setIngestReviewText('');
    setSelectedWaSender('');
    setShowRemovedParts(false);
    setIngestError(null);
    setIngestDebugInfo(null);
  };

  const handleSheetMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (prefersReducedMotion || !sheetRef.current) return;
    const rect = sheetRef.current.getBoundingClientRect();
    cursorX.set(e.clientX - rect.left - 5);
    cursorY.set(e.clientY - rect.top - 5);
    if (!cursorVisible) setCursorVisible(true);
  };

  const handleSheetDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (controlsDisabled || isRecording) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDraggingFile) setIsDraggingFile(true);
  };

  const handleSheetDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!sheetRef.current) return;
    const related = e.relatedTarget as Node | null;
    if (!related || !sheetRef.current.contains(related)) {
      setIsDraggingFile(false);
    }
  };

  const handleSheetDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    if (controlsDisabled || isRecording) return;
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    void uploadBlobForIngest(file, file.name);
  };

  const reviewCharCount = ingestReviewText.length;
  const reviewOverAnalyzeLimit = reviewCharCount > MAX_REQUEST_CHARS;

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
          onDragOver={handleSheetDragOver}
          onDragLeave={handleSheetDragLeave}
          onDrop={handleSheetDrop}
          initial={prefersReducedMotion ? { rotate: 0 } : { rotate: -1 }}
          animate={{
            rotate: prefersReducedMotion
              ? 0
              : isHovered || isFocused || isScanning || isDraggingFile || Boolean(ingestPayload)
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

          {/* Drag-and-Drop Overlay */}
          {isDraggingFile && !controlsDisabled && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-40 rounded-b-[10px] border-2 border-dashed border-[#D93A22] bg-[#FBF8F1]/90 flex flex-col items-center justify-center gap-2 p-6 text-center"
            >
              <FileUp className="w-8 h-8 text-[#D93A22]" />
              <p className="font-serif text-2xl text-[var(--ink)]">Drop client file here</p>
              <p className="text-xs text-[var(--ink-muted)]">
                .txt, .eml email, WhatsApp .txt or .zip, text .pdf (up to 5 MB), or voice note (up to 4 MB)
              </p>
            </div>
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

              {!isDemoActive && !busy && !readOnly && (
                <div className="relative flex flex-wrap items-center gap-2" ref={sampleRef}>
                  <label
                    className={`neo-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-semibold whitespace-nowrap focus-within:ring-2 focus-within:ring-[var(--accent)] ${
                      isIngesting || isRecording
                        ? 'opacity-45 cursor-not-allowed'
                        : 'cursor-pointer'
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                    <span>Choose file</span>
                    <input
                      ref={uploadInputRef}
                      type="file"
                      disabled={isIngesting || isRecording}
                      accept=".txt,.eml,.zip,.pdf,.mp3,.wav,.ogg,.webm,.m4a,text/plain,message/rfc822,application/pdf,application/zip,audio/*"
                      className="sr-only"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        try {
                          await uploadBlobForIngest(file, file.name);
                        } finally {
                          if (uploadInputRef.current) uploadInputRef.current.value = '';
                        }
                      }}
                    />
                  </label>

                  {!isRecording ? (
                    <button
                      type="button"
                      disabled={isIngesting}
                      onClick={() => void startRecording()}
                      className="neo-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-semibold whitespace-nowrap disabled:opacity-45 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    >
                      <Mic className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                      <span>Record voice note</span>
                    </button>
                  ) : (
                    <div className="inline-flex items-center gap-2 rounded-[6px] border border-[var(--accent)] bg-[var(--bg-card)] px-2.5 py-1">
                      <span className="inline-block w-2 h-2 rounded-full bg-[#D93A22] animate-pulse" aria-hidden="true" />
                      <span
                        aria-live="polite"
                        className="text-xs font-mono font-semibold tabular-nums text-[var(--accent-text)]"
                      >
                        {formatRecordingTimer(recordingSec)} / 03:00
                      </span>
                      <button
                        type="button"
                        onClick={() => stopRecording(false)}
                        className="neo-btn-primary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-[4px]"
                      >
                        <Square className="w-3 h-3" aria-hidden="true" />
                        <span>Stop &amp; transcribe</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => stopRecording(true)}
                        aria-label="Cancel voice recording"
                        className="p-1 text-xs text-[var(--ink-muted)] hover:text-[var(--ink)] rounded"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  <label
                    className={`neo-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-semibold whitespace-nowrap focus-within:ring-2 focus-within:ring-[var(--accent)] ${
                      isIngesting || isRecording
                        ? 'opacity-45 cursor-not-allowed'
                        : 'cursor-pointer'
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                    <span>Upload audio file</span>
                    <input
                      ref={audioUploadInputRef}
                      type="file"
                      disabled={isIngesting || isRecording}
                      accept=".mp3,.wav,.ogg,.webm,.m4a,audio/*"
                      className="sr-only"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        try {
                          await uploadBlobForIngest(file, file.name, { isAudio: true });
                        } finally {
                          if (audioUploadInputRef.current) audioUploadInputRef.current.value = '';
                        }
                      }}
                    />
                  </label>

                  <button
                    type="button"
                    disabled={isIngesting || isRecording}
                    onClick={() => setSampleOpen((prev) => !prev)}
                    aria-expanded={sampleOpen}
                    aria-haspopup="menu"
                    className="neo-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-semibold whitespace-nowrap disabled:opacity-45 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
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
                            setIngestPayload(null);
                            setIngestError(null);
                            setIngestDebugInfo(null);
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

            {/* Ingestion Progress / Friendly Error Banner */}
            {(isIngesting || ingestError) && (
              <div className="px-5 sm:px-8 pt-4 space-y-3 bg-[#FFFFFF]">
                {isIngesting && (
                  <div
                    role="status"
                    className="rounded-[6px] border border-[var(--ink)]/30 bg-[var(--bg-paper)] px-4 py-3 flex items-center gap-2.5 text-sm font-medium text-[var(--ink)]"
                  >
                    <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)] shrink-0" aria-hidden="true" />
                    <span>{ingestActionLabel}</span>
                  </div>
                )}

                {ingestError && (
                  <div
                    role="alert"
                    className="rounded-[6px] border border-dashed border-[var(--accent)] bg-[var(--bg-paper)] px-4 py-3.5 text-sm text-[var(--ink)] space-y-2.5"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 mt-0.5 text-[var(--accent)] shrink-0" aria-hidden="true" />
                      <div className="flex-1 space-y-2">
                        <p className="font-semibold text-[var(--accent-text)]">{ingestError}</p>
                        {ingestDebugInfo && (
                          <p className="text-[11px] font-mono text-[var(--ink-muted)] break-all">
                            {ingestDebugInfo}
                          </p>
                        )}
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={handlePasteTextInstead}
                            className="neo-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-[4px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                          >
                            <span>Paste text instead</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIngestError(null);
                              setIngestDebugInfo(null);
                            }}
                            className="neo-btn-secondary inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-[4px]"
                          >
                            <span>Dismiss</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Editable REVIEW Box for Ingested Files & Voice Notes */}
            {ingestPayload && !isScanning && (
              <div
                aria-label="Review extracted text before scanning"
                className="m-5 sm:mx-8 sm:my-5 rounded-[6px] border-2 border-[var(--ink)] bg-[var(--bg-paper)] p-4 sm:p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[var(--ink)]/20">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold uppercase tracking-wide text-[var(--accent-text)]">
                        Review extracted text
                      </span>
                      <span className="rounded-[4px] border border-[var(--ink)]/30 bg-[#FFFFFF] px-2 py-0.5 text-xs font-semibold text-[var(--ink)]">
                        {resolvedSourceChip}
                      </span>
                      {ingestPayload.pdfMeta && (
                        <span className="text-xs text-[var(--ink-muted)] tabular-nums">
                          {ingestPayload.pdfMeta.pageCount}{' '}
                          {ingestPayload.pdfMeta.pageCount === 1 ? 'page' : 'pages'}
                        </span>
                      )}
                      {ingestPayload.encoding && (
                        <span className="text-[11px] font-mono text-[var(--ink-muted)]">
                          {ingestPayload.encoding}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[var(--ink-muted)]">
                      Edit or trim this text before sending it to the red-pen scanner.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handlePasteTextInstead}
                    className="neo-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-[4px]"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Paste text instead</span>
                  </button>
                </div>

                {/* Warnings (AI transcription note, truncation, skipped lines) */}
                {reviewWarnings.length > 0 && (
                  <ul className="space-y-1.5">
                    {reviewWarnings.map((warn, idx) => (
                      <li
                        key={idx}
                        className="rounded-[4px] border border-[var(--status-unclear)] bg-[#FFFFFF] px-3 py-2 text-xs text-[var(--ink)] flex items-start gap-2"
                      >
                        <HelpCircle
                          className="w-3.5 h-3.5 text-[var(--status-unclear)] shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <span>{warn}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {/* WhatsApp Client Sender Picker */}
                {ingestPayload.kind === 'whatsapp' && ingestPayload.whatsapp && (
                  <div className="rounded-[4px] border border-[var(--ink)]/25 bg-[#FFFFFF] p-3 space-y-2">
                    <label
                      htmlFor="wa-sender-select"
                      className="block text-xs font-semibold text-[var(--ink)]"
                    >
                      Which sender is the client? ({ingestPayload.whatsapp.senders.length} senders found)
                    </label>
                    <select
                      id="wa-sender-select"
                      value={selectedWaSender}
                      onChange={(e) => handleChangeWhatsAppSender(e.target.value)}
                      className="w-full sm:w-auto min-w-[240px] rounded-[4px] border border-[var(--ink)] bg-[var(--bg-paper)] px-3 py-2 text-xs font-semibold text-[var(--ink)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                    >
                      <option value="">All senders combined</option>
                      {ingestPayload.whatsapp.senders.map((sender) => (
                        <option key={sender} value={sender}>
                          Client: {sender}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* EML Removed Parts Toggle (Quoted Replies / Signatures) */}
                {ingestPayload.kind === 'eml' &&
                  ingestPayload.removedParts &&
                  ingestPayload.removedParts.length > 0 && (
                    <div className="space-y-2">
                      <button
                        type="button"
                        aria-expanded={showRemovedParts}
                        onClick={() => setShowRemovedParts((prev) => !prev)}
                        className="neo-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-[4px]"
                      >
                        {showRemovedParts ? (
                          <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {showRemovedParts
                            ? `Hide removed parts (${ingestPayload.removedParts.length})`
                            : `Show removed parts (${ingestPayload.removedParts.length})`}
                        </span>
                      </button>

                      {showRemovedParts && (
                        <div className="rounded-[4px] border border-dashed border-[var(--ink)]/35 bg-[#FFFFFF] p-3 space-y-2 max-h-56 overflow-y-auto">
                          <div className="text-[11px] font-semibold text-[var(--ink-muted)] uppercase">
                            Removed quoted replies &amp; email signatures
                          </div>
                          {ingestPayload.removedParts.map((part, idx) => (
                            <pre
                              key={idx}
                              className="whitespace-pre-wrap break-words font-mono text-xs text-[var(--ink-muted)] border-t border-[var(--ink)]/15 pt-2 first:border-t-0 first:pt-0"
                            >
                              {part}
                            </pre>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                {/* Editable Review Textarea */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="ingest-review-textarea"
                      className="text-xs font-semibold text-[var(--ink)]"
                    >
                      Extracted message (editable)
                    </label>
                    <span
                      className={`text-xs tabular-nums font-medium ${
                        reviewOverAnalyzeLimit
                          ? 'text-[var(--status-unclear-text)] font-semibold'
                          : 'text-[var(--ink-muted)]'
                      }`}
                    >
                      {reviewCharCount.toLocaleString()} / {MAX_INGEST_CHARS.toLocaleString()} max review ·{' '}
                      {MAX_REQUEST_CHARS.toLocaleString()} max scan
                    </span>
                  </div>
                  <textarea
                    id="ingest-review-textarea"
                    rows={7}
                    value={ingestReviewText}
                    onChange={(e) => setIngestReviewText(e.target.value)}
                    className="w-full rounded-[4px] border border-[var(--ink)] bg-[#FFFFFF] p-3 text-sm leading-relaxed text-[var(--ink)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] resize-y"
                  />
                  {reviewOverAnalyzeLimit && (
                    <p className="text-xs text-[var(--status-unclear-text)] font-medium">
                      This extracted text is {reviewCharCount.toLocaleString()} characters. Brief scanning handles up to {MAX_REQUEST_CHARS.toLocaleString()} characters at once — trim it here or click &ldquo;Use this text&rdquo; to edit before scanning.
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={!ingestReviewText.trim() || reviewOverAnalyzeLimit}
                    onClick={() => applyIngestReview(true)}
                    className="neo-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold rounded-[5px] disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    <PenLine className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Use &amp; mark it up</span>
                  </button>
                  <button
                    type="button"
                    disabled={!ingestReviewText.trim()}
                    onClick={() => applyIngestReview(false)}
                    className="neo-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold rounded-[5px] disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    <Check className="w-3.5 h-3.5 text-[var(--status-clear)]" aria-hidden="true" />
                    <span>Use this text</span>
                  </button>
                </div>
              </div>
            )}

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
                      readOnly={isDemoActive || busy || readOnly}
                      rows={7}
                      placeholder="Paste an email, WhatsApp chat, or drop a .txt / .eml / .pdf / .zip / voice note onto this sheet..."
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
                  Sent only to extract text or verify quotes. Nothing is saved on the server.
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
                          (isOverLimit && overLimitCutPreview
                            ? `Your message is ${charCount.toLocaleString()} characters, which is over the ${MAX_REQUEST_CHARS.toLocaleString()}-character limit. Cutting at a paragraph boundary will cut ${overLimitCutPreview.cutChars.toLocaleString()} characters (keeping ${overLimitCutPreview.keptLength.toLocaleString()}).`
                            : 'Only blank spaces detected — paste a client message with written words to scan.')}
                      </p>
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {isOverLimit && overLimitCutPreview && (
                          <button
                            type="button"
                            onClick={() => onChangeRequestText(overLimitCutPreview.text)}
                            disabled={busy}
                            className="neo-btn-secondary px-3.5 py-1.5 text-xs font-semibold disabled:opacity-45 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                          >
                            Cut at paragraph boundary (-{overLimitCutPreview.cutChars.toLocaleString()} chars)
                          </button>
                        )}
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

              {!isDemoActive && !readOnly && (
                <div className="flex flex-wrap items-center gap-3.5">
                  <button
                    type="button"
                    onClick={onReview}
                    disabled={busy || !requestText.trim() || isOverLimit || isIngesting || isRecording}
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
                    disabled={busy || isIngesting || isRecording}
                    className="neo-btn-secondary inline-flex items-center justify-center gap-2 px-5 py-3.5 min-h-[54px] text-sm sm:text-base font-semibold disabled:opacity-45 whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    <span>Try the bakery example</span>
                    <ArrowRight className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setIngestPayload(null);
                      setIngestError(null);
                      setIngestDebugInfo(null);
                      setIngestReviewText('');
                      onClear();
                    }}
                    disabled={busy || isRecording || (!requestText && !hasResult && !ingestPayload)}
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
          <RedPenGraphic active={isHovered || isFocused || isScanning || isDraggingFile} />
        </div>
      </div>

      {isLoading && !isScanning && <ReviewSkeletonShimmer />}
    </section>
  );
}
