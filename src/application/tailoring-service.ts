import type { JobSnapshot } from '../domain/job/schemas';
import type { JobFitAnalysisReport } from '../domain/scoring/fit-scorer';
import {
  buildOfflineCoverLetterOutline,
  type ResumeTailoringPlan,
} from '../domain/tailoring/tailoring-planner';
import { draftGroundedApplicationAnswer, type GroundedAnswerDraftResult } from './ai-service';
import type { ServiceResult } from './profile-service';

/**
 * Generates editable, strictly evidence-grounded tailored resume bullets and a
 * short role summary by reusing JobFit's PII-redacted, Zod-validated AI drafting
 * pipeline (`draftGroundedApplicationAnswer`).
 *
 * Security & anti-fabrication invariant:
 * - Only verified Master Profile and active resume evidence IDs are supplied.
 * - Unaddressed gaps are explicitly passed as a "DO NOT CLAIM" boundary.
 * - Every returned `citedEvidenceIds` is checked against the supplied verified IDs.
 */
export async function draftGroundedResumeTailoringBullets(params: {
  job: JobSnapshot;
  plan: ResumeTailoringPlan;
  overrideResumeId?: string | null;
  userInstructions?: string;
  onDownloadProgress?: (loaded: number, total: number) => void;
}): Promise<ServiceResult<GroundedAnswerDraftResult>> {
  const { plan, job } = params;

  const additionsList = plan.verifiedProfileAdditions
    .slice(0, 6)
    .map((a) => a.requirementText.replace(/\s+/g, ' ').trim().slice(0, 60));

  const alignmentsList = plan.terminologyAlignments
    .slice(0, 4)
    .map((t) => t.requirementText.replace(/\s+/g, ' ').trim().slice(0, 60));

  const forbiddenGaps = plan.honestGaps
    .slice(0, 8)
    .map((g) => g.requirementText.replace(/\s+/g, ' ').trim().slice(0, 45));

  // Place fixed anti-fabrication rules FIRST so untrusted job strings can never
  // push them past the 1,450-character truncation boundary.
  const promptQuestion = [
    'Task: Draft plain-text resume tailoring updates: (1) a 2-sentence tailored summary, and (2) 3–5 copy-ready bullets using ONLY VERIFIED_EVIDENCE.',
    'Never claim any unverified qualifications listed under "doNotClaim".',
    JSON.stringify({
      resumeName: plan.activeResumeName.replace(/\s+/g, ' ').trim().slice(0, 55),
      targetRole: plan.jobTitle.replace(/\s+/g, ' ').trim().slice(0, 55),
      targetCompany: plan.company.replace(/\s+/g, ' ').trim().slice(0, 45),
      surfaceFromMasterProfile: additionsList,
      clarifyProvenSkills: alignmentsList,
      doNotClaim: forbiddenGaps,
    }),
  ]
    .join('\n')
    .slice(0, 1450);

  const combinedInstructions = [
    'Use active, concise resume bullet style. Ground EVERY skill, tool, employer, and outcome strictly in VERIFIED_EVIDENCE. Never invent metrics, dates, degrees, or unverified skills.',
    params.userInstructions?.trim().slice(0, 300) || '',
  ]
    .filter(Boolean)
    .join(' ');

  return draftGroundedApplicationAnswer({
    question: promptQuestion,
    job,
    overrideResumeId: params.overrideResumeId,
    userInstructions: combinedInstructions,
    onDownloadProgress: params.onDownloadProgress,
  });
}

export type CoverLetterLength = 'concise' | 'standard';

/**
 * Generates an editable, strictly evidence-grounded cover letter or "Why this role?"
 * pitch using JobFit's PII-redacted, Zod-validated AI drafting pipeline.
 * Unverified gaps are explicitly excluded; personal company motivation is marked
 * as an editable placeholder unless the user provides their own note.
 */
export async function draftGroundedCoverLetter(params: {
  job: JobSnapshot;
  report: JobFitAnalysisReport;
  plan?: ResumeTailoringPlan | null;
  length: CoverLetterLength;
  overrideResumeId?: string | null;
  userInstructions?: string;
  onDownloadProgress?: (loaded: number, total: number) => void;
}): Promise<ServiceResult<GroundedAnswerDraftResult>> {
  const outline = buildOfflineCoverLetterOutline(params.report, params.job);
  const wordTarget =
    params.length === 'concise'
      ? '160–200 words (2–3 short paragraphs)'
      : '260–340 words (3–4 paragraphs)';

  const verifiedList = outline.verifiedHighlights
    .slice(0, 5)
    .map((h) => h.requirementText.replace(/\s+/g, ' ').trim().slice(0, 60));

  // Derive forbidden gaps from plan when available, or directly from candidateFit when no active resume is selected.
  const forbiddenGaps = (
    params.plan
      ? params.plan.honestGaps.map((g) => g.requirementText)
      : params.report.candidateFit.evaluations
          .filter(
            (ev) =>
              ev.category !== 'eligibility' &&
              (ev.status === 'not_evidenced' || ev.status === 'contradicted'),
          )
          .map((ev) => ev.description)
  )
    .slice(0, 8)
    .map((g) => g.replace(/\s+/g, ' ').trim().slice(0, 45));

  // Fixed grounding & placeholder instructions come FIRST so they can never be truncated.
  const promptQuestion = [
    `Task: Draft a plain-text cover letter (${wordTarget}) grounded strictly in VERIFIED_EVIDENCE.`,
    'Never claim any unverified qualifications listed under "doNotClaim". If no personal company motivation is provided, include a short bracketed placeholder like [Insert 1 sentence on why this company/team excites you] instead of generic flattery.',
    JSON.stringify({
      targetRole: outline.jobTitle.replace(/\s+/g, ' ').trim().slice(0, 55),
      targetCompany: outline.company.replace(/\s+/g, ' ').trim().slice(0, 45),
      verifiedHighlights: verifiedList,
      doNotClaim: forbiddenGaps,
    }),
  ]
    .join('\n')
    .slice(0, 1450);

  const combinedInstructions = [
    'Write in clear, natural, human prose without clichés ("passionate rockstar", "synergy"). Never invent metrics, employers, years, or unverified skills.',
    params.userInstructions?.trim().slice(0, 300) || '',
  ]
    .filter(Boolean)
    .join(' ');

  return draftGroundedApplicationAnswer({
    question: promptQuestion,
    job: params.job,
    overrideResumeId: params.overrideResumeId,
    userInstructions: combinedInstructions,
    onDownloadProgress: params.onDownloadProgress,
  });
}
