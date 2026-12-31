import { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyResumeSyncToMasterProfile,
  listSavedResumes,
  previewResumeSyncToMasterProfile,
} from '../../application/resume-service';
import { RefreshCwIcon, XIcon } from '../../components/Icons';
import type { MasterProfile } from '../../domain/profile/schemas';
import type {
  FullResumeMergePreview,
  ProfileConflictField,
} from '../../domain/resume/conflict-detector';
import type { ResumeRecord } from '../../domain/resume/schemas';

interface ResumeToProfileSyncModalProps {
  /** If supplied, opens directly to this resume; otherwise shows a resume picker. */
  initialResumeId?: string | null;
  onClose: () => void;
  onMerged: (updatedProfile: MasterProfile, summaryText: string) => void;
}

export function ResumeToProfileSyncModal({
  initialResumeId = null,
  onClose,
  onMerged,
}: ResumeToProfileSyncModalProps) {
  const mountedRef = useRef(true);
  const [resumes, setResumes] = useState<ResumeRecord[]>([]);
  const [selectedResumeId, setSelectedResumeId] = useState<string>(initialResumeId ?? '');
  const [preview, setPreview] = useState<FullResumeMergePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Selective merge checkboxes
  const [selectedContacts, setSelectedContacts] = useState<Set<ProfileConflictField>>(
    () => new Set(),
  );
  const [includeSummary, setIncludeSummary] = useState(false);
  const [selectedSkillKeys, setSelectedSkillKeys] = useState<Set<string>>(() => new Set());
  const [selectedExpIds, setSelectedExpIds] = useState<Set<string>>(() => new Set());
  const [selectedBulletMergeIds, setSelectedBulletMergeIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [selectedEduIds, setSelectedEduIds] = useState<Set<string>>(() => new Set());
  const [selectedCredIds, setSelectedCredIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    mountedRef.current = true;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      mountedRef.current = false;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const loadPreviewForResume = useCallback(async (resumeId: string) => {
    if (!resumeId) {
      setPreview(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const res = await previewResumeSyncToMasterProfile(resumeId);
    if (!mountedRef.current) return;
    setLoading(false);
    if (!res.ok) {
      setError(res.error);
      setPreview(null);
      return;
    }
    const p = res.data;
    setPreview(p);
    // Pre-select ONLY genuinely new/non-conflicting items; leave conflicts unchecked by default.
    setSelectedContacts(
      new Set(p.contactChanges.filter((c) => c.kind === 'new_value').map((c) => c.field)),
    );
    setIncludeSummary(p.summaryChange?.kind === 'new_value');
    setSelectedSkillKeys(new Set(p.newSkills.map((s) => s.normalizedKey)));
    setSelectedExpIds(new Set(p.newExperience.map((e) => e.id)));
    setSelectedBulletMergeIds(new Set(p.experienceBulletMerges.map((m) => m.masterExperienceId)));
    setSelectedEduIds(new Set(p.newEducation.map((e) => e.id)));
    setSelectedCredIds(new Set(p.newCredentials.map((c) => c.id)));
  }, []);

  useEffect(() => {
    void listSavedResumes().then((res) => {
      if (!mountedRef.current) return;
      if (res.ok) {
        setResumes(res.data);
        const targetId = initialResumeId || res.data[0]?.id || '';
        setSelectedResumeId(targetId);
        void loadPreviewForResume(targetId);
      } else {
        setLoading(false);
        setError(res.error);
      }
    });
  }, [initialResumeId, loadPreviewForResume]);

  const toggleInSet = <T,>(setter: React.Dispatch<React.SetStateAction<Set<T>>>, value: T) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  };

  const totalFound = preview
    ? preview.contactChanges.length +
      (preview.summaryChange ? 1 : 0) +
      preview.newSkills.length +
      preview.newExperience.length +
      preview.experienceBulletMerges.length +
      preview.newEducation.length +
      preview.newCredentials.length
    : 0;

  const totalSelected =
    selectedContacts.size +
    (includeSummary && preview?.summaryChange ? 1 : 0) +
    selectedSkillKeys.size +
    selectedExpIds.size +
    selectedBulletMergeIds.size +
    selectedEduIds.size +
    selectedCredIds.size;

  const handleApply = async () => {
    if (!preview || totalSelected === 0) return;
    setSaving(true);
    setError(null);
    const res = await applyResumeSyncToMasterProfile(preview, {
      contactFields: selectedContacts,
      includeSummary,
      skillKeys: selectedSkillKeys,
      experienceIds: selectedExpIds,
      bulletMergeMasterIds: selectedBulletMergeIds,
      educationIds: selectedEduIds,
      credentialIds: selectedCredIds,
    });
    if (!mountedRef.current) return;
    setSaving(false);
    if (res.ok) {
      onMerged(
        res.data,
        `Updated Master Profile from "${preview.resumeName}" (${totalSelected} item(s) merged).`,
      );
    } else {
      setError(res.error);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="resume-sync-modal-title"
        className="jf-group flex max-h-[85vh] w-full max-w-xl flex-col shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b jf-divider px-5 py-4">
          <div className="flex items-center gap-2">
            <RefreshCwIcon className="h-4 w-4 text-[var(--jf-accent-text)]" />
            <h3 id="resume-sync-modal-title" className="text-sm font-semibold tracking-tight">
              Sync Resume into Master Profile
            </h3>
          </div>
          <button type="button" aria-label="Close modal" onClick={onClose} className="jf-icon-btn">
            <XIcon className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4 text-xs">
          {resumes.length === 0 && !loading ? (
            <p className="jf-muted py-4 text-center">
              No saved resumes found. Import a PDF, DOCX, or plain-text resume first.
            </p>
          ) : (
            <>
              {resumes.length > 1 && (
                <div className="flex flex-col gap-1">
                  <label htmlFor="sync-resume-picker" className="font-medium">
                    Source Resume
                  </label>
                  <select
                    id="sync-resume-picker"
                    value={selectedResumeId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedResumeId(nextId);
                      void loadPreviewForResume(nextId);
                    }}
                    className="jf-input py-2 text-xs"
                  >
                    {resumes.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({r.sourceFormat.replace('_', ' ').toUpperCase()})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-500/10 px-3 py-2 text-rose-700 dark:text-rose-300"
                >
                  {error}
                </div>
              )}

              {loading ? (
                <p className="jf-muted py-4 text-center">Comparing resume with Master Profile...</p>
              ) : preview && totalFound === 0 ? (
                <div className="rounded-xl bg-emerald-500/10 px-4 py-4 text-center text-emerald-800 dark:text-emerald-300">
                  Your Master Profile already contains all contact info, skills, experience,
                  education, and credentials extracted from <strong>{preview.resumeName}</strong>.
                </div>
              ) : preview ? (
                <div className="flex flex-col gap-4">
                  <p className="jf-muted leading-relaxed">
                    New items are pre-selected; conflicting values stay unchecked by default so
                    nothing in your Master Profile is overwritten unexpectedly.
                  </p>

                  {/* Contact & Links */}
                  {preview.contactChanges.length > 0 && (
                    <section className="flex flex-col gap-1.5">
                      <div className="jf-muted font-semibold uppercase tracking-wide">
                        Contact &amp; Links
                      </div>
                      <div className="divide-y jf-divider rounded-xl bg-[var(--jf-surface-subtle)]/70">
                        {preview.contactChanges.map((change) => (
                          <label
                            key={change.field}
                            className="flex cursor-pointer items-start gap-2.5 px-3 py-2.5"
                          >
                            <input
                              type="checkbox"
                              checked={selectedContacts.has(change.field)}
                              onChange={() => toggleInSet(setSelectedContacts, change.field)}
                              className="mt-0.5 shrink-0"
                            />
                            <span className="min-w-0 leading-snug">
                              <strong>{change.label}:</strong>{' '}
                              {change.kind === 'conflict' ? (
                                <>
                                  Replace{' '}
                                  <span className="text-rose-700 line-through dark:text-rose-300">
                                    {change.masterValue}
                                  </span>{' '}
                                  with{' '}
                                  <span className="font-medium text-emerald-700 dark:text-emerald-300">
                                    {change.resumeValue}
                                  </span>
                                </>
                              ) : (
                                <span className="font-medium text-emerald-700 dark:text-emerald-300">
                                  Add {change.resumeValue}
                                </span>
                              )}
                            </span>
                          </label>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Summary */}
                  {preview.summaryChange && (
                    <section className="flex flex-col gap-1.5">
                      <div className="jf-muted font-semibold uppercase tracking-wide">Summary</div>
                      <label className="flex cursor-pointer items-start gap-2.5 rounded-xl bg-[var(--jf-surface-subtle)]/70 px-3 py-2.5">
                        <input
                          type="checkbox"
                          checked={includeSummary}
                          onChange={(e) => setIncludeSummary(e.target.checked)}
                          className="mt-0.5 shrink-0"
                        />
                        <div className="min-w-0 leading-snug">
                          <div className="font-medium">
                            {preview.summaryChange.kind === 'conflict'
                              ? 'Replace Master Profile summary'
                              : 'Add summary from resume'}
                          </div>
                          <p className="jf-muted mt-1 line-clamp-3">
                            {preview.summaryChange.resumeValue}
                          </p>
                        </div>
                      </label>
                    </section>
                  )}

                  {/* New Skills */}
                  {preview.newSkills.length > 0 && (
                    <section className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between">
                        <span className="jf-muted font-semibold uppercase tracking-wide">
                          New Skills ({selectedSkillKeys.size}/{preview.newSkills.length})
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedSkillKeys(
                              selectedSkillKeys.size === preview.newSkills.length
                                ? new Set()
                                : new Set(preview.newSkills.map((s) => s.normalizedKey)),
                            )
                          }
                          className="font-medium text-[var(--jf-accent-text)] hover:underline"
                        >
                          {selectedSkillKeys.size === preview.newSkills.length
                            ? 'Deselect all'
                            : 'Select all'}
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {preview.newSkills.map((skill) => {
                          const checked = selectedSkillKeys.has(skill.normalizedKey);
                          return (
                            <button
                              key={skill.normalizedKey}
                              type="button"
                              aria-pressed={checked}
                              onClick={() => toggleInSet(setSelectedSkillKeys, skill.normalizedKey)}
                              className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                                checked
                                  ? 'bg-[var(--jf-accent)] text-[var(--jf-accent-fg)]'
                                  : 'bg-[var(--jf-surface-subtle)] text-[var(--jf-fg-muted)]'
                              }`}
                            >
                              {checked ? '✓ ' : '+ '}
                              {skill.name}
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* New Experience Roles */}
                  {preview.newExperience.length > 0 && (
                    <section className="flex flex-col gap-1.5">
                      <div className="jf-muted font-semibold uppercase tracking-wide">
                        New Experience Entries ({preview.newExperience.length})
                      </div>
                      <div className="divide-y jf-divider rounded-xl bg-[var(--jf-surface-subtle)]/70">
                        {preview.newExperience.map((exp) => (
                          <label
                            key={exp.id}
                            className="flex cursor-pointer items-start gap-2.5 px-3 py-2.5"
                          >
                            <input
                              type="checkbox"
                              checked={selectedExpIds.has(exp.id)}
                              onChange={() => toggleInSet(setSelectedExpIds, exp.id)}
                              className="mt-0.5 shrink-0"
                            />
                            <div className="min-w-0 leading-snug">
                              <div className="font-semibold">
                                {exp.title || 'Role'} · {exp.company || 'Company'}
                              </div>
                              <div className="jf-muted">
                                {exp.startDate} – {exp.isCurrent ? 'Present' : (exp.endDate ?? '?')}{' '}
                                · {exp.highlights.length} highlight(s)
                              </div>
                            </div>
                          </label>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Smart Bullet Append onto Existing Matching Roles (Q9=A) */}
                  {preview.experienceBulletMerges.length > 0 && (
                    <section className="flex flex-col gap-1.5">
                      <div className="jf-muted font-semibold uppercase tracking-wide">
                        New Bullets for Existing Roles ({preview.experienceBulletMerges.length})
                      </div>
                      <div className="divide-y jf-divider rounded-xl bg-[var(--jf-surface-subtle)]/70">
                        {preview.experienceBulletMerges.map((merge) => (
                          <label
                            key={merge.masterExperienceId}
                            className="flex cursor-pointer items-start gap-2.5 px-3 py-2.5"
                          >
                            <input
                              type="checkbox"
                              checked={selectedBulletMergeIds.has(merge.masterExperienceId)}
                              onChange={() =>
                                toggleInSet(setSelectedBulletMergeIds, merge.masterExperienceId)
                              }
                              className="mt-0.5 shrink-0"
                            />
                            <div className="min-w-0 leading-snug">
                              <div className="font-semibold">
                                Append {merge.newHighlights.length} bullet(s) to {merge.title} at{' '}
                                {merge.company}
                              </div>
                              <ul className="jf-muted mt-1 list-disc space-y-0.5 pl-4">
                                {merge.newHighlights.slice(0, 3).map((b, i) => (
                                  <li key={i} className="line-clamp-2">
                                    {b}
                                  </li>
                                ))}
                                {merge.newHighlights.length > 3 && (
                                  <li>+{merge.newHighlights.length - 3} more</li>
                                )}
                              </ul>
                            </div>
                          </label>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* New Education */}
                  {preview.newEducation.length > 0 && (
                    <section className="flex flex-col gap-1.5">
                      <div className="jf-muted font-semibold uppercase tracking-wide">
                        New Education ({preview.newEducation.length})
                      </div>
                      <div className="divide-y jf-divider rounded-xl bg-[var(--jf-surface-subtle)]/70">
                        {preview.newEducation.map((ed) => (
                          <label
                            key={ed.id}
                            className="flex cursor-pointer items-start gap-2.5 px-3 py-2.5"
                          >
                            <input
                              type="checkbox"
                              checked={selectedEduIds.has(ed.id)}
                              onChange={() => toggleInSet(setSelectedEduIds, ed.id)}
                              className="mt-0.5 shrink-0"
                            />
                            <div className="min-w-0 leading-snug">
                              <div className="font-semibold">{ed.institution}</div>
                              <div className="jf-muted">
                                {[ed.degree, ed.fieldOfStudy].filter(Boolean).join(' · ') ||
                                  'Education entry'}
                              </div>
                            </div>
                          </label>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* New Credentials */}
                  {preview.newCredentials.length > 0 && (
                    <section className="flex flex-col gap-1.5">
                      <div className="jf-muted font-semibold uppercase tracking-wide">
                        New Certifications &amp; Licenses ({preview.newCredentials.length})
                      </div>
                      <div className="divide-y jf-divider rounded-xl bg-[var(--jf-surface-subtle)]/70">
                        {preview.newCredentials.map((cred) => (
                          <label
                            key={cred.id}
                            className="flex cursor-pointer items-start gap-2.5 px-3 py-2.5"
                          >
                            <input
                              type="checkbox"
                              checked={selectedCredIds.has(cred.id)}
                              onChange={() => toggleInSet(setSelectedCredIds, cred.id)}
                              className="mt-0.5 shrink-0"
                            />
                            <div className="min-w-0 leading-snug">
                              <div className="font-semibold">{cred.name}</div>
                              <div className="jf-muted capitalize">{cred.kind}</div>
                            </div>
                          </label>
                        ))}
                      </div>
                    </section>
                  )}
                </div>
              ) : null}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t jf-divider px-5 py-3">
          <button type="button" onClick={onClose} className="jf-btn-secondary px-3 py-1.5 text-xs">
            Cancel
          </button>
          <button
            type="button"
            disabled={saving || loading || totalSelected === 0}
            onClick={() => void handleApply()}
            className="jf-btn-primary px-3.5 py-1.5 text-xs"
          >
            {saving ? 'Merging...' : `Merge Selected (${totalSelected})`}
          </button>
        </div>
      </div>
    </div>
  );
}
