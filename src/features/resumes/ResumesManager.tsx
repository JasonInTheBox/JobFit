import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  deleteSavedResume,
  getActiveResumeId,
  listSavedResumes,
  parseDocxResumeFile,
  parsePdfResumeFile,
  parsePlainTextResumeDraft,
  saveVerifiedResume,
  setActiveResumeId,
  type ParsedResumeImportDraft,
} from '../../application/resume-service';
import { RefreshCwIcon } from '../../components/Icons';
import type { ProfileConflictField } from '../../domain/resume/conflict-detector';
import { normalizeSkillKey } from '../../domain/resume/heuristic-extractor';
import type { ResumeRecord } from '../../domain/resume/schemas';
import { ResumeToProfileSyncModal } from '../profile/ResumeToProfileSyncModal';

interface ResumesManagerProps {
  onMasterProfileUpdated: () => Promise<void>;
}

const INPUT_CLASS = 'jf-input text-sm';

export function ResumesManager({ onMasterProfileUpdated }: ResumesManagerProps) {
  const mountedRef = useRef(true);
  const [resumes, setResumes] = useState<ResumeRecord[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Import / Create flow state
  const [importMode, setImportMode] = useState<'none' | 'pdf' | 'docx' | 'text'>('none');
  const [pasteName, setPasteName] = useState('');
  const [pasteText, setPasteText] = useState('');

  // Review & Correction state
  const [pendingDraft, setPendingDraft] = useState<ParsedResumeImportDraft | null>(null);
  const [reviewName, setReviewName] = useState('');
  const [reviewText, setReviewText] = useState('');
  const [reviewSummary, setReviewSummary] = useState('');
  const [reviewSkillsText, setReviewSkillsText] = useState('');
  const [selectedContactMerges, setSelectedContactMerges] = useState<Set<ProfileConflictField>>(
    () => new Set(),
  );
  const [mergeNewSkills, setMergeNewSkills] = useState(false);
  const [inspectedResumeId, setInspectedResumeId] = useState<string | null>(null);
  const [syncModalResumeId, setSyncModalResumeId] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    const [listRes, currentActive] = await Promise.all([listSavedResumes(), getActiveResumeId()]);
    if (!mountedRef.current) return;
    setLoading(false);
    if (listRes.ok) {
      setResumes(listRes.data);
      setActiveId(currentActive);
    } else {
      setFeedback({ kind: 'error', text: listRes.error });
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const enterReviewStep = (parsed: ParsedResumeImportDraft): void => {
    setPendingDraft(parsed);
    setReviewName(parsed.suggestedName);
    setReviewText(parsed.draft.extractedText);
    setReviewSummary(parsed.draft.structured.summary ?? '');
    setReviewSkillsText(parsed.draft.structured.skills.map((s) => s.name).join(', '));

    // Pre-select ONLY non-conflicting new contact fields; existing conflicts default to unchecked.
    const defaultContacts = new Set<ProfileConflictField>();
    for (const c of parsed.profileMergePreview.contactChanges) {
      if (c.kind === 'new_value') {
        defaultContacts.add(c.field);
      }
    }
    setSelectedContactMerges(defaultContacts);
    setMergeNewSkills(false);
    setImportMode('none');
  };

  const handlePdfUpload = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setFeedback(null);
    setBusy(true);
    try {
      const res = await parsePdfResumeFile(file);
      if (!mountedRef.current) return;
      if (res.ok) {
        enterReviewStep(res.data);
      } else {
        setFeedback({ kind: 'error', text: res.error });
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleDocxUpload = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setFeedback(null);
    setBusy(true);
    try {
      const res = await parseDocxResumeFile(file);
      if (!mountedRef.current) return;
      if (res.ok) {
        enterReviewStep(res.data);
      } else {
        setFeedback({ kind: 'error', text: res.error });
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleParsePlainText = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!pasteText.trim()) {
      setFeedback({ kind: 'error', text: 'Paste or enter resume text before continuing.' });
      return;
    }

    setFeedback(null);
    setBusy(true);
    try {
      const res = await parsePlainTextResumeDraft(pasteText, pasteName || 'Text Resume');
      if (!mountedRef.current) return;
      if (res.ok) {
        enterReviewStep(res.data);
        setPasteName('');
        setPasteText('');
      } else {
        setFeedback({ kind: 'error', text: res.error });
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleReextractFromEditedText = async (): Promise<void> => {
    if (!pendingDraft || !reviewText.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await parsePlainTextResumeDraft(
        reviewText,
        reviewName || pendingDraft.suggestedName,
      );
      if (!mountedRef.current) return;
      if (res.ok) {
        enterReviewStep({
          ...res.data,
          resumeId: pendingDraft.resumeId,
          sourceFormat: pendingDraft.sourceFormat,
          originalPdf: pendingDraft.originalPdf,
        });
      } else {
        setFeedback({ kind: 'error', text: res.error });
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleSaveReviewedResume = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!pendingDraft) return;
    if (!reviewName.trim()) {
      setFeedback({ kind: 'error', text: 'Please give this resume a name.' });
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      const now = new Date().toISOString();
      const origSkillByKey = new Map(
        pendingDraft.draft.structured.skills.map((s) => [s.normalizedKey, s]),
      );
      const seenKeys = new Set<string>();
      const editedSkills = [];
      for (const rawSkill of reviewSkillsText.split(',')) {
        const name = rawSkill.trim();
        if (!name) continue;
        const key = normalizeSkillKey(name);
        if (!key || seenKeys.has(key)) continue;
        seenKeys.add(key);
        const orig = origSkillByKey.get(key);
        editedSkills.push({
          id: orig?.id ?? `sk_${pendingDraft.resumeId}_${editedSkills.length + 1}`,
          name,
          normalizedKey: key,
          provenance: 'user_confirmed' as const,
          // Preserve original extracted evidence only for unchanged skills.
          evidenceIds: orig ? orig.evidenceIds : [],
        });
      }

      // Reconcile summary evidence with edited summary text.
      const trimmedSummary = reviewSummary.trim();
      const reconciledEvidence = pendingDraft.draft.evidence
        .filter((ev) => ev.section !== 'summary')
        .map((ev) => ({ ...ev }));
      if (trimmedSummary) {
        const prevSummaryEv = pendingDraft.draft.evidence.find((ev) => ev.section === 'summary');
        reconciledEvidence.push({
          id: prevSummaryEv?.id ?? `ev_${pendingDraft.resumeId}_summary`,
          sourceKind: 'resume',
          sourceId: pendingDraft.resumeId,
          section: 'summary',
          pageNumber: prevSummaryEv?.pageNumber,
          excerpt: trimmedSummary,
          provenance: 'user_confirmed',
          verifiedByUser: true,
          updatedAt: now,
        });
      }

      // Recompute new skills for Master Profile merge from the user's edited skills list.
      const origNewKeys = new Set(
        pendingDraft.profileMergePreview.newSkills.map((s) => s.normalizedKey),
      );
      const origAllKeys = new Set(pendingDraft.draft.structured.skills.map((s) => s.normalizedKey));
      const reconciledMergePreview = {
        ...pendingDraft.profileMergePreview,
        newSkills: editedSkills.filter(
          (s) => origNewKeys.has(s.normalizedKey) || !origAllKeys.has(s.normalizedKey),
        ),
      };

      const record: ResumeRecord = {
        schemaVersion: 1,
        id: pendingDraft.resumeId,
        name: reviewName.trim(),
        sourceFormat: pendingDraft.sourceFormat,
        extractedText: reviewText,
        pageCount: pendingDraft.draft.pageCount,
        extractionWarnings: pendingDraft.draft.warnings,
        structured: {
          ...pendingDraft.draft.structured,
          summary: trimmedSummary || undefined,
          skills: editedSkills,
        },
        evidence: reconciledEvidence,
        createdAt: now,
        updatedAt: now,
      };

      const res = await saveVerifiedResume({
        resume: record,
        originalPdf: pendingDraft.originalPdf,
        setAsActive: resumes.length === 0,
        mergePreview: reconciledMergePreview,
        selectedContactFields: selectedContactMerges,
        mergeNewSkills,
      });

      if (!mountedRef.current) return;

      if (res.ok) {
        const mergedProfile = selectedContactMerges.size > 0 || mergeNewSkills;
        setPendingDraft(null);
        await loadList();
        if (mergedProfile && mountedRef.current) {
          await onMasterProfileUpdated();
        }
        if (mountedRef.current) {
          setFeedback({
            kind: 'ok',
            text: `Saved verified resume "${res.data.name}" (${res.data.evidence.length} evidence records).`,
          });
        }
      } else {
        setFeedback({ kind: 'error', text: res.error });
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleSetActive = async (resumeId: string): Promise<void> => {
    try {
      await setActiveResumeId(resumeId);
      if (mountedRef.current) setActiveId(resumeId);
    } catch (err) {
      if (mountedRef.current) {
        setFeedback({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Failed to update active resume.',
        });
      }
    }
  };

  const handleDelete = async (resume: ResumeRecord): Promise<void> => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await deleteSavedResume(resume.id);
      if (!mountedRef.current) return;
      if (res.ok) {
        setConfirmDeleteId(null);
        if (inspectedResumeId === resume.id) setInspectedResumeId(null);
        await loadList();
        if (mountedRef.current) {
          setFeedback({ kind: 'ok', text: `Deleted resume "${resume.name}".` });
        }
      } else {
        setFeedback({ kind: 'error', text: res.error });
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const inspectedResume = resumes.find((r) => r.id === inspectedResumeId) ?? null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h2 className="text-base font-semibold">Resumes &amp; Evidence</h2>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
            Maintain multiple tailored resumes. Each resume keeps its own isolated qualifications
            and evidence records for Resume Fit.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setPendingDraft(null);
              setImportMode(importMode === 'pdf' ? 'none' : 'pdf');
            }}
            className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
          >
            Import PDF
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setPendingDraft(null);
              setImportMode(importMode === 'docx' ? 'none' : 'docx');
            }}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            Import DOCX
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setPendingDraft(null);
              setImportMode(importMode === 'text' ? 'none' : 'text');
            }}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            Paste Text / Manual
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-md border px-3 py-2 text-xs ${
            feedback.kind === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200'
              : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Step 1A: PDF Upload */}
      {importMode === 'pdf' && (
        <section className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60">
          <h3 className="text-sm font-semibold">Upload PDF Resume (100% Local)</h3>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Parsed locally with bundled PDF.js (max 10 MB, 20 pages). Nothing leaves your browser.
          </p>
          <input
            aria-label="Upload PDF resume file"
            type="file"
            accept="application/pdf,.pdf"
            disabled={busy}
            onChange={(e) => void handlePdfUpload(e)}
            className="mt-1 block text-xs"
          />
          {busy && (
            <p className="text-xs text-slate-600 dark:text-slate-300">Extracting text locally...</p>
          )}
        </section>
      )}

      {/* Step 1A-2: DOCX Upload */}
      {importMode === 'docx' && (
        <section className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60">
          <h3 className="text-sm font-semibold">Upload Word (.docx) Resume (100% Local)</h3>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Extracted locally with bundled Mammoth.js (max 10 MB) into plain text and structured
            evidence. Nothing leaves your browser. For PDF-only autofill file upload inputs, import
            a PDF copy as well.
          </p>
          <input
            aria-label="Upload DOCX resume file"
            type="file"
            accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            disabled={busy}
            onChange={(e) => void handleDocxUpload(e)}
            className="mt-1 block text-xs"
          />
          {busy && (
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Extracting .docx text locally...
            </p>
          )}
        </section>
      )}

      {/* Step 1B: Plain Text / Manual */}
      {importMode === 'text' && (
        <form
          onSubmit={(e) => void handleParsePlainText(e)}
          className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60"
        >
          <h3 className="text-sm font-semibold">Paste Plain-Text Resume</h3>
          <input
            aria-label="Resume name"
            placeholder="Resume Name (e.g. Operations Manager — 2026)"
            className={INPUT_CLASS}
            value={pasteName}
            onChange={(e) => setPasteName(e.target.value)}
          />
          <textarea
            aria-label="Resume text"
            rows={8}
            placeholder="Paste your resume text here..."
            className={INPUT_CLASS}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
            >
              Extract &amp; Review
            </button>
            <button
              type="button"
              onClick={() => setImportMode('none')}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-xs dark:border-slate-700"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Step 2: Review, Correct & Resolve Master Profile Conflicts */}
      {pendingDraft && (
        <form
          onSubmit={(e) => void handleSaveReviewedResume(e)}
          className="flex flex-col gap-4 rounded-lg border-2 border-slate-900 bg-white p-4 dark:border-slate-300 dark:bg-slate-950"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Review &amp; Verify Extracted Resume</h3>
            <button
              type="button"
              onClick={() => setPendingDraft(null)}
              className="text-xs text-slate-600 dark:text-slate-300 underline"
            >
              Discard Draft
            </button>
          </div>

          {pendingDraft.draft.warnings.length > 0 && (
            <div
              role="alert"
              className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-200"
            >
              <div className="font-semibold">Extraction Notices</div>
              <ul className="mt-1 list-disc space-y-1 pl-4">
                {pendingDraft.draft.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          <div>
            <label htmlFor="review-resume-name" className="mb-1 block text-xs font-medium">
              Resume Name *
            </label>
            <input
              id="review-resume-name"
              className={INPUT_CLASS}
              value={reviewName}
              onChange={(e) => setReviewName(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="review-resume-skills" className="mb-1 block text-xs font-medium">
              Extracted Skills (comma-separated, editable)
            </label>
            <input
              id="review-resume-skills"
              className={INPUT_CLASS}
              value={reviewSkillsText}
              onChange={(e) => setReviewSkillsText(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="review-resume-summary" className="mb-1 block text-xs font-medium">
              Summary (optional)
            </label>
            <textarea
              id="review-resume-summary"
              rows={2}
              className={INPUT_CLASS}
              value={reviewSummary}
              onChange={(e) => setReviewSummary(e.target.value)}
            />
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label htmlFor="review-resume-text" className="block text-xs font-medium">
                Extracted Text (editable — paste manual fallback here if extraction was incomplete)
              </label>
              <button
                type="button"
                disabled={busy || !reviewText.trim()}
                onClick={() => void handleReextractFromEditedText()}
                className="text-xs font-medium text-slate-700 underline hover:text-slate-900 disabled:opacity-40 dark:text-slate-300"
              >
                Re-extract fields from text
              </button>
            </div>
            <textarea
              id="review-resume-text"
              rows={6}
              className={INPUT_CLASS}
              value={reviewText}
              onChange={(e) => setReviewText(e.target.value)}
            />
          </div>

          {/* Master Profile Conflict Resolution */}
          {(pendingDraft.profileMergePreview.contactChanges.length > 0 ||
            pendingDraft.profileMergePreview.newSkills.length > 0) && (
            <section className="flex flex-col gap-2 rounded-md border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-xs font-semibold">Optional Master Profile Updates</div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Choose whether to update your Master Profile with facts detected in this resume.
                Existing conflicting values are left unchecked by default.
              </p>

              {pendingDraft.profileMergePreview.contactChanges.map((change) => (
                <label key={change.field} className="flex items-start gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={selectedContactMerges.has(change.field)}
                    onChange={(e) => {
                      setSelectedContactMerges((prev) => {
                        const next = new Set(prev);
                        if (e.target.checked) next.add(change.field);
                        else next.delete(change.field);
                        return next;
                      });
                    }}
                    className="mt-0.5"
                  />
                  <span>
                    <strong>{change.label}:</strong>{' '}
                    {change.kind === 'conflict' ? (
                      <>
                        Replace{' '}
                        <code className="text-rose-700 dark:text-rose-300">
                          {change.masterValue}
                        </code>{' '}
                        with{' '}
                        <code className="text-emerald-700 dark:text-emerald-300">
                          {change.resumeValue}
                        </code>
                      </>
                    ) : (
                      <>
                        Add{' '}
                        <code className="text-emerald-700 dark:text-emerald-300">
                          {change.resumeValue}
                        </code>
                      </>
                    )}
                  </span>
                </label>
              ))}

              {pendingDraft.profileMergePreview.newSkills.length > 0 && (
                <label className="flex items-start gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={mergeNewSkills}
                    onChange={(e) => setMergeNewSkills(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    Add {pendingDraft.profileMergePreview.newSkills.length} new skill(s) to Master
                    Profile (
                    {pendingDraft.profileMergePreview.newSkills
                      .slice(0, 6)
                      .map((s) => s.name)
                      .join(', ')}
                    {pendingDraft.profileMergePreview.newSkills.length > 6 ? '…' : ''})
                  </span>
                </label>
              )}
            </section>
          )}

          <div className="text-xs text-slate-600 dark:text-slate-300">
            Generated Evidence Records: <strong>{pendingDraft.draft.evidence.length}</strong> ·
            Experience items: <strong>{pendingDraft.draft.structured.experience.length}</strong> ·
            Education items: <strong>{pendingDraft.draft.structured.education.length}</strong>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="self-start rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
          >
            {busy ? 'Encrypting & Saving...' : 'Save Verified Resume'}
          </button>
        </form>
      )}

      {/* Saved Resumes List */}
      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold">Saved Resumes ({resumes.length})</h3>
        {loading ? (
          <p className="text-xs text-slate-600 dark:text-slate-300">Loading encrypted resumes...</p>
        ) : resumes.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-300 p-4 text-xs text-slate-600 dark:text-slate-300 dark:border-slate-700">
            No resumes saved yet. Import a PDF, upload a Word (.docx) file, or paste plain text
            above to create your first resume.
          </p>
        ) : (
          resumes.map((resume) => {
            const isActive = resume.id === activeId;
            return (
              <div
                key={resume.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold">{resume.name}</span>
                    {isActive && (
                      <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                        Active
                      </span>
                    )}
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs uppercase text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {resume.sourceFormat.replace('_', ' ')}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                    {resume.structured.skills.length} skills · {resume.evidence.length} evidence
                    records
                    {resume.pageCount ? ` · ${resume.pageCount} page(s)` : ''} · Updated{' '}
                    {resume.updatedAt.slice(0, 10)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {!isActive && (
                    <button
                      type="button"
                      onClick={() => void handleSetActive(resume.id)}
                      className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                    >
                      Set Active
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSyncModalResumeId(resume.id)}
                    className="jf-btn-secondary px-2.5 py-1 text-xs"
                  >
                    <RefreshCwIcon className="h-3.5 w-3.5" />
                    <span>Sync to Profile</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setInspectedResumeId(inspectedResumeId === resume.id ? null : resume.id)
                    }
                    className="jf-btn-secondary px-2.5 py-1 text-xs"
                  >
                    {inspectedResumeId === resume.id ? 'Hide Evidence' : 'Inspect'}
                  </button>
                  {confirmDeleteId === resume.id ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDelete(resume)}
                        className="rounded bg-rose-700 px-2 py-1 text-xs font-medium text-white hover:bg-rose-600"
                      >
                        Confirm Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded border border-slate-300 px-2 py-1 text-xs dark:border-slate-700"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmDeleteId(resume.id)}
                      className="rounded border border-rose-200 px-2.5 py-1 text-xs text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </section>

      {/* Evidence Inspector */}
      {inspectedResume && (
        <section className="jf-group-padded flex flex-col gap-2">
          <h4 className="text-xs font-semibold">
            Evidence Records for &ldquo;{inspectedResume.name}&rdquo; (
            {inspectedResume.evidence.length})
          </h4>
          {inspectedResume.evidence.length === 0 ? (
            <p className="jf-muted text-xs">No structured evidence records attached.</p>
          ) : (
            <ul className="max-h-60 space-y-1.5 overflow-y-auto text-xs">
              {inspectedResume.evidence.map((ev) => (
                <li key={ev.id} className="rounded-lg bg-[var(--jf-surface-subtle)]/70 p-2.5">
                  <div className="jf-muted flex items-center justify-between text-xs">
                    <span>
                      <code>{ev.id}</code> · {ev.section}
                    </span>
                    {ev.pageNumber && <span>Page {ev.pageNumber}</span>}
                  </div>
                  <p className="mt-1">{ev.excerpt}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Sync Resume -> Master Profile Selective Merge Modal */}
      {syncModalResumeId && (
        <ResumeToProfileSyncModal
          initialResumeId={syncModalResumeId}
          onClose={() => setSyncModalResumeId(null)}
          onMerged={(_updated, summaryText) => {
            setSyncModalResumeId(null);
            void onMasterProfileUpdated();
            setFeedback({ kind: 'ok', text: summaryText });
          }}
        />
      )}
    </div>
  );
}
