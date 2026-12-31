import type { QualificationFitScore } from './fit-scorer';

export interface ResumeComparisonInput {
  resumeId: string;
  resumeName: string;
  updatedAt: string;
  score: QualificationFitScore;
}

export interface ResumeComparisonEntry {
  rank: number;
  resumeId: string;
  resumeName: string;
  isActive: boolean;
  isBestMatch: boolean;
  score: QualificationFitScore;
  effectiveRankScore: number;
  matchedCount: number;
  missingRequiredCount: number;
  unknownCount: number;
  uniqueStrengths: string[];
}

export interface MultiResumeComparisonReport {
  jobId: string;
  analyzedAt: string;
  comparedCount: number;
  bestResumeId: string | null;
  entries: ResumeComparisonEntry[];
}

function computeEffectiveRankScore(score: QualificationFitScore): number {
  if (score.status === 'insufficient_data') return -1;
  if (score.status === 'low_coverage' && score.scoreRange) {
    // Weight the conservative floor (75%) over the optimistic ceiling (25%) so
    // unverified resumes with zero matched items cannot outrank higher-coverage evidence.
    return Math.round((score.scoreRange[0] * 0.75 + score.scoreRange[1] * 0.25) * 10) / 10;
  }
  return score.pointScore ?? -1;
}

/**
 * Deterministically ranks multiple resumes against the same job posting and
 * identifies unique requirement strengths that differentiate each resume.
 *
 * Invariant: Each resume is scored strictly against its own isolated evidence
 * pool; Master Profile skills absent from a resume never inflate its rank.
 */
export function buildMultiResumeComparisonReport(params: {
  jobId: string;
  activeResumeId: string | null;
  analyzedAt: string;
  resumes: readonly ResumeComparisonInput[];
}): MultiResumeComparisonReport {
  if (params.resumes.length === 0) {
    return {
      jobId: params.jobId,
      analyzedAt: params.analyzedAt,
      comparedCount: 0,
      bestResumeId: null,
      entries: [],
    };
  }

  // Track which requirements are supported on each resume to surface unique advantages.
  const supportedByResume = new Map<string, Set<string>>();
  const descByReqId = new Map<string, string>();

  for (const item of params.resumes) {
    const supported = new Set<string>();
    for (const ev of item.score.evaluations) {
      descByReqId.set(ev.requirementId, ev.description);
      if (ev.status === 'fully_supported' || ev.status === 'partially_supported') {
        supported.add(ev.requirementId);
      }
    }
    supportedByResume.set(item.resumeId, supported);
  }

  const rawEntries = params.resumes.map((item) => {
    const matchedCount = item.score.evaluations.filter(
      (e) => e.status === 'fully_supported' || e.status === 'partially_supported',
    ).length;
    const missingRequiredCount = item.score.evaluations.filter(
      (e) =>
        (e.status === 'not_evidenced' || e.status === 'contradicted') && e.priority !== 'preferred',
    ).length;
    const unknownCount = item.score.evaluations.filter((e) => e.status === 'unknown').length;

    // A requirement is a "unique strength" if supported here and missing/unknown on at least one other resume.
    const ownSupported = supportedByResume.get(item.resumeId) ?? new Set<string>();
    const uniqueStrengths: string[] = [];
    if (params.resumes.length > 1) {
      for (const reqId of ownSupported) {
        const missingOnAnother = params.resumes.some(
          (other) =>
            other.resumeId !== item.resumeId && !supportedByResume.get(other.resumeId)?.has(reqId),
        );
        if (missingOnAnother) {
          const desc = descByReqId.get(reqId);
          if (desc) uniqueStrengths.push(desc);
        }
      }
    }
    uniqueStrengths.sort((a, b) => a.localeCompare(b));

    return {
      resumeId: item.resumeId,
      resumeName: item.resumeName,
      isActive: item.resumeId === params.activeResumeId,
      score: item.score,
      effectiveRankScore: computeEffectiveRankScore(item.score),
      matchedCount,
      missingRequiredCount,
      unknownCount,
      uniqueStrengths: uniqueStrengths.slice(0, 5),
    };
  });

  rawEntries.sort((a, b) => {
    // 1. Higher effective rank score first
    if (b.effectiveRankScore !== a.effectiveRankScore) {
      return b.effectiveRankScore - a.effectiveRankScore;
    }
    // 2. Higher evaluation coverage breaks ties
    if (b.score.coverage !== a.score.coverage) {
      return b.score.coverage - a.score.coverage;
    }
    // 3. Fewer missing required qualifications breaks ties
    if (a.missingRequiredCount !== b.missingRequiredCount) {
      return a.missingRequiredCount - b.missingRequiredCount;
    }
    // 4. Higher total matched requirements
    if (b.matchedCount !== a.matchedCount) {
      return b.matchedCount - a.matchedCount;
    }
    // 5. Deterministic alphabetical tie-breaker
    return a.resumeName.localeCompare(b.resumeName) || a.resumeId.localeCompare(b.resumeId);
  });

  const bestCandidate = rawEntries[0];
  const hasMeaningfulBest =
    bestCandidate !== undefined && bestCandidate.score.status !== 'insufficient_data';
  const bestResumeId = hasMeaningfulBest ? bestCandidate.resumeId : null;

  const entries: ResumeComparisonEntry[] = rawEntries.map((entry, idx) => ({
    ...entry,
    rank: idx + 1,
    isBestMatch: bestResumeId !== null && entry.resumeId === bestResumeId,
  }));

  return {
    jobId: params.jobId,
    analyzedAt: params.analyzedAt,
    comparedCount: entries.length,
    bestResumeId,
    entries,
  };
}
