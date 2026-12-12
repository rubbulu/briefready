import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Eye,
  GitCompare,
  HelpCircle,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { ReviewStatus } from '../types/brief.ts';
import type {
  ProjectRecord,
  ProjectVersionRecord,
  ScopeChangeRecord,
} from '../types/workspace.ts';
import {
  computeVersionDiffRows,
  computeVersionStatsBetween,
} from '../utils/workspaceLogic.ts';

interface VersionsTabProps {
  project: ProjectRecord;
  versions: ProjectVersionRecord[];
  viewingVersionNumber: number | null;
  scopeChanges: ScopeChangeRecord[];
  onOpenVersionReadOnly: (versionNumber: number) => void;
  onMakeVersionActive: (versionId: string) => Promise<void>;
  onRecordVersionCompared: (fromVersion: number, toVersion: number) => Promise<void>;
  onGoToPaste: () => void;
}

function StatusLabel({ status }: { status: ReviewStatus }) {
  if (status === 'clear') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--status-clear)]">
        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Clear</span>
      </span>
    );
  }
  if (status === 'unclear') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--status-unclear-text)]">
        <HelpCircle className="w-3.5 h-3.5 text-[var(--status-unclear)]" aria-hidden="true" />
        <span>Unclear</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--status-missing-text)]">
      <AlertCircle className="w-3.5 h-3.5 text-[var(--status-missing)]" aria-hidden="true" />
      <span>Missing</span>
    </span>
  );
}

export function VersionsTab({
  project,
  versions,
  viewingVersionNumber,
  scopeChanges,
  onOpenVersionReadOnly,
  onMakeVersionActive,
  onRecordVersionCompared,
  onGoToPaste,
}: VersionsTabProps) {
  const ordered = useMemo(
    () => [...versions].sort((a, b) => a.number - b.number),
    [versions],
  );

  const [compareFrom, setCompareFrom] = useState<number>(1);
  const [compareTo, setCompareTo] = useState<number>(2);
  const [onlyChanged, setOnlyChanged] = useState<boolean>(true);

  useEffect(() => {
    if (ordered.length >= 2) {
      setCompareFrom(ordered[0].number);
      setCompareTo(ordered[ordered.length - 1].number);
    } else if (ordered.length === 1) {
      setCompareFrom(ordered[0].number);
      setCompareTo(ordered[0].number);
    }
  }, [project.id, ordered.length]);

  const activeVer =
    ordered.find((v) => v.id === project.activeVersionId) ??
    ordered[ordered.length - 1];

  const verA = ordered.find((v) => v.number === compareFrom) ?? ordered[0];
  const verB =
    ordered.find((v) => v.number === compareTo) ?? ordered[ordered.length - 1];

  const diffRows = useMemo(() => {
    if (!verA || !verB) return [];
    const allRows = computeVersionDiffRows(verA, verB);
    return onlyChanged ? allRows.filter((r) => r.changed) : allRows;
  }, [verA, verB, onlyChanged]);

  if (ordered.length === 0) {
    return (
      <div className="neo-card p-8 text-center space-y-3">
        <h2 className="font-serif text-3xl text-[var(--ink)]">No versions yet</h2>
        <p className="text-sm text-[var(--ink-muted)] max-w-md mx-auto">
          Scan your first client message to create Version 1 and start tracking clarifications and scope changes.
        </p>
        <button
          type="button"
          onClick={onGoToPaste}
          className="neo-btn-primary inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold"
        >
          <span>Go to Paste step</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Version Timeline v1, v2, v3... */}
      <section aria-labelledby="versions-timeline-heading" className="neo-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-[var(--ink)]/20">
          <div>
            <h2 id="versions-timeline-heading" className="font-serif text-2xl sm:text-3xl text-[var(--ink)]">
              Version history ({ordered.length})
            </h2>
            <p className="text-xs sm:text-sm text-[var(--ink-muted)]">
              Click any version to open it read-only, or switch which version is active.
            </p>
          </div>
        </div>

        <ol className="space-y-3">
          {ordered.map((ver, idx) => {
            const prevVer = idx > 0 ? ordered[idx - 1] : undefined;
            const stats = computeVersionStatsBetween(prevVer, ver);
            const isActive = activeVer?.id === ver.id;
            const isViewing = viewingVersionNumber === ver.number;
            const sourceLabel =
              ver.source === 'client-reply'
                ? 'Client reply'
                : ver.source === 'file'
                  ? ver.sourceLabel || 'Uploaded file'
                  : 'Initial message';

            return (
              <li
                key={ver.id}
                className={`rounded-[6px] border p-4 transition-colors ${
                  isViewing
                    ? 'border-[var(--accent)] bg-[var(--bg-paper)] shadow-[3px_3px_0_var(--ink)]'
                    : isActive
                      ? 'border-[var(--status-clear)] bg-[var(--bg-paper)]'
                      : 'border-[var(--ink)]/30 bg-[var(--bg-card)] hover:border-[var(--ink)]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => onOpenVersionReadOnly(ver.number)}
                    className="text-left flex-1 min-w-0 space-y-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-serif text-2xl leading-none text-[var(--ink)]">
                        v{ver.number}
                      </span>
                      <span className="rounded-[4px] border border-[var(--ink)]/25 bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink)]">
                        {sourceLabel}
                      </span>
                      {ver.analysisResult.mode && (
                        <span className="text-[11px] text-[var(--ink-muted)] font-mono">
                          {ver.analysisResult.mode === 'basic'
                            ? 'Basic scan'
                            : ver.analysisResult.answeredByModel || 'AI scan'}
                        </span>
                      )}
                      {isActive && (
                        <span className="rounded-[4px] border border-[var(--status-clear)] bg-[var(--status-clear-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--status-clear)]">
                          Working version
                        </span>
                      )}
                      {isViewing && !isActive && (
                        <span className="rounded-[4px] border border-[var(--accent)] bg-[var(--accent)]/10 px-2 py-0.5 text-[11px] font-bold text-[var(--accent-text)]">
                          Viewing (read-only)
                        </span>
                      )}
                    </div>

                    <div className="text-xs font-semibold text-[var(--ink)] tabular-nums">
                      {stats.summaryText}
                    </div>

                    <div className="text-[11px] text-[var(--ink-muted)]">
                      {new Date(ver.createdAt).toLocaleString()}
                    </div>
                  </button>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenVersionReadOnly(ver.number)}
                      className="neo-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    >
                      <Eye className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
                      <span>Open read-only</span>
                    </button>

                    {!isActive && (
                      <button
                        type="button"
                        onClick={() => void onMakeVersionActive(ver.id)}
                        className="neo-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                      >
                        <span>Make working version</span>
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      {/* Compare Any Two Versions */}
      {ordered.length >= 2 && verA && verB && (
        <section aria-labelledby="compare-versions-heading" className="neo-card p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--ink)]/20">
            <div>
              <h3 id="compare-versions-heading" className="font-serif text-2xl sm:text-3xl text-[var(--ink)] flex items-center gap-2">
                <GitCompare className="w-5 h-5 text-[var(--accent)]" aria-hidden="true" />
                <span>Compare versions</span>
              </h3>
              <p className="text-xs text-[var(--ink-muted)]">
                Red strike-through shows old text; green text shows the updated value.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs font-semibold text-[var(--ink-muted)] flex items-center gap-1.5">
                <span>From</span>
                <select
                  aria-label="Compare from version"
                  value={verA.number}
                  onChange={(e) => {
                    const nextFrom = Number(e.target.value);
                    setCompareFrom(nextFrom);
                    void onRecordVersionCompared(nextFrom, verB.number);
                  }}
                  className="rounded-[4px] border border-[var(--ink)] bg-[var(--bg-paper)] px-2.5 py-1 text-xs font-semibold text-[var(--ink)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                >
                  {ordered.map((v) => (
                    <option key={v.id} value={v.number}>
                      v{v.number}
                    </option>
                  ))}
                </select>
              </label>

              <ArrowRight className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />

              <label className="text-xs font-semibold text-[var(--ink-muted)] flex items-center gap-1.5">
                <span>To</span>
                <select
                  aria-label="Compare to version"
                  value={verB.number}
                  onChange={(e) => {
                    const nextTo = Number(e.target.value);
                    setCompareTo(nextTo);
                    void onRecordVersionCompared(verA.number, nextTo);
                  }}
                  className="rounded-[4px] border border-[var(--ink)] bg-[var(--bg-paper)] px-2.5 py-1 text-xs font-semibold text-[var(--ink)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                >
                  {ordered.map((v) => (
                    <option key={v.id} value={v.number}>
                      v{v.number}
                    </option>
                  ))}
                </select>
              </label>

              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink)] ml-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyChanged}
                  onChange={(e) => setOnlyChanged(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <span>Only changed fields</span>
              </label>
            </div>
          </div>

          {diffRows.length === 0 ? (
            <p className="text-sm text-[var(--ink-muted)] py-3">
              No field differences between v{verA.number} and v{verB.number}.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {diffRows.map((row) => (
                <div
                  key={row.fieldKey}
                  className="rounded-[6px] border border-[var(--ink)]/30 bg-[var(--bg-paper)] px-4 py-3.5 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[var(--ink)]">
                      {row.fieldLabel}
                    </span>
                    <div className="inline-flex items-center gap-1.5">
                      <StatusLabel status={row.oldStatus} />
                      <ArrowRight className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                      <StatusLabel status={row.newStatus} />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-baseline gap-2 text-sm leading-relaxed">
                    <span
                      className={`font-mono text-xs ${
                        row.changed
                          ? 'text-[var(--ink-muted)] line-through decoration-[#D93A22] decoration-2'
                          : 'text-[var(--ink)]'
                      }`}
                    >
                      {row.oldValue}
                    </span>
                    <ArrowRight
                      className="w-3.5 h-3.5 text-[var(--accent)] shrink-0 self-center"
                      aria-hidden="true"
                    />
                    <span
                      className={`font-mono text-xs font-semibold ${
                        row.changed
                          ? 'text-[var(--status-clear)]'
                          : 'text-[var(--ink)]'
                      }`}
                    >
                      {row.newValue}
                    </span>
                  </div>

                  {(row.oldQuote || row.newQuote) && (
                    <div className="space-y-1 pt-1 text-[11px] font-mono text-[var(--ink-muted)]">
                      {row.oldQuote && (
                        <div>
                          v{verA.number} quote: “{row.oldQuote}”
                        </div>
                      )}
                      {row.newQuote && (
                        <div>
                          v{verB.number} quote: “{row.newQuote}”
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Scope Changes Section */}
      <section aria-labelledby="scope-changes-heading" className="neo-card p-5 sm:p-6 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--ink)]/20">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-[var(--accent)]" aria-hidden="true" />
            <h3 id="scope-changes-heading" className="font-serif text-2xl sm:text-3xl text-[var(--ink)]">
              Scope changes
            </h3>
          </div>
          <span className="text-xs font-semibold text-[var(--accent-text)] tabular-nums">
            {scopeChanges.length} detected
          </span>
        </div>

        {scopeChanges.length === 0 ? (
          <p className="text-sm text-[var(--ink-muted)]">
            No previously confirmed Clear values were changed in later versions.
          </p>
        ) : (
          <ul className="space-y-3">
            {scopeChanges.map((sc) => (
              <li
                key={sc.id}
                className="rounded-[6px] border border-dashed border-[var(--accent)] bg-[var(--bg-paper)] p-4 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[var(--ink)]">
                    {sc.fieldLabel}
                  </span>
                  <span className="rounded-[4px] border border-[var(--accent)] bg-[var(--bg-card)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent-text)]">
                    Changed in v{sc.toVersion}
                  </span>
                </div>

                <div className="flex flex-wrap items-baseline gap-2 text-xs font-mono">
                  <span className="text-[var(--ink-muted)] line-through decoration-[#D93A22] decoration-2">
                    {sc.oldValue}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-[var(--accent)] self-center" aria-hidden="true" />
                  <span className="font-semibold text-[var(--status-clear)]">
                    {sc.newValue}
                  </span>
                </div>

                <div className="space-y-1 text-[11px] font-mono text-[var(--ink-muted)]">
                  {sc.oldQuote && <div>v{sc.fromVersion} quote: “{sc.oldQuote}”</div>}
                  {sc.newQuote && <div>v{sc.toVersion} quote: “{sc.newQuote}”</div>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
