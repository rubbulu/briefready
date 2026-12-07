import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BriefDocumentStep } from './components/BriefDocumentStep.tsx';
import { DemoControlBar } from './components/DemoControlBar.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { HowToUseSection } from './components/HowToUseSection.tsx';
import { MobileBottomTabBar } from './components/MobileBottomTabBar.tsx';
import { MAX_REQUEST_CHARS, PasteStep } from './components/PasteStep.tsx';
import { PreviewModal } from './components/PreviewModal.tsx';
import { ProofStrip } from './components/ProofStrip.tsx';
import { QuestionsStep } from './components/QuestionsStep.tsx';
import { ReviewStep } from './components/ReviewStep.tsx';
import { TopBar } from './components/TopBar.tsx';
import { VersionTimeline } from './components/VersionTimeline.tsx';
import {
  DEMO_REQUEST_TEXT,
  DEMO_RESULT_V1,
  SAMPLE_PRESETS,
} from './data/samplesAndScripts.ts';
import type {
  AnalysisResult,
  BriefFieldKey,
  BriefFields,
  BriefFieldState,
  BriefState,
  ChecklistItem,
  QuestionItem,
  SamplePreset,
  UniversalFieldKey,
  WorkspaceStep,
} from './types/brief.ts';
import {
  briefStateToFields,
  buildInitialBriefState,
  syncChecklistWithUserEdit,
  syncQuestionsWithBriefState,
  UNIVERSAL_KEY_TO_BRIEF_FIELD,
} from './utils/briefState.ts';
import { verifyAnalysisResult } from './utils/quoteVerifier.ts';

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function formatChecklistForCopy(checklist: ChecklistItem[], version: number): string {
  const groups: { key: ChecklistItem['group']; heading: string }[] = [
    { key: 'must_have', heading: 'Must have (Clear)' },
    { key: 'needs_confirmation', heading: 'Needs confirmation' },
    { key: 'still_to_decide', heading: 'Still to decide' },
  ];

  const lines = [`PROJECT CHECKLIST (Version ${version})`, ''];
  for (const g of groups) {
    const items = checklist.filter((c) => c.group === g.key);
    if (items.length === 0) continue;
    lines.push(`${g.heading}:`);
    for (const item of items) {
      lines.push(`- [${item.checked ? 'x' : ' '}] ${item.text}`);
    }
    lines.push('');
  }
  return lines.join('\n').trim();
}

function formatBriefForCopy(brief: BriefFields, version: number): string {
  return [
    `PROJECT BRIEF (Version ${version})`,
    `Generated with BriefReady — Clear briefs. No guessing.`,
    '',
    `Project: ${brief.project}`,
    `Deliverables: ${brief.deliverables}`,
    `Scope: ${brief.scope}`,
    `Requirements: ${brief.requirements}`,
    `Deadline: ${brief.deadline}`,
    `Budget: ${brief.budget}`,
    `Materials supplied by: ${brief.materialsSuppliedBy}`,
    `Revisions and approval: ${brief.revisionsAndApproval}`,
    `Definition of done: ${brief.definitionOfDone}`,
  ].join('\n');
}

function formatQuestionsForWhatsApp(questions: QuestionItem[]): string {
  const selected = questions.filter((q) => q.included);
  const lines = [
    'Hi! Thanks for sharing your project details. Before I send over a clear plan and quote, could you confirm a few quick things?',
    '',
  ];
  selected.forEach((q, idx) => {
    lines.push(`${idx + 1}. ${q.question}`);
  });
  lines.push('', 'Thanks so much!');
  return lines.join('\n');
}

function formatQuestionsForEmail(
  questions: QuestionItem[],
  projectTitle?: string,
): string {
  const selected = questions.filter((q) => q.included);
  const cleanTitle =
    projectTitle && projectTitle.trim().toLowerCase() !== 'to be confirmed'
      ? projectTitle
      : 'your project';
  const lines = [
    `Subject: Quick questions before we finalize ${cleanTitle}`,
    '',
    'Hi there,',
    '',
    `Thank you for sending over the details for ${cleanTitle}. Before I put together a confirmed brief and quote, could you please clarify the following points?`,
    '',
  ];
  selected.forEach((q, idx) => {
    lines.push(`${idx + 1}. ${q.question}`);
  });
  lines.push('', 'Looking forward to your reply.', '', 'Best regards,');
  return lines.join('\n');
}

const DRAFT_STORAGE_KEY = 'briefready_draft_v1';
const REQUEST_TIMEOUT_MS = 30000;

interface PersistedDraft {
  requestText: string;
  replyText: string;
  resultV1: AnalysisResult | null;
  resultV2: AnalysisResult | null;
  activeVersion: 1 | 2;
  briefState: BriefState | null;
  editableChecklist: ChecklistItem[];
  editableQuestions: QuestionItem[];
  missingAnswers: Record<string, string>;
  activeStep: WorkspaceStep;
}

const VALID_STEPS: WorkspaceStep[] = ['paste', 'review', 'brief', 'questions'];

function loadPersistedDraft(): PersistedDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedDraft>;
    if (!parsed || typeof parsed !== 'object') return null;

    const resultV1 = parsed.resultV1 && typeof parsed.resultV1 === 'object' ? parsed.resultV1 : null;
    const resultV2 = parsed.resultV2 && typeof parsed.resultV2 === 'object' ? parsed.resultV2 : null;
    const activeVersion: 1 | 2 = parsed.activeVersion === 2 && resultV2 ? 2 : 1;
    const displayed = activeVersion === 2 && resultV2 ? resultV2 : resultV1;

    let briefState =
      parsed.briefState && typeof parsed.briefState === 'object' ? parsed.briefState : null;
    if (displayed && !briefState) {
      briefState = buildInitialBriefState(displayed);
    }

    let activeStep: WorkspaceStep = VALID_STEPS.includes(parsed.activeStep as WorkspaceStep)
      ? (parsed.activeStep as WorkspaceStep)
      : 'paste';
    if (activeStep !== 'paste' && !displayed) {
      activeStep = 'paste';
    }

    return {
      requestText: typeof parsed.requestText === 'string' ? parsed.requestText : '',
      replyText: typeof parsed.replyText === 'string' ? parsed.replyText : '',
      resultV1,
      resultV2,
      activeVersion,
      briefState,
      editableChecklist: Array.isArray(parsed.editableChecklist)
        ? parsed.editableChecklist
        : displayed?.checklist ?? [],
      editableQuestions: Array.isArray(parsed.editableQuestions)
        ? parsed.editableQuestions
        : displayed?.questions ?? [],
      missingAnswers:
        parsed.missingAnswers && typeof parsed.missingAnswers === 'object'
          ? parsed.missingAnswers
          : {},
      activeStep,
    };
  } catch {
    return null;
  }
}

function savePersistedDraft(draft: PersistedDraft) {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // Ignore sessionStorage quota or private-mode restriction errors
  }
}

function clearPersistedDraft() {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

function validateMessageInput(raw: string, kind: 'request' | 'reply'): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return kind === 'reply'
      ? 'Paste your client’s reply first — blank spaces cannot update the brief.'
      : 'Paste a client message first — empty or whitespace-only text cannot be scanned.';
  }
  if (raw.length > MAX_REQUEST_CHARS || trimmed.length > MAX_REQUEST_CHARS) {
    return kind === 'reply'
      ? `Your reply is over the ${MAX_REQUEST_CHARS.toLocaleString()}-character limit. Please shorten it before updating.`
      : `Your message is over the ${MAX_REQUEST_CHARS.toLocaleString()}-character limit. Please shorten it before scanning.`;
  }
  if (!/\p{L}/u.test(trimmed)) {
    return kind === 'reply'
      ? 'This reply looks like only emojis, numbers, or symbols. Please include written words.'
      : 'This looks like only emojis, numbers, or symbols. Please paste a client message with written words.';
  }
  return null;
}

function toFriendlyApiError(params: {
  status?: number;
  code?: string;
  serverMessage?: string;
  err?: unknown;
}): string {
  const { status, code, serverMessage, err } = params;

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'You appear to be offline. Check your internet connection and click Retry, or run the offline bakery demo.';
  }

  if (err instanceof DOMException && err.name === 'AbortError') {
    return 'The request timed out after 30 seconds. Please try again, or run the offline bakery demo.';
  }
  if (err instanceof Error && err.name === 'AbortError') {
    return 'The request timed out after 30 seconds. Please try again, or run the offline bakery demo.';
  }

  if (status === 504 || code === 'TIMEOUT') {
    return 'The review timed out after 30 seconds. Please try again, or run the offline bakery demo.';
  }

  if (status === 429 || code === 'RATE_LIMITED') {
    return 'Our AI review quota is temporarily full. Please wait a moment and try again, or run the offline bakery demo.';
  }

  if (status === 503 || code === 'MISSING_API_KEY') {
    return 'The AI review service is temporarily unavailable. You can run the offline bakery demo right now.';
  }

  if (
    status === 400 &&
    (code === 'EMPTY_INPUT' ||
      code === 'INPUT_TOO_LONG' ||
      code === 'REPLY_TOO_LONG' ||
      code === 'NON_TEXT_INPUT') &&
    serverMessage
  ) {
    return serverMessage;
  }

  if (err instanceof TypeError) {
    return 'Could not reach the review service. Check your connection and click Retry, or run the offline bakery demo.';
  }

  return 'We couldn’t complete the review right now. Please click Retry, or run the offline bakery demo.';
}

export default function App() {
  const prefersReducedMotion = useReducedMotion();
  const initialDraftRef = useRef<PersistedDraft | null | undefined>(undefined);
  if (initialDraftRef.current === undefined) {
    initialDraftRef.current = loadPersistedDraft();
  }
  const initialDraft = initialDraftRef.current;

  const [requestText, setRequestText] = useState(() => initialDraft?.requestText ?? '');
  const [replyText, setReplyText] = useState(() => initialDraft?.replyText ?? '');

  const [resultV1, setResultV1] = useState<AnalysisResult | null>(
    () => initialDraft?.resultV1 ?? null,
  );
  const [resultV2, setResultV2] = useState<AnalysisResult | null>(
    () => initialDraft?.resultV2 ?? null,
  );
  const [activeVersion, setActiveVersion] = useState<1 | 2>(
    () => initialDraft?.activeVersion ?? 1,
  );

  const [briefState, setBriefState] = useState<BriefState | null>(
    () => initialDraft?.briefState ?? null,
  );
  const [editableChecklist, setEditableChecklist] = useState<ChecklistItem[]>(
    () => initialDraft?.editableChecklist ?? [],
  );
  const [editableQuestions, setEditableQuestions] = useState<QuestionItem[]>(
    () => initialDraft?.editableQuestions ?? [],
  );
  const [missingAnswers, setMissingAnswers] = useState<Record<string, string>>(
    () => initialDraft?.missingAnswers ?? {},
  );

  const [isRecomputingQuestions, setIsRecomputingQuestions] = useState(false);
  const [questionsUpdatedAfterEdit, setQuestionsUpdatedAfterEdit] = useState(false);
  const [questionsRecomputeError, setQuestionsRecomputeError] = useState<string | null>(null);

  const [activeStep, setActiveStep] = useState<WorkspaceStep>(
    () => initialDraft?.activeStep ?? 'paste',
  );
  const [isLoading, setIsLoading] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [scanPreviewResult, setScanPreviewResult] = useState<AnalysisResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [replyErrorMessage, setReplyErrorMessage] = useState<string | null>(null);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);

  const [copiedChecklist, setCopiedChecklist] = useState(false);
  const [copiedBrief, setCopiedBrief] = useState(false);
  const [copiedWhatsApp, setCopiedWhatsApp] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);

  const [previewOpen, setPreviewOpen] = useState(false);

  // Guided offline demo walkthrough state
  const [demoActive, setDemoActive] = useState(false);
  const [demoStep, setDemoStep] = useState(1);
  const [demoPlaying, setDemoPlaying] = useState(false);
  const [demoCompleted, setDemoCompleted] = useState(false);
  const [demoSpeed, setDemoSpeed] = useState<1 | 1.5 | 2>(1);
  const [demoAnimateCopy, setDemoAnimateCopy] = useState(false);

  const copyTimeoutRef = useRef<number | null>(null);
  const scanTimeoutRef = useRef<number | null>(null);
  const recomputeDebounceRef = useRef<number | null>(null);
  const recomputeAbortRef = useRef<AbortController | null>(null);
  const isAnalyzingRef = useRef(false);
  const recomputeSeqRef = useRef(0);
  const latestBriefStateRef = useRef<BriefState | null>(briefState);
  const latestRequestTextRef = useRef(requestText);
  const latestReplyTextRef = useRef(replyText);
  const displayedResultRef = useRef<AnalysisResult | null>(null);
  const pasteTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const displayedResult = activeVersion === 2 && resultV2 ? resultV2 : resultV1;

  latestBriefStateRef.current = briefState;
  latestRequestTextRef.current = requestText;
  latestReplyTextRef.current = replyText;
  displayedResultRef.current = displayedResult;

  // Persist user draft in sessionStorage so refreshing any step preserves progress
  useEffect(() => {
    if (demoActive) return;
    savePersistedDraft({
      requestText,
      replyText,
      resultV1,
      resultV2,
      activeVersion,
      briefState,
      editableChecklist,
      editableQuestions,
      missingAnswers,
      activeStep,
    });
  }, [
    demoActive,
    requestText,
    replyText,
    resultV1,
    resultV2,
    activeVersion,
    briefState,
    editableChecklist,
    editableQuestions,
    missingAnswers,
    activeStep,
  ]);

  useEffect(() => {
    return () => {
      if (recomputeDebounceRef.current) {
        window.clearTimeout(recomputeDebounceRef.current);
      }
      if (recomputeAbortRef.current) {
        recomputeAbortRef.current.abort();
      }
      if (scanTimeoutRef.current) {
        window.clearTimeout(scanTimeoutRef.current);
      }
      if (copyTimeoutRef.current) {
        window.clearTimeout(copyTimeoutRef.current);
      }
    };
  }, []);

  const resetRecomputeLifecycle = useCallback(() => {
    if (recomputeDebounceRef.current) {
      window.clearTimeout(recomputeDebounceRef.current);
      recomputeDebounceRef.current = null;
    }
    if (recomputeAbortRef.current) {
      recomputeAbortRef.current.abort();
      recomputeAbortRef.current = null;
    }
    recomputeSeqRef.current += 1;
    setIsRecomputingQuestions(false);
    setQuestionsUpdatedAfterEdit(false);
    setQuestionsRecomputeError(null);
  }, []);

  const loadEditableState = useCallback(
    (res: AnalysisResult) => {
      resetRecomputeLifecycle();
      const initialBrief = buildInitialBriefState(res);
      latestBriefStateRef.current = initialBrief;
      setBriefState(initialBrief);
      setEditableChecklist(res.checklist.map((c) => ({ ...c })));
      setEditableQuestions(res.questions.map((q) => ({ ...q })));
      setMissingAnswers({});
      setReplyErrorMessage(null);
      setActiveItemId(null);
    },
    [resetRecomputeLifecycle],
  );

  const handleSwitchVersion = useCallback(
    (ver: 1 | 2) => {
      if (ver === 2 && resultV2) {
        setActiveVersion(2);
        loadEditableState(resultV2);
      } else if (ver === 1 && resultV1) {
        setActiveVersion(1);
        loadEditableState(resultV1);
      }
    },
    [resultV1, resultV2, loadEditableState],
  );

  const scrollToWorkspace = useCallback(() => {
    document.getElementById('workspace')?.scrollIntoView({
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
      block: 'start',
    });
  }, [prefersReducedMotion]);

  const handleSelectStep = useCallback(
    (step: WorkspaceStep) => {
      if (step !== 'paste' && !displayedResult) {
        setActiveStep('paste');
        scrollToWorkspace();
        window.setTimeout(() => pasteTextareaRef.current?.focus(), 300);
        return;
      }
      setActiveStep(step);
      scrollToWorkspace();
    },
    [displayedResult, scrollToWorkspace],
  );

  const handleClear = useCallback(() => {
    if (scanTimeoutRef.current) {
      window.clearTimeout(scanTimeoutRef.current);
      scanTimeoutRef.current = null;
    }
    resetRecomputeLifecycle();
    clearPersistedDraft();
    setIsScanning(false);
    setScanPreviewResult(null);
    setRequestText('');
    setReplyText('');
    setResultV1(null);
    setResultV2(null);
    setActiveVersion(1);
    setBriefState(null);
    latestBriefStateRef.current = null;
    setEditableChecklist([]);
    setEditableQuestions([]);
    setMissingAnswers({});
    setErrorMessage(null);
    setReplyErrorMessage(null);
    setActiveItemId(null);
    setActiveStep('paste');
  }, [resetRecomputeLifecycle]);

  const handleSelectSample = useCallback(
    (sample: SamplePreset) => {
      if (scanTimeoutRef.current) {
        window.clearTimeout(scanTimeoutRef.current);
        scanTimeoutRef.current = null;
      }
      resetRecomputeLifecycle();
      setIsScanning(false);
      setScanPreviewResult(null);
      if (demoActive) {
        setDemoActive(false);
        setDemoPlaying(false);
        setDemoCompleted(false);
        setDemoAnimateCopy(false);
      }
      setRequestText(sample.text);
      setReplyText('');
      setResultV1(null);
      setResultV2(null);
      setActiveVersion(1);
      setBriefState(null);
      latestBriefStateRef.current = null;
      setEditableChecklist([]);
      setEditableQuestions([]);
      setMissingAnswers({});
      setErrorMessage(null);
      setReplyErrorMessage(null);
      setActiveStep('paste');
    },
    [demoActive, resetRecomputeLifecycle],
  );

  const handleTryBakeryExample = useCallback(() => {
    if (scanTimeoutRef.current) {
      window.clearTimeout(scanTimeoutRef.current);
    }
    setDemoActive(false);
    setDemoPlaying(false);
    setDemoCompleted(false);
    setDemoAnimateCopy(false);
    setRequestText(DEMO_REQUEST_TEXT);
    setReplyText('');
    setErrorMessage(null);
    setReplyErrorMessage(null);
    setActiveStep('paste');
    setScanPreviewResult(DEMO_RESULT_V1);
    setIsScanning(true);

    scanTimeoutRef.current = window.setTimeout(
      () => {
        setIsScanning(false);
        setScanPreviewResult(null);
        setResultV1(DEMO_RESULT_V1);
        setResultV2(null);
        setActiveVersion(1);
        loadEditableState(DEMO_RESULT_V1);
        setActiveStep('review');
        scrollToWorkspace();
      },
      prefersReducedMotion ? 150 : 2000,
    );
  }, [loadEditableState, prefersReducedMotion, scrollToWorkspace]);

  const recomputeQuestionsFromServer = useCallback(
    async (targetState: BriefState) => {
      const trimmedReq = latestRequestTextRef.current.trim();
      const trimmedReply = latestReplyTextRef.current.trim();
      if (!trimmedReq) return;

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setQuestionsRecomputeError(
          'You appear to be offline — confirmed fields are still excluded.',
        );
        return;
      }

      if (recomputeAbortRef.current) {
        recomputeAbortRef.current.abort();
      }
      const controller = new AbortController();
      recomputeAbortRef.current = controller;
      const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

      recomputeSeqRef.current += 1;
      const seq = recomputeSeqRef.current;

      setIsRecomputingQuestions(true);
      setQuestionsRecomputeError(null);

      try {
        const res = await fetch('/api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            mode: 'recompute_questions',
            requestText: trimmedReq,
            replyText: trimmedReply,
            briefState: targetState,
          }),
        });

        const rawText = await res.text();
        let data: Record<string, unknown> | null = null;
        if (rawText) {
          try {
            data = JSON.parse(rawText) as Record<string, unknown>;
          } catch {
            data = null;
          }
        }

        if (seq !== recomputeSeqRef.current) return;

        if (!res.ok) {
          const msg = toFriendlyApiError({
            status: res.status,
            code: typeof data?.code === 'string' ? data.code : undefined,
            serverMessage: typeof data?.error === 'string' ? data.error.trim() : undefined,
          });
          setQuestionsRecomputeError(msg);
          return;
        }

        if (!data || !Array.isArray(data.questions)) {
          setQuestionsRecomputeError(
            'Could not refresh AI follow-up checks right now. Confirmed fields are still excluded.',
          );
          return;
        }

        const returnedQuestions = data.questions as QuestionItem[];
        const baselineQuestions = displayedResultRef.current?.questions ?? [];

        setEditableQuestions((prev) => {
          const syncedReturned = returnedQuestions.map((rq) => {
            if (rq.needsCheck) {
              return { ...rq, included: true };
            }
            const existing = prev.find(
              (pq) =>
                (rq.targetField && pq.targetField === rq.targetField) ||
                pq.resolvesField.toLowerCase() === rq.resolvesField.toLowerCase(),
            );
            return {
              ...rq,
              included: existing ? existing.included : true,
            };
          });

          return syncQuestionsWithBriefState({
            currentQuestions: syncedReturned,
            baselineQuestions,
            briefState: targetState,
          });
        });
        setQuestionsUpdatedAfterEdit(true);
        setQuestionsRecomputeError(null);
      } catch (err: unknown) {
        if (seq !== recomputeSeqRef.current) return;
        setQuestionsRecomputeError(toFriendlyApiError({ err }));
      } finally {
        window.clearTimeout(timeoutId);
        if (recomputeAbortRef.current === controller) {
          recomputeAbortRef.current = null;
        }
        if (seq === recomputeSeqRef.current) {
          setIsRecomputingQuestions(false);
        }
      }
    },
    [],
  );

  const handleRetryRecomputeQuestions = useCallback(() => {
    if (latestBriefStateRef.current) {
      void recomputeQuestionsFromServer(latestBriefStateRef.current);
    }
  }, [recomputeQuestionsFromServer]);

  const handleUpdateBriefField = useCallback(
    (key: BriefFieldKey, rawValue: string) => {
      const prevState = latestBriefStateRef.current;
      if (!prevState) return;

      const trimmed = rawValue.trim();
      const nextFieldState: BriefFieldState = trimmed
        ? {
            value: rawValue,
            status: 'clear',
            source: 'user-entered',
            quote: undefined,
          }
        : {
            value: 'To be confirmed',
            status: 'missing',
            source: 'user-entered',
            quote: undefined,
          };

      const nextBriefState: BriefState = {
        ...prevState,
        [key]: nextFieldState,
      };
      latestBriefStateRef.current = nextBriefState;
      setBriefState(nextBriefState);

      const baseChecklist = displayedResultRef.current?.checklist ?? [];
      setEditableChecklist((prevChecklist) =>
        syncChecklistWithUserEdit(prevChecklist, key, nextFieldState, baseChecklist),
      );

      const baselineQuestions = displayedResultRef.current?.questions ?? [];
      setEditableQuestions((prevQuestions) =>
        syncQuestionsWithBriefState({
          currentQuestions: prevQuestions,
          baselineQuestions,
          briefState: nextBriefState,
          editedFieldKey: key,
        }),
      );
      setQuestionsUpdatedAfterEdit(true);
      setQuestionsRecomputeError(null);

      if (recomputeDebounceRef.current) {
        window.clearTimeout(recomputeDebounceRef.current);
      }
      if (!demoActive && latestRequestTextRef.current.trim()) {
        recomputeDebounceRef.current = window.setTimeout(() => {
          recomputeDebounceRef.current = null;
          if (latestBriefStateRef.current) {
            void recomputeQuestionsFromServer(latestBriefStateRef.current);
          }
        }, 600);
      }
    },
    [demoActive, recomputeQuestionsFromServer],
  );

  const handleChangeMissingAnswer = useCallback(
    (
      itemId: string,
      universalKey: UniversalFieldKey | null | undefined,
      value: string,
    ) => {
      setMissingAnswers((prev) => ({ ...prev, [itemId]: value }));
      if (universalKey) {
        const briefField = UNIVERSAL_KEY_TO_BRIEF_FIELD[universalKey];
        if (briefField) {
          handleUpdateBriefField(briefField, value);
        }
      }
    },
    [handleUpdateBriefField],
  );

  const runAnalysis = useCallback(
    async (withReply: boolean) => {
      if (isAnalyzingRef.current) return;

      const setTargetError = withReply ? setReplyErrorMessage : setErrorMessage;

      const reqError = validateMessageInput(requestText, 'request');
      if (reqError) {
        setTargetError(reqError);
        return;
      }

      if (withReply) {
        const replyError = validateMessageInput(replyText, 'reply');
        if (replyError) {
          setReplyErrorMessage(replyError);
          return;
        }
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setTargetError(
          'You appear to be offline. Check your internet connection and click Retry, or run the offline bakery demo.',
        );
        return;
      }

      const trimmedReq = requestText.trim();
      const trimmedReply = replyText.trim();

      isAnalyzingRef.current = true;
      setIsLoading(true);
      setErrorMessage(null);
      setReplyErrorMessage(null);
      if (!withReply) {
        setScanPreviewResult(null);
        setIsScanning(true);
      }

      const scanDelayPromise = withReply
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            window.setTimeout(resolve, prefersReducedMotion ? 150 : 2000);
          });

      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

      try {
        const apiPromise = (async (): Promise<
          { error: string } | { verified: AnalysisResult }
        > => {
          const res = await fetch('/api/analyze', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              requestText: trimmedReq,
              replyText: withReply ? trimmedReply : '',
              previousVersion: 1,
            }),
          });

          const rawText = await res.text();
          let data: Record<string, unknown> | null = null;
          if (rawText) {
            try {
              data = JSON.parse(rawText) as Record<string, unknown>;
            } catch {
              data = null;
            }
          }

          if (!res.ok) {
            return {
              error: toFriendlyApiError({
                status: res.status,
                code: typeof data?.code === 'string' ? data.code : undefined,
                serverMessage:
                  typeof data?.error === 'string' ? data.error.trim() : undefined,
              }),
            };
          }

          if (!data || typeof data !== 'object') {
            return {
              error: toFriendlyApiError({ status: res.status }),
            };
          }

          let verified: AnalysisResult;
          try {
            verified = verifyAnalysisResult(
              data as unknown as AnalysisResult,
              trimmedReq,
              withReply ? trimmedReply : '',
            );
          } catch {
            return {
              error: toFriendlyApiError({}),
            };
          }

          if (!withReply) {
            setScanPreviewResult(verified);
          }
          return { verified };
        })();

        const [apiOutcome] = await Promise.all([apiPromise, scanDelayPromise]);

        if ('error' in apiOutcome) {
          setTargetError(apiOutcome.error);
          return;
        }

        const verified = apiOutcome.verified;
        if (withReply) {
          const v2: AnalysisResult = { ...verified, version: 2 };
          setResultV2(v2);
          setActiveVersion(2);
          loadEditableState(v2);
          setActiveStep('review');
          scrollToWorkspace();
        } else {
          const v1: AnalysisResult = { ...verified, version: 1 };
          setResultV1(v1);
          setResultV2(null);
          setActiveVersion(1);
          loadEditableState(v1);
          setActiveStep('review');
          scrollToWorkspace();
        }
      } catch (err: unknown) {
        setTargetError(toFriendlyApiError({ err }));
      } finally {
        window.clearTimeout(timeoutId);
        isAnalyzingRef.current = false;
        setIsScanning(false);
        setScanPreviewResult(null);
        setIsLoading(false);
      }
    },
    [requestText, replyText, prefersReducedMotion, loadEditableState, scrollToWorkspace],
  );

  const triggerCopiedFlag = (setter: (val: boolean) => void) => {
    setter(true);
    if (copyTimeoutRef.current) window.clearTimeout(copyTimeoutRef.current);
    copyTimeoutRef.current = window.setTimeout(() => setter(false), 2200);
  };

  const handleCopyChecklist = useCallback(async () => {
    if (!displayedResult) return;
    await copyTextToClipboard(
      formatChecklistForCopy(editableChecklist, displayedResult.version),
    );
    triggerCopiedFlag(setCopiedChecklist);
  }, [editableChecklist, displayedResult]);

  const handleCopyBrief = useCallback(async () => {
    if (!briefState || !displayedResult) return;
    await copyTextToClipboard(
      formatBriefForCopy(briefStateToFields(briefState), displayedResult.version),
    );
    triggerCopiedFlag(setCopiedBrief);
  }, [briefState, displayedResult]);

  const handleCopyForWhatsApp = useCallback(async () => {
    if (editableQuestions.length === 0) return;
    await copyTextToClipboard(formatQuestionsForWhatsApp(editableQuestions));
    triggerCopiedFlag(setCopiedWhatsApp);
  }, [editableQuestions]);

  const handleCopyForEmail = useCallback(async () => {
    if (editableQuestions.length === 0) return;
    await copyTextToClipboard(
      formatQuestionsForEmail(editableQuestions, briefState?.project.value),
    );
    triggerCopiedFlag(setCopiedEmail);
  }, [editableQuestions, briefState?.project.value]);

  // Guided offline demo controller
  const enterDemoStep = useCallback(
    (step: number, immediate = false) => {
      setDemoStep(step);
      setErrorMessage(null);

      if (step === 1) {
        resetRecomputeLifecycle();
        setResultV1(null);
        setResultV2(null);
        setActiveVersion(1);
        setBriefState(null);
        latestBriefStateRef.current = null;
        setEditableChecklist([]);
        setEditableQuestions([]);
        setActiveStep('paste');
        setDemoAnimateCopy(false);
        setCopiedWhatsApp(false);
        setDemoCompleted(false);
        setRequestText(immediate ? DEMO_REQUEST_TEXT : '');
        scrollToWorkspace();
      } else if (step === 2 || step === 3) {
        setRequestText(DEMO_REQUEST_TEXT);
        setResultV1(DEMO_RESULT_V1);
        setResultV2(null);
        setActiveVersion(1);
        loadEditableState(DEMO_RESULT_V1);
        setActiveStep('review');
        setDemoAnimateCopy(false);
        setCopiedWhatsApp(false);
        setDemoCompleted(false);
        scrollToWorkspace();
      } else if (step === 4) {
        setRequestText(DEMO_REQUEST_TEXT);
        setResultV1(DEMO_RESULT_V1);
        setResultV2(null);
        setActiveVersion(1);
        loadEditableState(DEMO_RESULT_V1);
        setActiveStep('brief');
        setDemoAnimateCopy(false);
        setCopiedWhatsApp(false);
        setDemoCompleted(false);
        scrollToWorkspace();
      } else if (step === 5) {
        setRequestText(DEMO_REQUEST_TEXT);
        setResultV1(DEMO_RESULT_V1);
        setResultV2(null);
        setActiveVersion(1);
        loadEditableState(DEMO_RESULT_V1);
        setActiveStep('questions');
        setDemoAnimateCopy(false);
        setCopiedWhatsApp(false);
        setDemoCompleted(false);
        scrollToWorkspace();
      } else if (step === 6) {
        setRequestText(DEMO_REQUEST_TEXT);
        setResultV1(DEMO_RESULT_V1);
        setResultV2(null);
        setActiveVersion(1);
        loadEditableState(DEMO_RESULT_V1);
        setActiveStep('questions');
        setDemoAnimateCopy(true);
        setCopiedWhatsApp(true);
        scrollToWorkspace();
      }
    },
    [loadEditableState, resetRecomputeLifecycle, scrollToWorkspace],
  );

  const handleStartDemo = useCallback(() => {
    setReplyText('');
    setDemoActive(true);
    setDemoPlaying(true);
    setDemoCompleted(false);
    enterDemoStep(1, false);
  }, [enterDemoStep]);

  const handleExitDemo = useCallback(() => {
    setDemoActive(false);
    setDemoPlaying(false);
    setDemoCompleted(false);
    setDemoAnimateCopy(false);
    setCopiedWhatsApp(false);
  }, []);

  const handleTryOwnAfterDemo = useCallback(() => {
    handleExitDemo();
    handleClear();
    scrollToWorkspace();
    window.setTimeout(() => pasteTextareaRef.current?.focus(), 350);
  }, [handleExitDemo, handleClear, scrollToWorkspace]);

  useEffect(() => {
    if (!demoActive || !demoPlaying) return;

    const factor = 1 / demoSpeed;

    if (demoStep === 1) {
      if (requestText.length < DEMO_REQUEST_TEXT.length) {
        const timer = window.setTimeout(() => {
          const chunk = Math.min(requestText.length + 4, DEMO_REQUEST_TEXT.length);
          setRequestText(DEMO_REQUEST_TEXT.slice(0, chunk));
        }, Math.max(12, Math.round(28 * factor)));
        return () => window.clearTimeout(timer);
      }
      const advance = window.setTimeout(() => enterDemoStep(2, false), Math.round(700 * factor));
      return () => window.clearTimeout(advance);
    }

    if (demoStep === 2) {
      const advance = window.setTimeout(() => enterDemoStep(3, false), Math.round(1800 * factor));
      return () => window.clearTimeout(advance);
    }

    if (demoStep === 3) {
      const advance = window.setTimeout(() => enterDemoStep(4, false), Math.round(2500 * factor));
      return () => window.clearTimeout(advance);
    }

    if (demoStep === 4) {
      const advance = window.setTimeout(() => enterDemoStep(5, false), Math.round(2500 * factor));
      return () => window.clearTimeout(advance);
    }

    if (demoStep === 5) {
      const advance = window.setTimeout(() => enterDemoStep(6, false), Math.round(2200 * factor));
      return () => window.clearTimeout(advance);
    }

    if (demoStep === 6) {
      const finish = window.setTimeout(() => {
        setDemoPlaying(false);
        setDemoCompleted(true);
      }, Math.round(1400 * factor));
      return () => window.clearTimeout(finish);
    }
  }, [demoActive, demoPlaying, demoStep, demoSpeed, requestText, enterDemoStep]);

  const proofSource = displayedResult ?? DEMO_RESULT_V1;
  const proofGapsAsked = displayedResult
    ? editableQuestions.length
    : DEMO_RESULT_V1.questions.length;

  return (
    <div id="top" className="min-h-screen bg-[var(--bg-paper)] text-[var(--ink)] flex flex-col">
      <TopBar
        activeStep={activeStep}
        onSelectStep={handleSelectStep}
        hasResult={Boolean(displayedResult)}
        onOpenPreview={() => setPreviewOpen(true)}
      />

      {/* Warm Paper #FBF8F1 Workspace */}
      <main className="flex-1 bg-[var(--bg-paper)] pt-10 sm:pt-14 pb-28 md:pb-24 space-y-20 lg:space-y-[120px]">
        <div className="max-w-[1100px] w-full mx-auto px-4 sm:px-6 lg:px-8">
          <div id="workspace" className="scroll-mt-20 space-y-8">
            {/* Version Timeline (Before/After red strike-through diff) */}
            {resultV1 && resultV2 && activeStep !== 'paste' && (
              <VersionTimeline
                resultV1={resultV1}
                resultV2={resultV2}
                activeVersion={activeVersion}
                onSwitchVersion={handleSwitchVersion}
              />
            )}

            <AnimatePresence mode="wait">
              {activeStep === 'paste' && (
                <motion.div
                  key="step-paste"
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={prefersReducedMotion ? undefined : { opacity: 0, y: -8 }}
                  transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                >
                  <ErrorBoundary
                    fallbackTitle="Something went wrong in the Paste step"
                    onReset={() => setErrorMessage(null)}
                    onRunOfflineDemo={handleTryBakeryExample}
                  >
                    <PasteStep
                      requestText={requestText}
                      onChangeRequestText={(val) => {
                        setRequestText(val);
                        if (errorMessage) setErrorMessage(null);
                      }}
                      samples={SAMPLE_PRESETS}
                      onSelectSample={handleSelectSample}
                      onReview={() => runAnalysis(false)}
                      onTryBakeryExample={handleTryBakeryExample}
                      onClear={handleClear}
                      onStartDemo={handleStartDemo}
                      isLoading={isLoading}
                      isScanning={isScanning}
                      scanPreviewResult={scanPreviewResult}
                      hasResult={Boolean(displayedResult)}
                      errorMessage={errorMessage}
                      isDemoActive={demoActive}
                      textareaRef={pasteTextareaRef}
                    />
                  </ErrorBoundary>
                </motion.div>
              )}

              {activeStep === 'review' && displayedResult && briefState && (
                <motion.div
                  key={`step-review-v${activeVersion}`}
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={prefersReducedMotion ? undefined : { opacity: 0, y: -8 }}
                  transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                >
                  <ErrorBoundary
                    fallbackTitle="Something went wrong while displaying the Review"
                    onReset={() => setActiveStep('paste')}
                    onRunOfflineDemo={handleTryBakeryExample}
                  >
                    <ReviewStep
                      requestText={requestText}
                      replyText={replyText}
                      result={displayedResult}
                      briefState={briefState}
                      activeItemId={activeItemId}
                      onSelectItem={setActiveItemId}
                      missingAnswers={missingAnswers}
                      onChangeMissingAnswer={handleChangeMissingAnswer}
                      onEditMessage={() => setActiveStep('paste')}
                      onContinueToBrief={() => handleSelectStep('brief')}
                      isDemoActive={demoActive}
                      showHighlightsInDemo={demoActive && demoStep >= 2}
                      showListsInDemo={demoActive && demoStep >= 3}
                    />
                  </ErrorBoundary>
                </motion.div>
              )}

              {activeStep === 'brief' && displayedResult && briefState && (
                <motion.div
                  key={`step-brief-v${activeVersion}`}
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={prefersReducedMotion ? undefined : { opacity: 0, y: -8 }}
                  transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                >
                  <ErrorBoundary
                    fallbackTitle="Something went wrong while displaying the Brief"
                    onReset={() => setActiveStep('review')}
                    onRunOfflineDemo={handleTryBakeryExample}
                  >
                    <BriefDocumentStep
                      result={displayedResult}
                      briefState={briefState}
                      checklist={editableChecklist}
                      onChangeBriefField={handleUpdateBriefField}
                      onToggleChecklistItem={(id) =>
                        setEditableChecklist((prev) =>
                          prev.map((item) =>
                            item.id === id ? { ...item, checked: !item.checked } : item,
                          ),
                        )
                      }
                      onChangeChecklistText={(id, text) =>
                        setEditableChecklist((prev) =>
                          prev.map((item) => (item.id === id ? { ...item, text } : item)),
                        )
                      }
                      onCopyBrief={handleCopyBrief}
                      onCopyChecklist={handleCopyChecklist}
                      copiedBrief={copiedBrief}
                      copiedChecklist={copiedChecklist}
                      onContinueToQuestions={() => handleSelectStep('questions')}
                      isDemoActive={demoActive}
                      highlightSection={demoActive && demoStep === 4}
                    />
                  </ErrorBoundary>
                </motion.div>
              )}

              {activeStep === 'questions' && displayedResult && (
                <motion.div
                  key={`step-questions-v${activeVersion}`}
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={prefersReducedMotion ? undefined : { opacity: 0, y: -8 }}
                  transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                >
                  <ErrorBoundary
                    fallbackTitle="Something went wrong while displaying Questions"
                    onReset={() => setActiveStep('brief')}
                    onRunOfflineDemo={handleTryBakeryExample}
                  >
                    <QuestionsStep
                      questions={editableQuestions}
                      onToggleInclude={(id) =>
                        setEditableQuestions((prev) =>
                          prev.map((q) => (q.id === id ? { ...q, included: !q.included } : q)),
                        )
                      }
                      onChangeQuestion={(id, value) =>
                        setEditableQuestions((prev) =>
                          prev.map((q) => (q.id === id ? { ...q, question: value } : q)),
                        )
                      }
                      onCopyForWhatsApp={handleCopyForWhatsApp}
                      onCopyForEmail={handleCopyForEmail}
                      copiedWhatsApp={copiedWhatsApp}
                      copiedEmail={copiedEmail}
                      animateCopyMessage={demoActive && demoAnimateCopy}
                      highlightSection={demoActive && (demoStep === 5 || demoStep === 6)}
                      replyText={replyText}
                      onChangeReplyText={(val) => {
                        setReplyText(val);
                        if (replyErrorMessage) setReplyErrorMessage(null);
                      }}
                      onReplyUpdate={() => runAnalysis(true)}
                      isLoading={isLoading}
                      isDemoActive={demoActive}
                      currentVersion={displayedResult.version}
                      isRecomputingQuestions={isRecomputingQuestions}
                      questionsUpdatedAfterEdit={questionsUpdatedAfterEdit}
                      questionsRecomputeError={questionsRecomputeError}
                      onRetryRecomputeQuestions={handleRetryRecomputeQuestions}
                      replyErrorMessage={replyErrorMessage}
                      onRunOfflineDemo={handleTryBakeryExample}
                    />
                  </ErrorBoundary>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        <ProofStrip
          verifiedCount={proofSource.verification.verifiedCount}
          attemptedCount={proofSource.verification.attemptedCount}
          gapsAskedCount={proofGapsAsked}
        />

        <div className="max-w-[1100px] w-full mx-auto px-4 sm:px-6 lg:px-8">
          <HowToUseSection />
        </div>
      </main>

      <footer className="border-t border-[var(--ink)] bg-[var(--bg-card)] py-6 px-4 sm:px-6 lg:px-8 mb-16 md:mb-0">
        <div className="max-w-[1100px] mx-auto flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
          <span>BriefReady — Red-pen clarity for client messages.</span>
          <span>No accounts · Nothing stored · Quote-verified briefs</span>
        </div>
      </footer>

      <MobileBottomTabBar
        activeStep={activeStep}
        onSelectStep={handleSelectStep}
        hasResult={Boolean(displayedResult)}
      />

      {demoActive && (
        <DemoControlBar
          currentStep={demoStep}
          isPlaying={demoPlaying}
          isCompleted={demoCompleted}
          speed={demoSpeed}
          onTogglePlay={() => setDemoPlaying((p) => !p)}
          onNext={() => {
            setDemoPlaying(false);
            enterDemoStep(Math.min(6, demoStep + 1), true);
          }}
          onBack={() => {
            setDemoPlaying(false);
            enterDemoStep(Math.max(1, demoStep - 1), true);
          }}
          onCycleSpeed={() =>
            setDemoSpeed((s) => (s === 1 ? 1.5 : s === 1.5 ? 2 : 1))
          }
          onExit={handleExitDemo}
          onTryOwn={handleTryOwnAfterDemo}
        />
      )}

      <PreviewModal isOpen={previewOpen} onClose={() => setPreviewOpen(false)} />
    </div>
  );
}
