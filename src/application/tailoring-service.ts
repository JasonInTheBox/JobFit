import type { JobSnapshot } from '../domain/job/schemas';
import type { ResumeTailoringPlan } from '../domain/tailoring/tailoring-planner';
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
    .map((a) => `- ${a.requirementText.slice(0, 70)}`)
    .join('\n');

  const alignmentsList = plan.terminologyAlignments
    .slice(0, 4)
    .map((t) => `- ${t.requirementText.slice(0, 70)}`)
    .join('\n');

  const forbiddenGaps = plan.honestGaps
    .slice(0, 8)
    .map((g) => g.requirementText.slice(0, 50))
    .join(', ');

  const promptQuestion = [
    `Draft a concise, grounded resume tailoring update for "${plan.activeResumeName.slice(0, 60)}" targeting "${plan.jobTitle.slice(0, 60)}" at "${plan.company.slice(0, 50)}".`,
    'Output plain text with: (1) a 2-sentence tailored summary, and (2) 3-5 copy-ready bullets using ONLY VERIFIED_EVIDENCE.',
    additionsList ? `Surface from verified Master Profile:\n${additionsList}` : '',
    alignmentsList ? `Clarify job terminology for proven skills:\n${alignmentsList}` : '',
    forbiddenGaps ? `DO NOT claim these unverified gaps: ${forbiddenGaps}` : '',
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 1450);

  const combinedInstructions = [
    'Use active, concise resume bullet style. Ground EVERY skill, tool, employer, and outcome strictly in VERIFIED_EVIDENCE. Never invent metrics, dates, degrees, or unverified skills.',
    params.userInstructions?.trim() || '',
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
