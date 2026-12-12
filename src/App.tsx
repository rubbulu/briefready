import {
  AlertCircle,
  ArrowLeft,
  Database,
  Eye,
  FolderPlus,
  MessageSquare,
  FileText,
  GitBranch,
  X,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BriefDocumentStep } from './components/BriefDocumentStep.tsx';
import { ConversationTab } from './components/ConversationTab.tsx';
import { DemoControlBar } from './components/DemoControlBar.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { HowToUseSection } from './components/HowToUseSection.tsx';
import { MobileBottomTabBar } from './components/MobileBottomTabBar.tsx';
import { MAX_REQUEST_CHARS, PasteStep } from './components/PasteStep.tsx';
import { PreviewModal } from './components/PreviewModal.tsx';
import { ProjectSidebar } from './components/ProjectSidebar.tsx';
import { ProofStrip } from './components/ProofStrip.tsx';
import { QuestionsStep } from './components/QuestionsStep.tsx';
import { ReviewStep } from './components/ReviewStep.tsx';
import { TopBar } from './components/TopBar.tsx';
import { VersionTimeline } from './components/VersionTimeline.tsx';
import { VersionsTab } from './components/VersionsTab.tsx';
import {
  NewProjectModal,
  WorkspaceBackupModal,
} from './components/WorkspaceModals.tsx';
import {
  DEMO_REQUEST_TEXT,
  DEMO_RESULT_V1,
  SAMPLE_PRESETS,
} from './data/samplesAndScripts.ts';
import {
  isQuotaExceededError,
  loadPersistedUiState,
  requestPersistentBrowserStorage,
  savePersistedUiState,
  workspaceDb,
  WorkspaceQuotaError,
} from './storage/workspaceDb.ts';
import type {
  AnalysisResult,
  BriefFieldKey,
  BriefFields,
  BriefFieldState,
  BriefState,
  ChecklistItem,
  QuestionItem,
  ReviewItem,
  SamplePreset,
  UniversalFieldKey,
  WorkspaceStep,
} from './types/brief.ts';
import type {
  ActivityEventRecord,
  ProjectListSummary,
  ProjectMainTab,
  ProjectRecord,
  ProjectVersionRecord,
  VersionSource,
  WorkspaceBackupPayload,
  WorkspaceStorageEstimate,
} from './types/workspace.ts';
import {
  briefStateToFields,
  buildInitialBriefState,
  getBriefFieldCounts,
  syncChecklistWithUserEdit,
  syncQuestionsWithBriefState,
  UNIVERSAL_KEY_TO_BRIEF_FIELD,
} from './utils/briefState.ts';
import { validateBriefFieldValue } from './utils/briefFieldValidation.ts';
import {
  findVerifiedQuoteInText,
  verifyAnalysisResult,
} from './utils/quoteVerifier.ts';
import {
  BRIEF_FIELD_LABELS,
  buildEventsForVersionScan,
  buildRequestContextForReply,
  extractScopeChangesFromEvents,
  mergeBriefStateForNextVersion,
  migrateLegacySessionDraft,
  type IngestLogMeta,
} from './utils/workspaceLogic.ts';

const LazyDevStorageTestPage = import.meta.env?.DEV
  ? lazy(() =>
      import('./components/DevStorageTestPage.tsx').then((m) => ({
        default: m.DevStorageTestPage,
      })),
    )
  : null;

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
    '',
    `Prepared with Onpoint`,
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

const REQUEST_TIMEOUT_MS = 70000;

function createQueueId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `q-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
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
    return 'The request timed out after 70 seconds. Please try again, or run the offline bakery demo.';
  }
  if (err instanceof Error && err.name === 'AbortError') {
    return 'The request timed out after 70 seconds. Please try again, or run the offline bakery demo.';
  }

  if (status === 504 || code === 'TIMEOUT') {
    return 'The review timed out after 70 seconds. Please try again, or run the offline bakery demo.';
  }

  if (code === 'QUOTA') {
    return 'Free AI quota is used up for today. Try the bakery example (works offline) or come back after the reset.';
  }

  if ((code === 'IP_RATE_LIMIT' || code === 'BUSY' || code === 'QUEUE_TIMEOUT') && serverMessage) {
    return serverMessage;
  }

  if (status === 429 || code === 'RATE_LIMITED') {
    return 'Free AI quota is used up for today. Try the bakery example (works offline) or come back after the reset.';
  }

  if (status === 503 || code === 'MISSING_API_KEY') {
    return 'The AI review service is temporarily unavailable. You can run the offline bakery demo right now.';
  }

  if (
    status === 400 &&
    (code === 'EMPTY_INPUT' ||
      code === 'EMPTY_REPLY' ||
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

  // Persistent multi-project workspace state
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [projectSummaries, setProjectSummaries] = useState<ProjectListSummary[]>([]);
  const [storageEstimate, setStorageEstimate] = useState<WorkspaceStorageEstimate | null>(null);
  const [activeProject, setActiveProject] = useState<ProjectRecord | null>(null);
  const [projectVersions, setProjectVersions] = useState<ProjectVersionRecord[]>([]);
  const [projectEvents, setProjectEvents] = useState<ActivityEventRecord[]>([]);
  const [viewingVersionNumber, setViewingVersionNumber] = useState<number | null>(null);
  const [mainTab, setMainTab] = useState<ProjectMainTab>('brief');
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [storageQuotaError, setStorageQuotaError] = useState<string | null>(null);

  // Modals / Drawers / Dev Tests
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [newProjectModalOpen, setNewProjectModalOpen] = useState(false);
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [devTestsOpen, setDevTestsOpen] = useState(() => {
    if (!import.meta.env?.DEV || typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('devTests') === '1';
  });

  // Active brief workflow state (hydrated from active/viewing version)
  const [requestText, setRequestText] = useState('');
  const [replyText, setReplyText] = useState('');
  const [displayedResult, setDisplayedResult] = useState<AnalysisResult | null>(null);
  const [briefState, setBriefState] = useState<BriefState | null>(null);
  const [editableChecklist, setEditableChecklist] = useState<ChecklistItem[]>([]);
  const [editableQuestions, setEditableQuestions] = useState<QuestionItem[]>([]);
  const [missingAnswers, setMissingAnswers] = useState<Record<string, string>>({});

  const [isRecomputingQuestions, setIsRecomputingQuestions] = useState(false);
  const [questionsUpdatedAfterEdit, setQuestionsUpdatedAfterEdit] = useState(false);
  const [questionsRecomputeError, setQuestionsRecomputeError] = useState<string | null>(null);

  const [activeStep, setActiveStep] = useState<WorkspaceStep>('paste');
  const [isLoading, setIsLoading] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [isQueuedInLine, setIsQueuedInLine] = useState(false);
  const [waitStage, setWaitStage] = useState<0 | 1 | 2>(0);
  const [scanPreviewResult, setScanPreviewResult] = useState<AnalysisResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [replyErrorMessage, setReplyErrorMessage] = useState<string | null>(null);
  const [lastAnsweredModel, setLastAnsweredModel] = useState<string | null>(null);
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
  const saveDraftTimerRef = useRef<number | null>(null);
  const recomputeDebounceRef = useRef<number | null>(null);
  const recomputeAbortRef = useRef<AbortController | null>(null);
  const analyzeAbortRef = useRef<AbortController | null>(null);
  const isAnalyzingRef = useRef(false);
  const analyzeSeqRef = useRef(0);
  const recomputeSeqRef = useRef(0);
  const pasteTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingInputSourceRef = useRef<{
    source: VersionSource;
    sourceLabel?: string;
    ingestMeta?: IngestLogMeta;
    loggedToProjectId?: string;
  }>({
    source: 'initial',
  });

  // Live refs for async callbacks
  const latestActiveProjectRef = useRef<ProjectRecord | null>(activeProject);
  const latestVersionsRef = useRef<ProjectVersionRecord[]>(projectVersions);
  const latestViewingVersionNumberRef = useRef<number | null>(viewingVersionNumber);
  const latestBriefStateRef = useRef<BriefState | null>(briefState);
  const latestRequestTextRef = useRef(requestText);
  const latestReplyTextRef = useRef(replyText);
  const latestDisplayedResultRef = useRef<AnalysisResult | null>(displayedResult);
  const latestChecklistRef = useRef<ChecklistItem[]>(editableChecklist);
  const latestQuestionsRef = useRef<QuestionItem[]>(editableQuestions);
  const latestMissingAnswersRef = useRef<Record<string, string>>(missingAnswers);

  latestActiveProjectRef.current = activeProject;
  latestVersionsRef.current = projectVersions;
  latestViewingVersionNumberRef.current = viewingVersionNumber;
  latestBriefStateRef.current = briefState;
  latestRequestTextRef.current = requestText;
  latestReplyTextRef.current = replyText;
  latestDisplayedResultRef.current = displayedResult;
  latestChecklistRef.current = editableChecklist;
  latestQuestionsRef.current = editableQuestions;
  latestMissingAnswersRef.current = missingAnswers;

  const workingVersion = useMemo(() => {
    if (projectVersions.length === 0) return null;
    if (activeProject?.activeVersionId) {
      const found = projectVersions.find((v) => v.id === activeProject.activeVersionId);
      if (found) return found;
    }
    return projectVersions[projectVersions.length - 1];
  }, [activeProject?.activeVersionId, projectVersions]);

  const viewedVersion = useMemo(() => {
    if (projectVersions.length === 0) return null;
    if (viewingVersionNumber !== null) {
      const found = projectVersions.find((v) => v.number === viewingVersionNumber);
      if (found) return found;
    }
    return workingVersion;
  }, [projectVersions, viewingVersionNumber, workingVersion]);

  const isReadOnlyViewing = Boolean(
    viewedVersion && workingVersion && viewedVersion.id !== workingVersion.id,
  );

  const scopeChanges = useMemo(
    () => extractScopeChangesFromEvents(projectEvents),
    [projectEvents],
  );

  const handleStorageError = useCallback((err: unknown) => {
    if (isQuotaExceededError(err) || err instanceof WorkspaceQuotaError) {
      setStorageQuotaError(
        'Storage is full. Export a backup or delete old projects.',
      );
    } else {
      setStorageQuotaError(
        err instanceof Error
          ? err.message
          : 'Could not save your workspace changes right now.',
      );
    }
  }, []);

  const refreshSidebarAndEstimate = useCallback(async () => {
    try {
      const [summaries, est] = await Promise.all([
        workspaceDb.listProjectSummaries(),
        workspaceDb.getStorageEstimate(),
      ]);
      setProjectSummaries(summaries);
      setStorageEstimate(est);
    } catch (err) {
      handleStorageError(err);
    }
  }, [handleStorageError]);

  const cancelInFlightAnalysis = useCallback(() => {
    analyzeSeqRef.current += 1;
    if (analyzeAbortRef.current) {
      analyzeAbortRef.current.abort();
      analyzeAbortRef.current = null;
    }
    isAnalyzingRef.current = false;
    setIsLoading(false);
    setIsScanning(false);
    setIsQueuedInLine(false);
    setScanPreviewResult(null);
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
    setIsQueuedInLine(false);
    setQuestionsUpdatedAfterEdit(false);
    setQuestionsRecomputeError(null);
  }, []);

  const hydrateFromVersionRecord = useCallback(
    (
      ver: ProjectVersionRecord | null,
      allVersions: ProjectVersionRecord[],
    ) => {
      resetRecomputeLifecycle();
      if (!ver) {
        setViewingVersionNumber(null);
        setDisplayedResult(null);
        setBriefState(null);
        latestBriefStateRef.current = null;
        setEditableChecklist([]);
        setEditableQuestions([]);
        setMissingAnswers({});
        setRequestText('');
        setReplyText('');
        setLastAnsweredModel(null);
        setActiveItemId(null);
        setErrorMessage(null);
        setReplyErrorMessage(null);
        return;
      }

      const ordered = [...allVersions].sort((a, b) => a.number - b.number);
      const firstVer = ordered[0];
      const origText = firstVer?.clientMessage ?? ver.clientMessage;
      const verReplyText =
        ver.number >= 2 && ver.clientMessage !== origText ? ver.clientMessage : '';

      setViewingVersionNumber(ver.number);
      setRequestText(origText);
      setReplyText(verReplyText);
      setDisplayedResult(ver.analysisResult);
      latestDisplayedResultRef.current = ver.analysisResult;
      setBriefState(ver.briefState);
      latestBriefStateRef.current = ver.briefState;
      setEditableChecklist(
        ver.checklist && ver.checklist.length > 0
          ? ver.checklist.map((c) => ({ ...c }))
          : ver.analysisResult.checklist.map((c) => ({ ...c })),
      );
      setEditableQuestions(ver.questions.map((q) => ({ ...q })));
      setMissingAnswers(ver.missingAnswers ? { ...ver.missingAnswers } : {});
      setLastAnsweredModel(ver.analysisResult.answeredByModel ?? null);
      setActiveItemId(null);
      setErrorMessage(null);
      setReplyErrorMessage(null);
    },
    [resetRecomputeLifecycle],
  );

  const openProjectById = useCallback(
    async (
      projectId: string,
      options?: {
        targetTab?: ProjectMainTab;
        targetStep?: WorkspaceStep;
      },
    ) => {
      try {
        const [proj, versions, events] = await Promise.all([
          workspaceDb.getProject(projectId),
          workspaceDb.getProjectVersions(projectId),
          workspaceDb.getAllProjectEvents(projectId),
        ]);
        if (!proj) return;

        setActiveProject(proj);
        setProjectVersions(versions);
        setProjectEvents(events);

        const activeVer =
          (proj.activeVersionId
            ? versions.find((v) => v.id === proj.activeVersionId)
            : undefined) ?? versions[versions.length - 1] ?? null;

        hydrateFromVersionRecord(activeVer, versions);

        // If project has unsent imported draft client_message event with 0 versions, prefill PasteStep
        if (!activeVer) {
          const draftEvt = events.find((e) => e.type === 'client_message');
          if (draftEvt && typeof draftEvt.payload?.text === 'string') {
            setRequestText(draftEvt.payload.text);
          }
        }

        if (options?.targetTab) {
          setMainTab(options.targetTab);
        } else {
          setMainTab(versions.length > 0 ? 'conversation' : 'brief');
        }

        if (options?.targetStep) {
          setActiveStep(
            options.targetStep !== 'paste' && !activeVer ? 'paste' : options.targetStep,
          );
        } else {
          setActiveStep(activeVer ? 'brief' : 'paste');
        }

        setSaveStatus('saved');
      } catch (err) {
        handleStorageError(err);
      }
    },
    [handleStorageError, hydrateFromVersionRecord],
  );

  // Initial mount: persistent storage request, one-time legacy sessionStorage migration, restore active project/tab/scroll
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        void requestPersistentBrowserStorage();
        const migrated = await migrateLegacySessionDraft(workspaceDb);
        const [summaries, est] = await Promise.all([
          workspaceDb.listProjectSummaries(),
          workspaceDb.getStorageEstimate(),
        ]);
        if (cancelled) return;
        setProjectSummaries(summaries);
        setStorageEstimate(est);

        const savedUi = loadPersistedUiState();
        const hasSavedProject =
          savedUi?.activeProjectId &&
          summaries.some((s) => s.project.id === savedUi.activeProjectId);

        let initialProjectId: string | null = null;
        if (migrated) {
          initialProjectId = migrated.id;
        } else if (hasSavedProject && savedUi?.activeProjectId) {
          initialProjectId = savedUi.activeProjectId;
        } else {
          const firstActive = summaries.find((s) => !s.project.archived) ?? summaries[0];
          initialProjectId = firstActive?.project.id ?? null;
        }

        if (initialProjectId) {
          const restoreUi = Boolean(!migrated && hasSavedProject && savedUi);
          await openProjectById(initialProjectId, {
            targetTab: restoreUi ? savedUi!.mainTab : undefined,
            targetStep: restoreUi ? savedUi!.workspaceStep : undefined,
          });
          if (!cancelled && restoreUi && savedUi && savedUi.scrollY > 0) {
            window.setTimeout(() => {
              window.scrollTo(0, savedUi.scrollY);
            }, 80);
          }
        } else {
          setSaveStatus('idle');
        }
      } catch (err) {
        if (!cancelled) handleStorageError(err);
      } finally {
        if (!cancelled) setWorkspaceReady(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [handleStorageError, openProjectById]);

  // Persist exact active project, tab, step, and scroll position on changes & scroll
  useEffect(() => {
    if (!workspaceReady || demoActive) return;

    const persistUi = () => {
      savePersistedUiState({
        activeProjectId: activeProject?.id ?? null,
        mainTab,
        workspaceStep: activeStep,
        scrollY: typeof window !== 'undefined' ? window.scrollY : 0,
      });
    };

    persistUi();

    let scrollTimer: number | null = null;
    const onScroll = () => {
      if (scrollTimer) window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(persistUi, 250);
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (scrollTimer) window.clearTimeout(scrollTimer);
    };
  }, [workspaceReady, demoActive, activeProject?.id, mainTab, activeStep]);

  const isWaitingForScan = isLoading || isScanning || isRecomputingQuestions;

  useEffect(() => {
    if (!isWaitingForScan) {
      setWaitStage(0);
      return;
    }

    setWaitStage(0);
    const nextInLineTimer = window.setTimeout(() => {
      setWaitStage((prev) => (prev < 1 ? 1 : prev));
    }, 4000);
    const almostThereTimer = window.setTimeout(() => {
      setWaitStage(2);
    }, 15000);

    return () => {
      window.clearTimeout(nextInLineTimer);
      window.clearTimeout(almostThereTimer);
    };
  }, [isWaitingForScan]);

  const waitingStatusMessage =
    waitStage >= 2
      ? 'Still working, almost there'
      : isQueuedInLine || waitStage >= 1
        ? "Scanning, you're next in line"
        : 'Scanning...';

  useEffect(() => {
    return () => {
      if (recomputeDebounceRef.current) {
        window.clearTimeout(recomputeDebounceRef.current);
      }
      if (recomputeAbortRef.current) {
        recomputeAbortRef.current.abort();
      }
      if (analyzeAbortRef.current) {
        analyzeAbortRef.current.abort();
      }
      if (scanTimeoutRef.current) {
        window.clearTimeout(scanTimeoutRef.current);
      }
      if (copyTimeoutRef.current) {
        window.clearTimeout(copyTimeoutRef.current);
      }
      if (saveDraftTimerRef.current) {
        window.clearTimeout(saveDraftTimerRef.current);
      }
    };
  }, []);

  const handleOpenVersionReadOnly = useCallback(
    (versionNumber: number) => {
      const target = projectVersions.find((v) => v.number === versionNumber);
      if (!target) return;
      hydrateFromVersionRecord(target, projectVersions);
      setMainTab('brief');
      setActiveStep('brief');
      document.getElementById('workspace')?.scrollIntoView({
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
        block: 'start',
      });
    },
    [hydrateFromVersionRecord, prefersReducedMotion, projectVersions],
  );

  const handleMakeVersionActive = useCallback(
    async (versionId: string) => {
      const proj = latestActiveProjectRef.current;
      if (!proj) return;
      try {
        setSaveStatus('saving');
        const { project: updatedProj, event } = await workspaceDb.makeVersionActive(
          proj.id,
          versionId,
        );
        const targetVer = latestVersionsRef.current.find((v) => v.id === versionId) ?? null;
        setActiveProject(updatedProj);
        setProjectEvents((prev) => [...prev, event]);
        hydrateFromVersionRecord(targetVer, latestVersionsRef.current);
        setSaveStatus('saved');
        await refreshSidebarAndEstimate();
      } catch (err) {
        setSaveStatus('idle');
        handleStorageError(err);
      }
    },
    [handleStorageError, hydrateFromVersionRecord, refreshSidebarAndEstimate],
  );

  const handleCreateProject = useCallback(
    async (name: string, clientName: string) => {
      try {
        setSaveStatus('saving');
        cancelInFlightAnalysis();
        resetRecomputeLifecycle();
        if (demoActive) {
          setDemoActive(false);
          setDemoPlaying(false);
          setDemoCompleted(false);
          setDemoAnimateCopy(false);
        }
        const { project, event } = await workspaceDb.createProject({ name, clientName });
        setActiveProject(project);
        setProjectVersions([]);
        setProjectEvents([event]);
        hydrateFromVersionRecord(null, []);
        setMainTab('brief');
        setActiveStep('paste');
        setSaveStatus('saved');
        await refreshSidebarAndEstimate();
        window.setTimeout(() => pasteTextareaRef.current?.focus(), 120);
      } catch (err) {
        setSaveStatus('idle');
        handleStorageError(err);
      }
    },
    [
      cancelInFlightAnalysis,
      demoActive,
      handleStorageError,
      hydrateFromVersionRecord,
      refreshSidebarAndEstimate,
      resetRecomputeLifecycle,
    ],
  );

  const handleRenameProject = useCallback(
    async (projectId: string, name: string, clientName: string) => {
      try {
        setSaveStatus('saving');
        const updated = await workspaceDb.renameProject(projectId, name, clientName);
        if (updated && latestActiveProjectRef.current?.id === projectId) {
          setActiveProject(updated);
        }
        setSaveStatus('saved');
        await refreshSidebarAndEstimate();
      } catch (err) {
        setSaveStatus('idle');
        handleStorageError(err);
      }
    },
    [handleStorageError, refreshSidebarAndEstimate],
  );

  const handleArchiveProject = useCallback(
    async (projectId: string, archived: boolean) => {
      try {
        setSaveStatus('saving');
        const updated = await workspaceDb.setProjectArchived(projectId, archived);
        if (updated && latestActiveProjectRef.current?.id === projectId) {
          setActiveProject(updated);
        }
        setSaveStatus('saved');
        await refreshSidebarAndEstimate();
      } catch (err) {
        setSaveStatus('idle');
        handleStorageError(err);
      }
    },
    [handleStorageError, refreshSidebarAndEstimate],
  );

  const handleDeleteProject = useCallback(
    async (projectId: string) => {
      try {
        setSaveStatus('saving');
        await workspaceDb.deleteProject(projectId);
        const remaining = await workspaceDb.listProjectSummaries();
        const est = await workspaceDb.getStorageEstimate();
        setProjectSummaries(remaining);
        setStorageEstimate(est);

        if (latestActiveProjectRef.current?.id === projectId) {
          const next = remaining.find((s) => !s.project.archived) ?? remaining[0];
          if (next) {
            await openProjectById(next.project.id);
          } else {
            setActiveProject(null);
            setProjectVersions([]);
            setProjectEvents([]);
            hydrateFromVersionRecord(null, []);
            setMainTab('brief');
            setActiveStep('paste');
          }
        }
        setSaveStatus('saved');
      } catch (err) {
        setSaveStatus('idle');
        handleStorageError(err);
      }
    },
    [handleStorageError, hydrateFromVersionRecord, openProjectById],
  );

  const handleSwitchVersion = useCallback(
    (verNum: 1 | 2) => {
      const target = projectVersions.find((v) => v.number === verNum);
      if (target) {
        hydrateFromVersionRecord(target, projectVersions);
      }
    },
    [hydrateFromVersionRecord, projectVersions],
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
        setMainTab('brief');
        setActiveStep('paste');
        scrollToWorkspace();
        window.setTimeout(() => pasteTextareaRef.current?.focus(), 300);
        return;
      }
      setMainTab('brief');
      setActiveStep(step);
      scrollToWorkspace();
    },
    [displayedResult, scrollToWorkspace],
  );

  const handleClear = useCallback(() => {
    if (isReadOnlyViewing) return;
    if (scanTimeoutRef.current) {
      window.clearTimeout(scanTimeoutRef.current);
      scanTimeoutRef.current = null;
    }
    cancelInFlightAnalysis();
    resetRecomputeLifecycle();
    pendingInputSourceRef.current = { source: 'initial' };
    setRequestText('');
    setReplyText('');
    setErrorMessage(null);
    setReplyErrorMessage(null);
    setActiveItemId(null);
    setActiveStep('paste');
    if (projectVersions.length === 0) {
      setDisplayedResult(null);
      setBriefState(null);
      latestBriefStateRef.current = null;
      setEditableChecklist([]);
      setEditableQuestions([]);
      setMissingAnswers({});
      setLastAnsweredModel(null);
    }
  }, [cancelInFlightAnalysis, isReadOnlyViewing, projectVersions.length, resetRecomputeLifecycle]);

  const handleSelectSample = useCallback(
    (sample: SamplePreset) => {
      if (scanTimeoutRef.current) {
        window.clearTimeout(scanTimeoutRef.current);
        scanTimeoutRef.current = null;
      }
      cancelInFlightAnalysis();
      resetRecomputeLifecycle();
      if (demoActive) {
        setDemoActive(false);
        setDemoPlaying(false);
        setDemoCompleted(false);
        setDemoAnimateCopy(false);
      }
      pendingInputSourceRef.current = { source: 'initial' };
      setRequestText(sample.text);
      setReplyText('');
      setErrorMessage(null);
      setReplyErrorMessage(null);
      setMainTab('brief');
      setActiveStep('paste');
    },
    [cancelInFlightAnalysis, demoActive, resetRecomputeLifecycle],
  );

  const persistVersionSnapshotQuietly = useCallback(
    async (
      nextBriefState: BriefState,
      nextQuestions: QuestionItem[],
      nextChecklist: ChecklistItem[],
      nextMissingAnswers: Record<string, string>,
    ) => {
      const proj = latestActiveProjectRef.current;
      const working =
        (proj?.activeVersionId
          ? latestVersionsRef.current.find((v) => v.id === proj.activeVersionId)
          : undefined) ??
        latestVersionsRef.current[latestVersionsRef.current.length - 1];
      if (!proj || !working) return;
      if (
        latestViewingVersionNumberRef.current !== null &&
        latestViewingVersionNumberRef.current !== working.number
      ) {
        return;
      }

      try {
        setSaveStatus('saving');
        const updated = await workspaceDb.updateVersionStateWithEvents({
          projectId: proj.id,
          versionId: working.id,
          briefState: nextBriefState,
          questions: nextQuestions,
          checklist: nextChecklist,
          missingAnswers: nextMissingAnswers,
          events: [],
        });
        setActiveProject(updated.project);
        setProjectVersions((prev) =>
          prev.map((v) => (v.id === updated.version.id ? updated.version : v)),
        );
        setSaveStatus('saved');
        await refreshSidebarAndEstimate();
      } catch (err) {
        setSaveStatus('idle');
        handleStorageError(err);
      }
    },
    [handleStorageError, refreshSidebarAndEstimate],
  );

  const handleTryBakeryExample = useCallback(() => {
    if (scanTimeoutRef.current) {
      window.clearTimeout(scanTimeoutRef.current);
    }
    cancelInFlightAnalysis();
    setDemoActive(false);
    setDemoPlaying(false);
    setDemoCompleted(false);
    setDemoAnimateCopy(false);
    setRequestText(DEMO_REQUEST_TEXT);
    setReplyText('');
    setErrorMessage(null);
    setReplyErrorMessage(null);
    setLastAnsweredModel(null);
    setMainTab('brief');
    setActiveStep('paste');
    setScanPreviewResult(DEMO_RESULT_V1);
    setIsScanning(true);

    scanTimeoutRef.current = window.setTimeout(
      async () => {
        setIsScanning(false);
        setScanPreviewResult(null);

        try {
          setSaveStatus('saving');
          let targetProject = latestActiveProjectRef.current;
          let targetEvents = projectEvents;

          // If user has no active project or already has versions in current project,
          // create a clean persistent project for the bakery example so existing client work is never overwritten.
          if (!targetProject || latestVersionsRef.current.length > 0) {
            const created = await workspaceDb.createProject({
              name: DEMO_RESULT_V1.brief.project,
              clientName: 'Bakery example',
            });
            targetProject = created.project;
            targetEvents = [created.event];
            setProjectVersions([]);
          }

          const merged = mergeBriefStateForNextVersion({
            prevBriefState: null,
            prevVersionNumber: 0,
            nextVersionNumber: 1,
            nextAnalysis: DEMO_RESULT_V1,
          });
          const eventsToLog = buildEventsForVersionScan({
            versionNumber: 1,
            source: 'initial',
            sourceLabel: 'offline bakery example',
            clientMessage: DEMO_REQUEST_TEXT,
            analysisResult: DEMO_RESULT_V1,
            mergedResult: merged,
          });

          const committed = await workspaceDb.commitNewVersionWithEvents({
            projectId: targetProject.id,
            version: {
              number: 1,
              createdAt: new Date().toISOString(),
              source: 'initial',
              sourceLabel: 'offline bakery example',
              clientMessage: DEMO_REQUEST_TEXT,
              analysisResult: DEMO_RESULT_V1,
              briefState: merged.mergedBriefState,
              questions: merged.mergedQuestions,
              checklist: DEMO_RESULT_V1.checklist,
              missingAnswers: {},
            },
            events: eventsToLog,
            projectNameSuggestion: DEMO_RESULT_V1.brief.project,
            makeActive: true,
          });

          setActiveProject(committed.project);
          setProjectVersions([committed.version]);
          setProjectEvents([...targetEvents, ...committed.events]);
          hydrateFromVersionRecord(committed.version, [committed.version]);
          setMainTab('brief');
          setActiveStep('review');
          setSaveStatus('saved');
          await refreshSidebarAndEstimate();
          scrollToWorkspace();
        } catch (err) {
          setSaveStatus('idle');
          handleStorageError(err);
          // Still display the offline demo in memory if storage quota is exceeded
          const fallbackBrief = buildInitialBriefState(DEMO_RESULT_V1);
          setDisplayedResult(DEMO_RESULT_V1);
          setBriefState(fallbackBrief);
          latestBriefStateRef.current = fallbackBrief;
          setEditableChecklist(DEMO_RESULT_V1.checklist.map((c) => ({ ...c })));
          setEditableQuestions(DEMO_RESULT_V1.questions.map((q) => ({ ...q })));
          setMissingAnswers({});
          setActiveStep('review');
          scrollToWorkspace();
        }
      },
      prefersReducedMotion ? 150 : 2000,
    );
  }, [
    cancelInFlightAnalysis,
    handleStorageError,
    hydrateFromVersionRecord,
    prefersReducedMotion,
    projectEvents,
    refreshSidebarAndEstimate,
    scrollToWorkspace,
  ]);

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
      const queueId = createQueueId();
      const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

      recomputeSeqRef.current += 1;
      const seq = recomputeSeqRef.current;

      setIsRecomputingQuestions(true);
      setIsQueuedInLine(false);
      setQuestionsRecomputeError(null);

      let pollActive = true;
      const pollInterval = window.setInterval(async () => {
        if (!pollActive || seq !== recomputeSeqRef.current) return;
        try {
          const statusRes = await fetch(
            `/api/queue-status?id=${encodeURIComponent(queueId)}`,
            { signal: controller.signal },
          );
          if (!statusRes.ok || !pollActive || seq !== recomputeSeqRef.current) return;
          const statusData = (await statusRes.json()) as { inQueue?: boolean };
          setIsQueuedInLine(Boolean(statusData?.inQueue));
        } catch {
          // Ignore transient status poll failures
        }
      }, 450);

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
            queueId,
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
            serverMessage:
              typeof data?.error === 'string'
                ? data.error.trim()
                : typeof data?.message === 'string'
                  ? data.message.trim()
                  : undefined,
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

        if (typeof data.answeredByModel === 'string' && data.answeredByModel.trim()) {
          setLastAnsweredModel(data.answeredByModel.trim());
        }

        const returnedQuestions = (data.questions as unknown[])
          .filter(
            (q): q is Record<string, unknown> =>
              Boolean(
                q &&
                  typeof q === 'object' &&
                  typeof (q as { question?: unknown }).question === 'string',
              ),
          )
          .map((q, idx): QuestionItem => {
            const p = Number(q.priority);
            const priority: 1 | 2 | 3 = p === 1 ? 1 : p === 2 ? 2 : 3;
            return {
              id: typeof q.id === 'string' && q.id ? q.id : `q-recomputed-${idx + 1}`,
              priority,
              question: String(q.question).trim(),
              resolvesField:
                typeof q.resolvesField === 'string' && q.resolvesField.trim()
                  ? q.resolvesField.trim()
                  : 'General',
              targetField:
                typeof q.targetField === 'string'
                  ? (q.targetField as BriefFieldKey)
                  : undefined,
              included: q.included !== false,
              isProjectTypeSpecific: Boolean(q.isProjectTypeSpecific),
              needsCheck: Boolean(q.needsCheck),
              checkReason:
                typeof q.checkReason === 'string' && q.checkReason.trim()
                  ? q.checkReason.trim()
                  : undefined,
            };
          })
          .filter((q) => q.question.length > 0);
        const baselineQuestions = latestDisplayedResultRef.current?.questions ?? [];

        const prevQ = latestQuestionsRef.current;
        const syncedReturned = returnedQuestions.map((rq) => {
          if (rq.needsCheck) {
            return { ...rq, included: true };
          }
          const rqField = (rq.resolvesField ?? '').toLowerCase();
          const existing = prevQ.find(
            (pq) =>
              (rq.targetField && pq.targetField === rq.targetField) ||
              (pq.resolvesField ?? '').toLowerCase() === rqField,
          );
          return {
            ...rq,
            included: existing ? existing.included : true,
          };
        });

        const nextQuestions = syncQuestionsWithBriefState({
          currentQuestions: syncedReturned,
          baselineQuestions,
          briefState: targetState,
        });

        setEditableQuestions(nextQuestions);
        latestQuestionsRef.current = nextQuestions;
        setQuestionsUpdatedAfterEdit(true);
        setQuestionsRecomputeError(null);

        void persistVersionSnapshotQuietly(
          targetState,
          nextQuestions,
          latestChecklistRef.current,
          latestMissingAnswersRef.current,
        );
      } catch (err: unknown) {
        if (seq !== recomputeSeqRef.current) return;
        setQuestionsRecomputeError(toFriendlyApiError({ err }));
      } finally {
        pollActive = false;
        window.clearInterval(pollInterval);
        window.clearTimeout(timeoutId);
        if (recomputeAbortRef.current === controller) {
          recomputeAbortRef.current = null;
        }
        if (seq === recomputeSeqRef.current) {
          setIsRecomputingQuestions(false);
          setIsQueuedInLine(false);
        }
      }
    },
    [persistVersionSnapshotQuietly],
  );

  const handleRetryRecomputeQuestions = useCallback(() => {
    if (latestBriefStateRef.current) {
      void recomputeQuestionsFromServer(latestBriefStateRef.current);
    }
  }, [recomputeQuestionsFromServer]);

  const handleUpdateBriefField = useCallback(
    (
      key: BriefFieldKey,
      rawValue: string,
      options?: { forceKeepAnyway?: boolean },
    ) => {
      if (isReadOnlyViewing) return;
      const prevState = latestBriefStateRef.current;
      if (!prevState) return;

      const trimmed = rawValue.trim();
      let nextFieldState: BriefFieldState;
      let validationOutcome: 'valid' | 'needs_check' | 'gibberish' = 'valid';

      if (!trimmed) {
        nextFieldState = {
          value: 'To be confirmed',
          status: 'missing',
          source: 'user-entered',
          quote: undefined,
        };
      } else {
        const validation = validateBriefFieldValue(key, trimmed);
        validationOutcome = validation.outcome;
        if (validation.outcome === 'gibberish') {
          if (!options?.forceKeepAnyway) {
            return;
          }
          nextFieldState = {
            value: trimmed,
            status: 'unclear',
            source: 'user-entered',
            quote: undefined,
            needsCheck: true,
            userUnchecked: true,
          };
        } else if (validation.outcome === 'needs_check') {
          nextFieldState = {
            value: trimmed,
            status: 'unclear',
            source: 'user-entered',
            quote: undefined,
            needsCheck: true,
            userUnchecked: false,
            followUpQuestion: validation.followUpQuestion,
          };
        } else {
          nextFieldState = {
            value: trimmed,
            status: 'clear',
            source: 'user-entered',
            quote: undefined,
            needsCheck: false,
            userUnchecked: false,
          };
        }
      }

      const nextBriefState: BriefState = {
        ...prevState,
        [key]: nextFieldState,
      };
      latestBriefStateRef.current = nextBriefState;
      setBriefState(nextBriefState);

      const baseChecklist = latestDisplayedResultRef.current?.checklist ?? [];
      const nextChecklist = syncChecklistWithUserEdit(
        latestChecklistRef.current,
        key,
        nextFieldState,
        baseChecklist,
      );
      setEditableChecklist(nextChecklist);
      latestChecklistRef.current = nextChecklist;

      const baselineQuestions = latestDisplayedResultRef.current?.questions ?? [];
      const nextQuestions = syncQuestionsWithBriefState({
        currentQuestions: latestQuestionsRef.current,
        baselineQuestions,
        briefState: nextBriefState,
        editedFieldKey: key,
      });
      setEditableQuestions(nextQuestions);
      latestQuestionsRef.current = nextQuestions;

      setQuestionsUpdatedAfterEdit(true);
      setQuestionsRecomputeError(null);

      const prevField = prevState[key];
      const fieldMeaningfullyChanged =
        prevField.status !== nextFieldState.status ||
        prevField.value.trim() !== nextFieldState.value.trim() ||
        Boolean(prevField.needsCheck) !== Boolean(nextFieldState.needsCheck);

      // Persist confirmed field edit/clear atomically to active version & append-only activity log
      const proj = latestActiveProjectRef.current;
      const working =
        (proj?.activeVersionId
          ? latestVersionsRef.current.find((v) => v.id === proj.activeVersionId)
          : undefined) ??
        latestVersionsRef.current[latestVersionsRef.current.length - 1];

      if (!demoActive && proj && working && fieldMeaningfullyChanged) {
        const fieldLabel = BRIEF_FIELD_LABELS[key];
        const editEvent = !trimmed
          ? {
              type: 'field_cleared' as const,
              versionNumber: working.number,
              actor: 'you' as const,
              title: `Cleared ${fieldLabel} (v${working.number})`,
              payload: {
                fieldKey: key,
                fieldLabel,
                removedValue: prevField.value,
                oldStatus: prevField.status,
              },
            }
          : {
              type: 'field_edited' as const,
              versionNumber: working.number,
              actor: 'you' as const,
              title: `Edited ${fieldLabel} to "${nextFieldState.value}" (v${working.number})`,
              payload: {
                fieldKey: key,
                fieldLabel,
                oldStatus: prevField.status,
                newStatus: nextFieldState.status,
                oldValue: prevField.value,
                newValue: nextFieldState.value,
                source: 'Entered by you',
                validationOutcome,
                userChoseKeepAnyway: Boolean(options?.forceKeepAnyway),
              },
            };

        setSaveStatus('saving');
        void workspaceDb
          .updateVersionStateWithEvents({
            projectId: proj.id,
            versionId: working.id,
            briefState: nextBriefState,
            questions: nextQuestions,
            checklist: nextChecklist,
            missingAnswers: latestMissingAnswersRef.current,
            events: [editEvent],
          })
          .then((saved) => {
            setActiveProject(saved.project);
            setProjectVersions((prev) =>
              prev.map((v) => (v.id === saved.version.id ? saved.version : v)),
            );
            setProjectEvents((prev) => [...prev, ...saved.events]);
            setSaveStatus('saved');
            return refreshSidebarAndEstimate();
          })
          .catch((err) => {
            setSaveStatus('idle');
            handleStorageError(err);
          });
      }

      if (key === 'project' || !fieldMeaningfullyChanged) {
        return;
      }

      if (recomputeDebounceRef.current) {
        window.clearTimeout(recomputeDebounceRef.current);
      }

      if (nextFieldState.status === 'unclear') {
        return;
      }

      if (!demoActive && latestRequestTextRef.current.trim()) {
        recomputeDebounceRef.current = window.setTimeout(() => {
          recomputeDebounceRef.current = null;
          if (latestBriefStateRef.current) {
            void recomputeQuestionsFromServer(latestBriefStateRef.current);
          }
        }, 1200);
      }
    },
    [
      demoActive,
      handleStorageError,
      isReadOnlyViewing,
      recomputeQuestionsFromServer,
      refreshSidebarAndEstimate,
    ],
  );

  const handleChangeMissingAnswer = useCallback(
    (
      itemId: string,
      universalKey: UniversalFieldKey | null | undefined,
      value: string,
      options?: { forceKeepAnyway?: boolean },
    ) => {
      if (isReadOnlyViewing) return;
      const nextMissing = { ...latestMissingAnswersRef.current, [itemId]: value };
      setMissingAnswers(nextMissing);
      latestMissingAnswersRef.current = nextMissing;
      if (universalKey) {
        const briefField = UNIVERSAL_KEY_TO_BRIEF_FIELD[universalKey];
        if (briefField) {
          handleUpdateBriefField(briefField, value, options);
        }
      }
    },
    [handleUpdateBriefField, isReadOnlyViewing],
  );

  const runAnalysis = useCallback(
    async (
      withReply: boolean,
      override?: { text?: string; stayOnConversation?: boolean },
    ) => {
      if (isAnalyzingRef.current) return;

      const stayOnConversation = Boolean(override?.stayOnConversation);
      const setTargetError = withReply ? setReplyErrorMessage : setErrorMessage;

      const activeVersionsSnapshot = latestVersionsRef.current;
      const effectiveWithReply = withReply && activeVersionsSnapshot.length > 0;

      const reqInput = !effectiveWithReply && override?.text !== undefined
        ? override.text
        : requestText;
      const replyInput = effectiveWithReply && override?.text !== undefined
        ? override.text
        : replyText;

      if (!effectiveWithReply) {
        const reqError = validateMessageInput(reqInput, 'request');
        if (reqError) {
          setTargetError(reqError);
          return;
        }
      } else {
        const replyError = validateMessageInput(replyInput, 'reply');
        if (replyError) {
          setReplyErrorMessage(replyError);
          return;
        }
      }

      const trimmedReq = reqInput.trim();
      const trimmedReply = replyInput.trim();

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const offlineMsg =
          'You appear to be offline. Check your internet connection and click Retry, or run the offline bakery demo.';
        setTargetError(offlineMsg);
        if (latestActiveProjectRef.current) {
          try {
            const res = await workspaceDb.appendEvents(latestActiveProjectRef.current.id, [
              {
                type: 'scan_failed',
                actor: 'system',
                title: 'Scan failed — offline',
                payload: { friendlyReason: offlineMsg },
              },
            ]);
            setActiveProject(res.project);
            setProjectEvents((prev) => [...prev, ...res.events]);
            await refreshSidebarAndEstimate();
          } catch (err) {
            handleStorageError(err);
          }
        }
        return;
      }

      analyzeSeqRef.current += 1;
      const seq = analyzeSeqRef.current;

      isAnalyzingRef.current = true;
      setIsLoading(true);
      setErrorMessage(null);
      setReplyErrorMessage(null);
      if (!effectiveWithReply && !stayOnConversation) {
        setScanPreviewResult(null);
        setIsScanning(true);
      }

      const scanDelayPromise =
        effectiveWithReply || stayOnConversation
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              window.setTimeout(resolve, prefersReducedMotion ? 150 : 2000);
            });

      if (analyzeAbortRef.current) {
        analyzeAbortRef.current.abort();
      }
      const controller = new AbortController();
      analyzeAbortRef.current = controller;
      const queueId = createQueueId();
      const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      setIsQueuedInLine(false);

      let pollActive = true;
      const pollInterval = window.setInterval(async () => {
        if (!pollActive || seq !== analyzeSeqRef.current) return;
        try {
          const statusRes = await fetch(
            `/api/queue-status?id=${encodeURIComponent(queueId)}`,
            { signal: controller.signal },
          );
          if (!statusRes.ok || !pollActive || seq !== analyzeSeqRef.current) return;
          const statusData = (await statusRes.json()) as { inQueue?: boolean };
          setIsQueuedInLine(Boolean(statusData?.inQueue));
        } catch {
          // Ignore transient status poll failures
        }
      }, 450);

      // Ensure a persistent project exists before committing (auto-create on straight paste)
      let targetProject = latestActiveProjectRef.current;
      let existingEvents = projectEvents;
      const previousWorkingVersion =
        (targetProject?.activeVersionId
          ? activeVersionsSnapshot.find((v) => v.id === targetProject?.activeVersionId)
          : undefined) ?? activeVersionsSnapshot[activeVersionsSnapshot.length - 1];

      const maxVerNum = activeVersionsSnapshot.reduce(
        (m, v) => Math.max(m, v.number),
        0,
      );
      const nextVersionNumber = effectiveWithReply ? maxVerNum + 1 : 1;

      const contextTextForAnalyze = effectiveWithReply
        ? buildRequestContextForReply(activeVersionsSnapshot, MAX_REQUEST_CHARS)
        : trimmedReq;

      const logScanFailure = async (friendlyReason: string) => {
        if (!targetProject) return;
        try {
          const failedRes = await workspaceDb.appendEvents(targetProject.id, [
            {
              type: 'scan_failed',
              versionNumber: nextVersionNumber,
              actor: 'system',
              title: `Scan failed for Version ${nextVersionNumber}`,
              payload: {
                friendlyReason,
                stage: effectiveWithReply ? 'reply' : 'initial',
              },
            },
          ]);
          setActiveProject(failedRes.project);
          setProjectEvents((prev) => [...prev, ...failedRes.events]);
          await refreshSidebarAndEstimate();
        } catch (err) {
          handleStorageError(err);
        }
      };

      try {
        const apiPromise = (async (): Promise<
          { error: string } | { verified: AnalysisResult }
        > => {
          const res = await fetch('/api/analyze', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              requestText: contextTextForAnalyze,
              replyText: effectiveWithReply ? trimmedReply : '',
              previousVersion: previousWorkingVersion?.number ?? 1,
              queueId,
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
                  typeof data?.error === 'string'
                    ? data.error.trim()
                    : typeof data?.message === 'string'
                      ? data.message.trim()
                      : undefined,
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
              contextTextForAnalyze,
              effectiveWithReply ? trimmedReply : '',
            );
          } catch {
            return {
              error: toFriendlyApiError({}),
            };
          }

          if (
            data.mode === 'basic' &&
            Array.isArray((data as unknown as AnalysisResult).items)
          ) {
            const rawUnclearBare = (data as unknown as AnalysisResult).items.find(
              (item) =>
                item.id === 'local-unclear-deliverables' &&
                item.status === 'unclear' &&
                item.quoteVerified === true &&
                typeof item.quote === 'string' &&
                item.quote.trim().length > 0 &&
                findVerifiedQuoteInText(item.quote, contextTextForAnalyze).found,
            );
            if (rawUnclearBare) {
              const matched = findVerifiedQuoteInText(
                rawUnclearBare.quote,
                contextTextForAnalyze,
              );
              const restoredItem: ReviewItem = {
                ...rawUnclearBare,
                quote: matched.matchedText,
                quoteVerified: true,
                quoteSource: 'original',
                unverifiedNotice: undefined,
              };
              const wasDowngraded = verified.items.some(
                (item) =>
                  item.id === 'local-unclear-deliverables' && item.status === 'missing',
              );
              const filteredItems = verified.items.filter(
                (item) => item.id !== 'local-unclear-deliverables',
              );
              verified = {
                ...verified,
                items: [restoredItem, ...filteredItems],
                checklist: verified.checklist.map((chk) =>
                  chk.id === `chk-${restoredItem.id}`
                    ? { ...chk, group: 'needs_confirmation' }
                    : chk,
                ),
                verification: wasDowngraded
                  ? {
                      verifiedCount: verified.verification.verifiedCount + 1,
                      attemptedCount: verified.verification.attemptedCount,
                      downgradedCount: Math.max(
                        0,
                        verified.verification.downgradedCount - 1,
                      ),
                    }
                  : verified.verification,
              };
            }
          }

          if (typeof data.answeredByModel === 'string' && data.answeredByModel.trim()) {
            verified = { ...verified, answeredByModel: data.answeredByModel.trim() };
          }
          if (data.mode === 'basic' || data.mode === 'ai') {
            verified = { ...verified, mode: data.mode };
          }

          if (!effectiveWithReply && !stayOnConversation && seq === analyzeSeqRef.current) {
            setScanPreviewResult(verified);
          }
          return { verified };
        })();

        const [apiOutcome] = await Promise.all([apiPromise, scanDelayPromise]);
        if (seq !== analyzeSeqRef.current) return;

        if ('error' in apiOutcome) {
          setTargetError(apiOutcome.error);
          await logScanFailure(apiOutcome.error);
          return;
        }

        const verifiedWithNum: AnalysisResult = {
          ...apiOutcome.verified,
          version: nextVersionNumber,
        };
        setLastAnsweredModel(verifiedWithNum.answeredByModel ?? null);

        // If user pasted straight into an empty workspace, create the persistent project now
        if (!targetProject) {
          setSaveStatus('saving');
          const suggestedTitle =
            verifiedWithNum.brief.project &&
            verifiedWithNum.brief.project.trim().toLowerCase() !== 'to be confirmed'
              ? verifiedWithNum.brief.project.trim()
              : 'Untitled project';
          const created = await workspaceDb.createProject({
            name: suggestedTitle,
            clientName: '',
          });
          targetProject = created.project;
          existingEvents = [created.event];
        }

        const sourceForVer: VersionSource = effectiveWithReply
          ? 'client-reply'
          : pendingInputSourceRef.current.source;
        const sourceLabelForVer = effectiveWithReply
          ? undefined
          : pendingInputSourceRef.current.sourceLabel;
        const pendingIngestMeta =
          !effectiveWithReply &&
          pendingInputSourceRef.current.ingestMeta &&
          pendingInputSourceRef.current.loggedToProjectId !== targetProject.id
            ? pendingInputSourceRef.current.ingestMeta
            : undefined;
        const messageTextForVer = effectiveWithReply ? trimmedReply : trimmedReq;

        const merged = mergeBriefStateForNextVersion({
          prevBriefState: effectiveWithReply && previousWorkingVersion
            ? previousWorkingVersion.briefState
            : null,
          prevVersionNumber: effectiveWithReply && previousWorkingVersion
            ? previousWorkingVersion.number
            : 0,
          nextVersionNumber,
          nextAnalysis: verifiedWithNum,
          prevQuestions: effectiveWithReply && previousWorkingVersion
            ? previousWorkingVersion.questions
            : [],
        });

        const eventsToLog = buildEventsForVersionScan({
          versionNumber: nextVersionNumber,
          builtFromVersionNumber:
            effectiveWithReply && previousWorkingVersion
              ? previousWorkingVersion.number
              : undefined,
          source: sourceForVer,
          sourceLabel: sourceLabelForVer,
          ingestMeta: pendingIngestMeta,
          clientMessage: messageTextForVer,
          analysisResult: verifiedWithNum,
          mergedResult: merged,
        });

        setSaveStatus('saving');
        const committed = await workspaceDb.commitNewVersionWithEvents({
          projectId: targetProject.id,
          version: {
            number: nextVersionNumber,
            createdAt: new Date().toISOString(),
            source: sourceForVer,
            sourceLabel: sourceLabelForVer,
            clientMessage: messageTextForVer,
            analysisResult: verifiedWithNum,
            briefState: merged.mergedBriefState,
            questions: merged.mergedQuestions,
            checklist: verifiedWithNum.checklist,
            missingAnswers: {},
          },
          events: eventsToLog,
          projectNameSuggestion:
            verifiedWithNum.brief.project &&
            verifiedWithNum.brief.project.trim().toLowerCase() !== 'to be confirmed'
              ? verifiedWithNum.brief.project.trim()
              : undefined,
          makeActive: true,
        });

        pendingInputSourceRef.current = { source: 'initial' };

        const updatedVersionsList = effectiveWithReply
          ? [...activeVersionsSnapshot, committed.version]
          : [committed.version];

        setActiveProject(committed.project);
        setProjectVersions(updatedVersionsList);
        setProjectEvents([...existingEvents, ...committed.events]);
        hydrateFromVersionRecord(committed.version, updatedVersionsList);
        setSaveStatus('saved');
        await refreshSidebarAndEstimate();

        if (!stayOnConversation) {
          setMainTab('brief');
          setActiveStep('review');
          scrollToWorkspace();
        }
      } catch (err: unknown) {
        if (seq !== analyzeSeqRef.current) return;
        if (isQuotaExceededError(err) || err instanceof WorkspaceQuotaError) {
          handleStorageError(err);
        } else {
          const msg = toFriendlyApiError({ err });
          setTargetError(msg);
          await logScanFailure(msg);
        }
      } finally {
        pollActive = false;
        window.clearInterval(pollInterval);
        window.clearTimeout(timeoutId);
        if (analyzeAbortRef.current === controller) {
          analyzeAbortRef.current = null;
        }
        if (seq === analyzeSeqRef.current) {
          isAnalyzingRef.current = false;
          setIsScanning(false);
          setIsQueuedInLine(false);
          setScanPreviewResult(null);
          setIsLoading(false);
        }
      }
    },
    [
      handleStorageError,
      hydrateFromVersionRecord,
      prefersReducedMotion,
      projectEvents,
      refreshSidebarAndEstimate,
      replyText,
      requestText,
      scrollToWorkspace,
    ],
  );

  const handleApplyIngest = useCallback(
    async (
      text: string,
      sourceLabel: string,
      ingestMeta: IngestLogMeta,
      runScanImmediately = false,
    ) => {
      const proj = latestActiveProjectRef.current;
      let loggedProjectId: string | undefined;

      if (!demoActive && proj) {
        try {
          setSaveStatus('saving');
          const saved = await workspaceDb.appendEvents(proj.id, [
            {
              type: 'file_ingested',
              actor: 'you',
              title: `Ingested ${ingestMeta.sourceChip}`,
              payload: {
                kind: ingestMeta.kind,
                fileName: ingestMeta.fileName,
                sourceChip: ingestMeta.sourceChip,
                charCount: ingestMeta.charCount,
                truncated: ingestMeta.truncated,
                cutChars: ingestMeta.cutChars,
                ...(ingestMeta.selectedSender
                  ? { selectedSender: ingestMeta.selectedSender }
                  : {}),
                ...(ingestMeta.warnings && ingestMeta.warnings.length > 0
                  ? { warnings: ingestMeta.warnings }
                  : {}),
              },
            },
          ]);
          loggedProjectId = proj.id;
          setActiveProject(saved.project);
          setProjectEvents((prev) => [...prev, ...saved.events]);
          setSaveStatus('saved');
          await refreshSidebarAndEstimate();
        } catch (err) {
          setSaveStatus('idle');
          handleStorageError(err);
        }
      }

      pendingInputSourceRef.current = {
        source: 'file',
        sourceLabel,
        ingestMeta,
        loggedToProjectId: loggedProjectId,
      };
      setRequestText(text);
      setErrorMessage(null);
      setMainTab('brief');
      setActiveStep('paste');

      if (runScanImmediately && text.trim() && text.length <= MAX_REQUEST_CHARS) {
        await runAnalysis(false, { text });
      }
    },
    [demoActive, handleStorageError, refreshSidebarAndEstimate, runAnalysis],
  );

  const triggerCopiedFlag = (setter: (val: boolean) => void) => {
    setter(true);
    if (copyTimeoutRef.current) window.clearTimeout(copyTimeoutRef.current);
    copyTimeoutRef.current = window.setTimeout(() => setter(false), 2200);
  };

  const appendEventToActiveProject = useCallback(
    async (
      eventInput: Parameters<typeof workspaceDb.appendEvents>[1][number],
    ) => {
      const proj = latestActiveProjectRef.current;
      if (!proj || demoActive) return;
      try {
        setSaveStatus('saving');
        const saved = await workspaceDb.appendEvents(proj.id, [eventInput]);
        setActiveProject(saved.project);
        setProjectEvents((prev) => [...prev, ...saved.events]);
        setSaveStatus('saved');
        await refreshSidebarAndEstimate();
      } catch (err) {
        setSaveStatus('idle');
        handleStorageError(err);
      }
    },
    [demoActive, handleStorageError, refreshSidebarAndEstimate],
  );

  const handleCopyChecklist = useCallback(async () => {
    if (!displayedResult) return;
    await copyTextToClipboard(
      formatChecklistForCopy(editableChecklist, displayedResult.version),
    );
    triggerCopiedFlag(setCopiedChecklist);
    await appendEventToActiveProject({
      type: 'export_created',
      versionNumber: displayedResult.version,
      actor: 'you',
      title: `Copied project checklist (v${displayedResult.version})`,
      payload: {
        exportType: 'checklist-copy',
        versionNumber: displayedResult.version,
      },
    });
  }, [appendEventToActiveProject, editableChecklist, displayedResult]);

  const handleCopyBrief = useCallback(async () => {
    if (!briefState || !displayedResult) return;
    await copyTextToClipboard(
      formatBriefForCopy(briefStateToFields(briefState), displayedResult.version),
    );
    triggerCopiedFlag(setCopiedBrief);
    await appendEventToActiveProject({
      type: 'export_created',
      versionNumber: displayedResult.version,
      actor: 'you',
      title: `Copied project brief (v${displayedResult.version})`,
      payload: {
        exportType: 'brief-copy',
        versionNumber: displayedResult.version,
      },
    });
  }, [appendEventToActiveProject, briefState, displayedResult]);

  const handleCopyForWhatsApp = useCallback(async () => {
    if (editableQuestions.length === 0) return;
    const text = formatQuestionsForWhatsApp(editableQuestions);
    await copyTextToClipboard(text);
    triggerCopiedFlag(setCopiedWhatsApp);
    const verNum = displayedResult?.version ?? 1;
    await appendEventToActiveProject({
      type: 'questions_copied',
      versionNumber: verNum,
      actor: 'you',
      title: `Copied client questions for WhatsApp (v${verNum})`,
      payload: {
        channel: 'WhatsApp',
        copiedText: text,
        selectedCount: editableQuestions.filter((q) => q.included).length,
        versionNumber: verNum,
      },
    });
  }, [appendEventToActiveProject, displayedResult?.version, editableQuestions]);

  const handleCopyForEmail = useCallback(async () => {
    if (editableQuestions.length === 0) return;
    const text = formatQuestionsForEmail(
      editableQuestions,
      briefState?.project.value,
    );
    await copyTextToClipboard(text);
    triggerCopiedFlag(setCopiedEmail);
    const verNum = displayedResult?.version ?? 1;
    await appendEventToActiveProject({
      type: 'questions_copied',
      versionNumber: verNum,
      actor: 'you',
      title: `Copied client questions for email (v${verNum})`,
      payload: {
        channel: 'email',
        copiedText: text,
        selectedCount: editableQuestions.filter((q) => q.included).length,
        versionNumber: verNum,
      },
    });
  }, [
    appendEventToActiveProject,
    briefState?.project.value,
    displayedResult?.version,
    editableQuestions,
  ]);

  const handleMarkQuestionsSent = useCallback(
    async (copiedEvent: ActivityEventRecord) => {
      const channel =
        typeof copiedEvent.payload?.channel === 'string'
          ? copiedEvent.payload.channel
          : 'WhatsApp';
      await appendEventToActiveProject({
        type: 'questions_marked_sent',
        versionNumber: copiedEvent.versionNumber,
        actor: 'you',
        title: `Marked questions as sent (${channel})`,
        payload: {
          sourceEventId: copiedEvent.id,
          channel,
          versionNumber: copiedEvent.versionNumber,
        },
      });
    },
    [appendEventToActiveProject],
  );

  const handleAddNote = useCallback(
    async (noteText: string) => {
      await appendEventToActiveProject({
        type: 'note_added',
        versionNumber: workingVersion?.number,
        actor: 'you',
        title: 'Added private note',
        payload: { text: noteText },
      });
    },
    [appendEventToActiveProject, workingVersion?.number],
  );

  const handleLogExport = useCallback(
    async (exportType: string, versionNumber?: number) => {
      await appendEventToActiveProject({
        type: 'export_created',
        versionNumber,
        actor: 'you',
        title: `Exported ${exportType}`,
        payload: { exportType, versionNumber },
      });
    },
    [appendEventToActiveProject],
  );

  const handleRecordVersionCompared = useCallback(
    async (fromVersion: number, toVersion: number) => {
      await appendEventToActiveProject({
        type: 'version_compared',
        versionNumber: toVersion,
        actor: 'you',
        title: `Compared v${fromVersion} and v${toVersion}`,
        payload: { fromVersion, toVersion },
      });
    },
    [appendEventToActiveProject],
  );

  const handleExportWorkspace = useCallback(async () => {
    try {
      const backup = await workspaceDb.exportWorkspaceBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `onpoint-workspace-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      if (latestActiveProjectRef.current) {
        await handleLogExport('workspace-json', workingVersion?.number);
      }
    } catch (err) {
      handleStorageError(err);
    }
  }, [handleLogExport, handleStorageError, workingVersion?.number]);

  const handleImportWorkspace = useCallback(
    async (backup: WorkspaceBackupPayload) => {
      const result = await workspaceDb.importWorkspaceBackup(backup);
      setStorageQuotaError(null);
      const summaries = await workspaceDb.listProjectSummaries();
      const est = await workspaceDb.getStorageEstimate();
      setProjectSummaries(summaries);
      setStorageEstimate(est);

      const targetId =
        latestActiveProjectRef.current &&
        summaries.some((s) => s.project.id === latestActiveProjectRef.current?.id)
          ? latestActiveProjectRef.current.id
          : summaries[0]?.project.id;
      if (targetId) {
        await openProjectById(targetId);
      }
      return result;
    },
    [openProjectById],
  );

  const scheduleVersionStateSave = useCallback(
    (
      nextBrief: BriefState,
      nextQuestions: QuestionItem[],
      nextChecklist: ChecklistItem[],
    ) => {
      if (demoActive || isReadOnlyViewing) return;
      if (saveDraftTimerRef.current) window.clearTimeout(saveDraftTimerRef.current);
      saveDraftTimerRef.current = window.setTimeout(() => {
        void persistVersionSnapshotQuietly(
          nextBrief,
          nextQuestions,
          nextChecklist,
          latestMissingAnswersRef.current,
        );
      }, 450);
    },
    [demoActive, isReadOnlyViewing, persistVersionSnapshotQuietly],
  );

  // Guided offline demo controller
  const enterDemoStep = useCallback(
    (step: number, immediate = false) => {
      setDemoStep(step);
      setErrorMessage(null);
      setMainTab('brief');

      const loadDemoLocal = (res: AnalysisResult) => {
        const b = buildInitialBriefState(res);
        setDisplayedResult(res);
        setBriefState(b);
        latestBriefStateRef.current = b;
        setEditableChecklist(res.checklist.map((c) => ({ ...c })));
        setEditableQuestions(res.questions.map((q) => ({ ...q })));
        setMissingAnswers({});
      };

      if (step === 1) {
        resetRecomputeLifecycle();
        setDisplayedResult(null);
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
        loadDemoLocal(DEMO_RESULT_V1);
        setActiveStep('review');
        setDemoAnimateCopy(false);
        setCopiedWhatsApp(false);
        setDemoCompleted(false);
        scrollToWorkspace();
      } else if (step === 4) {
        setRequestText(DEMO_REQUEST_TEXT);
        loadDemoLocal(DEMO_RESULT_V1);
        setActiveStep('brief');
        setDemoAnimateCopy(false);
        setCopiedWhatsApp(false);
        setDemoCompleted(false);
        scrollToWorkspace();
      } else if (step === 5) {
        setRequestText(DEMO_REQUEST_TEXT);
        loadDemoLocal(DEMO_RESULT_V1);
        setActiveStep('questions');
        setDemoAnimateCopy(false);
        setCopiedWhatsApp(false);
        setDemoCompleted(false);
        scrollToWorkspace();
      } else if (step === 6) {
        setRequestText(DEMO_REQUEST_TEXT);
        loadDemoLocal(DEMO_RESULT_V1);
        setActiveStep('questions');
        setDemoAnimateCopy(true);
        setCopiedWhatsApp(true);
        scrollToWorkspace();
      }
    },
    [resetRecomputeLifecycle, scrollToWorkspace],
  );

  const handleStartDemo = useCallback(() => {
    cancelInFlightAnalysis();
    setReplyText('');
    setDemoActive(true);
    setDemoPlaying(true);
    setDemoCompleted(false);
    enterDemoStep(1, false);
  }, [cancelInFlightAnalysis, enterDemoStep]);

  const handleExitDemo = useCallback(() => {
    setDemoActive(false);
    setDemoPlaying(false);
    setDemoCompleted(false);
    setDemoAnimateCopy(false);
    setCopiedWhatsApp(false);
    if (latestActiveProjectRef.current) {
      void openProjectById(latestActiveProjectRef.current.id);
    }
  }, [openProjectById]);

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

  const activeFieldCounts = briefState ? getBriefFieldCounts(briefState) : null;
  const timelinePair = useMemo(() => {
    if (projectVersions.length < 2) return null;
    const v1 = projectVersions[0];
    const v2 = projectVersions[1];
    if (!v1 || !v2 || !displayedResult || displayedResult.version > 2) return null;
    return { v1: v1.analysisResult, v2: v2.analysisResult };
  }, [displayedResult, projectVersions]);

  if (import.meta.env?.DEV && devTestsOpen && LazyDevStorageTestPage) {
    return (
      <div className="min-h-screen bg-[var(--bg-paper)] text-[var(--ink)] flex flex-col">
        <TopBar
          activeStep={activeStep}
          onSelectStep={handleSelectStep}
          hasResult={Boolean(displayedResult)}
          onOpenPreview={() => setPreviewOpen(true)}
          saveStatus={saveStatus}
          showWorkspaceStepper={false}
        />
        <main className="flex-1">
          <Suspense fallback={<div className="p-8 text-sm">Loading storage tests...</div>}>
            <LazyDevStorageTestPage
              onClose={() => {
                setDevTestsOpen(false);
                if (typeof window !== 'undefined' && window.location.search.includes('devTests')) {
                  window.history.replaceState({}, '', window.location.pathname);
                }
                void refreshSidebarAndEstimate();
              }}
            />
          </Suspense>
        </main>
      </div>
    );
  }

  return (
    <div id="top" className="min-h-screen bg-[var(--bg-paper)] text-[var(--ink)] flex flex-col">
      <TopBar
        activeStep={activeStep}
        onSelectStep={handleSelectStep}
        hasResult={Boolean(displayedResult)}
        onOpenPreview={() => setPreviewOpen(true)}
        saveStatus={saveStatus}
        onOpenProjectsDrawer={() => setMobileDrawerOpen(true)}
        onOpenDevTests={import.meta.env?.DEV ? () => setDevTestsOpen(true) : undefined}
        showWorkspaceStepper={mainTab === 'brief'}
      />

      {/* Warm Paper #FBF8F1 Workspace */}
      <main className="flex-1 bg-[var(--bg-paper)] pt-8 sm:pt-12 pb-28 md:pb-24 space-y-20 lg:space-y-[120px]">
        <div className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8">
          <ErrorBoundary
            fallbackTitle="Something went wrong in the project workspace"
            onReset={() => {
              setStorageQuotaError(null);
              setErrorMessage(null);
            }}
            onRunOfflineDemo={handleTryBakeryExample}
          >
            {storageQuotaError && (
              <div
                role="alert"
                className="mb-6 rounded-[6px] border-2 border-dashed border-[var(--accent)] bg-[var(--bg-card)] px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 text-sm"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-5 h-5 text-[var(--accent)] shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="font-semibold text-[var(--accent-text)]">{storageQuotaError}</p>
                    <p className="text-xs text-[var(--ink-muted)] mt-0.5">
                      Your existing saved projects remain intact. Export a backup or remove old projects to free space.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setBackupModalOpen(true)}
                    className="neo-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
                  >
                    <Database className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Export backup</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStorageQuotaError(null)}
                    aria-label="Dismiss storage notice"
                    className="p-1.5 rounded border border-[var(--ink)]/30 hover:bg-[var(--bg-subtle)]"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-col lg:flex-row gap-6 lg:gap-8 items-start">
              {/* Left Sidebar: Saved Projects + Search + Backup */}
              <ProjectSidebar
                summaries={projectSummaries}
                activeProjectId={activeProject?.id ?? null}
                onSelectProject={(id) => {
                  if (demoActive) handleExitDemo();
                  void openProjectById(id);
                }}
                onNewProject={() => setNewProjectModalOpen(true)}
                onRenameProject={handleRenameProject}
                onArchiveProject={handleArchiveProject}
                onDeleteProject={handleDeleteProject}
                onOpenBackupModal={() => setBackupModalOpen(true)}
                storageEstimate={storageEstimate}
                mobileOpen={mobileDrawerOpen}
                onCloseMobile={() => setMobileDrawerOpen(false)}
                onOpenDevTests={import.meta.env?.DEV ? () => setDevTestsOpen(true) : undefined}
              />

              {/* Right Main Workspace Area */}
              <div id="workspace" className="flex-1 min-w-0 w-full scroll-mt-20 space-y-6">
                {/* Active Project Header & Tabs (shown when a project exists or workspace has content) */}
                {activeProject && !demoActive && (
                  <div className="neo-card px-5 py-4 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="font-serif text-2xl sm:text-3xl leading-tight text-[var(--ink)] truncate">
                            {activeProject.name}
                          </h2>
                          {activeProject.clientName && (
                            <span className="rounded-[4px] border border-[var(--ink)]/25 bg-[var(--bg-paper)] px-2 py-0.5 text-xs font-medium text-[var(--ink-muted)]">
                              {activeProject.clientName}
                            </span>
                          )}
                          {activeProject.archived && (
                            <span className="rounded-[4px] border border-dashed border-[var(--ink)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]">
                              Archived
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)] tabular-nums">
                          {workingVersion ? (
                            <span className="inline-flex items-center rounded-[4px] border border-[var(--status-clear)] bg-[var(--status-clear-bg)] px-2 py-0.5 font-semibold text-[var(--status-clear)]">
                              v{workingVersion.number} active
                            </span>
                          ) : (
                            <span>No versions yet — paste a message to create v1</span>
                          )}
                          {activeFieldCounts && (
                            <span>
                              · {activeFieldCounts.confirmedCount} of 8 confirmed
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setNewProjectModalOpen(true)}
                          className="neo-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
                        >
                          <FolderPlus className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                          <span>New project</span>
                        </button>
                      </div>
                    </div>

                    {/* Tabs: Conversation | Brief | Versions */}
                    <div
                      role="tablist"
                      aria-label="Project workspace views"
                      className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--ink)]/15"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={mainTab === 'conversation'}
                        onClick={() => setMainTab('conversation')}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] border text-xs sm:text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                          mainTab === 'conversation'
                            ? 'border-[var(--ink)] bg-[var(--accent)] text-white shadow-[2px_2px_0_var(--ink)]'
                            : 'border-[var(--ink)]/25 bg-[var(--bg-paper)] text-[var(--ink)] hover:border-[var(--ink)]'
                        }`}
                      >
                        <MessageSquare className="w-4 h-4" aria-hidden="true" />
                        <span>Conversation ({projectEvents.length})</span>
                      </button>

                      <button
                        type="button"
                        role="tab"
                        aria-selected={mainTab === 'brief'}
                        onClick={() => setMainTab('brief')}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] border text-xs sm:text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                          mainTab === 'brief'
                            ? 'border-[var(--ink)] bg-[var(--accent)] text-white shadow-[2px_2px_0_var(--ink)]'
                            : 'border-[var(--ink)]/25 bg-[var(--bg-paper)] text-[var(--ink)] hover:border-[var(--ink)]'
                        }`}
                      >
                        <FileText className="w-4 h-4" aria-hidden="true" />
                        <span>
                          Brief{viewedVersion ? ` (v${viewedVersion.number})` : ''}
                        </span>
                      </button>

                      <button
                        type="button"
                        role="tab"
                        aria-selected={mainTab === 'versions'}
                        onClick={() => setMainTab('versions')}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] border text-xs sm:text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                          mainTab === 'versions'
                            ? 'border-[var(--ink)] bg-[var(--accent)] text-white shadow-[2px_2px_0_var(--ink)]'
                            : 'border-[var(--ink)]/25 bg-[var(--bg-paper)] text-[var(--ink)] hover:border-[var(--ink)]'
                        }`}
                      >
                        <GitBranch className="w-4 h-4" aria-hidden="true" />
                        <span>Versions ({projectVersions.length})</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Read-Only Historical Version Banner */}
                {!demoActive && mainTab === 'brief' && isReadOnlyViewing && viewedVersion && workingVersion && (
                  <div
                    role="status"
                    className="rounded-[6px] border-2 border-[var(--accent)] bg-[var(--bg-card)] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm shadow-[3px_3px_0_var(--ink)]"
                  >
                    <div className="flex items-center gap-2 font-semibold text-[var(--ink)]">
                      <Eye className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
                      <span>Viewing v{viewedVersion.number} (read-only).</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleMakeVersionActive(viewedVersion.id)}
                        className="neo-btn-primary px-3 py-1.5 text-xs font-semibold"
                      >
                        Make this the working version
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          hydrateFromVersionRecord(workingVersion, projectVersions);
                        }}
                        className="neo-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Return to v{workingVersion.number}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* TAB 1: Conversation (Activity Log) */}
                {!demoActive && activeProject && mainTab === 'conversation' && (
                  <ConversationTab
                    project={activeProject}
                    events={projectEvents}
                    versions={projectVersions}
                    onOpenVersionReadOnly={handleOpenVersionReadOnly}
                    onMarkQuestionsSent={handleMarkQuestionsSent}
                    onAddClientReply={async (text) => {
                      await runAnalysis(projectVersions.length > 0, {
                        text,
                        stayOnConversation: true,
                      });
                    }}
                    onAddNote={handleAddNote}
                    onLogExport={handleLogExport}
                    onGoToPaste={() => {
                      setMainTab('brief');
                      setActiveStep('paste');
                    }}
                    isSubmittingReply={isLoading}
                    replyError={replyErrorMessage || errorMessage}
                    onClearReplyError={() => {
                      setReplyErrorMessage(null);
                      setErrorMessage(null);
                    }}
                    waitingStatusMessage={waitingStatusMessage}
                    onRunOfflineDemo={handleTryBakeryExample}
                  />
                )}

                {/* TAB 3: Versions Timeline & Comparison */}
                {!demoActive && activeProject && mainTab === 'versions' && (
                  <VersionsTab
                    project={activeProject}
                    versions={projectVersions}
                    viewingVersionNumber={viewingVersionNumber}
                    scopeChanges={scopeChanges}
                    onOpenVersionReadOnly={handleOpenVersionReadOnly}
                    onMakeVersionActive={handleMakeVersionActive}
                    onRecordVersionCompared={handleRecordVersionCompared}
                    onGoToPaste={() => {
                      setMainTab('brief');
                      setActiveStep('paste');
                    }}
                  />
                )}

                {/* TAB 2 (or Empty First Screen / Demo Mode): Existing 4-Step Workflow */}
                {(demoActive || !activeProject || mainTab === 'brief') && (
                  <div className="space-y-8">
                    {timelinePair && activeStep !== 'paste' && (
                      <ErrorBoundary
                        fallbackTitle="Could not display the version comparison"
                        onReset={() => handleSwitchVersion(1)}
                        onRunOfflineDemo={handleTryBakeryExample}
                      >
                        <VersionTimeline
                          resultV1={timelinePair.v1}
                          resultV2={timelinePair.v2}
                          activeVersion={displayedResult?.version === 2 ? 2 : 1}
                          onSwitchVersion={handleSwitchVersion}
                        />
                      </ErrorBoundary>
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
                                pendingInputSourceRef.current = { source: 'initial' };
                                setRequestText(val);
                                if (errorMessage) setErrorMessage(null);
                              }}
                              samples={SAMPLE_PRESETS}
                              onSelectSample={handleSelectSample}
                              onApplyIngest={(text, sourceLabel, meta, runNow) =>
                                void handleApplyIngest(text, sourceLabel, meta, runNow)
                              }
                              onReview={() => void runAnalysis(false)}
                              onTryBakeryExample={handleTryBakeryExample}
                              onClear={handleClear}
                              onStartDemo={handleStartDemo}
                              isLoading={isLoading}
                              isScanning={isScanning}
                              scanPreviewResult={scanPreviewResult}
                              hasResult={Boolean(displayedResult)}
                              errorMessage={errorMessage}
                              isDemoActive={demoActive}
                              readOnly={isReadOnlyViewing}
                              waitingStatusMessage={waitingStatusMessage}
                              textareaRef={pasteTextareaRef}
                            />
                          </ErrorBoundary>
                        </motion.div>
                      )}

                      {activeStep === 'review' && displayedResult && briefState && (
                        <motion.div
                          key={`step-review-v${displayedResult.version}`}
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
                              readOnly={isReadOnlyViewing}
                              sourceLabel={viewedVersion?.sourceLabel}
                              showHighlightsInDemo={demoActive && demoStep >= 2}
                              showListsInDemo={demoActive && demoStep >= 3}
                            />
                          </ErrorBoundary>
                        </motion.div>
                      )}

                      {activeStep === 'brief' && displayedResult && briefState && (
                        <motion.div
                          key={`step-brief-v${displayedResult.version}`}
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
                              onToggleChecklistItem={(id) => {
                                if (isReadOnlyViewing || !briefState) return;
                                const targetItem = editableChecklist.find((item) => item.id === id);
                                if (!targetItem) return;
                                const nextChecked = !targetItem.checked;
                                const nextChecklist = editableChecklist.map((item) =>
                                  item.id === id ? { ...item, checked: nextChecked } : item,
                                );
                                setEditableChecklist(nextChecklist);
                                latestChecklistRef.current = nextChecklist;

                                const proj = latestActiveProjectRef.current;
                                const working =
                                  (proj?.activeVersionId
                                    ? latestVersionsRef.current.find((v) => v.id === proj.activeVersionId)
                                    : undefined) ??
                                  latestVersionsRef.current[latestVersionsRef.current.length - 1];

                                if (!demoActive && proj && working) {
                                  const groupLabel =
                                    targetItem.group === 'must_have'
                                      ? 'Must have'
                                      : targetItem.group === 'needs_confirmation'
                                        ? 'Needs confirmation'
                                        : 'Still to decide';
                                  setSaveStatus('saving');
                                  void workspaceDb
                                    .updateVersionStateWithEvents({
                                      projectId: proj.id,
                                      versionId: working.id,
                                      briefState,
                                      questions: editableQuestions,
                                      checklist: nextChecklist,
                                      missingAnswers: latestMissingAnswersRef.current,
                                      events: [
                                        {
                                          type: 'checklist_item_toggled',
                                          versionNumber: working.number,
                                          actor: 'you',
                                          title: `${nextChecked ? 'Checked' : 'Unchecked'} checklist item "${targetItem.text}" (v${working.number})`,
                                          payload: {
                                            itemId: targetItem.id,
                                            itemText: targetItem.text,
                                            checked: nextChecked,
                                            group: groupLabel,
                                          },
                                        },
                                      ],
                                    })
                                    .then((saved) => {
                                      setActiveProject(saved.project);
                                      setProjectVersions((prev) =>
                                        prev.map((v) => (v.id === saved.version.id ? saved.version : v)),
                                      );
                                      setProjectEvents((prev) => [...prev, ...saved.events]);
                                      setSaveStatus('saved');
                                      return refreshSidebarAndEstimate();
                                    })
                                    .catch((err) => {
                                      setSaveStatus('idle');
                                      handleStorageError(err);
                                    });
                                } else {
                                  scheduleVersionStateSave(
                                    briefState,
                                    editableQuestions,
                                    nextChecklist,
                                  );
                                }
                              }}
                              onChangeChecklistText={(id, text) => {
                                if (isReadOnlyViewing || !briefState) return;
                                const nextChecklist = editableChecklist.map((item) =>
                                  item.id === id ? { ...item, text } : item,
                                );
                                setEditableChecklist(nextChecklist);
                                latestChecklistRef.current = nextChecklist;
                                scheduleVersionStateSave(
                                  briefState,
                                  editableQuestions,
                                  nextChecklist,
                                );
                              }}
                              onCopyBrief={() => void handleCopyBrief()}
                              onCopyChecklist={() => void handleCopyChecklist()}
                              copiedBrief={copiedBrief}
                              copiedChecklist={copiedChecklist}
                              onContinueToQuestions={() => handleSelectStep('questions')}
                              isDemoActive={demoActive}
                              readOnly={isReadOnlyViewing}
                              scopeChanges={scopeChanges}
                              sourceLabel={viewedVersion?.sourceLabel}
                              highlightSection={demoActive && demoStep === 4}
                            />
                          </ErrorBoundary>
                        </motion.div>
                      )}

                      {activeStep === 'questions' && displayedResult && (
                        <motion.div
                          key={`step-questions-v${displayedResult.version}`}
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
                              onToggleInclude={(id) => {
                                if (isReadOnlyViewing || !briefState) return;
                                const nextQ = editableQuestions.map((q) =>
                                  q.id === id ? { ...q, included: !q.included } : q,
                                );
                                setEditableQuestions(nextQ);
                                latestQuestionsRef.current = nextQ;
                                scheduleVersionStateSave(
                                  briefState,
                                  nextQ,
                                  editableChecklist,
                                );
                              }}
                              onChangeQuestion={(id, value) => {
                                if (isReadOnlyViewing || !briefState) return;
                                const nextQ = editableQuestions.map((q) =>
                                  q.id === id ? { ...q, question: value } : q,
                                );
                                setEditableQuestions(nextQ);
                                latestQuestionsRef.current = nextQ;
                                scheduleVersionStateSave(
                                  briefState,
                                  nextQ,
                                  editableChecklist,
                                );
                              }}
                              onCopyForWhatsApp={() => void handleCopyForWhatsApp()}
                              onCopyForEmail={() => void handleCopyForEmail()}
                              copiedWhatsApp={copiedWhatsApp}
                              copiedEmail={copiedEmail}
                              animateCopyMessage={demoActive && demoAnimateCopy}
                              highlightSection={demoActive && (demoStep === 5 || demoStep === 6)}
                              replyText={replyText}
                              onChangeReplyText={(val) => {
                                setReplyText(val);
                                if (replyErrorMessage) setReplyErrorMessage(null);
                              }}
                              onReplyUpdate={() => void runAnalysis(true)}
                              isLoading={isLoading}
                              isDemoActive={demoActive}
                              readOnly={isReadOnlyViewing}
                              currentVersion={displayedResult.version}
                              isRecomputingQuestions={isRecomputingQuestions}
                              questionsUpdatedAfterEdit={questionsUpdatedAfterEdit}
                              questionsRecomputeError={questionsRecomputeError}
                              onRetryRecomputeQuestions={handleRetryRecomputeQuestions}
                              replyErrorMessage={replyErrorMessage}
                              onRunOfflineDemo={handleTryBakeryExample}
                              waitingStatusMessage={waitingStatusMessage}
                            />
                          </ErrorBoundary>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )}
              </div>
            </div>
          </ErrorBoundary>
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
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
          <span>Onpoint — Red-pen clarity for client messages.</span>
          <div className="flex flex-wrap items-center gap-3">
            {lastAnsweredModel && (
              <span className="font-mono text-[11px] text-[var(--ink-muted)]">
                answered by {lastAnsweredModel}
              </span>
            )}
            <span>
              Projects and conversations are saved only in this browser on this device. Export a backup to move them.
            </span>
          </div>
        </div>
      </footer>

      {mainTab === 'brief' && (
        <MobileBottomTabBar
          activeStep={activeStep}
          onSelectStep={handleSelectStep}
          hasResult={Boolean(displayedResult)}
        />
      )}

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

      <NewProjectModal
        isOpen={newProjectModalOpen}
        onClose={() => setNewProjectModalOpen(false)}
        onCreate={handleCreateProject}
      />

      <WorkspaceBackupModal
        isOpen={backupModalOpen}
        onClose={() => setBackupModalOpen(false)}
        storageEstimate={storageEstimate}
        onExportWorkspace={handleExportWorkspace}
        onImportWorkspace={handleImportWorkspace}
      />

      <ErrorBoundary
        fallbackTitle="Could not display the walkthrough preview"
        onReset={() => setPreviewOpen(false)}
        onRunOfflineDemo={handleTryBakeryExample}
      >
        <PreviewModal isOpen={previewOpen} onClose={() => setPreviewOpen(false)} />
      </ErrorBoundary>
    </div>
  );
}
