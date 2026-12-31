import { useEffect, useMemo, useRef, useState } from 'react';
import type { GroundedAnswerDraftResult } from '../../application/ai-service';
import {
  draftGroundedCoverLetter,
  draftGroundedResumeTailoringBullets,
  type CoverLetterLength,
} from '../../application/tailoring-service';
import { CheckIcon, CopyIcon, SparklesIcon } from '../../components/Icons';
import type { JobSnapshot } from '../../domain/job/schemas';
import type { JobFitAnalysisReport } from '../../domain/scoring/fit-scorer';
import {
  buildGroundedTailoringPlan,
  buildOfflineCoverLetterOutline,
} from '../../domain/tailoring/tailoring-planner';

interface ResumeTailoringPanelProps {
  job: JobSnapshot;
  report: JobFitAnalysisReport;
  aiEnabled: boolean;
  vaultUnlocked: boolean;
}

export function ResumeTailoringPanel({
  job,
  report,
  aiEnabled,
  vaultUnlocked,
}: ResumeTailoringPanelProps) {
  const mountedRef = useRef(true);
  const draftGenRef = useRef(0);
  const coverGenRef = useRef(0);
  const copyTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const [clipboardError, setClipboardError] = useState<string | null>(null);

  const [copiedChecklist, setCopiedChecklist] = useState(false);
  const [aiInstructions, setAiInstructions] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiDraft, setAiDraft] = useState<GroundedAnswerDraftResult | null>(null);
  const [aiDraftText, setAiDraftText] = useState('');
  const [copiedDraft, setCopiedDraft] = useState(false);

  // Grounded Cover Letter & Offline Pitch Outline state
  const [copiedOutline, setCopiedOutline] = useState(false);
  const [coverLength, setCoverLength] = useState<CoverLetterLength>('concise');
  const [coverNote, setCoverNote] = useState('');
  const [coverBusy, setCoverBusy] = useState(false);
  const [coverError, setCoverError] = useState<string | null>(null);
  const [coverDraft, setCoverDraft] = useState<GroundedAnswerDraftResult | null>(null);
  const [coverDraftText, setCoverDraftText] = useState('');
  const [copiedCover, setCopiedCover] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const timer of Object.values(copyTimersRef.current)) {
        clearTimeout(timer);
      }
      copyTimersRef.current = {};
    };
  }, []);

  const copyWithFeedback = (key: string, text: string, setter: (v: boolean) => void): void => {
    setClipboardError(null);
    if (!navigator.clipboard?.writeText) {
      setClipboardError('Clipboard access is unavailable in this browser context.');
      return;
    }
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        if (!mountedRef.current) return;
        setter(true);
        const existing = copyTimersRef.current[key];
        if (existing) clearTimeout(existing);
        copyTimersRef.current[key] = setTimeout(() => {
          if (mountedRef.current) setter(false);
          delete copyTimersRef.current[key];
        }, 2000);
      })
      .catch(() => {
        if (mountedRef.current) {
          setClipboardError('Unable to write to clipboard. Select and copy manually.');
        }
      });
  };

  const plan = useMemo(() => buildGroundedTailoringPlan(report, job), [report, job]);
  const coverOutline = useMemo(() => buildOfflineCoverLetterOutline(report, job), [report, job]);

  // Clear job-specific user tone notes whenever navigating to a different job posting.
  useEffect(() => {
    setAiInstructions('');
    setCoverNote('');
  }, [job.id]);

  // Reset AI tailoring & cover letter drafts whenever job, analysis timestamp, resume, or vault lock state changes.
  useEffect(() => {
    draftGenRef.current += 1;
    coverGenRef.current += 1;
    for (const timer of Object.values(copyTimersRef.current)) {
      clearTimeout(timer);
    }
    copyTimersRef.current = {};
    setAiBusy(false);
    setAiError(null);
    setAiDraft(null);
    setAiDraftText('');
    setCopiedChecklist(false);
    setCopiedDraft(false);
    setCopiedOutline(false);
    setCoverBusy(false);
    setCoverError(null);
    setCoverDraft(null);
    setCoverDraftText('');
    setCopiedCover(false);
    setClipboardError(null);
  }, [job.id, report.analyzedAt, report.activeResumeId, vaultUnlocked]);

  const totalActionable = plan
    ? plan.verifiedProfileAdditions.length + plan.terminologyAlignments.length
    : 0;

  const handleCopyChecklist = (): void => {
    if (!plan) return;
    copyWithFeedback('checklist', plan.checklistMarkdown, setCopiedChecklist);
  };

  const handleGenerateTailoredDraft = async (): Promise<void> => {
    if (!plan || !vaultUnlocked || !aiEnabled) return;
    const gen = ++draftGenRef.current;
    setAiBusy(true);
    setAiError(null);
    setCopiedDraft(false);
    try {
      const res = await draftGroundedResumeTailoringBullets({
        job,
        plan,
        overrideResumeId: report.activeResumeId,
        userInstructions: aiInstructions,
      });
      if (!mountedRef.current || draftGenRef.current !== gen) return;
      if (res.ok) {
        setAiDraft(res.data);
        setAiDraftText(res.data.draft.draftText);
      } else {
        setAiError(res.error);
      }
    } catch (err) {
      if (mountedRef.current && draftGenRef.current === gen) {
        setAiError(err instanceof Error ? err.message : 'Failed to draft resume bullets.');
      }
    } finally {
      if (mountedRef.current && draftGenRef.current === gen) {
        setAiBusy(false);
      }
    }
  };

  const handleCopyOutline = (): void => {
    copyWithFeedback('outline', coverOutline.outlineMarkdown, setCopiedOutline);
  };

  const handleGenerateCoverLetter = async (): Promise<void> => {
    if (!vaultUnlocked || !aiEnabled) return;
    const gen = ++coverGenRef.current;
    setCoverBusy(true);
    setCoverError(null);
    setCopiedCover(false);
    try {
      const res = await draftGroundedCoverLetter({
        job,
        report,
        plan,
        length: coverLength,
        overrideResumeId: report.activeResumeId,
        userInstructions: coverNote,
      });
      if (!mountedRef.current || coverGenRef.current !== gen) return;
      if (res.ok) {
        setCoverDraft(res.data);
        setCoverDraftText(res.data.draft.draftText);
      } else {
        setCoverError(res.error);
      }
    } catch (err) {
      if (mountedRef.current && coverGenRef.current === gen) {
        setCoverError(err instanceof Error ? err.message : 'Failed to draft cover letter.');
      }
    } finally {
      if (mountedRef.current && coverGenRef.current === gen) {
        setCoverBusy(false);
      }
    }
  };

  return (
    <section
      aria-label="Grounded Resume Tailoring Assistant"
      className="flex flex-col gap-3 text-xs"
    >
      {clipboardError && (
        <div
          role="alert"
          className="rounded-lg bg-rose-500/10 px-2.5 py-2 text-xs text-rose-700 dark:text-rose-300"
        >
          {clipboardError}
        </div>
      )}

      {!plan ? (
        <div className="jf-group-padded text-xs">
          <div className="font-semibold">No Active Resume Selected</div>
          <p className="jf-muted mt-1 leading-relaxed">
            Import or select an active resume in the Dashboard to generate a resume tailoring
            checklist. You can still use the Cover Letter &amp; Role Pitch builder below using your
            verified Master Profile.
          </p>
        </div>
      ) : (
        <>
          {/* Header Summary Strip */}
          <div className="jf-group-padded flex flex-col gap-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="break-words text-sm font-semibold tracking-tight">
                  Tailor &ldquo;{plan.activeResumeName}&rdquo;
                </h3>
                <p className="jf-muted mt-0.5 leading-snug">
                  Strictly grounded in your verified Master Profile &amp; resume evidence.
                  {plan.potentialScoreLift
                    ? ` Up to +${plan.potentialScoreLift} pts estimate from verified profile data.`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={handleCopyChecklist}
                className="jf-btn-secondary shrink-0 px-2.5 py-1.5 text-xs"
              >
                {copiedChecklist ? (
                  <CheckIcon className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <CopyIcon className="h-3.5 w-3.5" />
                )}
                <span>{copiedChecklist ? 'Copied' : 'Checklist'}</span>
              </button>
            </div>

            {totalActionable === 0 && plan.honestGaps.length === 0 && (
              <p className="text-emerald-700 dark:text-emerald-400">
                Your active resume already directly evidences all extracted requirements for this
                job.
              </p>
            )}
          </div>

          {/* 1. Verified Master Profile Additions */}
          {plan.verifiedProfileAdditions.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <div className="px-1 text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                Add from Verified Profile ({plan.verifiedProfileAdditions.length})
              </div>
              <div className="jf-group divide-y jf-divider">
                {plan.verifiedProfileAdditions.map((item) => (
                  <div key={item.requirementId} className="px-3.5 py-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0 font-semibold">{item.requirementText}</span>
                      <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium capitalize text-emerald-800 dark:text-emerald-300">
                        {item.priority}
                      </span>
                    </div>
                    <p className="jf-muted mt-1 leading-snug">{item.recommendedAction}</p>
                    {item.masterProfileEvidence.length > 0 && (
                      <ul className="mt-2 space-y-1 border-l-2 border-emerald-500/40 pl-2.5">
                        {item.masterProfileEvidence.map((ev) => (
                          <li key={ev.evidenceId} className="jf-muted leading-snug">
                            <span className="font-medium text-[var(--jf-fg)]">[{ev.section}]</span>{' '}
                            {ev.excerpt}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 2. Terminology Alignments */}
          {plan.terminologyAlignments.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <div className="px-1 text-xs font-semibold uppercase tracking-wide text-sky-700 dark:text-sky-400">
                Clarify Phrasing ({plan.terminologyAlignments.length})
              </div>
              <div className="jf-group divide-y jf-divider">
                {plan.terminologyAlignments.map((item) => (
                  <div key={item.requirementId} className="px-3.5 py-2.5">
                    <div className="font-semibold">{item.requirementText}</div>
                    <p className="jf-muted mt-1 leading-snug">{item.suggestion}</p>
                    {item.resumeEvidence[0] && (
                      <div className="jf-muted mt-2 border-l-2 border-sky-500/40 pl-2.5 leading-snug">
                        <span className="font-medium text-[var(--jf-fg)]">
                          [{item.resumeEvidence[0].section}]
                        </span>{' '}
                        {item.resumeEvidence[0].excerpt}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 3. Honest Gaps */}
          {plan.honestGaps.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <div className="jf-muted px-1 text-xs font-semibold uppercase tracking-wide">
                Honest Gaps — Do Not Fabricate ({plan.honestGaps.length})
              </div>
              <div className="jf-group-padded">
                <p className="jf-muted leading-snug">
                  Not evidenced in your active resume or Master Profile. Only add if genuinely true.
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {plan.honestGaps.map((gap) => (
                    <span
                      key={gap.requirementId}
                      className="rounded-full bg-[var(--jf-surface-subtle)] px-2.5 py-0.5 text-xs font-medium"
                    >
                      {gap.requirementText}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Optional AI Grounded Bullet & Summary Drafter */}
          {aiEnabled && vaultUnlocked && totalActionable > 0 && (
            <div className="jf-group-padded flex flex-col gap-2.5">
              <div className="flex items-center gap-1.5 font-semibold">
                <SparklesIcon className="h-4 w-4 text-[var(--jf-accent)]" />
                <span>Draft Grounded Summary &amp; Bullets (AI)</span>
              </div>
              <input
                aria-label="Optional tailoring focus"
                maxLength={300}
                value={aiInstructions}
                onChange={(e) => setAiInstructions(e.target.value)}
                placeholder="Optional focus (e.g., concise 1-line bullets)"
                className="jf-input py-1.5 text-xs"
              />
              <button
                type="button"
                disabled={aiBusy}
                onClick={() => void handleGenerateTailoredDraft()}
                className="jf-btn-primary self-start px-3 py-1.5 text-xs"
              >
                {aiBusy ? 'Drafting Grounded Bullets...' : 'Draft Grounded Resume Bullets'}
              </button>

              {aiError && (
                <div
                  role="alert"
                  className="rounded-lg bg-rose-500/10 px-2.5 py-2 text-xs text-rose-700 dark:text-rose-300"
                >
                  {aiError}
                </div>
              )}

              {aiDraft && (
                <div className="flex flex-col gap-2 border-t jf-divider pt-2.5">
                  {aiDraft.warnings.length > 0 && (
                    <div
                      role="alert"
                      className="rounded-lg bg-rose-500/10 p-2 text-xs text-rose-700 dark:text-rose-300"
                    >
                      <strong>Grounding Notice:</strong>
                      <ul className="mt-1 list-disc pl-4">
                        {aiDraft.warnings.map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {aiDraft.draft.isIncomplete && (
                    <div className="rounded-lg bg-amber-500/12 p-2 text-xs text-amber-900 dark:text-amber-200">
                      <strong>Incomplete Draft — Review Needed</strong>
                      {aiDraft.draft.missingInformation.length > 0 && (
                        <ul className="mt-1 list-disc pl-4">
                          {aiDraft.draft.missingInformation.map((item, i) => (
                            <li key={i}>{item}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                  <textarea
                    aria-label="Editable tailored resume summary and bullets"
                    rows={6}
                    value={aiDraftText}
                    onChange={(e) => {
                      setAiDraftText(e.target.value);
                      setCopiedDraft(false);
                    }}
                    className="jf-input text-xs leading-relaxed"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="jf-muted truncate">
                      {aiDraft.providerLabel} · {aiDraft.draft.citedEvidenceIds.length} citation(s)
                    </span>
                    <button
                      type="button"
                      onClick={() => copyWithFeedback('draft', aiDraftText, setCopiedDraft)}
                      className="jf-btn-secondary shrink-0 px-2.5 py-1 text-xs"
                    >
                      {copiedDraft ? 'Copied' : 'Copy Bullets'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Grounded Cover Letter & "Why This Role?" Pitch (Offline Outline + Optional AI Draft) */}
      <div className="jf-group-padded flex flex-col gap-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="font-semibold">Cover Letter &amp; Role Pitch</div>
            <p className="jf-muted mt-0.5 leading-snug">
              Grounded strictly in {coverOutline.verifiedHighlights.length} verified match(es) —
              never fabricates skills or motivation.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyOutline}
            className="jf-btn-secondary shrink-0 px-2.5 py-1.5 text-xs"
          >
            {copiedOutline ? (
              <CheckIcon className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <CopyIcon className="h-3.5 w-3.5" />
            )}
            <span>{copiedOutline ? 'Copied' : 'Outline'}</span>
          </button>
        </div>

        {aiEnabled && vaultUnlocked && (
          <div className="flex flex-col gap-2 border-t jf-divider pt-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="jf-muted text-xs font-medium">Length:</span>
              <button
                type="button"
                aria-pressed={coverLength === 'concise'}
                onClick={() => setCoverLength('concise')}
                className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  coverLength === 'concise'
                    ? 'bg-[var(--jf-accent)] text-[var(--jf-accent-fg)]'
                    : 'bg-[var(--jf-surface-subtle)] text-[var(--jf-fg)]'
                }`}
              >
                Concise (~180w)
              </button>
              <button
                type="button"
                aria-pressed={coverLength === 'standard'}
                onClick={() => setCoverLength('standard')}
                className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  coverLength === 'standard'
                    ? 'bg-[var(--jf-accent)] text-[var(--jf-accent-fg)]'
                    : 'bg-[var(--jf-surface-subtle)] text-[var(--jf-fg)]'
                }`}
              >
                Standard (~300w)
              </button>
            </div>
            <input
              aria-label="Optional motivation or tone note"
              maxLength={300}
              value={coverNote}
              onChange={(e) => setCoverNote(e.target.value)}
              placeholder="Optional: why this company/team excites you, or tone..."
              className="jf-input py-1.5 text-xs"
            />
            <button
              type="button"
              disabled={coverBusy}
              onClick={() => void handleGenerateCoverLetter()}
              className="jf-btn-primary self-start px-3 py-1.5 text-xs"
            >
              <SparklesIcon className="h-3.5 w-3.5" />
              <span>{coverBusy ? 'Drafting Cover Letter...' : 'Draft Grounded Cover Letter'}</span>
            </button>

            {coverError && (
              <div
                role="alert"
                className="rounded-lg bg-rose-500/10 px-2.5 py-2 text-xs text-rose-700 dark:text-rose-300"
              >
                {coverError}
              </div>
            )}

            {coverDraft && (
              <div className="flex flex-col gap-2 border-t jf-divider pt-2.5">
                {coverDraft.warnings.length > 0 && (
                  <div
                    role="alert"
                    className="rounded-lg bg-rose-500/10 p-2 text-xs text-rose-700 dark:text-rose-300"
                  >
                    <strong>Grounding Notice:</strong>
                    <ul className="mt-1 list-disc pl-4">
                      {coverDraft.warnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {coverDraft.draft.isIncomplete && (
                  <div className="rounded-lg bg-amber-500/12 p-2 text-xs text-amber-900 dark:text-amber-200">
                    <strong>Incomplete Draft — Review Needed</strong>
                    {coverDraft.draft.missingInformation.length > 0 && (
                      <ul className="mt-1 list-disc pl-4">
                        {coverDraft.draft.missingInformation.map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                <textarea
                  aria-label="Editable grounded cover letter draft"
                  rows={8}
                  value={coverDraftText}
                  onChange={(e) => {
                    setCoverDraftText(e.target.value);
                    setCopiedCover(false);
                  }}
                  className="jf-input text-xs leading-relaxed"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="jf-muted truncate">
                    {coverDraft.providerLabel} · {coverDraft.draft.citedEvidenceIds.length}{' '}
                    citation(s)
                  </span>
                  <button
                    type="button"
                    onClick={() => copyWithFeedback('cover', coverDraftText, setCopiedCover)}
                    className="jf-btn-secondary shrink-0 px-2.5 py-1 text-xs"
                  >
                    {copiedCover ? 'Copied' : 'Copy Letter'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
