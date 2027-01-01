import { z } from 'zod';
import type { JobSnapshot, RequirementCategory, UnscoredJobContextItem } from '../job/schemas';
import type { JobPreferences, MasterProfile, SeniorityLevel } from '../profile/schemas';
import type { ResumeRecord } from '../resume/schemas';
import {
  buildEvidencePoolFromMasterProfile,
  buildEvidencePoolFromResume,
  evaluateEligibility,
  evaluateRequirementsDeterministically,
  type EligibilityEvaluation,
  type MatchStatus,
  type RequirementEvaluation,
} from '../matching/deterministic-matcher';

export type ScoredCategory = Exclude<RequirementCategory, 'eligibility'>;

export const ScoringWeightsSchema = z
  .object({
    required_skills: z.number().min(0).max(100),
    experience_responsibilities: z.number().min(0).max(100),
    preferred_qualifications: z.number().min(0).max(100),
    education_certifications: z.number().min(0).max(100),
    other_required: z.number().min(0).max(100),
  })
  .refine(
    (w) =>
      w.required_skills +
        w.experience_responsibilities +
        w.preferred_qualifications +
        w.education_certifications +
        w.other_required >
      0,
    { message: 'At least one scoring category must have a positive weight.' },
  );

export type ScoringWeights = z.infer<typeof ScoringWeightsSchema>;

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  required_skills: 35,
  experience_responsibilities: 30,
  preferred_qualifications: 15,
  education_certifications: 10,
  other_required: 10,
};

const SCORED_CATEGORIES: readonly ScoredCategory[] = [
  'required_skills',
  'experience_responsibilities',
  'preferred_qualifications',
  'education_certifications',
  'other_required',
];

const STATUS_VALUE: Record<Exclude<MatchStatus, 'unknown'>, number> = {
  fully_supported: 1.0,
  partially_supported: 0.5,
  not_evidenced: 0.0,
  contradicted: 0.0,
};

export interface CategoryScoreBreakdown {
  category: ScoredCategory;
  configuredWeight: number;
  effectiveWeight: number;
  totalCount: number;
  evaluatedCount: number;
  unknownCount: number;
  categoryScore: number | null; // 0-100
}

export interface QualificationFitScore {
  status: 'scored' | 'low_coverage' | 'insufficient_data';
  pointScore: number | null;
  scoreRange: [number, number] | null;
  coverage: number; // 0 to 1
  categoryBreakdown: CategoryScoreBreakdown[];
  evaluations: RequirementEvaluation[];
}

export interface PreferenceDimensionResult {
  dimension:
    | 'workArrangement'
    | 'location'
    | 'compensation'
    | 'employmentType'
    | 'seniority'
    | 'experienceYears'
    | 'title'
    | 'industry'
    | 'travel';
  label: string;
  status: 'match' | 'partial' | 'mismatch' | 'unknown' | 'unconfigured';
  scoreValue: number | null;
  detail: string;
}

export interface PreferenceFitScore {
  score: number | null; // 0-100, null when evaluatedCount === 0
  evaluatedCount: number;
  unknownCount: number;
  unconfiguredCount: number;
  breakdown: PreferenceDimensionResult[];
}

export type AnalysisMode = 'deterministic' | 'semantic_hybrid' | 'llm_assisted';

export interface JobFitAnalysisReport {
  jobId: string;
  mode: AnalysisMode;
  providerId?: string;
  providerLabel?: string;
  model?: string;
  embeddingModelVersion?: string;
  analyzedAt: string;
  activeResumeId: string | null;
  activeResumeName: string | null;
  resumeFit: QualificationFitScore | null;
  candidateFit: QualificationFitScore;
  preferenceFit: PreferenceFitScore;
  eligibility: EligibilityEvaluation;
  resumeImprovementSuggestions: string[];
  skillsToLearn: string[];
  unscoredContext?: UnscoredJobContextItem[];
  limitations: string[];
}

/**
 * Pure deterministic qualification scorer implementing docs/scoring-rubric.md.
 * Handles absent-category weight redistribution, unknown coverage tracking,
 * score ranges when coverage < 80%, and division-by-zero degenerate states.
 */
export function scoreQualificationFit(
  evaluations: readonly RequirementEvaluation[],
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS,
): QualificationFitScore {
  const byCategory = new Map<ScoredCategory, RequirementEvaluation[]>();
  for (const cat of SCORED_CATEGORIES) byCategory.set(cat, []);
  for (const ev of evaluations) {
    if (ev.category === 'eligibility') continue;
    byCategory.get(ev.category)?.push(ev);
  }

  let presentWeightSum = 0;
  for (const cat of SCORED_CATEGORIES) {
    const items = byCategory.get(cat) ?? [];
    if (items.length > 0) {
      presentWeightSum += weights[cat];
    }
  }

  if (presentWeightSum <= 0) {
    return {
      status: 'insufficient_data',
      pointScore: null,
      scoreRange: null,
      coverage: 0,
      categoryBreakdown: SCORED_CATEGORIES.map((cat) => ({
        category: cat,
        configuredWeight: weights[cat],
        effectiveWeight: 0,
        totalCount: (byCategory.get(cat) ?? []).length,
        evaluatedCount: 0,
        unknownCount: (byCategory.get(cat) ?? []).filter((e) => e.status === 'unknown').length,
        categoryScore: null,
      })),
      evaluations: [...evaluations],
    };
  }

  let weightedCoverage = 0;
  let weightedMin = 0;
  let weightedMax = 0;
  let weightedPointNum = 0;
  let weightedPointDen = 0;

  const breakdown: CategoryScoreBreakdown[] = [];

  for (const cat of SCORED_CATEGORIES) {
    const items = byCategory.get(cat) ?? [];
    const total = items.length;
    if (total === 0) {
      breakdown.push({
        category: cat,
        configuredWeight: weights[cat],
        effectiveWeight: 0,
        totalCount: 0,
        evaluatedCount: 0,
        unknownCount: 0,
        categoryScore: null,
      });
      continue;
    }

    const effectiveWeight = weights[cat] / presentWeightSum;
    const evaluated = items.filter((i) => i.status !== 'unknown');
    const evalCount = evaluated.length;
    const unknownCount = total - evalCount;
    const sumVal = evaluated.reduce(
      (acc, i) => acc + STATUS_VALUE[i.status as Exclude<MatchStatus, 'unknown'>],
      0,
    );

    weightedCoverage += effectiveWeight * (evalCount / total);
    weightedMin += effectiveWeight * (sumVal / total);
    weightedMax += effectiveWeight * ((sumVal + unknownCount) / total);

    let categoryScore: number | null = null;
    if (evalCount > 0) {
      const catPoint = sumVal / evalCount;
      categoryScore = Math.round(catPoint * 100);
      weightedPointNum += effectiveWeight * catPoint;
      weightedPointDen += effectiveWeight;
    }

    breakdown.push({
      category: cat,
      configuredWeight: weights[cat],
      effectiveWeight: Math.round(effectiveWeight * 1000) / 1000,
      totalCount: total,
      evaluatedCount: evalCount,
      unknownCount,
      categoryScore,
    });
  }

  if (weightedCoverage <= 0 || weightedPointDen <= 0) {
    return {
      status: 'insufficient_data',
      pointScore: null,
      scoreRange: [0, 100],
      coverage: 0,
      categoryBreakdown: breakdown,
      evaluations: [...evaluations],
    };
  }

  const pointScore = Math.round((weightedPointNum / weightedPointDen) * 100);
  const scoreMin = Math.round(weightedMin * 100);
  const scoreMax = Math.round(weightedMax * 100);

  return {
    status: weightedCoverage < 0.8 ? 'low_coverage' : 'scored',
    pointScore,
    scoreRange: [scoreMin, scoreMax],
    coverage: Math.round(weightedCoverage * 1000) / 1000,
    categoryBreakdown: breakdown,
    evaluations: [...evaluations],
  };
}

const SENIORITY_ORDER: readonly SeniorityLevel[] = [
  'intern',
  'entry',
  'mid',
  'senior',
  'lead',
  'manager',
  'director',
  'executive',
];

function toAnnualAmount(amount: number, period: 'annual' | 'monthly' | 'hourly'): number {
  if (period === 'hourly') return amount * 2080;
  if (period === 'monthly') return amount * 12;
  return amount;
}

/**
 * Computes Preference Fit (0-100) evaluating ONLY dimensions configured by the
 * user AND present in the job posting. Zero penalty for unconfigured or missing data.
 */
export function scorePreferenceFit(
  job: JobSnapshot,
  preferences: JobPreferences | null,
): PreferenceFitScore {
  const breakdown: PreferenceDimensionResult[] = [];

  // 1. Work Arrangement
  if (!preferences || preferences.workArrangements.length === 0) {
    breakdown.push({
      dimension: 'workArrangement',
      label: 'Work Arrangement',
      status: 'unconfigured',
      scoreValue: null,
      detail: 'Not configured in preferences.',
    });
  } else if (job.workArrangement === 'unknown') {
    breakdown.push({
      dimension: 'workArrangement',
      label: 'Work Arrangement',
      status: 'unknown',
      scoreValue: null,
      detail: 'Not specified in job posting.',
    });
  } else if (preferences.workArrangements.includes(job.workArrangement)) {
    breakdown.push({
      dimension: 'workArrangement',
      label: 'Work Arrangement',
      status: 'match',
      scoreValue: 1.0,
      detail: `Matches preferred arrangement (${job.workArrangement}).`,
    });
  } else if (job.workArrangement === 'hybrid') {
    breakdown.push({
      dimension: 'workArrangement',
      label: 'Work Arrangement',
      status: 'partial',
      scoreValue: 0.5,
      detail: 'Job is hybrid (partial overlap with your remote/onsite preference).',
    });
  } else {
    breakdown.push({
      dimension: 'workArrangement',
      label: 'Work Arrangement',
      status: 'mismatch',
      scoreValue: 0.0,
      detail: `Job is ${job.workArrangement}; you prefer ${preferences.workArrangements.join(', ')}.`,
    });
  }

  // 2. Location
  if (!preferences || preferences.preferredLocations.length === 0) {
    breakdown.push({
      dimension: 'location',
      label: 'Location',
      status: 'unconfigured',
      scoreValue: null,
      detail: 'Not configured in preferences.',
    });
  } else if (!job.location && job.workArrangement !== 'remote') {
    breakdown.push({
      dimension: 'location',
      label: 'Location',
      status: 'unknown',
      scoreValue: null,
      detail: 'Location not specified in job posting.',
    });
  } else if (job.workArrangement === 'remote' && preferences.workArrangements.includes('remote')) {
    breakdown.push({
      dimension: 'location',
      label: 'Location',
      status: 'match',
      scoreValue: 1.0,
      detail: 'Remote role matches your remote preference.',
    });
  } else {
    const jobLoc = (job.location ?? '').trim().toLowerCase();
    if (!jobLoc) {
      breakdown.push({
        dimension: 'location',
        label: 'Location',
        status: 'unknown',
        scoreValue: null,
        detail: 'Specific job location not provided.',
      });
    } else {
      const matchedLoc = preferences.preferredLocations.some((loc) => {
        const normLoc = loc.trim().toLowerCase();
        if (!normLoc) return false;
        return jobLoc.includes(normLoc) || (jobLoc.length >= 3 && normLoc.includes(jobLoc));
      });
      if (matchedLoc) {
        breakdown.push({
          dimension: 'location',
          label: 'Location',
          status: 'match',
          scoreValue: 1.0,
          detail: `Matches preferred location (${job.location}).`,
        });
      } else if (
        preferences.willingToRelocate === 'yes' ||
        preferences.willingToRelocate === 'conditional'
      ) {
        breakdown.push({
          dimension: 'location',
          label: 'Location',
          status: 'partial',
          scoreValue: 0.5,
          detail: `Outside preferred locations (${job.location}), but open to relocation.`,
        });
      } else {
        breakdown.push({
          dimension: 'location',
          label: 'Location',
          status: 'mismatch',
          scoreValue: 0.0,
          detail: `Job location (${job.location}) is outside preferred locations.`,
        });
      }
    }
  }

  // 3. Compensation
  const prefComp = preferences?.compensation;
  const hasPrefComp =
    prefComp !== undefined && (prefComp.minimum !== undefined || prefComp.preferred !== undefined);
  if (!hasPrefComp) {
    breakdown.push({
      dimension: 'compensation',
      label: 'Compensation',
      status: 'unconfigured',
      scoreValue: null,
      detail: 'Not configured in preferences.',
    });
  } else if (
    !job.compensation ||
    (job.compensation.minAmount === undefined && job.compensation.maxAmount === undefined)
  ) {
    breakdown.push({
      dimension: 'compensation',
      label: 'Compensation',
      status: 'unknown',
      scoreValue: null,
      detail: 'Compensation not listed in job posting.',
    });
  } else if (
    job.compensation.currency &&
    prefComp.currency &&
    job.compensation.currency.toUpperCase() !== prefComp.currency.toUpperCase()
  ) {
    breakdown.push({
      dimension: 'compensation',
      label: 'Compensation',
      status: 'unknown',
      scoreValue: null,
      detail: `Currency mismatch (${job.compensation.currency} vs ${prefComp.currency}); reported as unknown.`,
    });
  } else {
    const jobMin =
      job.compensation.minAmount !== undefined
        ? toAnnualAmount(job.compensation.minAmount, job.compensation.period)
        : undefined;
    const jobMax =
      job.compensation.maxAmount !== undefined
        ? toAnnualAmount(job.compensation.maxAmount, job.compensation.period)
        : jobMin;
    const userMin =
      prefComp.minimum !== undefined
        ? toAnnualAmount(prefComp.minimum, prefComp.period)
        : undefined;
    const userPref =
      prefComp.preferred !== undefined
        ? toAnnualAmount(prefComp.preferred, prefComp.period)
        : userMin;

    if (jobMax !== undefined && userPref !== undefined && jobMax >= userPref) {
      breakdown.push({
        dimension: 'compensation',
        label: 'Compensation',
        status: 'match',
        scoreValue: 1.0,
        detail: `Posted range (${job.compensation.rawText ?? 'specified'}) meets your target.`,
      });
    } else if (jobMax !== undefined && userMin !== undefined && jobMax >= userMin) {
      breakdown.push({
        dimension: 'compensation',
        label: 'Compensation',
        status: 'partial',
        scoreValue: 0.5,
        detail: 'Posted range meets your minimum but is below your preferred target.',
      });
    } else {
      breakdown.push({
        dimension: 'compensation',
        label: 'Compensation',
        status: 'mismatch',
        scoreValue: 0.0,
        detail: 'Posted compensation is below your configured minimum.',
      });
    }
  }

  // 4. Employment Type
  if (!preferences || preferences.employmentTypes.length === 0) {
    breakdown.push({
      dimension: 'employmentType',
      label: 'Employment Type',
      status: 'unconfigured',
      scoreValue: null,
      detail: 'Not configured in preferences.',
    });
  } else if (job.employmentType === 'unknown') {
    breakdown.push({
      dimension: 'employmentType',
      label: 'Employment Type',
      status: 'unknown',
      scoreValue: null,
      detail: 'Not specified in job posting.',
    });
  } else if (preferences.employmentTypes.includes(job.employmentType)) {
    breakdown.push({
      dimension: 'employmentType',
      label: 'Employment Type',
      status: 'match',
      scoreValue: 1.0,
      detail: `Matches ${job.employmentType.replace('_', '-')}.`,
    });
  } else {
    breakdown.push({
      dimension: 'employmentType',
      label: 'Employment Type',
      status: 'mismatch',
      scoreValue: 0.0,
      detail: `Job is ${job.employmentType.replace('_', '-')}.`,
    });
  }

  // 5. Seniority
  if (!preferences || preferences.seniorityLevels.length === 0) {
    breakdown.push({
      dimension: 'seniority',
      label: 'Seniority',
      status: 'unconfigured',
      scoreValue: null,
      detail: 'Not configured in preferences.',
    });
  } else if (!job.seniority || !SENIORITY_ORDER.includes(job.seniority as SeniorityLevel)) {
    breakdown.push({
      dimension: 'seniority',
      label: 'Seniority',
      status: 'unknown',
      scoreValue: null,
      detail: 'Seniority not clearly identified in posting.',
    });
  } else {
    const jobIdx = SENIORITY_ORDER.indexOf(job.seniority as SeniorityLevel);
    const minDist = Math.min(
      ...preferences.seniorityLevels.map((lvl) => Math.abs(SENIORITY_ORDER.indexOf(lvl) - jobIdx)),
    );
    if (minDist === 0) {
      breakdown.push({
        dimension: 'seniority',
        label: 'Seniority',
        status: 'match',
        scoreValue: 1.0,
        detail: `Matches ${job.seniority} level.`,
      });
    } else if (minDist === 1) {
      breakdown.push({
        dimension: 'seniority',
        label: 'Seniority',
        status: 'partial',
        scoreValue: 0.5,
        detail: `Adjacent seniority (${job.seniority}).`,
      });
    } else {
      breakdown.push({
        dimension: 'seniority',
        label: 'Seniority',
        status: 'mismatch',
        scoreValue: 0.0,
        detail: `Seniority (${job.seniority}) differs from your target levels.`,
      });
    }
  }

  // 5b. Target Years-of-Experience Range (Q8=A: Exact = Match, ±1 yr = Partial, further = Mismatch)
  if (!preferences?.targetExperienceYears) {
    breakdown.push({
      dimension: 'experienceYears',
      label: 'Experience Range',
      status: 'unconfigured',
      scoreValue: null,
      detail: 'Not configured in preferences.',
    });
  } else {
    const reqYearsList = job.requirements
      .map((r) => r.constraints.minYearsExperience)
      .filter((y): y is number => typeof y === 'number' && Number.isFinite(y));
    if (reqYearsList.length === 0) {
      breakdown.push({
        dimension: 'experienceYears',
        label: 'Experience Range',
        status: 'unknown',
        scoreValue: null,
        detail: 'No minimum years of experience stated in posting.',
      });
    } else {
      const jobMinYears = Math.max(...reqYearsList);
      const { min, max } = preferences.targetExperienceYears;
      const rangeLabel = max === null ? `${min}+ yrs` : `${min}–${max} yrs`;
      const withinMin = jobMinYears >= min;
      const withinMax = max === null || jobMinYears <= max;

      if (withinMin && withinMax) {
        breakdown.push({
          dimension: 'experienceYears',
          label: 'Experience Range',
          status: 'match',
          scoreValue: 1.0,
          detail: `Posting asks for ${jobMinYears}+ yrs, inside your ${rangeLabel} target.`,
        });
      } else {
        const distance = !withinMin ? min - jobMinYears : jobMinYears - (max ?? jobMinYears);
        if (distance <= 1) {
          breakdown.push({
            dimension: 'experienceYears',
            label: 'Experience Range',
            status: 'partial',
            scoreValue: 0.5,
            detail: `Posting asks for ${jobMinYears}+ yrs (within 1 yr of your ${rangeLabel} target).`,
          });
        } else {
          breakdown.push({
            dimension: 'experienceYears',
            label: 'Experience Range',
            status: 'mismatch',
            scoreValue: 0.0,
            detail: `Posting asks for ${jobMinYears}+ yrs, outside your ${rangeLabel} target.`,
          });
        }
      }
    }
  }

  // 6. Role / Target Title
  if (!preferences || preferences.targetTitles.length === 0) {
    breakdown.push({
      dimension: 'title',
      label: 'Target Role / Title',
      status: 'unconfigured',
      scoreValue: null,
      detail: 'Not configured in preferences.',
    });
  } else if (!job.title) {
    breakdown.push({
      dimension: 'title',
      label: 'Target Role / Title',
      status: 'unknown',
      scoreValue: null,
      detail: 'Job title not detected.',
    });
  } else {
    const normTitle = job.title.toLowerCase();
    const exactMatch = preferences.targetTitles.some((t) => normTitle.includes(t.toLowerCase()));
    if (exactMatch) {
      breakdown.push({
        dimension: 'title',
        label: 'Target Role / Title',
        status: 'match',
        scoreValue: 1.0,
        detail: `Matches target title (${job.title}).`,
      });
    } else {
      const titleTokens = new Set(normTitle.split(/[^a-z0-9]+/).filter((w) => w.length > 2));
      const partial = preferences.targetTitles.some((t) =>
        t
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .some((w) => w.length > 2 && titleTokens.has(w)),
      );
      breakdown.push({
        dimension: 'title',
        label: 'Target Role / Title',
        status: partial ? 'partial' : 'mismatch',
        scoreValue: partial ? 0.5 : 0.0,
        detail: partial
          ? `Partial keyword overlap with "${job.title}".`
          : `"${job.title}" does not match your target titles.`,
      });
    }
  }

  // 7. Travel
  if (preferences?.maxTravelPercent === undefined) {
    breakdown.push({
      dimension: 'travel',
      label: 'Travel',
      status: 'unconfigured',
      scoreValue: null,
      detail: 'Not configured in preferences.',
    });
  } else if (job.travelPercent === undefined) {
    breakdown.push({
      dimension: 'travel',
      label: 'Travel',
      status: 'unknown',
      scoreValue: null,
      detail: 'Travel percentage not stated.',
    });
  } else if (job.travelPercent <= preferences.maxTravelPercent) {
    breakdown.push({
      dimension: 'travel',
      label: 'Travel',
      status: 'match',
      scoreValue: 1.0,
      detail: `${job.travelPercent}% travel is within your ${preferences.maxTravelPercent}% max.`,
    });
  } else {
    breakdown.push({
      dimension: 'travel',
      label: 'Travel',
      status: 'mismatch',
      scoreValue: 0.0,
      detail: `${job.travelPercent}% travel exceeds your ${preferences.maxTravelPercent}% max.`,
    });
  }

  const evaluated = breakdown.filter((b) => b.scoreValue !== null);
  const unknownCount = breakdown.filter((b) => b.status === 'unknown').length;
  const unconfiguredCount = breakdown.filter((b) => b.status === 'unconfigured').length;

  const score =
    evaluated.length === 0
      ? null
      : Math.round(
          (evaluated.reduce((sum, b) => sum + (b.scoreValue ?? 0), 0) / evaluated.length) * 100,
        );

  return {
    score,
    evaluatedCount: evaluated.length,
    unknownCount,
    unconfiguredCount,
    breakdown,
  };
}

export function analyzeJobFit(params: {
  job: JobSnapshot;
  activeResume: ResumeRecord | null;
  masterProfile: MasterProfile;
  preferences: JobPreferences | null;
  weights?: ScoringWeights;
  allowTransferableSkills?: boolean;
  referenceDate?: string;
}): JobFitAnalysisReport {
  const referenceDate = params.referenceDate ?? new Date().toISOString();
  const weights = params.weights ?? DEFAULT_SCORING_WEIGHTS;
  const matcherOptions = { allowTransferableSkills: Boolean(params.allowTransferableSkills) };

  const masterPool = buildEvidencePoolFromMasterProfile(params.masterProfile);
  const candidateEvals = evaluateRequirementsDeterministically(
    params.job.requirements,
    masterPool,
    referenceDate,
    matcherOptions,
  );
  const candidateFit = scoreQualificationFit(candidateEvals, weights);

  let resumeFit: QualificationFitScore | null = null;
  if (params.activeResume) {
    const resumePool = buildEvidencePoolFromResume(params.activeResume);
    const resumeEvals = evaluateRequirementsDeterministically(
      params.job.requirements,
      resumePool,
      referenceDate,
      matcherOptions,
    );
    resumeFit = scoreQualificationFit(resumeEvals, weights);
  }

  const preferenceFit = scorePreferenceFit(params.job, params.preferences);
  const eligibility = evaluateEligibility(params.job, params.preferences);

  // Suggest resume improvements where Master Profile supports a requirement
  // that is NOT evidenced on the currently selected resume.
  const resumeImprovementSuggestions: string[] = [];
  if (resumeFit) {
    const resumeEvalById = new Map(resumeFit.evaluations.map((e) => [e.requirementId, e]));
    for (const candEv of candidateFit.evaluations) {
      if (candEv.status !== 'fully_supported' && candEv.status !== 'partially_supported') continue;
      const resEv = resumeEvalById.get(candEv.requirementId);
      if (resEv && resEv.status === 'not_evidenced') {
        resumeImprovementSuggestions.push(
          `Highlight "${candEv.description}" on your active resume — it is verified in your Master Profile but absent from this resume.`,
        );
      }
    }
  }

  const resumeSupportedIds = new Set(
    (resumeFit?.evaluations ?? [])
      .filter((e) => e.status === 'fully_supported' || e.status === 'partially_supported')
      .map((e) => e.requirementId),
  );

  const skillsToLearn: string[] = [];
  for (const candEv of candidateFit.evaluations) {
    if (
      candEv.status === 'not_evidenced' &&
      !resumeSupportedIds.has(candEv.requirementId) &&
      (candEv.category === 'required_skills' || candEv.category === 'preferred_qualifications')
    ) {
      skillsToLearn.push(candEv.description);
    }
  }

  const limitations: string[] = [
    ...params.job.extractionWarnings,
    'Deterministic Level 1 matching checks canonical skills, aliases, dates, degrees, and credentials. Scores are transparent evidence summaries, not ATS scores or hiring probabilities.',
  ];
  if (!params.activeResume) {
    limitations.push(
      'No active resume selected — Resume Fit is unavailable until you import or select a resume.',
    );
  }

  return {
    jobId: params.job.id,
    mode: 'deterministic',
    analyzedAt: referenceDate,
    activeResumeId: params.activeResume?.id ?? null,
    activeResumeName: params.activeResume?.name ?? null,
    resumeFit,
    candidateFit,
    preferenceFit,
    eligibility,
    resumeImprovementSuggestions,
    skillsToLearn,
    unscoredContext: params.job.unscoredContext ?? [],
    limitations,
  };
}
