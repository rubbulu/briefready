import {
  AlertCircle,
  CheckCircle2,
  Database,
  Download,
  FolderPlus,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  WorkspaceBackupPayload,
  WorkspaceStorageEstimate,
} from '../types/workspace.ts';
import { validateWorkspaceBackup } from '../storage/workspaceDb.ts';
import { formatBytes } from '../utils/workspaceLogic.ts';

interface NewProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreate: (name: string, clientName: string) => Promise<void>;
}

export function NewProjectModal({ isOpen, onClose, onCreate }: NewProjectModalProps) {
  const [name, setName] = useState('');
  const [clientName, setClientName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const nameRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setName('');
    setClientName('');
    const t = window.setTimeout(() => nameRef.current?.focus(), 60);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      await onCreate(name.trim() || 'Untitled project', clientName.trim());
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-project-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div
        className="fixed inset-0 bg-[#1A1A1A]/50"
        onClick={onClose}
        aria-hidden="true"
      />
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="relative z-10 w-full max-w-md neo-card p-6 space-y-4 bg-[var(--bg-card)]"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="new-project-modal-title"
              className="font-serif text-3xl text-[var(--ink)] leading-tight"
            >
              New client project
            </h2>
            <p className="text-xs text-[var(--ink-muted)] mt-1">
              Both fields are optional — leave blank for &ldquo;Untitled project&rdquo;.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded border border-[var(--ink)] bg-[var(--bg-paper)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label
              htmlFor="new-project-name"
              className="block text-xs font-semibold text-[var(--ink)] mb-1"
            >
              Project name (optional)
            </label>
            <input
              ref={nameRef}
              id="new-project-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Bakery website redesign"
              className="w-full rounded-[6px] border border-[var(--ink)] bg-[var(--bg-paper)] px-3 py-2 text-sm text-[var(--ink)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
            />
          </div>

          <div>
            <label
              htmlFor="new-project-client"
              className="block text-xs font-semibold text-[var(--ink)] mb-1"
            >
              Client name (optional)
            </label>
            <input
              id="new-project-client"
              type="text"
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              placeholder="e.g. Meera"
              className="w-full rounded-[6px] border border-[var(--ink)] bg-[var(--bg-paper)] px-3 py-2 text-sm text-[var(--ink)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="neo-btn-secondary px-4 py-2 text-xs font-semibold"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="neo-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold disabled:opacity-45"
          >
            <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Create &amp; paste message</span>
          </button>
        </div>
      </form>
    </div>
  );
}

interface WorkspaceBackupModalProps {
  isOpen: boolean;
  onClose: () => void;
  storageEstimate: WorkspaceStorageEstimate | null;
  onExportWorkspace: () => Promise<void>;
  onImportWorkspace: (backup: WorkspaceBackupPayload) => Promise<{
    projectsImported: number;
    versionsImported: number;
    eventsImported: number;
  }>;
}

export function WorkspaceBackupModal({
  isOpen,
  onClose,
  storageEstimate,
  onExportWorkspace,
  onImportWorkspace,
}: WorkspaceBackupModalProps) {
  const [pendingBackup, setPendingBackup] = useState<WorkspaceBackupPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setPendingBackup(null);
    setError(null);
    setStatusMessage(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    setStatusMessage(null);
    setPendingBackup(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const validated = validateWorkspaceBackup(text);
      setPendingBackup(validated);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not read that backup file. Please choose a valid Onpoint backup JSON.',
      );
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleConfirmImport = async () => {
    if (!pendingBackup || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await onImportWorkspace(pendingBackup);
      setPendingBackup(null);
      setStatusMessage(
        `Restored ${res.projectsImported} project${res.projectsImported === 1 ? '' : 's'}, ${res.versionsImported} version${res.versionsImported === 1 ? '' : 's'}, and ${res.eventsImported} event${res.eventsImported === 1 ? '' : 's'}.`,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not import backup right now.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="backup-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div
        className="fixed inset-0 bg-[#1A1A1A]/50"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-lg neo-card p-6 space-y-4 bg-[var(--bg-card)]">
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-[var(--ink)]/20">
          <div className="flex items-center gap-2">
            <Database className="w-5 h-5 text-[var(--accent)]" aria-hidden="true" />
            <h2 id="backup-modal-title" className="font-serif text-3xl text-[var(--ink)]">
              Workspace &amp; backup
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close backup dialog"
            className="p-1.5 rounded border border-[var(--ink)] bg-[var(--bg-paper)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <p className="text-xs sm:text-sm text-[var(--ink-muted)] leading-relaxed">
          Projects and conversations are saved only in this browser on this device. Export a backup to move them.
        </p>

        {storageEstimate && (
          <div className="rounded-[6px] border border-[var(--ink)]/30 bg-[var(--bg-paper)] p-3.5 text-xs space-y-1 tabular-nums">
            <div className="flex justify-between">
              <span className="text-[var(--ink-muted)]">Saved workspace size</span>
              <span className="font-semibold text-[var(--ink)]">
                ~{formatBytes(storageEstimate.usedBytes)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--ink-muted)]">Projects / Versions / Events</span>
              <span className="font-semibold text-[var(--ink)]">
                {storageEstimate.projectCount} / {storageEstimate.versionCount} /{' '}
                {storageEstimate.eventCount}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--ink-muted)]">Storage engine</span>
              <span className="font-mono uppercase text-[var(--ink)]">
                {storageEstimate.backend}
              </span>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void onExportWorkspace()}
            className="neo-btn-primary inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>Export workspace (.json)</span>
          </button>

          <label className="neo-btn-secondary inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold cursor-pointer">
            <Upload className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
            <span>Import workspace</span>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleFileChange(e)}
              className="sr-only"
            />
          </label>
        </div>

        {pendingBackup && (
          <div
            role="alertdialog"
            aria-label="Confirm workspace import"
            className="rounded-[6px] border border-dashed border-[var(--accent)] bg-[var(--bg-paper)] p-4 space-y-2.5"
          >
            <p className="text-xs font-semibold text-[var(--ink)]">
              Ready to restore {pendingBackup.projects.length} project
              {pendingBackup.projects.length === 1 ? '' : 's'},{' '}
              {pendingBackup.versions.length} version
              {pendingBackup.versions.length === 1 ? '' : 's'}, and{' '}
              {pendingBackup.events.length} activity event
              {pendingBackup.events.length === 1 ? '' : 's'}.
            </p>
            <p className="text-[11px] text-[var(--ink-muted)]">
              Matching project IDs will be updated and new items merged, preserving activity log sequence order.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleConfirmImport()}
                disabled={busy}
                className="neo-btn-primary px-3.5 py-1.5 text-xs font-semibold"
              >
                {busy ? 'Importing...' : 'Confirm overwrite & merge'}
              </button>
              <button
                type="button"
                onClick={() => setPendingBackup(null)}
                className="neo-btn-secondary px-3.5 py-1.5 text-xs font-semibold"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-[6px] border border-dashed border-[var(--accent)] bg-[var(--bg-paper)] p-3 flex items-start gap-2 text-xs text-[var(--accent-text)] font-semibold"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {statusMessage && (
          <div
            role="status"
            className="rounded-[6px] border border-[var(--status-clear)] bg-[var(--status-clear-bg)] p-3 flex items-start gap-2 text-xs text-[var(--status-clear)] font-semibold"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{statusMessage}</span>
          </div>
        )}
      </div>
    </div>
  );
}
