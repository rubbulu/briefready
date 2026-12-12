import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  AnalysisResult,
  BriefFieldKey,
  BriefFieldState,
  BriefState,
  ChecklistItem,
  QuestionItem,
  ReviewStatus,
} from '../types/brief.ts';
import {
  WORKSPACE_SCHEMA_VERSION,
  type ActivityActor,
  type ActivityEventRecord,
  type ActivityEventType,
  type NewEventInput,
  type PersistedUiState,
  type ProjectListSummary,
  type ProjectMainTab,
  type ProjectRecord,
  type ProjectVersionRecord,
  type VersionSource,
  type WorkspaceBackupPayload,
  type WorkspaceStorageEstimate,
} from '../types/workspace.ts';
import { getBriefFieldCounts, UNIVERSAL_BRIEF_FIELDS } from '../utils/briefState.ts';
import type { WorkspaceStep } from '../types/brief.ts';

export const DEFAULT_DB_NAME = 'onpoint-workspace-db';
export const DB_VERSION = 1;
const FALLBACK_STORAGE_PREFIX = 'onpoint_workspace_fallback_v1:';
const UI_STATE_STORAGE_KEY = 'onpoint_workspace_ui_v1';

export class WorkspaceQuotaError extends Error {
  readonly code = 'QUOTA_EXCEEDED';

  constructor(
    message = 'Storage is full. Export a backup or delete old projects.',
  ) {
    super(message);
    this.name = 'WorkspaceQuotaError';
  }
}

export class WorkspaceBackupValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkspaceBackupValidationError';
  }
}

export function isQuotaExceededError(err: unknown): boolean {
  if (err instanceof WorkspaceQuotaError) return true;
  if (typeof DOMException !== 'undefined' && err instanceof DOMException) {
    return (
      err.name === 'QuotaExceededError' ||
      err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      err.code === 22 ||
      err.code === 1014
    );
  }
  if (err && typeof err === 'object') {
    const maybe = err as { name?: unknown; code?: unknown; message?: unknown };
    if (
      maybe.name === 'QuotaExceededError' ||
      maybe.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      maybe.code === 22 ||
      maybe.code === 1014
    ) {
      return true;
    }
    if (
      typeof maybe.message === 'string' &&
      /quota|storage is full|exceeded/i.test(maybe.message)
    ) {
      return true;
    }
  }
  return false;
}

export function generateId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

interface WorkspaceDBSchema extends DBSchema {
  projects: {
    key: string;
    value: ProjectRecord;
    indexes: {
      'by-updatedAt': string;
      'by-archived': number;
    };
  };
  versions: {
    key: string;
    value: ProjectVersionRecord;
    indexes: {
      'by-projectId': string;
      'by-project-number': [string, number];
    };
  };
  events: {
    key: string;
    value: ActivityEventRecord;
    indexes: {
      'by-project-seq': [string, number];
      'by-type': string;
      'by-projectId': string;
    };
  };
}

interface FallbackStoreSnapshot {
  projects: Record<string, ProjectRecord>;
  versions: Record<string, ProjectVersionRecord>;
  events: Record<string, ActivityEventRecord>;
}

const VALID_EVENT_TYPES = new Set<ActivityEventType>([
  'project_created',
  'client_message',
  'scan_completed',
  'questions_generated',
  'questions_copied',
  'questions_marked_sent',
  'client_reply',
  'field_edited',
  'field_cleared',
  'version_created',
  'scope_change_detected',
  'note_added',
  'version_compared',
  'version_made_active',
  'export_created',
  'scan_failed',
  'checklist_item_toggled',
  'file_ingested',
]);

const VALID_ACTORS = new Set<ActivityActor>(['client', 'you', 'system']);
const VALID_VERSION_SOURCES = new Set<VersionSource>(['initial', 'client-reply', 'file']);
const VALID_STATUSES = new Set<ReviewStatus>(['clear', 'unclear', 'missing']);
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

function cloneDeep<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      // Fall through to JSON clone
    }
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

function sanitizeBriefState(raw: unknown): BriefState {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = {} as BriefState;
  for (const key of ALL_BRIEF_KEYS) {
    const entry = (input[key] && typeof input[key] === 'object' ? input[key] : {}) as Record<
      string,
      unknown
    >;
    const rawStatus = String(entry.status ?? 'missing') as ReviewStatus;
    const fieldState: BriefFieldState = {
      value:
        typeof entry.value === 'string' && entry.value.trim()
          ? entry.value.trim()
          : 'To be confirmed',
      status: VALID_STATUSES.has(rawStatus) ? rawStatus : 'missing',
      source: entry.source === 'user-entered' ? 'user-entered' : 'client-quote',
      quote: typeof entry.quote === 'string' ? entry.quote : undefined,
      needsCheck: typeof entry.needsCheck === 'boolean' ? entry.needsCheck : undefined,
      userUnchecked: typeof entry.userUnchecked === 'boolean' ? entry.userUnchecked : undefined,
      followUpQuestion:
        typeof entry.followUpQuestion === 'string' ? entry.followUpQuestion : undefined,
    };
    out[key] = fieldState;
  }
  return out;
}

export function summarizeEventPreview(event: ActivityEventRecord): string {
  const p = event.payload ?? {};
  switch (event.type) {
    case 'project_created': {
      const client = typeof p.clientName === 'string' && p.clientName.trim() ? ` (${p.clientName.trim()})` : '';
      return `Project created${client}`;
    }
    case 'client_message': {
      const text = typeof p.text === 'string' ? p.text.trim().replace(/\s+/g, ' ') : '';
      const snippet = text.length > 72 ? `${text.slice(0, 69)}...` : text;
      return snippet ? `Client message: ${snippet}` : 'Client message added';
    }
    case 'client_reply': {
      const text = typeof p.text === 'string' ? p.text.trim().replace(/\s+/g, ' ') : '';
      const snippet = text.length > 72 ? `${text.slice(0, 69)}...` : text;
      return snippet ? `Client replied: ${snippet}` : `Client replied (v${event.versionNumber ?? '?'})`;
    }
    case 'scan_completed': {
      const modeLabel = p.mode === 'basic' ? 'Basic scan' : 'AI scan';
      return `v${event.versionNumber ?? 1} ${modeLabel} completed`;
    }
    case 'scan_failed': {
      const reason = typeof p.friendlyReason === 'string' ? p.friendlyReason : 'Scan interrupted';
      return `Scan failed: ${reason}`;
    }
    case 'questions_generated': {
      const total = typeof p.totalCount === 'number' ? p.totalCount : 0;
      return `${total} follow-up question${total === 1 ? '' : 's'} prepared`;
    }
    case 'questions_copied': {
      const ch = typeof p.channel === 'string' ? p.channel : 'clipboard';
      return `Questions copied for ${ch}`;
    }
    case 'questions_marked_sent': {
      const ch = typeof p.channel === 'string' ? p.channel : 'client';
      return `Marked questions as sent (${ch})`;
    }
    case 'field_edited':
    case 'field_cleared':
    case 'version_created':
    case 'scope_change_detected':
    case 'note_added':
    case 'version_compared':
    case 'version_made_active':
    case 'export_created':
    case 'checklist_item_toggled':
    case 'file_ingested':
      return event.title;
    default:
      return event.title || 'Activity recorded';
  }
}

function buildSearchableTextForProject(
  project: ProjectRecord,
  events: ActivityEventRecord[],
): string {
  const parts: string[] = [project.name, project.clientName];
  for (const ev of events) {
    parts.push(ev.title);
    const p = ev.payload ?? {};
    if (typeof p.text === 'string') parts.push(p.text);
    if (typeof p.copiedText === 'string') parts.push(p.copiedText);
    if (typeof p.fieldLabel === 'string') parts.push(p.fieldLabel);
    if (typeof p.oldValue === 'string') parts.push(p.oldValue);
    if (typeof p.newValue === 'string') parts.push(p.newValue);
    if (typeof p.removedValue === 'string') parts.push(p.removedValue);
    if (typeof p.friendlyReason === 'string') parts.push(p.friendlyReason);
    if (typeof p.fileName === 'string') parts.push(p.fileName);
    if (typeof p.sourceChip === 'string') parts.push(p.sourceChip);
    if (typeof p.itemText === 'string') parts.push(p.itemText);
    if (Array.isArray(p.questions)) {
      for (const q of p.questions) {
        if (q && typeof q === 'object' && typeof (q as { question?: unknown }).question === 'string') {
          parts.push((q as { question: string }).question);
        }
      }
    }
  }
  return parts.join('\n').toLowerCase();
}

function hasUsableIndexedDB(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

export class WorkspaceDatabase {
  private readonly dbName: string;
  private readonly fallbackKey: string;
  private dbPromise: Promise<IDBPDatabase<WorkspaceDBSchema>> | null = null;
  private backendMode: 'indexeddb' | 'localstorage';
  private memoryFallback: FallbackStoreSnapshot | null = null;
  private forceQuotaErrorNextWrite = false;

  constructor(
    dbName = DEFAULT_DB_NAME,
    options?: { forceLocalStorage?: boolean },
  ) {
    this.dbName = dbName;
    this.fallbackKey = `${FALLBACK_STORAGE_PREFIX}${dbName}`;
    this.backendMode =
      options?.forceLocalStorage || !hasUsableIndexedDB() ? 'localstorage' : 'indexeddb';
  }

  getBackendMode(): 'indexeddb' | 'localstorage' {
    return this.backendMode;
  }

  /** Test helper for exercising QuotaExceededError handling safely. */
  setSimulateQuotaErrorOnce(enabled: boolean) {
    this.forceQuotaErrorNextWrite = enabled;
  }

  private consumeSimulatedQuotaError() {
    if (this.forceQuotaErrorNextWrite) {
      this.forceQuotaErrorNextWrite = false;
      throw new WorkspaceQuotaError();
    }
  }

  async close(): Promise<void> {
    if (this.dbPromise) {
      try {
        const db = await this.dbPromise;
        db.close();
      } catch {
        // Ignore close errors
      }
      this.dbPromise = null;
    }
  }

  private async getDb(): Promise<IDBPDatabase<WorkspaceDBSchema> | null> {
    if (this.backendMode === 'localstorage') return null;

    if (!this.dbPromise) {
      this.dbPromise = openDB<WorkspaceDBSchema>(this.dbName, DB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains('projects')) {
            const projectStore = db.createObjectStore('projects', { keyPath: 'id' });
            projectStore.createIndex('by-updatedAt', 'updatedAt');
            projectStore.createIndex('by-archived', 'archived');
          }
          if (!db.objectStoreNames.contains('versions')) {
            const versionStore = db.createObjectStore('versions', { keyPath: 'id' });
            versionStore.createIndex('by-projectId', 'projectId');
            versionStore.createIndex('by-project-number', ['projectId', 'number']);
          }
          if (!db.objectStoreNames.contains('events')) {
            const eventStore = db.createObjectStore('events', { keyPath: 'id' });
            eventStore.createIndex('by-project-seq', ['projectId', 'seq']);
            eventStore.createIndex('by-type', 'type');
            eventStore.createIndex('by-projectId', 'projectId');
          }
        },
      });
    }

    try {
      return await this.dbPromise;
    } catch {
      this.backendMode = 'localstorage';
      this.dbPromise = null;
      return null;
    }
  }

  private readFallbackSnapshot(): FallbackStoreSnapshot {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        const raw = window.localStorage.getItem(this.fallbackKey);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<FallbackStoreSnapshot>;
          return {
            projects: parsed.projects && typeof parsed.projects === 'object' ? parsed.projects : {},
            versions: parsed.versions && typeof parsed.versions === 'object' ? parsed.versions : {},
            events: parsed.events && typeof parsed.events === 'object' ? parsed.events : {},
          };
        }
      } catch {
        // Fall through to in-memory snapshot
      }
    }
    if (!this.memoryFallback) {
      this.memoryFallback = { projects: {}, versions: {}, events: {} };
    }
    return cloneDeep(this.memoryFallback);
  }

  private writeFallbackSnapshot(next: FallbackStoreSnapshot): void {
    this.consumeSimulatedQuotaError();
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        const serialized = JSON.stringify(next);
        window.localStorage.setItem(this.fallbackKey, serialized);
        this.memoryFallback = cloneDeep(next);
        return;
      } catch (err) {
        if (isQuotaExceededError(err)) {
          throw new WorkspaceQuotaError();
        }
        throw err;
      }
    }
    this.memoryFallback = cloneDeep(next);
  }

  private async runWrite<T>(
    idbAction: (db: IDBPDatabase<WorkspaceDBSchema>) => Promise<T>,
    fallbackAction: (snapshot: FallbackStoreSnapshot) => { result: T; dirty: boolean },
  ): Promise<T> {
    this.consumeSimulatedQuotaError();
    const db = await this.getDb();
    if (db) {
      try {
        return await idbAction(db);
      } catch (err) {
        if (isQuotaExceededError(err)) {
          throw new WorkspaceQuotaError();
        }
        throw err;
      }
    }

    const snap = this.readFallbackSnapshot();
    const { result, dirty } = fallbackAction(snap);
    if (dirty) {
      this.writeFallbackSnapshot(snap);
    }
    return result;
  }

  private async runRead<T>(
    idbAction: (db: IDBPDatabase<WorkspaceDBSchema>) => Promise<T>,
    fallbackAction: (snapshot: FallbackStoreSnapshot) => T,
  ): Promise<T> {
    const db = await this.getDb();
    if (db) {
      return await idbAction(db);
    }
    const snap = this.readFallbackSnapshot();
    return fallbackAction(snap);
  }

  async createProject(input?: {
    id?: string;
    name?: string;
    clientName?: string;
    createdAt?: string;
  }): Promise<{ project: ProjectRecord; event: ActivityEventRecord }> {
    const now = input?.createdAt ?? new Date().toISOString();
    const cleanName = input?.name?.trim() || 'Untitled project';
    const cleanClient = input?.clientName?.trim() || '';
    const projectId = input?.id ?? generateId('proj');

    const project: ProjectRecord = {
      id: projectId,
      name: cleanName,
      clientName: cleanClient,
      createdAt: now,
      updatedAt: now,
      archived: false,
      activeVersionId: null,
      eventCount: 1,
      schemaVersion: WORKSPACE_SCHEMA_VERSION,
    };

    const event: ActivityEventRecord = {
      id: generateId('evt'),
      projectId,
      seq: 1,
      timestamp: now,
      type: 'project_created',
      actor: 'you',
      title: `Created project "${cleanName}"`,
      payload: {
        name: cleanName,
        clientName: cleanClient,
      },
    };

    return this.runWrite(
      async (db) => {
        const tx = db.transaction(['projects', 'events'], 'readwrite');
        await tx.objectStore('projects').put(project);
        await tx.objectStore('events').put(event);
        await tx.done;
        return { project, event };
      },
      (snap) => {
        snap.projects[project.id] = cloneDeep(project);
        snap.events[event.id] = cloneDeep(event);
        return { result: { project, event }, dirty: true };
      },
    );
  }

  async getProject(projectId: string): Promise<ProjectRecord | null> {
    return this.runRead(
      async (db) => (await db.get('projects', projectId)) ?? null,
      (snap) => (snap.projects[projectId] ? cloneDeep(snap.projects[projectId]) : null),
    );
  }

  async listProjects(): Promise<ProjectRecord[]> {
    return this.runRead(
      async (db) => {
        const all = await db.getAll('projects');
        return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      },
      (snap) =>
        Object.values(snap.projects)
          .map((p) => cloneDeep(p))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    );
  }

  async listProjectSummaries(): Promise<ProjectListSummary[]> {
    return this.runRead(
      async (db) => {
        const tx = db.transaction(['projects', 'versions', 'events'], 'readonly');
        const [projects, versions, events] = await Promise.all([
          tx.objectStore('projects').getAll(),
          tx.objectStore('versions').getAll(),
          tx.objectStore('events').getAll(),
        ]);
        await tx.done;
        return assembleProjectSummaries(projects, versions, events);
      },
      (snap) =>
        assembleProjectSummaries(
          Object.values(snap.projects),
          Object.values(snap.versions),
          Object.values(snap.events),
        ),
    );
  }

  async renameProject(
    projectId: string,
    name: string,
    clientName?: string,
  ): Promise<ProjectRecord | null> {
    const cleanName = name.trim() || 'Untitled project';
    const now = new Date().toISOString();

    return this.runWrite(
      async (db) => {
        const tx = db.transaction('projects', 'readwrite');
        const store = tx.objectStore('projects');
        const existing = await store.get(projectId);
        if (!existing) {
          await tx.done;
          return null;
        }
        const updated: ProjectRecord = {
          ...existing,
          name: cleanName,
          clientName: clientName !== undefined ? clientName.trim() : existing.clientName,
          updatedAt: now,
        };
        await store.put(updated);
        await tx.done;
        return updated;
      },
      (snap) => {
        const existing = snap.projects[projectId];
        if (!existing) return { result: null, dirty: false };
        const updated: ProjectRecord = {
          ...existing,
          name: cleanName,
          clientName: clientName !== undefined ? clientName.trim() : existing.clientName,
          updatedAt: now,
        };
        snap.projects[projectId] = cloneDeep(updated);
        return { result: updated, dirty: true };
      },
    );
  }

  async setProjectArchived(
    projectId: string,
    archived: boolean,
  ): Promise<ProjectRecord | null> {
    const now = new Date().toISOString();

    return this.runWrite(
      async (db) => {
        const tx = db.transaction('projects', 'readwrite');
        const store = tx.objectStore('projects');
        const existing = await store.get(projectId);
        if (!existing) {
          await tx.done;
          return null;
        }
        const updated: ProjectRecord = {
          ...existing,
          archived,
          updatedAt: now,
        };
        await store.put(updated);
        await tx.done;
        return updated;
      },
      (snap) => {
        const existing = snap.projects[projectId];
        if (!existing) return { result: null, dirty: false };
        const updated: ProjectRecord = {
          ...existing,
          archived,
          updatedAt: now,
        };
        snap.projects[projectId] = cloneDeep(updated);
        return { result: updated, dirty: true };
      },
    );
  }

  async deleteProject(projectId: string): Promise<void> {
    await this.runWrite(
      async (db) => {
        const tx = db.transaction(['projects', 'versions', 'events'], 'readwrite');
        const versionKeys = await tx
          .objectStore('versions')
          .index('by-projectId')
          .getAllKeys(projectId);
        const eventKeys = await tx
          .objectStore('events')
          .index('by-projectId')
          .getAllKeys(projectId);

        await Promise.all([
          tx.objectStore('projects').delete(projectId),
          ...versionKeys.map((k) => tx.objectStore('versions').delete(k)),
          ...eventKeys.map((k) => tx.objectStore('events').delete(k)),
        ]);
        await tx.done;
      },
      (snap) => {
        delete snap.projects[projectId];
        for (const vKey of Object.keys(snap.versions)) {
          if (snap.versions[vKey].projectId === projectId) delete snap.versions[vKey];
        }
        for (const eKey of Object.keys(snap.events)) {
          if (snap.events[eKey].projectId === projectId) delete snap.events[eKey];
        }
        return { result: undefined, dirty: true };
      },
    );
  }

  async getProjectVersions(projectId: string): Promise<ProjectVersionRecord[]> {
    return this.runRead(
      async (db) => {
        const list = await db
          .transaction('versions', 'readonly')
          .objectStore('versions')
          .index('by-projectId')
          .getAll(projectId);
        return list.sort((a, b) => a.number - b.number);
      },
      (snap) =>
        Object.values(snap.versions)
          .filter((v) => v.projectId === projectId)
          .map((v) => cloneDeep(v))
          .sort((a, b) => a.number - b.number),
    );
  }

  async getVersion(versionId: string): Promise<ProjectVersionRecord | null> {
    return this.runRead(
      async (db) => (await db.get('versions', versionId)) ?? null,
      (snap) => (snap.versions[versionId] ? cloneDeep(snap.versions[versionId]) : null),
    );
  }

  async getProjectEvents(
    projectId: string,
    options?: { limit?: number; beforeSeq?: number; type?: ActivityEventType },
  ): Promise<{ events: ActivityEventRecord[]; hasMore: boolean; totalCount: number }> {
    return this.runRead(
      async (db) => {
        const all = await db
          .transaction('events', 'readonly')
          .objectStore('events')
          .index('by-project-seq')
          .getAll(
            IDBKeyRange.bound(
              [projectId, 0],
              [projectId, Number.MAX_SAFE_INTEGER],
            ),
          );
        return sliceEventsPage(all, options);
      },
      (snap) => {
        const all = Object.values(snap.events)
          .filter((e) => e.projectId === projectId)
          .map((e) => cloneDeep(e))
          .sort((a, b) => a.seq - b.seq);
        return sliceEventsPage(all, options);
      },
    );
  }

  async getAllProjectEvents(projectId: string): Promise<ActivityEventRecord[]> {
    const res = await this.getProjectEvents(projectId);
    return res.events;
  }

  /**
   * Append one or more events atomically inside a single transaction,
   * keeping `project.eventCount` and `event.seq` strictly monotonic.
   */
  async appendEvents(
    projectId: string,
    newEvents: NewEventInput[],
    projectUpdates?: Partial<Pick<ProjectRecord, 'name' | 'clientName' | 'activeVersionId'>>,
  ): Promise<{ project: ProjectRecord; events: ActivityEventRecord[] }> {
    if (newEvents.length === 0 && !projectUpdates) {
      const p = await this.getProject(projectId);
      if (!p) throw new Error(`Project "${projectId}" not found.`);
      return { project: p, events: [] };
    }

    const now = new Date().toISOString();

    return this.runWrite(
      async (db) => {
        const tx = db.transaction(['projects', 'events'], 'readwrite');
        const projectStore = tx.objectStore('projects');
        const eventStore = tx.objectStore('events');
        const existing = await projectStore.get(projectId);
        if (!existing) {
          throw new Error(`Project "${projectId}" not found.`);
        }

        let seq = existing.eventCount;
        const createdEvents: ActivityEventRecord[] = [];
        for (const item of newEvents) {
          seq += 1;
          const evt: ActivityEventRecord = {
            id: generateId('evt'),
            projectId,
            seq,
            timestamp: item.timestamp ?? now,
            type: item.type,
            versionNumber: item.versionNumber,
            actor: item.actor,
            title: item.title,
            payload: cloneDeep(item.payload),
          };
          createdEvents.push(evt);
          await eventStore.put(evt);
        }

        const updatedProject: ProjectRecord = {
          ...existing,
          ...projectUpdates,
          eventCount: seq,
          updatedAt: now,
        };
        await projectStore.put(updatedProject);
        await tx.done;
        return { project: updatedProject, events: createdEvents };
      },
      (snap) => {
        const existing = snap.projects[projectId];
        if (!existing) {
          throw new Error(`Project "${projectId}" not found.`);
        }
        let seq = existing.eventCount;
        const createdEvents: ActivityEventRecord[] = [];
        for (const item of newEvents) {
          seq += 1;
          const evt: ActivityEventRecord = {
            id: generateId('evt'),
            projectId,
            seq,
            timestamp: item.timestamp ?? now,
            type: item.type,
            versionNumber: item.versionNumber,
            actor: item.actor,
            title: item.title,
            payload: cloneDeep(item.payload),
          };
          createdEvents.push(evt);
          snap.events[evt.id] = cloneDeep(evt);
        }
        const updatedProject: ProjectRecord = {
          ...existing,
          ...projectUpdates,
          eventCount: seq,
          updatedAt: now,
        };
        snap.projects[projectId] = cloneDeep(updatedProject);
        return { result: { project: updatedProject, events: createdEvents }, dirty: true };
      },
    );
  }

  /**
   * Atomically create a new Version (and optionally make it active) along with
   * all corresponding activity log events inside the exact same transaction.
   */
  async commitNewVersionWithEvents(params: {
    projectId: string;
    version: Omit<ProjectVersionRecord, 'id' | 'projectId'> & { id?: string };
    events: NewEventInput[];
    projectNameSuggestion?: string;
    makeActive?: boolean;
  }): Promise<{
    project: ProjectRecord;
    version: ProjectVersionRecord;
    events: ActivityEventRecord[];
  }> {
    const { projectId, version, events, projectNameSuggestion, makeActive = true } = params;
    const now = version.createdAt || new Date().toISOString();
    const versionRecord: ProjectVersionRecord = {
      ...cloneDeep(version),
      id: version.id ?? generateId('ver'),
      projectId,
    };

    return this.runWrite(
      async (db) => {
        const tx = db.transaction(['projects', 'versions', 'events'], 'readwrite');
        const projectStore = tx.objectStore('projects');
        const versionStore = tx.objectStore('versions');
        const eventStore = tx.objectStore('events');

        const existing = await projectStore.get(projectId);
        if (!existing) {
          throw new Error(`Project "${projectId}" not found.`);
        }

        await versionStore.put(versionRecord);

        let seq = existing.eventCount;
        const createdEvents: ActivityEventRecord[] = [];
        for (const item of events) {
          seq += 1;
          const evt: ActivityEventRecord = {
            id: generateId('evt'),
            projectId,
            seq,
            timestamp: item.timestamp ?? now,
            type: item.type,
            versionNumber: item.versionNumber,
            actor: item.actor,
            title: item.title,
            payload: cloneDeep(item.payload),
          };
          createdEvents.push(evt);
          await eventStore.put(evt);
        }

        const nextName =
          existing.name === 'Untitled project' && projectNameSuggestion?.trim()
            ? projectNameSuggestion.trim()
            : existing.name;

        const updatedProject: ProjectRecord = {
          ...existing,
          name: nextName,
          activeVersionId: makeActive ? versionRecord.id : existing.activeVersionId,
          eventCount: seq,
          updatedAt: now,
        };
        await projectStore.put(updatedProject);
        await tx.done;

        return { project: updatedProject, version: versionRecord, events: createdEvents };
      },
      (snap) => {
        const existing = snap.projects[projectId];
        if (!existing) {
          throw new Error(`Project "${projectId}" not found.`);
        }
        snap.versions[versionRecord.id] = cloneDeep(versionRecord);

        let seq = existing.eventCount;
        const createdEvents: ActivityEventRecord[] = [];
        for (const item of events) {
          seq += 1;
          const evt: ActivityEventRecord = {
            id: generateId('evt'),
            projectId,
            seq,
            timestamp: item.timestamp ?? now,
            type: item.type,
            versionNumber: item.versionNumber,
            actor: item.actor,
            title: item.title,
            payload: cloneDeep(item.payload),
          };
          createdEvents.push(evt);
          snap.events[evt.id] = cloneDeep(evt);
        }

        const nextName =
          existing.name === 'Untitled project' && projectNameSuggestion?.trim()
            ? projectNameSuggestion.trim()
            : existing.name;

        const updatedProject: ProjectRecord = {
          ...existing,
          name: nextName,
          activeVersionId: makeActive ? versionRecord.id : existing.activeVersionId,
          eventCount: seq,
          updatedAt: now,
        };
        snap.projects[projectId] = cloneDeep(updatedProject);
        return {
          result: { project: updatedProject, version: versionRecord, events: createdEvents },
          dirty: true,
        };
      },
    );
  }

  /**
   * Atomically update an existing version's editable state (briefState, questions,
   * checklist, missingAnswers) and append the audit event(s) in the same transaction.
   */
  async updateVersionStateWithEvents(params: {
    projectId: string;
    versionId: string;
    briefState: BriefState;
    questions: QuestionItem[];
    checklist?: ChecklistItem[];
    missingAnswers?: Record<string, string>;
    events: NewEventInput[];
  }): Promise<{
    project: ProjectRecord;
    version: ProjectVersionRecord;
    events: ActivityEventRecord[];
  }> {
    const { projectId, versionId, briefState, questions, checklist, missingAnswers, events } =
      params;
    const now = new Date().toISOString();

    return this.runWrite(
      async (db) => {
        const tx = db.transaction(['projects', 'versions', 'events'], 'readwrite');
        const projectStore = tx.objectStore('projects');
        const versionStore = tx.objectStore('versions');
        const eventStore = tx.objectStore('events');

        const [existingProject, existingVersion] = await Promise.all([
          projectStore.get(projectId),
          versionStore.get(versionId),
        ]);
        if (!existingProject || !existingVersion) {
          throw new Error('Project or version not found while saving edit.');
        }

        const updatedVersion: ProjectVersionRecord = {
          ...existingVersion,
          briefState: cloneDeep(briefState),
          questions: cloneDeep(questions),
          checklist: checklist ? cloneDeep(checklist) : existingVersion.checklist,
          missingAnswers: missingAnswers
            ? cloneDeep(missingAnswers)
            : existingVersion.missingAnswers,
        };
        await versionStore.put(updatedVersion);

        let seq = existingProject.eventCount;
        const createdEvents: ActivityEventRecord[] = [];
        for (const item of events) {
          seq += 1;
          const evt: ActivityEventRecord = {
            id: generateId('evt'),
            projectId,
            seq,
            timestamp: item.timestamp ?? now,
            type: item.type,
            versionNumber: item.versionNumber,
            actor: item.actor,
            title: item.title,
            payload: cloneDeep(item.payload),
          };
          createdEvents.push(evt);
          await eventStore.put(evt);
        }

        const updatedProject: ProjectRecord = {
          ...existingProject,
          eventCount: seq,
          updatedAt: now,
        };
        await projectStore.put(updatedProject);
        await tx.done;

        return { project: updatedProject, version: updatedVersion, events: createdEvents };
      },
      (snap) => {
        const existingProject = snap.projects[projectId];
        const existingVersion = snap.versions[versionId];
        if (!existingProject || !existingVersion) {
          throw new Error('Project or version not found while saving edit.');
        }

        const updatedVersion: ProjectVersionRecord = {
          ...existingVersion,
          briefState: cloneDeep(briefState),
          questions: cloneDeep(questions),
          checklist: checklist ? cloneDeep(checklist) : existingVersion.checklist,
          missingAnswers: missingAnswers
            ? cloneDeep(missingAnswers)
            : existingVersion.missingAnswers,
        };
        snap.versions[versionId] = cloneDeep(updatedVersion);

        let seq = existingProject.eventCount;
        const createdEvents: ActivityEventRecord[] = [];
        for (const item of events) {
          seq += 1;
          const evt: ActivityEventRecord = {
            id: generateId('evt'),
            projectId,
            seq,
            timestamp: item.timestamp ?? now,
            type: item.type,
            versionNumber: item.versionNumber,
            actor: item.actor,
            title: item.title,
            payload: cloneDeep(item.payload),
          };
          createdEvents.push(evt);
          snap.events[evt.id] = cloneDeep(evt);
        }

        const updatedProject: ProjectRecord = {
          ...existingProject,
          eventCount: seq,
          updatedAt: now,
        };
        snap.projects[projectId] = cloneDeep(updatedProject);
        return {
          result: { project: updatedProject, version: updatedVersion, events: createdEvents },
          dirty: true,
        };
      },
    );
  }

  async makeVersionActive(
    projectId: string,
    versionId: string,
  ): Promise<{ project: ProjectRecord; event: ActivityEventRecord }> {
    const now = new Date().toISOString();

    return this.runWrite(
      async (db) => {
        const tx = db.transaction(['projects', 'versions', 'events'], 'readwrite');
        const projectStore = tx.objectStore('projects');
        const versionStore = tx.objectStore('versions');
        const eventStore = tx.objectStore('events');

        const [project, targetVer, allVersions] = await Promise.all([
          projectStore.get(projectId),
          versionStore.get(versionId),
          versionStore.index('by-projectId').getAll(projectId),
        ]);
        if (!project || !targetVer || targetVer.projectId !== projectId) {
          throw new Error('Target version not found.');
        }

        const prevVer = allVersions.find((v) => v.id === project.activeVersionId);
        const seq = project.eventCount + 1;
        const evt: ActivityEventRecord = {
          id: generateId('evt'),
          projectId,
          seq,
          timestamp: now,
          type: 'version_made_active',
          versionNumber: targetVer.number,
          actor: 'you',
          title: `Made Version ${targetVer.number} the active working version`,
          payload: {
            versionNumber: targetVer.number,
            previousActiveVersionNumber: prevVer?.number ?? null,
          },
        };
        await eventStore.put(evt);

        const updatedProject: ProjectRecord = {
          ...project,
          activeVersionId: targetVer.id,
          eventCount: seq,
          updatedAt: now,
        };
        await projectStore.put(updatedProject);
        await tx.done;

        return { project: updatedProject, event: evt };
      },
      (snap) => {
        const project = snap.projects[projectId];
        const targetVer = snap.versions[versionId];
        if (!project || !targetVer || targetVer.projectId !== projectId) {
          throw new Error('Target version not found.');
        }
        const prevVer = project.activeVersionId ? snap.versions[project.activeVersionId] : undefined;
        const seq = project.eventCount + 1;
        const evt: ActivityEventRecord = {
          id: generateId('evt'),
          projectId,
          seq,
          timestamp: now,
          type: 'version_made_active',
          versionNumber: targetVer.number,
          actor: 'you',
          title: `Made Version ${targetVer.number} the active working version`,
          payload: {
            versionNumber: targetVer.number,
            previousActiveVersionNumber: prevVer?.number ?? null,
          },
        };
        snap.events[evt.id] = cloneDeep(evt);
        const updatedProject: ProjectRecord = {
          ...project,
          activeVersionId: targetVer.id,
          eventCount: seq,
          updatedAt: now,
        };
        snap.projects[projectId] = cloneDeep(updatedProject);
        return { result: { project: updatedProject, event: evt }, dirty: true };
      },
    );
  }

  async exportWorkspaceBackup(): Promise<WorkspaceBackupPayload> {
    return this.runRead(
      async (db) => {
        const tx = db.transaction(['projects', 'versions', 'events'], 'readonly');
        const [projects, versions, events] = await Promise.all([
          tx.objectStore('projects').getAll(),
          tx.objectStore('versions').getAll(),
          tx.objectStore('events').getAll(),
        ]);
        await tx.done;
        return {
          schemaVersion: WORKSPACE_SCHEMA_VERSION,
          exportedAt: new Date().toISOString(),
          app: 'onpoint',
          projects: projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
          versions: versions.sort((a, b) => a.number - b.number),
          events: events.sort((a, b) =>
            a.projectId === b.projectId ? a.seq - b.seq : a.projectId.localeCompare(b.projectId),
          ),
        };
      },
      (snap) => ({
        schemaVersion: WORKSPACE_SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        app: 'onpoint',
        projects: Object.values(snap.projects)
          .map((p) => cloneDeep(p))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
        versions: Object.values(snap.versions)
          .map((v) => cloneDeep(v))
          .sort((a, b) => a.number - b.number),
        events: Object.values(snap.events)
          .map((e) => cloneDeep(e))
          .sort((a, b) =>
            a.projectId === b.projectId ? a.seq - b.seq : a.projectId.localeCompare(b.projectId),
          ),
      }),
    );
  }

  async importWorkspaceBackup(backup: WorkspaceBackupPayload): Promise<{
    projectsImported: number;
    versionsImported: number;
    eventsImported: number;
  }> {
    const cleanBackup = validateWorkspaceBackup(backup);

    return this.runWrite(
      async (db) => {
        const tx = db.transaction(['projects', 'versions', 'events'], 'readwrite');
        const projectStore = tx.objectStore('projects');
        const versionStore = tx.objectStore('versions');
        const eventStore = tx.objectStore('events');

        for (const p of cleanBackup.projects) {
          await projectStore.put(p);
        }
        for (const v of cleanBackup.versions) {
          await versionStore.put(v);
        }
        for (const e of cleanBackup.events) {
          await eventStore.put(e);
        }

        // Reconcile each imported project's eventCount based on merged events sorted by seq
        for (const p of cleanBackup.projects) {
          const allProjectEvents = await eventStore.index('by-projectId').getAll(p.id);
          const maxSeq = allProjectEvents.reduce((max, ev) => Math.max(max, ev.seq), 0);
          const latestProject = await projectStore.get(p.id);
          if (latestProject && latestProject.eventCount < maxSeq) {
            await projectStore.put({ ...latestProject, eventCount: maxSeq });
          }
        }

        await tx.done;
        return {
          projectsImported: cleanBackup.projects.length,
          versionsImported: cleanBackup.versions.length,
          eventsImported: cleanBackup.events.length,
        };
      },
      (snap) => {
        for (const p of cleanBackup.projects) {
          snap.projects[p.id] = cloneDeep(p);
        }
        for (const v of cleanBackup.versions) {
          snap.versions[v.id] = cloneDeep(v);
        }
        for (const e of cleanBackup.events) {
          snap.events[e.id] = cloneDeep(e);
        }
        for (const p of cleanBackup.projects) {
          const maxSeq = Object.values(snap.events)
            .filter((ev) => ev.projectId === p.id)
            .reduce((max, ev) => Math.max(max, ev.seq), 0);
          if (snap.projects[p.id] && snap.projects[p.id].eventCount < maxSeq) {
            snap.projects[p.id].eventCount = maxSeq;
          }
        }
        return {
          result: {
            projectsImported: cleanBackup.projects.length,
            versionsImported: cleanBackup.versions.length,
            eventsImported: cleanBackup.events.length,
          },
          dirty: true,
        };
      },
    );
  }

  async getStorageEstimate(): Promise<WorkspaceStorageEstimate> {
    const backup = await this.exportWorkspaceBackup();
    const jsonString = JSON.stringify(backup);
    const usedBytes =
      typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(jsonString).byteLength
        : jsonString.length * 2;

    let browserQuotaBytes: number | null = null;
    let browserUsageBytes: number | null = null;
    if (
      typeof navigator !== 'undefined' &&
      navigator.storage &&
      typeof navigator.storage.estimate === 'function'
    ) {
      try {
        const est = await navigator.storage.estimate();
        if (typeof est.quota === 'number') browserQuotaBytes = est.quota;
        if (typeof est.usage === 'number') browserUsageBytes = est.usage;
      } catch {
        // Ignore estimate errors
      }
    }

    return {
      backend: this.backendMode,
      usedBytes,
      browserQuotaBytes,
      browserUsageBytes,
      projectCount: backup.projects.length,
      versionCount: backup.versions.length,
      eventCount: backup.events.length,
    };
  }

  async clearAllForTests(): Promise<void> {
    await this.runWrite(
      async (db) => {
        const tx = db.transaction(['projects', 'versions', 'events'], 'readwrite');
        await Promise.all([
          tx.objectStore('projects').clear(),
          tx.objectStore('versions').clear(),
          tx.objectStore('events').clear(),
        ]);
        await tx.done;
      },
      (snap) => {
        snap.projects = {};
        snap.versions = {};
        snap.events = {};
        return { result: undefined, dirty: true };
      },
    );
  }
}

function sliceEventsPage(
  sortedAsc: ActivityEventRecord[],
  options?: { limit?: number; beforeSeq?: number; type?: ActivityEventType },
): { events: ActivityEventRecord[]; hasMore: boolean; totalCount: number } {
  const filtered = options?.type
    ? sortedAsc.filter((e) => e.type === options.type)
    : sortedAsc;
  const totalCount = filtered.length;

  const beforeFiltered =
    typeof options?.beforeSeq === 'number'
      ? filtered.filter((e) => e.seq < options.beforeSeq!)
      : filtered;

  if (!options?.limit || options.limit <= 0) {
    return { events: beforeFiltered, hasMore: false, totalCount };
  }

  if (beforeFiltered.length <= options.limit) {
    return { events: beforeFiltered, hasMore: false, totalCount };
  }

  const start = beforeFiltered.length - options.limit;
  return {
    events: beforeFiltered.slice(start),
    hasMore: start > 0,
    totalCount,
  };
}

function assembleProjectSummaries(
  projects: ProjectRecord[],
  versions: ProjectVersionRecord[],
  events: ActivityEventRecord[],
): ProjectListSummary[] {
  const versionsByProject = new Map<string, ProjectVersionRecord[]>();
  for (const v of versions) {
    const arr = versionsByProject.get(v.projectId) ?? [];
    arr.push(v);
    versionsByProject.set(v.projectId, arr);
  }

  const eventsByProject = new Map<string, ActivityEventRecord[]>();
  for (const e of events) {
    const arr = eventsByProject.get(e.projectId) ?? [];
    arr.push(e);
    eventsByProject.set(e.projectId, arr);
  }

  return projects
    .map((p) => {
      const pVersions = (versionsByProject.get(p.id) ?? []).sort(
        (a, b) => a.number - b.number,
      );
      const pEvents = (eventsByProject.get(p.id) ?? []).sort((a, b) => a.seq - b.seq);
      const activeVersion =
        pVersions.find((v) => v.id === p.activeVersionId) ??
        pVersions[pVersions.length - 1];
      const latestEvent = pEvents[pEvents.length - 1];
      const confirmedCount = activeVersion
        ? getBriefFieldCounts(activeVersion.briefState).confirmedCount
        : 0;

      return {
        project: cloneDeep(p),
        versionCount: pVersions.length,
        activeVersionNumber: activeVersion?.number ?? 0,
        confirmedCount,
        lastEventPreview: latestEvent
          ? summarizeEventPreview(latestEvent)
          : 'No activity yet',
        lastEventTimestamp: latestEvent?.timestamp ?? p.updatedAt,
        searchableText: buildSearchableTextForProject(p, pEvents),
      };
    })
    .sort((a, b) =>
      b.project.updatedAt.localeCompare(a.project.updatedAt),
    );
}

/**
 * Strictly validate an imported workspace JSON payload, stripping unknown fields,
 * preserving IDs, and keeping events ordered by `seq` per project.
 */
export function validateWorkspaceBackup(rawInput: unknown): WorkspaceBackupPayload {
  let obj: unknown = rawInput;
  if (typeof rawInput === 'string') {
    try {
      obj = JSON.parse(rawInput);
    } catch {
      throw new WorkspaceBackupValidationError('The selected file is not valid JSON.');
    }
  }

  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new WorkspaceBackupValidationError('Backup file must be a JSON object.');
  }

  const record = obj as Record<string, unknown>;
  if (
    !Array.isArray(record.projects) ||
    !Array.isArray(record.versions) ||
    !Array.isArray(record.events)
  ) {
    throw new WorkspaceBackupValidationError(
      'Backup file is missing required projects, versions, or events lists.',
    );
  }

  const projects: ProjectRecord[] = [];
  const projectIds = new Set<string>();

  for (const rawProj of record.projects) {
    if (!rawProj || typeof rawProj !== 'object' || Array.isArray(rawProj)) {
      throw new WorkspaceBackupValidationError('Invalid project entry in backup.');
    }
    const p = rawProj as Record<string, unknown>;
    if (typeof p.id !== 'string' || !p.id.trim()) {
      throw new WorkspaceBackupValidationError('Every project in backup must have a valid id.');
    }
    const cleanProject: ProjectRecord = {
      id: p.id.trim(),
      name: typeof p.name === 'string' && p.name.trim() ? p.name.trim() : 'Untitled project',
      clientName: typeof p.clientName === 'string' ? p.clientName.trim() : '',
      createdAt:
        typeof p.createdAt === 'string' && p.createdAt.trim()
          ? p.createdAt.trim()
          : new Date().toISOString(),
      updatedAt:
        typeof p.updatedAt === 'string' && p.updatedAt.trim()
          ? p.updatedAt.trim()
          : new Date().toISOString(),
      archived: Boolean(p.archived),
      activeVersionId:
        typeof p.activeVersionId === 'string' && p.activeVersionId.trim()
          ? p.activeVersionId.trim()
          : null,
      eventCount:
        typeof p.eventCount === 'number' && Number.isFinite(p.eventCount) && p.eventCount >= 0
          ? Math.floor(p.eventCount)
          : 0,
      schemaVersion:
        typeof p.schemaVersion === 'number' && Number.isFinite(p.schemaVersion)
          ? p.schemaVersion
          : WORKSPACE_SCHEMA_VERSION,
    };
    projects.push(cleanProject);
    projectIds.add(cleanProject.id);
  }

  const versions: ProjectVersionRecord[] = [];
  for (const rawVer of record.versions) {
    if (!rawVer || typeof rawVer !== 'object' || Array.isArray(rawVer)) {
      throw new WorkspaceBackupValidationError('Invalid version entry in backup.');
    }
    const v = rawVer as Record<string, unknown>;
    if (
      typeof v.id !== 'string' ||
      !v.id.trim() ||
      typeof v.projectId !== 'string' ||
      !v.projectId.trim() ||
      typeof v.number !== 'number' ||
      !Number.isFinite(v.number) ||
      v.number < 1
    ) {
      throw new WorkspaceBackupValidationError('Invalid version metadata in backup.');
    }
    if (!v.analysisResult || typeof v.analysisResult !== 'object') {
      throw new WorkspaceBackupValidationError(
        `Version ${v.number} is missing its analysisResult data.`,
      );
    }

    const source = VALID_VERSION_SOURCES.has(v.source as VersionSource)
      ? (v.source as VersionSource)
      : 'initial';

    const cleanVersion: ProjectVersionRecord = {
      id: v.id.trim(),
      projectId: v.projectId.trim(),
      number: Math.floor(v.number),
      createdAt:
        typeof v.createdAt === 'string' && v.createdAt.trim()
          ? v.createdAt.trim()
          : new Date().toISOString(),
      source,
      sourceLabel: typeof v.sourceLabel === 'string' ? v.sourceLabel : undefined,
      clientMessage: typeof v.clientMessage === 'string' ? v.clientMessage : '',
      analysisResult: cloneDeep(v.analysisResult as AnalysisResult),
      briefState: sanitizeBriefState(v.briefState),
      questions: Array.isArray(v.questions) ? cloneDeep(v.questions as QuestionItem[]) : [],
      checklist: Array.isArray(v.checklist) ? cloneDeep(v.checklist as ChecklistItem[]) : undefined,
      missingAnswers:
        v.missingAnswers && typeof v.missingAnswers === 'object' && !Array.isArray(v.missingAnswers)
          ? cloneDeep(v.missingAnswers as Record<string, string>)
          : undefined,
    };
    versions.push(cleanVersion);
  }

  const events: ActivityEventRecord[] = [];
  for (const rawEvt of record.events) {
    if (!rawEvt || typeof rawEvt !== 'object' || Array.isArray(rawEvt)) {
      throw new WorkspaceBackupValidationError('Invalid event entry in backup.');
    }
    const e = rawEvt as Record<string, unknown>;
    if (
      typeof e.id !== 'string' ||
      !e.id.trim() ||
      typeof e.projectId !== 'string' ||
      !e.projectId.trim() ||
      typeof e.seq !== 'number' ||
      !Number.isFinite(e.seq) ||
      e.seq < 1 ||
      !VALID_EVENT_TYPES.has(e.type as ActivityEventType)
    ) {
      throw new WorkspaceBackupValidationError('Invalid activity event in backup.');
    }
    const actor = VALID_ACTORS.has(e.actor as ActivityActor)
      ? (e.actor as ActivityActor)
      : 'system';

    const cleanEvent: ActivityEventRecord = {
      id: e.id.trim(),
      projectId: e.projectId.trim(),
      seq: Math.floor(e.seq),
      timestamp:
        typeof e.timestamp === 'string' && e.timestamp.trim()
          ? e.timestamp.trim()
          : new Date().toISOString(),
      type: e.type as ActivityEventType,
      versionNumber:
        typeof e.versionNumber === 'number' && Number.isFinite(e.versionNumber)
          ? Math.floor(e.versionNumber)
          : undefined,
      actor,
      title: typeof e.title === 'string' ? e.title : String(e.type),
      payload:
        e.payload && typeof e.payload === 'object' && !Array.isArray(e.payload)
          ? cloneDeep(e.payload as Record<string, unknown>)
          : {},
    };
    events.push(cleanEvent);
  }

  // Keep event ordering strictly sorted by seq per project
  events.sort((a, b) =>
    a.projectId === b.projectId ? a.seq - b.seq : a.projectId.localeCompare(b.projectId),
  );
  versions.sort((a, b) =>
    a.projectId === b.projectId ? a.number - b.number : a.projectId.localeCompare(b.projectId),
  );

  // Sync project eventCount to at least max seq for that project
  for (const p of projects) {
    const pEvents = events.filter((ev) => ev.projectId === p.id);
    const maxSeq = pEvents.reduce((m, ev) => Math.max(m, ev.seq), 0);
    if (p.eventCount < maxSeq) p.eventCount = maxSeq;
  }

  return {
    schemaVersion:
      typeof record.schemaVersion === 'number' && Number.isFinite(record.schemaVersion)
        ? record.schemaVersion
        : WORKSPACE_SCHEMA_VERSION,
    exportedAt:
      typeof record.exportedAt === 'string' && record.exportedAt.trim()
        ? record.exportedAt
        : new Date().toISOString(),
    app: 'onpoint',
    projects,
    versions,
    events,
  };
}

export async function requestPersistentBrowserStorage(): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.storage &&
    typeof navigator.storage.persist === 'function'
  ) {
    try {
      return await navigator.storage.persist();
    } catch {
      return false;
    }
  }
  return false;
}

const VALID_MAIN_TABS = new Set<ProjectMainTab>(['conversation', 'brief', 'versions']);
const VALID_WORKSPACE_STEPS = new Set<WorkspaceStep>(['paste', 'review', 'brief', 'questions']);

export function loadPersistedUiState(): PersistedUiState | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(UI_STATE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedUiState>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      activeProjectId:
        typeof parsed.activeProjectId === 'string' && parsed.activeProjectId.trim()
          ? parsed.activeProjectId.trim()
          : null,
      mainTab: VALID_MAIN_TABS.has(parsed.mainTab as ProjectMainTab)
        ? (parsed.mainTab as ProjectMainTab)
        : 'conversation',
      workspaceStep: VALID_WORKSPACE_STEPS.has(parsed.workspaceStep as WorkspaceStep)
        ? (parsed.workspaceStep as WorkspaceStep)
        : 'paste',
      scrollY:
        typeof parsed.scrollY === 'number' && Number.isFinite(parsed.scrollY) && parsed.scrollY >= 0
          ? parsed.scrollY
          : 0,
    };
  } catch {
    return null;
  }
}

export function savePersistedUiState(state: PersistedUiState): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(UI_STATE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private-mode errors for UI pointer
  }
}

export function clearPersistedUiState(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(UI_STATE_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function createWorkspaceDb(
  dbName = DEFAULT_DB_NAME,
  options?: { forceLocalStorage?: boolean },
): WorkspaceDatabase {
  return new WorkspaceDatabase(dbName, options);
}

export const workspaceDb = new WorkspaceDatabase(DEFAULT_DB_NAME);

export { UNIVERSAL_BRIEF_FIELDS };
