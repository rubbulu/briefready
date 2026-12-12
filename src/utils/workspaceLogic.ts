import type {
  AnalysisResult,
  BriefFieldKey,
  BriefFieldState,
  BriefState,
  QuestionItem,
  ReviewStatus,
} from '../types/brief.ts';
import type {
  ActivityEventRecord,
  NewEventInput,
  ProjectRecord,
  ProjectVersionRecord,
  ScopeChangeRecord,
  VersionSource,
} from '../types/workspace.ts';
import {
  buildInitialBriefState,
  syncQuestionsWithBriefState,
  UNIVERSAL_BRIEF_FIELDS,
} from './briefState.ts';
import { MAX_SCAN_CHARS } from './scanLimits.ts';
import type { WorkspaceDatabase } from '../storage/workspaceDb.ts';

export const BRIEF_FIELD_LABELS: Record<BriefFieldKey, string> = {
  project: 'Project',
  deliverables: 'Deliverables',
  scope: 'Scope',
  requirements: 'Requirements',
  deadline: 'Deadline',
  budget: 'Budget',
  materialsSuppliedBy: 'Materials supplied by',
  revisionsAndApproval: 'Revisions and approval',
  definitionOfDone: 'Definition of done',
};

const ALL_BRIEF_KEYS: BriefFieldKey[] = [
  'project',
  'deliverables',
  'scope',
  'requirements',
  'deadline',
  'budget',
  'materialsSuppliedBy',
  'revisionsAndApproval',
  'definitionOfDone',
];

function normalizeValueForDiff(val?: string): string {
  return (val ?? '')
    .toLowerCase()
    .replace(/['"“”‘’]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildQuestionsGroupedPayload(questions: QuestionItem[]): {
  totalCount: number;
  groups: {
    askFirst: Array<{ id: string; resolvesField: string; targetField?: BriefFieldKey | null; question: string }>;
    askNext: Array<{ id: string; resolvesField: string; targetField?: BriefFieldKey | null; question: string }>;
    niceToKnow: Array<{ id: string; resolvesField: string; targetField?: BriefFieldKey | null; question: string }>;
  };
  questions: QuestionItem[];
} {
  const mapQ = (q: QuestionItem) => ({
    id: q.id,
    resolvesField: q.resolvesField,
    targetField: q.targetField ?? null,
    question: q.question,
  });

  return {
    totalCount: questions.length,
    groups: {
      askFirst: questions.filter((q) => q.priority === 1).map(mapQ),
      askNext: questions.filter((q) => q.priority === 2).map(mapQ),
      niceToKnow: questions.filter((q) => q.priority === 3).map(mapQ),
    },
    questions,
  };
}

export function buildRequestContextForReply(
  versions: ProjectVersionRecord[],
  maxChars = MAX_SCAN_CHARS,
): string {
  if (versions.length === 0) return '';
  const ordered = [...versions].sort((a, b) => a.number - b.number);
  const first = ordered[0].clientMessage.trim();
  if (ordered.length === 1) {
    return first.slice(0, maxChars);
  }

  const tailReplies = ordered
    .slice(1)
    .map((v) => `[Reply v${v.number}]: ${v.clientMessage.trim()}`);

  // Always keep original message; pack as many recent replies as fit within maxChars
  const parts: string[] = [first];
  let currentLen = first.length;
  const keptReversed: string[] = [];

  for (let i = tailReplies.length - 1; i >= 0; i--) {
    const chunk = tailReplies[i];
    if (currentLen + 2 + chunk.length <= maxChars) {
      keptReversed.push(chunk);
      currentLen += 2 + chunk.length;
    }
  }

  if (keptReversed.length > 0) {
    parts.push(...keptReversed.reverse());
  }

  return parts.join('\n\n').slice(0, maxChars);
}

export interface MergedVersionResult {
  mergedBriefState: BriefState;
  mergedQuestions: QuestionItem[];
  clarifiedCount: number;
  stillOpenCount: number;
  changedCount: number;
  summaryText: string;
  scopeChanges: Array<{
    fieldKey: BriefFieldKey;
    fieldLabel: string;
    oldValue: string;
    oldQuote?: string;
    newValue: string;
    newQuote?: string;
    fromVersion: number;
    toVersion: number;
  }>;
}

export function mergeBriefStateForNextVersion(params: {
  prevBriefState: BriefState | null;
  prevVersionNumber: number;
  nextVersionNumber: number;
  nextAnalysis: AnalysisResult;
  prevQuestions?: QuestionItem[];
}): MergedVersionResult {
  const {
    prevBriefState,
    prevVersionNumber,
    nextVersionNumber,
    nextAnalysis,
    prevQuestions = [],
  } = params;

  const candidateState = buildInitialBriefState(nextAnalysis);

  if (!prevBriefState) {
    const stillOpenCount = UNIVERSAL_BRIEF_FIELDS.filter(
      (k) => candidateState[k].status !== 'clear',
    ).length;
    const clarifiedCount = UNIVERSAL_BRIEF_FIELDS.length - stillOpenCount;
    const summaryText = `+${clarifiedCount} clarified / ${stillOpenCount} still open / 0 changed`;
    return {
      mergedBriefState: candidateState,
      mergedQuestions: syncQuestionsWithBriefState({
        currentQuestions: nextAnalysis.questions,
        baselineQuestions: nextAnalysis.questions,
        briefState: candidateState,
      }),
      clarifiedCount,
      stillOpenCount,
      changedCount: 0,
      summaryText,
      scopeChanges: [],
    };
  }

  const merged = {} as BriefState;
  const scopeChanges: MergedVersionResult['scopeChanges'] = [];
  let clarifiedCount = 0;
  let changedCount = 0;

  for (const key of ALL_BRIEF_KEYS) {
    const prevField: BriefFieldState = prevBriefState[key];
    const candField: BriefFieldState = candidateState[key];

    if (prevField.source === 'user-entered' && prevField.status === 'clear') {
      // Preserve user-entered confirmed values across versions
      merged[key] = { ...prevField };
      continue;
    }

    if (candField.status === 'clear') {
      if (prevField.status !== 'clear') {
        if (UNIVERSAL_BRIEF_FIELDS.includes(key)) {
          clarifiedCount += 1;
        }
        merged[key] = { ...candField };
      } else {
        const oldNorm = normalizeValueForDiff(prevField.value);
        const newNorm = normalizeValueForDiff(candField.value);
        const replyProvidedNewQuote = nextAnalysis.items.some(
          (item) =>
            item.status === 'clear' &&
            item.quoteSource === 'reply' &&
            item.quote &&
            candField.quote &&
            normalizeValueForDiff(item.quote) === normalizeValueForDiff(candField.quote),
        );

        if (
          oldNorm &&
          newNorm &&
          oldNorm !== newNorm &&
          (replyProvidedNewQuote ||
            normalizeValueForDiff(prevField.quote) !== normalizeValueForDiff(candField.quote))
        ) {
          if (UNIVERSAL_BRIEF_FIELDS.includes(key)) {
            changedCount += 1;
          }
          scopeChanges.push({
            fieldKey: key,
            fieldLabel: BRIEF_FIELD_LABELS[key],
            oldValue: prevField.value,
            oldQuote: prevField.quote,
            newValue: candField.value,
            newQuote: candField.quote,
            fromVersion: prevVersionNumber,
            toVersion: nextVersionNumber,
          });
          merged[key] = { ...candField };
        } else {
          // Keep existing confirmed field and quote if unchanged
          merged[key] = { ...prevField };
        }
      }
      continue;
    }

    if (prevField.status === 'clear') {
      // Previously confirmed detail remains clear even when a subsequent reply focused elsewhere
      merged[key] = { ...prevField };
      continue;
    }

    if (prevField.source === 'user-entered' && prevField.needsCheck) {
      merged[key] = { ...prevField };
      continue;
    }

    merged[key] = { ...candField };
  }

  const stillOpenCount = UNIVERSAL_BRIEF_FIELDS.filter(
    (k) => merged[k].status !== 'clear',
  ).length;

  const mergedQuestions = syncQuestionsWithBriefState({
    currentQuestions: nextAnalysis.questions,
    baselineQuestions: [...prevQuestions, ...nextAnalysis.questions],
    briefState: merged,
  });

  const summaryText = `+${clarifiedCount} clarified / ${stillOpenCount} still open / ${changedCount} changed`;

  return {
    mergedBriefState: merged,
    mergedQuestions,
    clarifiedCount,
    stillOpenCount,
    changedCount,
    summaryText,
    scopeChanges,
  };
}

export interface IngestLogMeta {
  kind: 'txt' | 'eml' | 'whatsapp' | 'pdf' | 'audio';
  fileName: string;
  sourceChip: string;
  charCount: number;
  truncated: boolean;
  cutChars: number;
  selectedSender?: string;
  warnings?: string[];
}

export function buildEventsForVersionScan(params: {
  versionNumber: number;
  builtFromVersionNumber?: number;
  source: VersionSource;
  sourceLabel?: string;
  ingestMeta?: IngestLogMeta;
  clientMessage: string;
  analysisResult: AnalysisResult;
  mergedResult: MergedVersionResult;
}): NewEventInput[] {
  const {
    versionNumber,
    builtFromVersionNumber,
    source,
    sourceLabel,
    ingestMeta,
    clientMessage,
    analysisResult,
    mergedResult,
  } = params;

  const events: NewEventInput[] = [];

  if (ingestMeta) {
    events.push({
      type: 'file_ingested',
      versionNumber,
      actor: 'you',
      title: `Ingested ${ingestMeta.sourceChip}`,
      payload: {
        kind: ingestMeta.kind,
        fileName: ingestMeta.fileName,
        sourceChip: ingestMeta.sourceChip,
        charCount: ingestMeta.charCount,
        truncated: ingestMeta.truncated,
        cutChars: ingestMeta.cutChars,
        ...(ingestMeta.selectedSender ? { selectedSender: ingestMeta.selectedSender } : {}),
        ...(ingestMeta.warnings && ingestMeta.warnings.length > 0
          ? { warnings: ingestMeta.warnings }
          : {}),
      },
    });
  }

  if (versionNumber === 1 && source !== 'client-reply') {
    events.push({
      type: 'client_message',
      versionNumber: 1,
      actor: 'client',
      title: `Client message received (v1)`,
      payload: {
        text: clientMessage,
        source: sourceLabel || (source === 'file' ? 'file' : 'pasted'),
        ...(source === 'file' && sourceLabel ? { fileName: sourceLabel } : {}),
      },
    });
  } else {
    events.push({
      type: 'client_reply',
      versionNumber,
      actor: 'client',
      title: `Client reply added (created v${versionNumber})`,
      payload: {
        text: clientMessage,
        versionNumber,
        source: sourceLabel || 'pasted',
      },
    });
  }

  const clearCount = analysisResult.items.filter((i) => i.status === 'clear').length;
  const unclearCount = analysisResult.items.filter((i) => i.status === 'unclear').length;
  const missingCount = analysisResult.items.filter((i) => i.status === 'missing').length;
  const conflictingCount = analysisResult.items.filter((i) => Boolean(i.isContradiction)).length;

  events.push({
    type: 'scan_completed',
    versionNumber,
    actor: 'system',
    title: `Scan completed for Version ${versionNumber}`,
    payload: {
      versionNumber,
      mode: analysisResult.mode === 'basic' ? 'basic' : 'ai',
      model: analysisResult.answeredByModel || (analysisResult.mode === 'basic' ? 'local-analyzer' : 'gemini'),
      counts: {
        clear: clearCount,
        unclear: unclearCount,
        missing: missingCount,
        conflicting: conflictingCount,
      },
      verifiedQuotesCount: analysisResult.verification?.verifiedCount ?? 0,
      attemptedQuotesCount: analysisResult.verification?.attemptedCount ?? 0,
      findings: analysisResult.items.map((item) => ({
        id: item.id,
        point: item.point,
        status: item.status,
        quote: item.quote,
        secondaryQuote: item.secondaryQuote,
        why: item.why,
        isContradiction: Boolean(item.isContradiction),
      })),
    },
  });

  for (const sc of mergedResult.scopeChanges) {
    events.push({
      type: 'scope_change_detected',
      versionNumber,
      actor: 'system',
      title: `Scope change: ${sc.fieldLabel} (${sc.oldValue} → ${sc.newValue})`,
      payload: {
        fieldKey: sc.fieldKey,
        fieldLabel: sc.fieldLabel,
        oldValue: sc.oldValue,
        oldQuote: sc.oldQuote,
        newValue: sc.newValue,
        newQuote: sc.newQuote,
        fromVersion: sc.fromVersion,
        toVersion: sc.toVersion,
      },
    });
  }

  events.push({
    type: 'version_created',
    versionNumber,
    actor: 'system',
    title: `Version ${versionNumber} created, ${mergedResult.summaryText}`,
    payload: {
      versionNumber,
      builtFromVersionNumber: builtFromVersionNumber ?? null,
      source,
      clarifiedCount: mergedResult.clarifiedCount,
      stillOpenCount: mergedResult.stillOpenCount,
      changedCount: mergedResult.changedCount,
      summaryText: mergedResult.summaryText,
    },
  });

  if (mergedResult.mergedQuestions.length > 0) {
    const grouped = buildQuestionsGroupedPayload(mergedResult.mergedQuestions);
    events.push({
      type: 'questions_generated',
      versionNumber,
      actor: 'system',
      title: `${grouped.totalCount} client question${grouped.totalCount === 1 ? '' : 's'} generated (v${versionNumber})`,
      payload: grouped,
    });
  }

  return events;
}

export function computeVersionStatsBetween(
  prevVersion: ProjectVersionRecord | undefined,
  currentVersion: ProjectVersionRecord,
): { clarifiedCount: number; stillOpenCount: number; changedCount: number; summaryText: string } {
  let clarifiedCount = 0;
  let changedCount = 0;
  const stillOpenCount = UNIVERSAL_BRIEF_FIELDS.filter(
    (k) => currentVersion.briefState[k].status !== 'clear',
  ).length;

  if (!prevVersion) {
    clarifiedCount = UNIVERSAL_BRIEF_FIELDS.length - stillOpenCount;
    return {
      clarifiedCount,
      stillOpenCount,
      changedCount: 0,
      summaryText: `+${clarifiedCount} clarified / ${stillOpenCount} still open / 0 changed`,
    };
  }

  for (const key of UNIVERSAL_BRIEF_FIELDS) {
    const prevField = prevVersion.briefState[key];
    const currField = currentVersion.briefState[key];
    if (prevField.status !== 'clear' && currField.status === 'clear') {
      clarifiedCount += 1;
    } else if (
      prevField.status === 'clear' &&
      currField.status === 'clear' &&
      normalizeValueForDiff(prevField.value) !== normalizeValueForDiff(currField.value)
    ) {
      changedCount += 1;
    }
  }

  return {
    clarifiedCount,
    stillOpenCount,
    changedCount,
    summaryText: `+${clarifiedCount} clarified / ${stillOpenCount} still open / ${changedCount} changed`,
  };
}

export function extractScopeChangesFromEvents(
  events: ActivityEventRecord[],
): ScopeChangeRecord[] {
  const out: ScopeChangeRecord[] = [];
  for (const ev of events) {
    if (ev.type !== 'scope_change_detected') continue;
    const p = ev.payload ?? {};
    const fieldKey = String(p.fieldKey ?? '') as BriefFieldKey;
    if (!fieldKey) continue;
    out.push({
      id: ev.id,
      fieldKey,
      fieldLabel: String(p.fieldLabel ?? fieldKey),
      oldValue: String(p.oldValue ?? ''),
      oldQuote: typeof p.oldQuote === 'string' ? p.oldQuote : undefined,
      newValue: String(p.newValue ?? ''),
      newQuote: typeof p.newQuote === 'string' ? p.newQuote : undefined,
      fromVersion: Number(p.fromVersion ?? 1),
      toVersion: Number(p.toVersion ?? ev.versionNumber ?? 2),
      timestamp: ev.timestamp,
    });
  }
  return out;
}

export function computeVersionDiffRows(
  versionA: ProjectVersionRecord,
  versionB: ProjectVersionRecord,
): Array<{
  fieldKey: BriefFieldKey;
  fieldLabel: string;
  oldValue: string;
  oldStatus: ReviewStatus;
  oldQuote?: string;
  newValue: string;
  newStatus: ReviewStatus;
  newQuote?: string;
  changed: boolean;
}> {
  const rows: Array<{
    fieldKey: BriefFieldKey;
    fieldLabel: string;
    oldValue: string;
    oldStatus: ReviewStatus;
    oldQuote?: string;
    newValue: string;
    newStatus: ReviewStatus;
    newQuote?: string;
    changed: boolean;
  }> = [];

  for (const key of ALL_BRIEF_KEYS) {
    const a = versionA.briefState[key];
    const b = versionB.briefState[key];
    const changed =
      a.status !== b.status ||
      normalizeValueForDiff(a.value) !== normalizeValueForDiff(b.value) ||
      a.source !== b.source;

    rows.push({
      fieldKey: key,
      fieldLabel: BRIEF_FIELD_LABELS[key],
      oldValue: a.value,
      oldStatus: a.status,
      oldQuote: a.quote,
      newValue: b.value,
      newStatus: b.status,
      newQuote: b.quote,
      changed,
    });
  }

  return rows;
}

export function formatTimeAgo(iso: string, nowMs = Date.now()): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 45) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay === 1) return 'Yesterday';
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatStickyDateLabel(iso: string, now = new Date()): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'Unknown date';

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfTarget) / 86400000);

  if (dayDiff === 0) return 'Today';
  if (dayDiff === 1) return 'Yesterday';
  return dt.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatEventTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

export function exportConversationToMarkdown(
  project: ProjectRecord,
  events: ActivityEventRecord[],
): string {
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  const lines: string[] = [
    `# ${project.name}`,
    project.clientName ? `**Client:** ${project.clientName}` : '',
    `**Exported:** ${new Date().toLocaleString()}`,
    '',
    '---',
    '',
  ].filter((l) => l !== '');

  for (const ev of ordered) {
    const timeStr = new Date(ev.timestamp).toLocaleString();
    const speaker =
      ev.actor === 'client' ? 'Client' : ev.actor === 'you' ? 'You' : 'System';
    const verTag = ev.versionNumber ? ` [v${ev.versionNumber}]` : '';
    const p = ev.payload ?? {};

    lines.push(`### [${timeStr}] ${speaker}${verTag} — ${ev.title}`);

    if ((ev.type === 'client_message' || ev.type === 'client_reply') && typeof p.text === 'string') {
      lines.push('');
      lines.push(
        p.text
          .split('\n')
          .map((line) => `> ${line}`)
          .join('\n'),
      );
      if (typeof p.source === 'string') {
        lines.push(`_Source: ${p.source}_`);
      }
    } else if (ev.type === 'questions_copied' && typeof p.copiedText === 'string') {
      lines.push('');
      lines.push('```text');
      lines.push(p.copiedText);
      lines.push('```');
    } else if (ev.type === 'note_added' && typeof p.text === 'string') {
      lines.push('');
      lines.push(`Note: ${p.text}`);
    } else if (ev.type === 'field_edited') {
      lines.push(
        `- Field: ${String(p.fieldLabel ?? p.fieldKey ?? '')} | ${String(p.oldStatus ?? '')} ("${String(p.oldValue ?? '')}") -> ${String(p.newStatus ?? '')} ("${String(p.newValue ?? '')}") | Source: ${String(p.source ?? 'Entered by you')}`,
      );
    } else if (ev.type === 'scope_change_detected') {
      lines.push(
        `- ${String(p.fieldLabel ?? '')}: "${String(p.oldValue ?? '')}"${p.oldQuote ? ` (quote: "${String(p.oldQuote)}")` : ''} -> "${String(p.newValue ?? '')}"${p.newQuote ? ` (quote: "${String(p.newQuote)}")` : ''}`,
      );
    } else if (ev.type === 'questions_generated' && Array.isArray(p.questions)) {
      for (const q of p.questions as QuestionItem[]) {
        const grp =
          q.priority === 1 ? 'Ask first' : q.priority === 2 ? 'Ask next' : 'Nice to know';
        lines.push(`- [${grp}] (${q.resolvesField}): ${q.question}`);
      }
    }

    lines.push('');
  }

  return lines.join('\n');
}

export function exportConversationToText(
  project: ProjectRecord,
  events: ActivityEventRecord[],
): string {
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  const lines: string[] = [
    `PROJECT: ${project.name}`,
    ...(project.clientName ? [`CLIENT: ${project.clientName}`] : []),
    `EXPORTED: ${new Date().toLocaleString()}`,
    '============================================================',
    '',
  ];

  for (const ev of ordered) {
    const timeStr = new Date(ev.timestamp).toLocaleString();
    const speaker =
      ev.actor === 'client' ? 'CLIENT' : ev.actor === 'you' ? 'YOU' : 'SYSTEM';
    const verTag = ev.versionNumber ? ` (v${ev.versionNumber})` : '';
    const p = ev.payload ?? {};

    lines.push(`[${timeStr}] ${speaker}${verTag}: ${ev.title}`);

    if ((ev.type === 'client_message' || ev.type === 'client_reply') && typeof p.text === 'string') {
      lines.push(p.text);
      if (typeof p.source === 'string') {
        lines.push(`(Source: ${p.source})`);
      }
    } else if (ev.type === 'questions_copied' && typeof p.copiedText === 'string') {
      lines.push(p.copiedText);
    } else if (ev.type === 'note_added' && typeof p.text === 'string') {
      lines.push(p.text);
    } else if (ev.type === 'field_edited') {
      lines.push(
        `  ${String(p.fieldLabel ?? '')}: "${String(p.oldValue ?? '')}" (${String(p.oldStatus ?? '')}) -> "${String(p.newValue ?? '')}" (${String(p.newStatus ?? '')}) [${String(p.source ?? 'Entered by you')}]`,
      );
    } else if (ev.type === 'scope_change_detected') {
      lines.push(
        `  ${String(p.fieldLabel ?? '')}: "${String(p.oldValue ?? '')}" -> "${String(p.newValue ?? '')}"`,
      );
    } else if (ev.type === 'questions_generated' && Array.isArray(p.questions)) {
      for (const q of p.questions as QuestionItem[]) {
        const grp =
          q.priority === 1 ? 'Ask first' : q.priority === 2 ? 'Ask next' : 'Nice to know';
        lines.push(`  - [${grp}] (${q.resolvesField}): ${q.question}`);
      }
    }

    lines.push('');
  }

  return lines.join('\n');
}

const LEGACY_DRAFT_STORAGE_KEY = 'briefready_draft_v1';

interface LegacyPersistedDraft {
  requestText?: string;
  replyText?: string;
  resultV1?: AnalysisResult | null;
  resultV2?: AnalysisResult | null;
  activeVersion?: 1 | 2;
  briefState?: BriefState | null;
  editableChecklist?: unknown[];
  editableQuestions?: QuestionItem[];
  missingAnswers?: Record<string, string>;
}

/**
 * One-time migration from legacy sessionStorage draft (`briefready_draft_v1`)
 * into a persistent "Imported draft" project with reconstructed events.
 */
export async function migrateLegacySessionDraft(
  db: WorkspaceDatabase,
): Promise<ProjectRecord | null> {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;

  let raw: string | null = null;
  try {
    raw = window.sessionStorage.getItem(LEGACY_DRAFT_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as LegacyPersistedDraft | null;
    if (!parsed || typeof parsed !== 'object') {
      window.sessionStorage.removeItem(LEGACY_DRAFT_STORAGE_KEY);
      return null;
    }

    const requestText = typeof parsed.requestText === 'string' ? parsed.requestText.trim() : '';
    const replyText = typeof parsed.replyText === 'string' ? parsed.replyText.trim() : '';
    const hasMeaningfulContent = Boolean(requestText || parsed.resultV1 || parsed.resultV2);
    if (!hasMeaningfulContent) {
      window.sessionStorage.removeItem(LEGACY_DRAFT_STORAGE_KEY);
      return null;
    }

    const { project } = await db.createProject({
      name: 'Imported draft',
      clientName: '',
    });

    let activeProject = project;

    if (parsed.resultV1 && typeof parsed.resultV1 === 'object') {
      const v1Res: AnalysisResult = { ...parsed.resultV1, version: 1 };
      const v1Brief =
        parsed.activeVersion !== 2 && parsed.briefState
          ? parsed.briefState
          : buildInitialBriefState(v1Res);
      const v1Questions =
        parsed.activeVersion !== 2 && Array.isArray(parsed.editableQuestions)
          ? parsed.editableQuestions
          : v1Res.questions ?? [];
      const mergedV1 = mergeBriefStateForNextVersion({
        prevBriefState: null,
        prevVersionNumber: 0,
        nextVersionNumber: 1,
        nextAnalysis: v1Res,
      });
      mergedV1.mergedBriefState = v1Brief;
      mergedV1.mergedQuestions = v1Questions;

      const v1Events = buildEventsForVersionScan({
        versionNumber: 1,
        source: 'initial',
        sourceLabel: 'imported session draft',
        clientMessage: requestText || 'Imported client draft',
        analysisResult: v1Res,
        mergedResult: mergedV1,
      });

      const committedV1 = await db.commitNewVersionWithEvents({
        projectId: activeProject.id,
        version: {
          number: 1,
          createdAt: new Date().toISOString(),
          source: 'initial',
          sourceLabel: 'imported session draft',
          clientMessage: requestText || 'Imported client draft',
          analysisResult: v1Res,
          briefState: v1Brief,
          questions: v1Questions,
          checklist: Array.isArray(parsed.editableChecklist)
            ? (parsed.editableChecklist as ProjectVersionRecord['checklist'])
            : v1Res.checklist,
          missingAnswers: parsed.missingAnswers ?? {},
        },
        events: v1Events,
      });
      activeProject = committedV1.project;

      if (parsed.resultV2 && typeof parsed.resultV2 === 'object') {
        const v2Res: AnalysisResult = { ...parsed.resultV2, version: 2 };
        const mergedV2 = mergeBriefStateForNextVersion({
          prevBriefState: v1Brief,
          prevVersionNumber: 1,
          nextVersionNumber: 2,
          nextAnalysis: v2Res,
          prevQuestions: v1Questions,
        });
        if (parsed.activeVersion === 2 && parsed.briefState) {
          mergedV2.mergedBriefState = parsed.briefState;
        }
        if (parsed.activeVersion === 2 && Array.isArray(parsed.editableQuestions)) {
          mergedV2.mergedQuestions = parsed.editableQuestions;
        }

        const v2Events = buildEventsForVersionScan({
          versionNumber: 2,
          builtFromVersionNumber: 1,
          source: 'client-reply',
          sourceLabel: 'imported session draft',
          clientMessage: replyText || 'Imported client follow-up reply',
          analysisResult: v2Res,
          mergedResult: mergedV2,
        });

        const committedV2 = await db.commitNewVersionWithEvents({
          projectId: activeProject.id,
          version: {
            number: 2,
            createdAt: new Date().toISOString(),
            source: 'client-reply',
            sourceLabel: 'imported session draft',
            clientMessage: replyText || 'Imported client follow-up reply',
            analysisResult: v2Res,
            briefState: mergedV2.mergedBriefState,
            questions: mergedV2.mergedQuestions,
            checklist: v2Res.checklist,
            missingAnswers: parsed.missingAnswers ?? {},
          },
          events: v2Events,
        });
        activeProject = committedV2.project;
      }
    } else if (requestText) {
      const appended = await db.appendEvents(activeProject.id, [
        {
          type: 'client_message',
          actor: 'client',
          title: 'Imported unsent client draft',
          payload: {
            text: requestText,
            source: 'imported session draft',
          },
        },
      ]);
      activeProject = appended.project;
    }

    window.sessionStorage.removeItem(LEGACY_DRAFT_STORAGE_KEY);
    return activeProject;
  } catch {
    return null;
  }
}
