import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { subscribeVaultDataChanges } from '../../application/settings-service';
import {
  getAllTrackedApplications,
  importTrackedApplicationsFromCsv,
  removeTrackedApplication,
  updateTrackedApplicationStatus,
  upsertTrackedApplication,
} from '../../application/tracker-service';
import {
  APPLICATION_STATUS_LABELS,
  computeTrackerStats,
  filterTrackedApplications,
  getApplicationDeadlineDays,
  isApplicationDueSoon,
  isSafeHttpUrl,
  MAX_CSV_IMPORT_BYTES,
  serializeTrackedApplicationsToCsv,
  sortTrackedApplications,
  type ApplicationStatus,
  type TrackedApplication,
  type TrackerSortMode,
} from '../../domain/tracker/schemas';

const INPUT_CLASS = 'jf-input text-sm';

const ALL_STATUSES: readonly ApplicationStatus[] = [
  'saved',
  'applied',
  'interviewing',
  'offer',
  'rejected',
  'withdrawn',
];

function statusBadgeClass(status: ApplicationStatus): string {
  switch (status) {
    case 'offer':
      return 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200';
    case 'interviewing':
      return 'bg-indigo-100 text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200';
    case 'applied':
      return 'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200';
    case 'rejected':
    case 'withdrawn':
      return 'bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200';
    default:
      return 'bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200';
  }
}

export function ApplicationTrackerManager() {
  const mountedRef = useRef(true);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const [applications, setApplications] = useState<TrackedApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [statusFilter, setStatusFilter] = useState<ApplicationStatus | 'all'>('all');
  const [dueSoonOnly, setDueSoonOnly] = useState(false);
  const [sortMode, setSortMode] = useState<TrackerSortMode>('updated_desc');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingNotesId, setEditingNotesId] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState('');
  const [applyByDraft, setApplyByDraft] = useState('');
  const [pendingStatusIds, setPendingStatusIds] = useState<ReadonlySet<string>>(new Set());
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  // Manual add form state
  const [newTitle, setNewTitle] = useState('');
  const [newCompany, setNewCompany] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newApplyBy, setNewApplyBy] = useState('');
  const [newStatus, setNewStatus] = useState<ApplicationStatus>('saved');
  const [newNotes, setNewNotes] = useState('');

  const loadGenRef = useRef(0);

  const loadAll = useCallback(async () => {
    const gen = ++loadGenRef.current;
    const res = await getAllTrackedApplications();
    if (!mountedRef.current || loadGenRef.current !== gen) return;
    setLoading(false);
    if (res.ok) {
      setApplications(res.data);
    } else {
      setFeedback({ kind: 'error', text: res.error });
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadAll();
    const unsub = subscribeVaultDataChanges((ev) => {
      if (ev.scope === 'tracked_applications' || ev.scope === 'all') {
        void loadAll();
      }
    });
    return () => {
      mountedRef.current = false;
      unsub();
    };
  }, [loadAll]);

  const stats = useMemo(() => computeTrackerStats(applications), [applications]);
  const dueSoonCount = useMemo(
    () => applications.filter((app) => isApplicationDueSoon(app, 7)).length,
    [applications],
  );
  const filtered = useMemo(() => {
    const matching = filterTrackedApplications(applications, {
      status: statusFilter,
      query: searchQuery,
      dueSoonOnly,
    });
    return sortTrackedApplications(matching, sortMode);
  }, [applications, statusFilter, searchQuery, dueSoonOnly, sortMode]);

  const handleManualAdd = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!newTitle.trim()) {
      setFeedback({ kind: 'error', text: 'Job title is required.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await upsertTrackedApplication({
        title: newTitle,
        company: newCompany,
        location: newLocation,
        sourceUrl: newUrl || undefined,
        applyByDate: newApplyBy || undefined,
        status: newStatus,
        notes: newNotes,
      });
      if (!mountedRef.current) return;
      if (res.ok) {
        setNewTitle('');
        setNewCompany('');
        setNewLocation('');
        setNewUrl('');
        setNewApplyBy('');
        setNewStatus('saved');
        setNewNotes('');
        setShowAddForm(false);
        setFeedback({ kind: 'ok', text: `Saved "${res.data.title}" to your local tracker.` });
        await loadAll();
      } else {
        setFeedback({ kind: 'error', text: res.error });
      }
    } catch (err) {
      if (mountedRef.current) {
        setFeedback({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Failed to save application.',
        });
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleStatusChange = async (
    app: TrackedApplication,
    nextStatus: ApplicationStatus,
  ): Promise<void> => {
    setFeedback(null);
    setPendingStatusIds((prev) => new Set(prev).add(app.id));
    try {
      const res = await updateTrackedApplicationStatus(app, nextStatus);
      if (!mountedRef.current) return;
      if (res.ok) {
        setApplications((prev) => prev.map((item) => (item.id === app.id ? res.data : item)));
      } else {
        setFeedback({ kind: 'error', text: res.error });
      }
    } catch (err) {
      if (mountedRef.current) {
        setFeedback({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Failed to update status.',
        });
      }
    } finally {
      if (mountedRef.current) {
        setPendingStatusIds((prev) => {
          const next = new Set(prev);
          next.delete(app.id);
          return next;
        });
      }
    }
  };

  const handleSaveNotes = async (app: TrackedApplication): Promise<void> => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await upsertTrackedApplication({
        id: app.id,
        title: app.title,
        company: app.company,
        location: app.location,
        workArrangement: app.workArrangement,
        sourceUrl: app.sourceUrl,
        applyByDate: applyByDraft,
        status: app.status,
        notes: notesDraft,
        existing: app,
      });
      if (!mountedRef.current) return;
      if (res.ok) {
        setApplications((prev) => prev.map((item) => (item.id === app.id ? res.data : item)));
        setEditingNotesId(null);
        setFeedback({ kind: 'ok', text: 'Notes and deadline saved locally.' });
      } else {
        setFeedback({ kind: 'error', text: res.error });
      }
    } catch (err) {
      if (mountedRef.current) {
        setFeedback({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Failed to save changes.',
        });
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleImportCsvFile = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_CSV_IMPORT_BYTES) {
      setFeedback({ kind: 'error', text: 'CSV file exceeds the 2 MB local import limit.' });
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      const text = await file.text();
      const res = await importTrackedApplicationsFromCsv(text);
      if (!mountedRef.current) return;
      if (res.ok) {
        const { importedCount, duplicateCount, skippedCount, truncatedCount, errors } = res.data;
        const parts = [`Imported ${importedCount} application(s)`];
        if (duplicateCount > 0) parts.push(`${duplicateCount} duplicate(s) skipped`);
        if (skippedCount > 0) parts.push(`${skippedCount} invalid row(s) skipped`);
        if (truncatedCount > 0) parts.push(`${truncatedCount} row(s) over 500-row cap omitted`);
        const suffix = errors.length > 0 ? ` (${errors[0]})` : '';
        setFeedback({ kind: 'ok', text: `${parts.join(' · ')}.${suffix}` });
        await loadAll();
      } else {
        setFeedback({ kind: 'error', text: res.error });
      }
    } catch (err) {
      if (mountedRef.current) {
        setFeedback({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Failed to read CSV file.',
        });
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleDelete = async (app: TrackedApplication): Promise<void> => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await removeTrackedApplication(app.id);
      if (!mountedRef.current) return;
      if (res.ok) {
        setConfirmDeleteId(null);
        setApplications((prev) => prev.filter((item) => item.id !== app.id));
        setFeedback({ kind: 'ok', text: `Removed "${app.title}" from tracker.` });
      } else {
        setFeedback({ kind: 'error', text: res.error });
      }
    } catch (err) {
      if (mountedRef.current) {
        setFeedback({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Failed to delete tracked application.',
        });
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleExportCsv = (): void => {
    const targetList = filtered.length > 0 ? filtered : applications;
    if (targetList.length === 0) return;
    const csv = serializeTrackedApplicationsToCsv(targetList);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const now = new Date();
    const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `jobfit-applications-${localDate}.csv`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setFeedback({
      kind: 'ok',
      text: `Exported ${targetList.length} application(s) to CSV (formula-safe).`,
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">
            Application Tracker &amp; Job History
          </h2>
          <p className="jf-muted mt-0.5 text-sm">
            Track analyzed postings, fit scores, resumes used, statuses, and interview notes —
            stored 100% locally in your encrypted vault.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,text/csv"
            aria-label="Import applications from CSV"
            onChange={(e) => void handleImportCsvFile(e)}
            className="hidden"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => csvInputRef.current?.click()}
            className="jf-btn-secondary px-3 py-2 text-xs"
          >
            Import CSV
          </button>
          {applications.length > 0 && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="jf-btn-secondary px-3 py-2 text-xs"
            >
              Export CSV
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="jf-btn-primary px-3.5 py-2 text-xs"
          >
            {showAddForm ? 'Cancel' : '+ Add Application'}
          </button>
        </div>
      </div>

      {/* Summary Stats */}
      <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
        <div className="jf-group-padded">
          <div className="jf-muted text-xs font-medium">Total</div>
          <div className="mt-0.5 text-xl font-bold tabular-nums">{stats.total}</div>
        </div>
        <div className="jf-group-padded">
          <div className="jf-muted text-xs font-medium">Applied</div>
          <div className="mt-0.5 text-xl font-bold tabular-nums">{stats.byStatus.applied}</div>
        </div>
        <div className="jf-group-padded">
          <div className="jf-muted text-xs font-medium">Interviewing</div>
          <div className="mt-0.5 text-xl font-bold tabular-nums">{stats.byStatus.interviewing}</div>
        </div>
        <div className="jf-group-padded">
          <div className="jf-muted text-xs font-medium">Offers</div>
          <div className="mt-0.5 text-xl font-bold tabular-nums">{stats.byStatus.offer}</div>
        </div>
        <div className="jf-group-padded">
          <div className="jf-muted text-xs font-medium">Avg Resume Fit</div>
          <div className="mt-0.5 text-xl font-bold tabular-nums">
            {stats.averageResumeFit !== null ? `${stats.averageResumeFit}` : '—'}
          </div>
        </div>
      </section>

      {feedback && (
        <div
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-xl px-3.5 py-2.5 text-xs ${
            feedback.kind === 'ok'
              ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
              : 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Manual Add Form */}
      {showAddForm && (
        <form
          onSubmit={(e) => void handleManualAdd(e)}
          className="jf-group-padded flex flex-col gap-3"
        >
          <h3 className="text-sm font-semibold">Add Job Application</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="tracker-new-title" className="mb-1 block text-xs font-medium">
                Job Title *
              </label>
              <input
                id="tracker-new-title"
                required
                placeholder="e.g. Senior Product Manager"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label htmlFor="tracker-new-company" className="mb-1 block text-xs font-medium">
                Company
              </label>
              <input
                id="tracker-new-company"
                placeholder="e.g. Acme Orbital"
                value={newCompany}
                onChange={(e) => setNewCompany(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label htmlFor="tracker-new-location" className="mb-1 block text-xs font-medium">
                Location (optional)
              </label>
              <input
                id="tracker-new-location"
                placeholder="e.g. Remote (US) or Seattle, WA"
                value={newLocation}
                onChange={(e) => setNewLocation(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label htmlFor="tracker-new-url" className="mb-1 block text-xs font-medium">
                Posting URL (optional)
              </label>
              <input
                id="tracker-new-url"
                type="url"
                placeholder="https://..."
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="tracker-new-status" className="mb-1 block text-xs font-medium">
                Status
              </label>
              <select
                id="tracker-new-status"
                value={newStatus}
                onChange={(e) => setNewStatus(e.target.value as ApplicationStatus)}
                className={INPUT_CLASS}
              >
                {ALL_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {APPLICATION_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="tracker-new-apply-by" className="mb-1 block text-xs font-medium">
                Apply By (optional)
              </label>
              <input
                id="tracker-new-apply-by"
                type="date"
                value={newApplyBy}
                onChange={(e) => setNewApplyBy(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label htmlFor="tracker-new-notes" className="mb-1 block text-xs font-medium">
                Notes (optional)
              </label>
              <input
                id="tracker-new-notes"
                placeholder="Referral contact, interview dates..."
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className="jf-btn-primary px-3.5 py-2 text-xs">
              Save Application
            </button>
          </div>
        </form>
      )}

      {/* Search, Sort & Status Filters */}
      <div className="flex flex-col gap-2.5">
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Filter by status"
        >
          <button
            type="button"
            aria-pressed={statusFilter === 'all' && !dueSoonOnly}
            onClick={() => {
              setStatusFilter('all');
              setDueSoonOnly(false);
            }}
            className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
              statusFilter === 'all' && !dueSoonOnly
                ? 'bg-[var(--jf-accent)] text-[var(--jf-accent-fg)]'
                : 'bg-[var(--jf-surface-subtle)] text-[var(--jf-fg)] hover:bg-[var(--jf-surface-hover)]'
            }`}
          >
            All ({stats.total})
          </button>
          <button
            type="button"
            aria-pressed={dueSoonOnly}
            onClick={() => setDueSoonOnly((v) => !v)}
            className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
              dueSoonOnly
                ? 'bg-amber-600 text-white dark:bg-amber-500 dark:text-slate-950'
                : 'bg-amber-500/15 text-amber-900 hover:bg-amber-500/25 dark:text-amber-300'
            }`}
          >
            Due Soon (≤7d) ({dueSoonCount})
          </button>
          {ALL_STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={statusFilter === s}
              onClick={() => setStatusFilter(s)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                statusFilter === s
                  ? 'bg-[var(--jf-accent)] text-[var(--jf-accent-fg)]'
                  : 'bg-[var(--jf-surface-subtle)] text-[var(--jf-fg)] hover:bg-[var(--jf-surface-hover)]'
              }`}
            >
              {APPLICATION_STATUS_LABELS[s]} ({stats.byStatus[s]})
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <input
            aria-label="Search tracked applications"
            type="search"
            placeholder="Search title, company, notes..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="jf-input w-full py-1.5 text-xs sm:w-64"
          />
          <div className="flex items-center gap-2">
            <label htmlFor="tracker-sort-mode" className="jf-muted shrink-0 text-xs font-medium">
              Sort:
            </label>
            <select
              id="tracker-sort-mode"
              aria-label="Sort tracked applications"
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as TrackerSortMode)}
              className="jf-input w-auto py-1.5 text-xs"
            >
              <option value="updated_desc">Recently Updated</option>
              <option value="apply_by_asc">Apply-By Soonest</option>
              <option value="fit_desc">Highest Resume Fit</option>
            </select>
          </div>
        </div>
      </div>

      {/* Applications List */}
      {loading ? (
        <p className="jf-muted text-xs">Loading encrypted application history...</p>
      ) : filtered.length === 0 ? (
        <div className="jf-group-padded jf-muted py-6 text-center text-xs">
          {applications.length === 0
            ? 'No applications tracked yet. Analyze a job in the Side Panel and click "Save to Tracker", or add one manually above.'
            : 'No tracked applications match your current filter.'}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {filtered.map((app) => {
            const fitDisplay =
              app.resumeFitScore !== null
                ? `Resume Fit: ${app.resumeFitScore}/100`
                : app.resumeFitRange !== null
                  ? `Resume Fit: ${app.resumeFitRange[0]}–${app.resumeFitRange[1]}/100`
                  : null;
            const isEditingNotes = editingNotesId === app.id;
            const isConfirmingDelete = confirmDeleteId === app.id;

            return (
              <article key={app.id} className="jf-group-padded flex flex-col gap-2.5 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold">{app.title}</h3>
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold ${statusBadgeClass(app.status)}`}
                      >
                        {APPLICATION_STATUS_LABELS[app.status]}
                      </span>
                      {app.applyByDate &&
                        (() => {
                          const daysLeft = getApplicationDeadlineDays(app.applyByDate);
                          const isActive =
                            app.status === 'saved' ||
                            app.status === 'applied' ||
                            app.status === 'interviewing';
                          const badgeLabel =
                            isActive && daysLeft !== null
                              ? daysLeft < 0
                                ? `Expired · ${app.applyByDate}`
                                : daysLeft === 0
                                  ? `Due today · ${app.applyByDate}`
                                  : daysLeft <= 7
                                    ? `Due in ${daysLeft}d · ${app.applyByDate}`
                                    : `Apply by ${app.applyByDate}`
                              : `Apply by ${app.applyByDate}`;
                          const badgeColor =
                            isActive && daysLeft !== null && daysLeft < 0
                              ? 'bg-rose-500/15 text-rose-800 dark:text-rose-300'
                              : 'bg-amber-500/15 text-amber-800 dark:text-amber-300';
                          return (
                            <span
                              className={`rounded-full px-2 py-0.5 text-xs font-medium ${badgeColor}`}
                            >
                              {badgeLabel}
                            </span>
                          );
                        })()}
                    </div>
                    <div className="jf-muted mt-0.5 text-xs">
                      {[
                        app.company,
                        app.location,
                        app.workArrangement !== 'unknown' ? app.workArrangement : null,
                        app.compensationSummary,
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'Manual entry'}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`Status for ${app.title}`}
                      disabled={busy || isEditingNotes || pendingStatusIds.has(app.id)}
                      value={app.status}
                      onChange={(e) =>
                        void handleStatusChange(app, e.target.value as ApplicationStatus)
                      }
                      className="jf-input w-auto py-1 text-xs"
                    >
                      {ALL_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {APPLICATION_STATUS_LABELS[s]}
                        </option>
                      ))}
                    </select>

                    {isSafeHttpUrl(app.sourceUrl) && (
                      <a
                        href={app.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="jf-btn-secondary px-2.5 py-1 text-xs"
                      >
                        Open Posting
                      </a>
                    )}
                  </div>
                </div>

                {/* Fit Snapshot & Metadata */}
                <div className="jf-muted flex flex-wrap items-center gap-2 text-xs">
                  {fitDisplay && (
                    <span className="rounded-md bg-[var(--jf-surface-subtle)] px-2 py-0.5 font-medium text-[var(--jf-fg)]">
                      {fitDisplay}
                    </span>
                  )}
                  {app.candidateFitScore !== null && (
                    <span className="rounded-md bg-[var(--jf-surface-subtle)] px-2 py-0.5 font-medium text-[var(--jf-fg)]">
                      Candidate: {app.candidateFitScore}/100
                    </span>
                  )}
                  {app.preferenceFitScore !== null && (
                    <span className="rounded-md bg-[var(--jf-surface-subtle)] px-2 py-0.5 font-medium text-[var(--jf-fg)]">
                      Preference: {app.preferenceFitScore}/100
                    </span>
                  )}
                  {app.resumeName && <span>Resume: {app.resumeName}</span>}
                  <span>Saved {new Date(app.savedAt).toLocaleDateString()}</span>
                  {app.appliedAt && (
                    <span>Applied {new Date(app.appliedAt).toLocaleDateString()}</span>
                  )}
                </div>

                {/* Notes & Deadline View / Editor */}
                {isEditingNotes ? (
                  <div className="flex flex-col gap-2.5 pt-1">
                    <div className="flex flex-wrap items-end gap-2">
                      <div>
                        <label
                          htmlFor={`tracker-edit-apply-by-${app.id}`}
                          className="jf-muted mb-1 block text-xs font-medium"
                        >
                          Apply By Date (optional)
                        </label>
                        <input
                          id={`tracker-edit-apply-by-${app.id}`}
                          type="date"
                          value={applyByDraft}
                          onChange={(e) => setApplyByDraft(e.target.value)}
                          className="jf-input w-auto py-1 text-xs"
                        />
                      </div>
                      {applyByDraft && (
                        <button
                          type="button"
                          onClick={() => setApplyByDraft('')}
                          className="jf-btn-secondary px-2.5 py-1 text-xs"
                        >
                          Clear Date
                        </button>
                      )}
                    </div>
                    <textarea
                      aria-label={`Notes for ${app.title}`}
                      rows={3}
                      value={notesDraft}
                      onChange={(e) => setNotesDraft(e.target.value)}
                      className={INPUT_CLASS}
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSaveNotes(app)}
                        className="jf-btn-primary px-3 py-1 text-xs"
                      >
                        Save Changes
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingNotesId(null)}
                        className="jf-btn-secondary px-3 py-1 text-xs"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t jf-divider pt-2">
                    <p className="jf-muted text-xs">{app.notes || 'No notes added.'}</p>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNotesId(app.id);
                          setNotesDraft(app.notes);
                          setApplyByDraft(app.applyByDate ?? '');
                        }}
                        className="text-xs font-medium text-[var(--jf-accent-text)] hover:underline"
                      >
                        {app.notes || app.applyByDate
                          ? 'Edit Notes & Deadline'
                          : 'Add Notes & Deadline'}
                      </button>
                      {isConfirmingDelete ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDelete(app)}
                            className="rounded-lg bg-rose-600 px-2.5 py-0.5 text-xs font-medium text-white hover:bg-rose-500"
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="jf-muted text-xs hover:underline"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(app.id)}
                          className="text-xs font-medium text-rose-600 hover:underline dark:text-rose-400"
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
