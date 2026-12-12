import {
  Archive,
  ArchiveRestore,
  Check,
  Database,
  Edit3,
  FlaskConical,
  FolderPlus,
  HardDrive,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { ProjectListSummary, WorkspaceStorageEstimate } from '../types/workspace.ts';
import { formatBytes, formatTimeAgo } from '../utils/workspaceLogic.ts';

interface ProjectSidebarProps {
  summaries: ProjectListSummary[];
  activeProjectId: string | null;
  onSelectProject: (projectId: string) => void;
  onNewProject: () => void;
  onRenameProject: (projectId: string, name: string, clientName: string) => Promise<void>;
  onArchiveProject: (projectId: string, archived: boolean) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onOpenBackupModal: () => void;
  storageEstimate: WorkspaceStorageEstimate | null;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onOpenDevTests?: () => void;
}

export function ProjectSidebar({
  summaries,
  activeProjectId,
  onSelectProject,
  onNewProject,
  onRenameProject,
  onArchiveProject,
  onDeleteProject,
  onOpenBackupModal,
  storageEstimate,
  mobileOpen,
  onCloseMobile,
  onOpenDevTests,
}: ProjectSidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editClient, setEditClient] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseMobile();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileOpen, onCloseMobile]);

  const activeCount = useMemo(
    () => summaries.filter((s) => !s.project.archived).length,
    [summaries],
  );
  const archivedCount = useMemo(
    () => summaries.filter((s) => s.project.archived).length,
    [summaries],
  );

  const filteredSummaries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return summaries.filter((s) => {
      if (Boolean(s.project.archived) !== showArchived) return false;
      if (!q) return true;
      return s.searchableText.includes(q);
    });
  }, [summaries, showArchived, searchQuery]);

  const startRename = (s: ProjectListSummary) => {
    setConfirmDeleteId(null);
    setEditingId(s.project.id);
    setEditName(s.project.name);
    setEditClient(s.project.clientName);
  };

  const commitRename = async (projectId: string) => {
    await onRenameProject(projectId, editName, editClient);
    setEditingId(null);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[var(--bg-card)] text-[var(--ink)]">
      {/* Sidebar Header */}
      <div className="p-4 border-b border-[var(--ink)] space-y-3 bg-[var(--bg-paper)]">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-serif text-2xl leading-none text-[var(--ink)]">
            Projects
          </h2>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                onNewProject();
                onCloseMobile();
              }}
              className="neo-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>New project</span>
            </button>
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close projects sidebar"
              className="lg:hidden p-1.5 rounded border border-[var(--ink)] bg-[var(--bg-card)] text-[var(--ink)] hover:bg-[var(--bg-subtle)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Search across project names AND event text */}
        <div className="relative">
          <Search
            className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search projects or messages..."
            aria-label="Search projects and conversation history"
            className="w-full rounded-[6px] border border-[var(--ink)] bg-[var(--bg-card)] pl-8 pr-3 py-1.5 text-xs text-[var(--ink)] placeholder:text-[var(--ink-disabled)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
          />
        </div>

        {/* Active / Archived Tabs */}
        <div className="grid grid-cols-2 gap-1 p-0.5 rounded-[6px] border border-[var(--ink)] bg-[var(--bg-card)] text-xs font-semibold">
          <button
            type="button"
            onClick={() => setShowArchived(false)}
            className={`py-1 rounded-[4px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
              !showArchived
                ? 'bg-[var(--ink)] text-[var(--bg-card)]'
                : 'text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            Active ({activeCount})
          </button>
          <button
            type="button"
            onClick={() => setShowArchived(true)}
            className={`py-1 rounded-[4px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
              showArchived
                ? 'bg-[var(--ink)] text-[var(--bg-card)]'
                : 'text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            Archived ({archivedCount})
          </button>
        </div>
      </div>

      {/* Project List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {summaries.length === 0 ? (
          <div className="rounded-[6px] border border-dashed border-[var(--ink)]/40 bg-[var(--bg-paper)] p-4 text-center space-y-2">
            <p className="text-xs font-semibold text-[var(--ink)]">
              No saved client projects yet
            </p>
            <p className="text-[11px] text-[var(--ink-muted)] leading-relaxed">
              Create a project or paste a message to keep every version and reply in one thread.
            </p>
            <button
              type="button"
              onClick={() => {
                onNewProject();
                onCloseMobile();
              }}
              className="neo-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              <FolderPlus className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
              <span>Create first project</span>
            </button>
          </div>
        ) : filteredSummaries.length === 0 ? (
          <div className="rounded-[6px] border border-dashed border-[var(--ink)]/35 bg-[var(--bg-paper)] p-4 text-center space-y-1.5">
            <p className="text-xs font-semibold text-[var(--ink)]">
              {searchQuery.trim()
                ? 'No matching projects or messages'
                : showArchived
                  ? 'No archived projects'
                  : 'No active projects'}
            </p>
            {searchQuery.trim() && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-xs font-semibold text-[var(--accent-text)] underline"
              >
                Clear search
              </button>
            )}
          </div>
        ) : (
          filteredSummaries.map((s) => {
            const isSelected = s.project.id === activeProjectId;
            const isEditing = editingId === s.project.id;
            const isConfirmDelete = confirmDeleteId === s.project.id;

            return (
              <div
                key={s.project.id}
                className={`rounded-[6px] border transition-colors ${
                  isSelected
                    ? 'border-[var(--ink)] bg-[var(--bg-paper)] shadow-[3px_3px_0_var(--ink)]'
                    : 'border-[var(--ink)]/30 bg-[var(--bg-card)] hover:border-[var(--ink)]'
                }`}
              >
                {isEditing ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void commitRename(s.project.id);
                    }}
                    className="p-3 space-y-2"
                  >
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      placeholder="Project name"
                      aria-label="Project name"
                      autoFocus
                      className="w-full rounded-[4px] border border-[var(--ink)] bg-[var(--bg-card)] px-2.5 py-1 text-xs font-semibold text-[var(--ink)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                    />
                    <input
                      type="text"
                      value={editClient}
                      onChange={(e) => setEditClient(e.target.value)}
                      placeholder="Client name (optional)"
                      aria-label="Client name"
                      className="w-full rounded-[4px] border border-[var(--ink)]/40 bg-[var(--bg-card)] px-2.5 py-1 text-xs text-[var(--ink)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                    />
                    <div className="flex items-center gap-1.5">
                      <button
                        type="submit"
                        className="neo-btn-primary inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold"
                      >
                        <Check className="w-3 h-3" aria-hidden="true" />
                        <span>Save</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="neo-btn-secondary px-2.5 py-1 text-[11px] font-semibold"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="p-3 space-y-2">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectProject(s.project.id);
                        onCloseMobile();
                      }}
                      className="w-full text-left space-y-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-[var(--ink)] truncate">
                            {s.project.name}
                          </div>
                          {s.project.clientName && (
                            <div className="text-[11px] text-[var(--ink-muted)] truncate">
                              {s.project.clientName}
                            </div>
                          )}
                        </div>
                        <span className="text-[11px] text-[var(--ink-muted)] whitespace-nowrap shrink-0 tabular-nums">
                          {formatTimeAgo(s.lastEventTimestamp)}
                        </span>
                      </div>

                      <p className="text-xs text-[var(--ink-muted)] line-clamp-2 leading-snug">
                        {s.lastEventPreview}
                      </p>

                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span className="inline-flex items-center rounded-[4px] border border-[var(--ink)]/25 bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ink)] tabular-nums">
                          {s.versionCount === 0
                            ? 'Draft'
                            : `${s.versionCount} ver · v${s.activeVersionNumber || s.versionCount}`}
                        </span>
                        <span className="inline-flex items-center rounded-[4px] border border-[var(--status-clear)]/40 bg-[var(--status-clear-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-clear)] tabular-nums">
                          {s.confirmedCount} of 8 confirmed
                        </span>
                      </div>
                    </button>

                    {isConfirmDelete ? (
                      <div
                        role="alertdialog"
                        aria-label={`Confirm deleting ${s.project.name}`}
                        className="rounded-[4px] border border-dashed border-[var(--accent)] bg-[var(--bg-card)] p-2 space-y-1.5"
                      >
                        <p className="text-[11px] font-semibold text-[var(--accent-text)]">
                          Delete project, all versions, and its activity log?
                        </p>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              void onDeleteProject(s.project.id);
                            }}
                            className="rounded-[4px] border border-[var(--ink)] bg-[var(--accent)] px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90"
                          >
                            Confirm delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="neo-btn-secondary px-2.5 py-1 text-[11px] font-semibold"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-end gap-1 pt-1 border-t border-[var(--ink)]/10">
                        <button
                          type="button"
                          onClick={() => startRename(s)}
                          aria-label={`Rename ${s.project.name}`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                        >
                          <Edit3 className="w-3 h-3" aria-hidden="true" />
                          <span>Rename</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void onArchiveProject(s.project.id, !s.project.archived)}
                          aria-label={
                            s.project.archived
                              ? `Unarchive ${s.project.name}`
                              : `Archive ${s.project.name}`
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                        >
                          {s.project.archived ? (
                            <>
                              <ArchiveRestore className="w-3 h-3" aria-hidden="true" />
                              <span>Restore</span>
                            </>
                          ) : (
                            <>
                              <Archive className="w-3 h-3" aria-hidden="true" />
                              <span>Archive</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(s.project.id)}
                          aria-label={`Delete ${s.project.name}`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-[var(--accent-text)] hover:bg-[var(--accent)]/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                        >
                          <Trash2 className="w-3 h-3" aria-hidden="true" />
                          <span>Delete</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Local Storage Notice & Backup Settings Footer */}
      <div className="p-3.5 border-t border-[var(--ink)] bg-[var(--bg-paper)] space-y-2.5 text-[11px] text-[var(--ink-muted)]">
        <p className="leading-snug">
          Projects and conversations are saved only in this browser on this device. Export a backup to move them.
        </p>

        {storageEstimate && (
          <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[var(--ink)] tabular-nums">
            <span className="inline-flex items-center gap-1">
              <HardDrive className="w-3 h-3 text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Storage used: ~{formatBytes(storageEstimate.usedBytes)}</span>
            </span>
            <span className="uppercase text-[10px] text-[var(--ink-muted)]">
              {storageEstimate.backend}
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              onOpenBackupModal();
              onCloseMobile();
            }}
            className="neo-btn-secondary flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            <Database className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
            <span>Backup &amp; restore</span>
          </button>

          {import.meta.env?.DEV && onOpenDevTests && (
            <button
              type="button"
              onClick={() => {
                onOpenDevTests();
                onCloseMobile();
              }}
              className="neo-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              title="Run dev-only storage verification suite"
            >
              <FlaskConical className="w-3.5 h-3.5 text-[var(--status-clear)]" aria-hidden="true" />
              <span>Tests</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Sticky Sidebar */}
      <aside
        aria-label="Client projects sidebar"
        className="hidden lg:block w-[310px] shrink-0 neo-card overflow-hidden sticky top-20 max-h-[calc(100vh-6rem)] flex flex-col"
      >
        <div className="h-[calc(100vh-6rem)] flex flex-col">{sidebarContent}</div>
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Projects drawer"
          className="fixed inset-0 z-50 lg:hidden flex"
        >
          <div
            className="fixed inset-0 bg-[#1A1A1A]/50"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 w-[88vw] max-w-[340px] h-full border-r-2 border-[var(--ink)] bg-[var(--bg-card)] shadow-[6px_0_0_#1A1A1A]">
            {sidebarContent}
          </div>
        </div>
      )}
    </>
  );
}
