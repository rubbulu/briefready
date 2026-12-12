import { CheckCircle2, FlaskConical, Play, RefreshCw, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { DEMO_REQUEST_TEXT, DEMO_RESULT_V1 } from '../data/samplesAndScripts.ts';
import {
  WorkspaceDatabase,
  WorkspaceQuotaError,
  validateWorkspaceBackup,
} from '../storage/workspaceDb.ts';
import type { ActivityEventType } from '../types/workspace.ts';
import { buildInitialBriefState } from '../utils/briefState.ts';

interface TestCaseResult {
  name: string;
  passed: boolean;
  detail: string;
}

const ALL_EVENT_TYPES: ActivityEventType[] = [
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
];

const DEV_RELOAD_EXPECT_KEY = 'onpoint_devtest_reload_expect_v1';
const DEV_TEST_DB = 'onpoint-workspace-devtest-db';
const DEV_IMPORT_DB = 'onpoint-workspace-devtest-import-db';
const DEV_LS_DB = 'onpoint-workspace-devtest-ls';

export async function runStorageVerificationSuite(): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  let db = new WorkspaceDatabase(DEV_TEST_DB);

  try {
    await db.clearAllForTests();

    // 1. Create 3 projects
    const { project: p1 } = await db.createProject({ name: 'Alpha Bakery', clientName: 'Meera' });
    const { project: p2 } = await db.createProject({ name: 'Beta Studio', clientName: 'Rohan' });
    const { project: p3 } = await db.createProject({ name: 'Gamma Cafe', clientName: 'Anita' });
    const listed3 = await db.listProjects();
    results.push({
      name: 'Create 3 projects',
      passed: listed3.length === 3 && [p1.id, p2.id, p3.id].every((id) => listed3.some((p) => p.id === id)),
      detail: `Created and listed ${listed3.length} projects`,
    });

    // 2. Add 6 versions to Project 1
    const baseBrief = buildInitialBriefState(DEMO_RESULT_V1);
    for (let vNum = 1; vNum <= 6; vNum++) {
      await db.commitNewVersionWithEvents({
        projectId: p1.id,
        version: {
          number: vNum,
          createdAt: new Date(Date.now() + vNum * 1000).toISOString(),
          source: vNum === 1 ? 'initial' : 'client-reply',
          clientMessage:
            vNum === 1
              ? DEMO_REQUEST_TEXT
              : `Follow-up reply for version ${vNum}: budget updated to Rs ${20000 + vNum * 1000}`,
          analysisResult: { ...DEMO_RESULT_V1, version: vNum },
          briefState: {
            ...baseBrief,
            budget: {
              value: `Rs ${20000 + vNum * 1000}`,
              status: 'clear',
              source: vNum === 1 ? 'client-quote' : 'user-entered',
            },
          },
          questions: DEMO_RESULT_V1.questions,
        },
        events: [
          {
            type: 'version_created',
            versionNumber: vNum,
            actor: 'system',
            title: `Version ${vNum} created`,
            payload: { versionNumber: vNum, summaryText: '+1 clarified / 2 still open / 0 changed' },
          },
        ],
      });
    }
    const p1Versions = await db.getProjectVersions(p1.id);
    results.push({
      name: 'Add 6 versions to one project',
      passed: p1Versions.length === 6 && p1Versions.map((v) => v.number).join(',') === '1,2,3,4,5,6',
      detail: `Stored ${p1Versions.length} versions (${p1Versions.map((v) => `v${v.number}`).join(', ')})`,
    });

    // 3. Log every event type (project_created & version_created already logged; log remaining 14)
    const remainingTypes = ALL_EVENT_TYPES.filter(
      (t) => t !== 'project_created' && t !== 'version_created',
    );
    await db.appendEvents(
      p1.id,
      remainingTypes.map((type) => ({
        type,
        versionNumber: 6,
        actor: type === 'client_message' || type === 'client_reply' ? 'client' : type === 'note_added' ? 'you' : 'system',
        title: `Test event: ${type}`,
        payload: {
          text: type === 'note_added' ? 'SecretSearchNeedle note payload' : `Full payload for ${type}`,
          copiedText: type === 'questions_copied' ? '1. Confirm deadline?' : undefined,
          channel: type === 'questions_copied' || type === 'questions_marked_sent' ? 'WhatsApp' : undefined,
          friendlyReason: type === 'scan_failed' ? 'Sample friendly failure' : undefined,
        },
      })),
    );
    const p1Events = await db.getAllProjectEvents(p1.id);
    const seenTypes = new Set(p1Events.map((e) => e.type));
    const missingTypes = ALL_EVENT_TYPES.filter((t) => !seenTypes.has(t));
    results.push({
      name: 'Log every event type (all 18)',
      passed: missingTypes.length === 0,
      detail:
        missingTypes.length === 0
          ? `All ${ALL_EVENT_TYPES.length} event types verified in log`
          : `Missing: ${missingTypes.join(', ')}`,
    });

    // 4. Verify seq numbers are continuous & log is append-only
    const seqsContinuous = p1Events.every((ev, idx) => ev.seq === idx + 1);
    const protoMethods = Object.getOwnPropertyNames(WorkspaceDatabase.prototype);
    const noMutateEvents =
      !protoMethods.includes('updateEvent') && !protoMethods.includes('deleteEvent');
    results.push({
      name: 'Continuous seq numbers & append-only log',
      passed: seqsContinuous && noMutateEvents,
      detail: `seq 1..${p1Events.length} continuous=${seqsContinuous}, appendOnlyApi=${noMutateEvents}`,
    });

    // 5. Simulate connection close + reopen (reload-equivalent DB check)
    const beforeSnapshot = JSON.stringify(p1Events);
    await db.close();
    db = new WorkspaceDatabase(DEV_TEST_DB);
    const afterReopenEvents = await db.getAllProjectEvents(p1.id);
    const reloadIdentical = JSON.stringify(afterReopenEvents) === beforeSnapshot;
    results.push({
      name: 'Reopen database & confirm identical thread',
      passed: reloadIdentical,
      detail: `Events count before/after reopen: ${p1Events.length} === ${afterReopenEvents.length}`,
    });

    // 6. Rename & archive
    await db.renameProject(p2.id, 'Beta Renamed', 'Rohan V.');
    await db.setProjectArchived(p3.id, true);
    const p2Read = await db.getProject(p2.id);
    const p3Read = await db.getProject(p3.id);
    results.push({
      name: 'Rename & archive project',
      passed:
        p2Read?.name === 'Beta Renamed' &&
        p2Read?.clientName === 'Rohan V.' &&
        p3Read?.archived === true,
      detail: `Renamed="${p2Read?.name}", Archived=${String(p3Read?.archived)}`,
    });

    // 7. Search inside events
    const summaries = await db.listProjectSummaries();
    const searchHits = summaries.filter((s) =>
      s.searchableText.includes('secretsearchneedle'),
    );
    results.push({
      name: 'Search inside activity events',
      passed: searchHits.length === 1 && searchHits[0].project.id === p1.id,
      detail: `Matched ${searchHits.length} project by event payload text`,
    });

    // 8. Export & import workspace (unknown fields stripped, seq order preserved)
    const exported = await db.exportWorkspaceBackup();
    const pollutedJson = JSON.stringify({
      ...exported,
      unknownTopField: 'should-be-ignored',
      projects: exported.projects.map((p) => ({ ...p, sneakyExtra: 123 })),
    });
    const validated = validateWorkspaceBackup(pollutedJson);
    const importDb = new WorkspaceDatabase(DEV_IMPORT_DB);
    await importDb.clearAllForTests();
    await importDb.importWorkspaceBackup(validated);
    const importedEvents = await importDb.getAllProjectEvents(p1.id);
    const importedP1 = await importDb.getProject(p1.id);
    const noExtraProp = importedP1 ? !('sneakyExtra' in importedP1) : false;
    await importDb.close();
    results.push({
      name: 'Export & import workspace backup',
      passed:
        importedEvents.length === p1Events.length &&
        importedEvents.every((e, i) => e.id === p1Events[i].id && e.seq === p1Events[i].seq) &&
        noExtraProp,
      detail: `Survived ${importedEvents.length} events in seq order; unknown fields stripped=${noExtraProp}`,
    });

    // 9. Quota-error path (preserves existing data)
    db.setSimulateQuotaErrorOnce(true);
    let caughtQuota = false;
    try {
      await db.appendEvents(p1.id, [
        {
          type: 'note_added',
          actor: 'you',
          title: 'Should fail on quota',
          payload: { text: 'Not written' },
        },
      ]);
    } catch (err) {
      caughtQuota = err instanceof WorkspaceQuotaError;
    }
    const eventsAfterQuotaErr = await db.getAllProjectEvents(p1.id);
    results.push({
      name: 'QuotaExceeded error path preserves existing data',
      passed: caughtQuota && eventsAfterQuotaErr.length === p1Events.length,
      detail: `Caught WorkspaceQuotaError=${caughtQuota}, events intact=${eventsAfterQuotaErr.length}`,
    });

    // 10. LocalStorage fallback sanity check
    const lsDb = new WorkspaceDatabase(DEV_LS_DB, { forceLocalStorage: true });
    await lsDb.clearAllForTests();
    const { project: lsProj } = await lsDb.createProject({ name: 'LS Fallback Check' });
    await lsDb.appendEvents(lsProj.id, [
      { type: 'note_added', actor: 'you', title: 'LS note', payload: { text: 'Fallback ok' } },
    ]);
    const lsEvents = await lsDb.getAllProjectEvents(lsProj.id);
    await lsDb.clearAllForTests();
    results.push({
      name: 'LocalStorage fallback read/write',
      passed: lsEvents.length === 2 && lsEvents[1].seq === 2,
      detail: `Fallback backend=${lsDb.getBackendMode()}, events=${lsEvents.length}`,
    });

    // 11. Delete project & confirm its versions and events are gone
    await db.deleteProject(p1.id);
    const deletedP1 = await db.getProject(p1.id);
    const deletedVers = await db.getProjectVersions(p1.id);
    const deletedEvts = await db.getAllProjectEvents(p1.id);
    const remainingProjects = await db.listProjects();
    results.push({
      name: 'Delete project removes its versions & events',
      passed:
        deletedP1 === null &&
        deletedVers.length === 0 &&
        deletedEvts.length === 0 &&
        remainingProjects.length === 2,
      detail: `Remaining projects=${remainingProjects.length}, P1 versions=${deletedVers.length}, P1 events=${deletedEvts.length}`,
    });
  } catch (err) {
    results.push({
      name: 'Unexpected test suite exception',
      passed: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  } finally {
    await db.close();
  }

  return results;
}

interface DevStorageTestPageProps {
  onClose: () => void;
}

export function DevStorageTestPage({ onClose }: DevStorageTestPageProps) {
  const [results, setResults] = useState<TestCaseResult[]>([]);
  const [ingestResults, setIngestResults] = useState<TestCaseResult[]>([]);
  const [running, setRunning] = useState(false);

  const runAll = async () => {
    setRunning(true);
    try {
      const [out, ingestResp] = await Promise.all([
        runStorageVerificationSuite(),
        fetch('/api/dev/ingest-fixtures')
          .then(async (r) => {
            if (!r.ok) return null;
            return (await r.json()) as { results?: Array<{ name: string; passed: boolean; detail: string }> };
          })
          .catch(() => null),
      ]);
      setResults(out);
      if (ingestResp && Array.isArray(ingestResp.results)) {
        setIngestResults(ingestResp.results);
      } else {
        setIngestResults([
          {
            name: 'Dev ingest fixture endpoint',
            passed: false,
            detail: 'Could not reach /api/dev/ingest-fixtures',
          },
        ]);
      }
    } finally {
      setRunning(false);
    }
  };

  const handleRealBrowserReloadTest = async () => {
    setRunning(true);
    try {
      const db = new WorkspaceDatabase(DEV_TEST_DB);
      await db.clearAllForTests();
      const { project } = await db.createProject({ name: 'Reload Identity Project', clientName: 'Sam' });
      await db.appendEvents(project.id, [
        { type: 'client_message', versionNumber: 1, actor: 'client', title: 'Reload test message', payload: { text: 'Need website by May', source: 'pasted' } },
        { type: 'note_added', actor: 'you', title: 'Reload test note', payload: { text: 'Survives browser reload' } },
      ]);
      const events = await db.getAllProjectEvents(project.id);
      await db.close();
      window.sessionStorage.setItem(
        DEV_RELOAD_EXPECT_KEY,
        JSON.stringify({ projectId: project.id, expectedEventsJson: JSON.stringify(events) }),
      );
      const url = new URL(window.location.href);
      url.searchParams.set('devTests', '1');
      url.searchParams.set('verifyReload', '1');
      window.location.replace(url.toString());
    } catch {
      setRunning(false);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('verifyReload') === '1') {
      const rawExpect = window.sessionStorage.getItem(DEV_RELOAD_EXPECT_KEY);
      window.sessionStorage.removeItem(DEV_RELOAD_EXPECT_KEY);
      params.delete('verifyReload');
      const cleanUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', cleanUrl);

      if (rawExpect) {
        (async () => {
          setRunning(true);
          try {
            const { projectId, expectedEventsJson } = JSON.parse(rawExpect) as {
              projectId: string;
              expectedEventsJson: string;
            };
            const db = new WorkspaceDatabase(DEV_TEST_DB);
            const actualEvents = await db.getAllProjectEvents(projectId);
            await db.close();
            const passed = JSON.stringify(actualEvents) === expectedEventsJson;
            const suiteResults = await runStorageVerificationSuite();
            setResults([
              {
                name: 'Real browser reload identity check',
                passed,
                detail: passed
                  ? `Full browser reload restored all ${actualEvents.length} events identically`
                  : 'Reloaded events differed from pre-reload snapshot',
              },
              ...suiteResults,
            ]);
          } finally {
            setRunning(false);
          }
        })();
        return;
      }
    }
    void runAll();
  }, []);

  const passedCount = results.filter((r) => r.passed).length;

  return (
    <section
      aria-labelledby="dev-tests-heading"
      className="neo-card p-6 sm:p-8 space-y-5 bg-[var(--bg-card)]"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[var(--ink)]/20">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-bold text-[var(--accent-text)] uppercase tracking-wider">
            <FlaskConical className="w-4 h-4" aria-hidden="true" />
            <span>Dev-only storage verification</span>
          </div>
          <h2 id="dev-tests-heading" className="font-serif text-3xl text-[var(--ink)] mt-1">
            Storage &amp; activity log test suite
          </h2>
          <p className="text-xs text-[var(--ink-muted)] mt-1">
            Runs against an isolated test IndexedDB database ({DEV_TEST_DB}) without touching your workspace projects.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void runAll()}
            disabled={running}
            className="neo-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold disabled:opacity-45"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{running ? 'Running...' : 'Re-run suite'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleRealBrowserReloadTest()}
            disabled={running}
            className="neo-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold disabled:opacity-45"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Test real page reload</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="neo-btn-secondary px-3.5 py-2 text-xs font-semibold"
          >
            Back to workspace
          </button>
        </div>
      </div>

      {results.length > 0 && (
        <div className="text-sm font-semibold tabular-nums">
          Result:{' '}
          <span
            className={
              passedCount === results.length
                ? 'text-[var(--status-clear)]'
                : 'text-[var(--accent-text)]'
            }
          >
            {passedCount} / {results.length} passed
          </span>
        </div>
      )}

      <ul className="space-y-2">
        {results.map((r, idx) => (
          <li
            key={idx}
            className={`rounded-[6px] border px-4 py-3 flex items-start justify-between gap-3 ${
              r.passed
                ? 'border-[var(--status-clear)] bg-[var(--status-clear-bg)]'
                : 'border-dashed border-[var(--accent)] bg-[var(--bg-paper)]'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {r.passed ? (
                <CheckCircle2 className="w-4 h-4 text-[var(--status-clear)] shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <XCircle className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div>
                <div className="text-sm font-semibold text-[var(--ink)]">{r.name}</div>
                <div className="text-xs text-[var(--ink-muted)] mt-0.5">{r.detail}</div>
              </div>
            </div>
            <span
              className={`text-xs font-bold uppercase shrink-0 ${
                r.passed ? 'text-[var(--status-clear)]' : 'text-[var(--accent-text)]'
              }`}
            >
              {r.passed ? 'PASS' : 'FAIL'}
            </span>
          </li>
        ))}
      </ul>
      {ingestResults.length > 0 && (
        <div className="pt-4 border-t border-[var(--ink)]/20 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-serif text-2xl text-[var(--ink)]">
              File &amp; voice-note ingest fixture suite
            </h3>
            <span className="text-sm font-semibold tabular-nums">
              {ingestResults.filter((r) => r.passed).length} / {ingestResults.length} passed
            </span>
          </div>
          <ul className="space-y-2">
            {ingestResults.map((r, idx) => (
              <li
                key={idx}
                className={`rounded-[6px] border px-4 py-3 flex items-start justify-between gap-3 ${
                  r.passed
                    ? 'border-[var(--status-clear)] bg-[var(--status-clear-bg)]'
                    : 'border-dashed border-[var(--accent)] bg-[var(--bg-paper)]'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {r.passed ? (
                    <CheckCircle2 className="w-4 h-4 text-[var(--status-clear)] shrink-0 mt-0.5" aria-hidden="true" />
                  ) : (
                    <XCircle className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                  <div>
                    <div className="text-sm font-semibold text-[var(--ink)]">{r.name}</div>
                    <div className="text-xs text-[var(--ink-muted)] mt-0.5">{r.detail}</div>
                  </div>
                </div>
                <span
                  className={`text-xs font-bold uppercase shrink-0 ${
                    r.passed ? 'text-[var(--status-clear)]' : 'text-[var(--accent-text)]'
                  }`}
                >
                  {r.passed ? 'PASS' : 'FAIL'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
