import type {
  AnalysisResult,
  BriefFieldKey,
  BriefState,
  ChecklistItem,
  QuestionItem,
  ReviewStatus,
  WorkspaceStep,
} from './brief.ts';

export const WORKSPACE_SCHEMA_VERSION = 1;

export interface ProjectRecord {
  id: string;
  name: string;
  clientName: string;
  createdAt: string;
  updatedAt: string;
  archived: boolean;
  activeVersionId: string | null;
  eventCount: number;
  schemaVersion: number;
}

export type VersionSource = 'initial' | 'client-reply' | 'file';

export interface ProjectVersionRecord {
  id: string;
  projectId: string;
  number: number;
  createdAt: string;
  source: VersionSource;
  sourceLabel?: string;
  clientMessage: string;
  analysisResult: AnalysisResult;
  briefState: BriefState;
  questions: QuestionItem[];
  checklist?: ChecklistItem[];
  missingAnswers?: Record<string, string>;
}

export type ActivityEventType =
  | 'project_created'
  | 'client_message'
  | 'scan_completed'
  | 'questions_generated'
  | 'questions_copied'
  | 'questions_marked_sent'
  | 'client_reply'
  | 'field_edited'
  | 'field_cleared'
  | 'version_created'
  | 'scope_change_detected'
  | 'note_added'
  | 'version_compared'
  | 'version_made_active'
  | 'export_created'
  | 'scan_failed'
  | 'checklist_item_toggled'
  | 'file_ingested';

export type ActivityActor = 'client' | 'you' | 'system';

export interface ActivityEventRecord {
  id: string;
  projectId: string;
  seq: number;
  timestamp: string;
  type: ActivityEventType;
  versionNumber?: number;
  actor: ActivityActor;
  title: string;
  payload: Record<string, unknown>;
}

export type ProjectMainTab = 'conversation' | 'brief' | 'versions';

export interface ProjectListSummary {
  project: ProjectRecord;
  versionCount: number;
  activeVersionNumber: number;
  confirmedCount: number;
  lastEventPreview: string;
  lastEventTimestamp: string;
  searchableText: string;
}

export interface ScopeChangeRecord {
  id: string;
  fieldKey: BriefFieldKey;
  fieldLabel: string;
  oldValue: string;
  oldQuote?: string;
  newValue: string;
  newQuote?: string;
  fromVersion: number;
  toVersion: number;
  timestamp: string;
}

export interface WorkspaceBackupPayload {
  schemaVersion: number;
  exportedAt: string;
  app: 'onpoint';
  projects: ProjectRecord[];
  versions: ProjectVersionRecord[];
  events: ActivityEventRecord[];
}

export interface PersistedUiState {
  activeProjectId: string | null;
  mainTab: ProjectMainTab;
  workspaceStep: WorkspaceStep;
  scrollY: number;
}

export interface WorkspaceStorageEstimate {
  backend: 'indexeddb' | 'localstorage';
  usedBytes: number;
  browserQuotaBytes: number | null;
  browserUsageBytes: number | null;
  projectCount: number;
  versionCount: number;
  eventCount: number;
}

export interface NewEventInput {
  type: ActivityEventType;
  versionNumber?: number;
  actor: ActivityActor;
  title: string;
  payload: Record<string, unknown>;
  timestamp?: string;
}

export interface BriefValidationEventMeta {
  oldStatus: ReviewStatus;
  newStatus: ReviewStatus;
  oldValue: string;
  newValue: string;
  validationOutcome: 'valid' | 'needs_check' | 'gibberish';
  userChoseKeepAnyway: boolean;
}
