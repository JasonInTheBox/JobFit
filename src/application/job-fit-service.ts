import { localSubwordEmbeddingProvider } from '../ai/embeddings/local-subword-embedding-provider';
import { requestJobSnapshot } from '../browser/messaging/client';
import type { ExtensionError } from '../browser/messaging/protocol';
import {
  extractJobMetadataHints,
  extractJobRequirementsWithContext,
} from '../domain/job/requirement-extractor';
import type { JobSnapshot } from '../domain/job/schemas';
import {
  buildEvidencePoolFromMasterProfile,
  buildEvidencePoolFromResume,
  evaluateEligibility,
  evaluateRequirementsDeterministically,
} from '../domain/matching/deterministic-matcher';
import {
  applyHybridSemanticMatching,
  buildIndexableEvidenceDocuments,
  buildRequirementQueryText,
  DEFAULT_SEMANTIC_CONFIG,
  SemanticMatchingConfigSchema,
  type SemanticMatchingConfig,
} from '../domain/matching/hybrid-matcher';
import { createEmptyMasterProfile } from '../domain/profile/schemas';
import {
  analyzeJobFit,
  DEFAULT_SCORING_WEIGHTS,
  scorePreferenceFit,
  scoreQualificationFit,
  ScoringWeightsSchema,
  type JobFitAnalysisReport,
  type QualificationFitScore,
  type ScoringWeights,
} from '../domain/scoring/fit-scorer';
import {
  buildMultiResumeComparisonReport,
  type MultiResumeComparisonReport,
  type ResumeComparisonEntry,
  type ResumeComparisonInput,
} from '../domain/scoring/resume-comparator';
import {
  getOrComputeEvidenceEmbeddings,
  MASTER_PROFILE_EMBEDDING_SOURCE,
  resumeEmbeddingSourceId,
} from './embedding-service';
import {
  listResumeRecords,
  loadJobPreferences,
  loadMasterProfile,
  loadResumeRecord,
} from '../storage/repositories/vault-repository';
import { getSettings, updateSettings } from '../storage/settings-store';
import type { ServiceResult } from './profile-service';

export {
  DEFAULT_SCORING_WEIGHTS,
  DEFAULT_SEMANTIC_CONFIG,
  type JobFitAnalysisReport,
  type MultiResumeComparisonReport,
  type ResumeComparisonEntry,
  type ScoringWeights,
  type SemanticMatchingConfig,
};

export async function getScoringWeights(): Promise<ScoringWeights> {
  const settings = await getSettings();
  return settings.scoringWeights;
}

export async function saveScoringWeights(
  weights: ScoringWeights,
): Promise<ServiceResult<ScoringWeights>> {
  const parsed = ScoringWeightsSchema.safeParse(weights);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues.map((i) => i.message).join('; '),
    };
  }
  const updated = await updateSettings({ scoringWeights: parsed.data });
  return { ok: true, data: updated.scoringWeights };
}

export async function resetScoringWeights(): Promise<ScoringWeights> {
  const updated = await updateSettings({ scoringWeights: DEFAULT_SCORING_WEIGHTS });
  return updated.scoringWeights;
}

export async function getSemanticConfig(): Promise<SemanticMatchingConfig> {
  const settings = await getSettings();
  return settings.semanticConfig;
}

export async function saveSemanticConfig(
  config: SemanticMatchingConfig,
): Promise<ServiceResult<SemanticMatchingConfig>> {
  const parsed = SemanticMatchingConfigSchema.safeParse(config);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues.map((i) => i.message).join('; '),
    };
  }
  const updated = await updateSettings({ semanticConfig: parsed.data });
  return { ok: true, data: updated.semanticConfig };
}

export async function resetSemanticConfig(): Promise<SemanticMatchingConfig> {
  const updated = await updateSettings({ semanticConfig: DEFAULT_SEMANTIC_CONFIG });
  return updated.semanticConfig;
}

/**
 * Atomically validates and saves both scoring weights and Level 2 semantic
 * matching thresholds in a single storage write (prevents RMW races).
 */
export async function saveJobFitScoringSettings(
  weights: ScoringWeights,
  semanticConfig: SemanticMatchingConfig,
): Promise<
  ServiceResult<{ scoringWeights: ScoringWeights; semanticConfig: SemanticMatchingConfig }>
> {
  const parsedW = ScoringWeightsSchema.safeParse(weights);
  if (!parsedW.success) {
    return { ok: false, error: parsedW.error.issues.map((i) => i.message).join('; ') };
  }
  const parsedS = SemanticMatchingConfigSchema.safeParse(semanticConfig);
  if (!parsedS.success) {
    return { ok: false, error: parsedS.error.issues.map((i) => i.message).join('; ') };
  }
  const updated = await updateSettings({
    scoringWeights: parsedW.data,
    semanticConfig: parsedS.data,
  });
  return {
    ok: true,
    data: { scoringWeights: updated.scoringWeights, semanticConfig: updated.semanticConfig },
  };
}

export async function resetJobFitScoringSettings(): Promise<{
  scoringWeights: ScoringWeights;
  semanticConfig: SemanticMatchingConfig;
}> {
  const updated = await updateSettings({
    scoringWeights: DEFAULT_SCORING_WEIGHTS,
    semanticConfig: DEFAULT_SEMANTIC_CONFIG,
  });
  return {
    scoringWeights: updated.scoringWeights,
    semanticConfig: updated.semanticConfig,
  };
}

export async function extractJobFromActiveTab(
  tabId?: number,
): Promise<{ ok: true; data: JobSnapshot } | { ok: false; error: ExtensionError }> {
  return requestJobSnapshot(tabId);
}

export function buildManualJobSnapshot(input: {
  rawDescription: string;
  title?: string;
  company?: string;
  location?: string;
  sourceUrl?: string;
  existing?: JobSnapshot | null;
}): JobSnapshot {
  const now = new Date().toISOString();
  const hints = extractJobMetadataHints(input.rawDescription, input.title);
  const extracted = extractJobRequirementsWithContext(input.rawDescription);
  return {
    schemaVersion: 1,
    id: input.existing?.id ?? `job_${crypto.randomUUID().slice(0, 10)}`,
    sourceUrl: input.sourceUrl ?? input.existing?.sourceUrl,
    platform: input.existing?.platform ?? 'manual',
    extractionMethod: input.existing ? input.existing.extractionMethod : 'manual_paste',
    title: input.title?.trim() || undefined,
    company: input.company?.trim() || undefined,
    location: input.location?.trim() || undefined,
    workArrangement: hints.workArrangement,
    employmentType: hints.employmentType,
    seniority: hints.seniority,
    travelPercent: hints.travelPercent,
    applyByDate: hints.applyByDate ?? input.existing?.applyByDate,
    compensation: hints.compensation ?? input.existing?.compensation,
    rawDescription: input.rawDescription,
    requirements: extracted.requirements,
    unscoredContext: extracted.unscoredContext,
    extractionWarnings: [],
    extractedAt: now,
  };
}

export async function runDeterministicJobFitAnalysis(
  job: JobSnapshot,
  overrideResumeId?: string | null,
): Promise<ServiceResult<JobFitAnalysisReport>> {
  try {
    const [settings, masterProfile, preferences] = await Promise.all([
      getSettings(),
      loadMasterProfile(),
      loadJobPreferences(),
    ]);

    const resumeId = overrideResumeId !== undefined ? overrideResumeId : settings.activeResumeId;
    const activeResume = resumeId ? await loadResumeRecord(resumeId) : null;

    const report = analyzeJobFit({
      job,
      activeResume,
      masterProfile: masterProfile ?? createEmptyMasterProfile(),
      preferences,
      weights: settings.scoringWeights,
      allowTransferableSkills: settings.semanticConfig.allowTransferableSkills,
      referenceDate: new Date().toISOString(),
    });

    return { ok: true, data: report };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to run job fit analysis.',
    };
  }
}

/**
 * Primary 100%-local Job Fit analyzer (zero external AI API required).
 * Runs Level 1 deterministic matching, then—when local semantic matching is
 * enabled—augments `unknown` narrative responsibilities using Level 2 hybrid
 * BM25 + cached local embeddings without ever overriding strict skill/credential
 * deterministic checks.
 */
export async function runLocalJobFitAnalysis(
  job: JobSnapshot,
  overrideResumeId?: string | null,
): Promise<ServiceResult<JobFitAnalysisReport>> {
  try {
    const [settings, masterProfileRaw, preferences] = await Promise.all([
      getSettings(),
      loadMasterProfile(),
      loadJobPreferences(),
    ]);

    const masterProfile = masterProfileRaw ?? createEmptyMasterProfile();
    const resumeId = overrideResumeId !== undefined ? overrideResumeId : settings.activeResumeId;
    const activeResume = resumeId ? await loadResumeRecord(resumeId) : null;
    const now = new Date().toISOString();

    const matcherOptions = {
      allowTransferableSkills: settings.semanticConfig.allowTransferableSkills,
    };

    if (!settings.semanticConfig.enabled) {
      return {
        ok: true,
        data: analyzeJobFit({
          job,
          activeResume,
          masterProfile,
          preferences,
          weights: settings.scoringWeights,
          allowTransferableSkills: settings.semanticConfig.allowTransferableSkills,
          referenceDate: now,
        }),
      };
    }

    const provider = localSubwordEmbeddingProvider;
    const reqTexts = job.requirements.map((r) =>
      buildRequirementQueryText(r.normalizedDescription, r.sourceText),
    );
    const reqVecArray = reqTexts.length > 0 ? await provider.embed(reqTexts) : [];
    const requirementVectors = new Map<string, Float32Array>();
    for (let i = 0; i < job.requirements.length; i++) {
      const vec = reqVecArray[i];
      if (vec) requirementVectors.set(job.requirements[i]!.id, vec);
    }

    // 1. Candidate Fit (Master Profile pool only)
    const masterPool = buildEvidencePoolFromMasterProfile(masterProfile);
    const masterDocs = buildIndexableEvidenceDocuments(masterPool);
    const masterEmbeds = await getOrComputeEvidenceEmbeddings({
      sourceId: MASTER_PROFILE_EMBEDDING_SOURCE,
      documents: masterDocs,
      provider,
    });
    const baseCandidateEvals = evaluateRequirementsDeterministically(
      job.requirements,
      masterPool,
      now,
      matcherOptions,
    );
    const hybridCandidate = applyHybridSemanticMatching({
      baseEvaluations: baseCandidateEvals,
      documents: masterDocs,
      requirementVectors,
      documentVectors: masterEmbeds.vectors,
      config: settings.semanticConfig,
    });
    const candidateFit = scoreQualificationFit(
      hybridCandidate.evaluations,
      settings.scoringWeights,
    );

    // 2. Resume Fit (Active Resume pool ONLY — strictly isolated from Master Profile)
    let resumeFit: QualificationFitScore | null = null;
    let totalCacheHits = masterEmbeds.cacheHits;
    let totalCacheMisses = masterEmbeds.cacheMisses;

    if (activeResume) {
      const resumePool = buildEvidencePoolFromResume(activeResume);
      const resumeDocs = buildIndexableEvidenceDocuments(resumePool);
      const resumeEmbeds = await getOrComputeEvidenceEmbeddings({
        sourceId: resumeEmbeddingSourceId(activeResume.id),
        documents: resumeDocs,
        provider,
      });
      totalCacheHits += resumeEmbeds.cacheHits;
      totalCacheMisses += resumeEmbeds.cacheMisses;

      const baseResumeEvals = evaluateRequirementsDeterministically(
        job.requirements,
        resumePool,
        now,
        matcherOptions,
      );
      const hybridResume = applyHybridSemanticMatching({
        baseEvaluations: baseResumeEvals,
        documents: resumeDocs,
        requirementVectors,
        documentVectors: resumeEmbeds.vectors,
        config: settings.semanticConfig,
      });
      resumeFit = scoreQualificationFit(hybridResume.evaluations, settings.scoringWeights);
    }

    const resumeImprovementSuggestions: string[] = [];
    if (resumeFit) {
      const resumeEvalById = new Map(resumeFit.evaluations.map((e) => [e.requirementId, e]));
      for (const candEv of candidateFit.evaluations) {
        if (candEv.status !== 'fully_supported' && candEv.status !== 'partially_supported') {
          continue;
        }
        const resEv = resumeEvalById.get(candEv.requirementId);
        if (
          resEv &&
          (resEv.status === 'not_evidenced' ||
            (resEv.status === 'unknown' && resEv.isNarrativeResponsibility))
        ) {
          resumeImprovementSuggestions.push(
            candEv.method === 'semantic_hybrid'
              ? `Consider adding your related Master Profile experience for "${candEv.description}" to your active resume.`
              : `Highlight "${candEv.description}" on your active resume — it is verified in your Master Profile but absent from this resume.`,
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
      ...job.extractionWarnings,
      `Hybrid Local Level 1 + Level 2 matching (${provider.modelVersion}; embedding cache: ${totalCacheHits} hit, ${totalCacheMisses} computed). Semantic similarity surfaces candidate excerpts and yields at most partial support on narrative requirements—it never overrides strict technical or credential checks.`,
    ];
    if (!activeResume) {
      limitations.push(
        'No active resume selected — Resume Fit is unavailable until you import or select a resume.',
      );
    }

    return {
      ok: true,
      data: {
        jobId: job.id,
        mode: 'semantic_hybrid',
        embeddingModelVersion: provider.modelVersion,
        analyzedAt: now,
        activeResumeId: activeResume?.id ?? null,
        activeResumeName: activeResume?.name ?? null,
        resumeFit,
        candidateFit,
        preferenceFit: scorePreferenceFit(job, preferences),
        eligibility: evaluateEligibility(job, preferences),
        resumeImprovementSuggestions,
        skillsToLearn,
        unscoredContext: job.unscoredContext ?? [],
        limitations,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to run local hybrid job fit analysis.',
    };
  }
}

/**
 * Evaluates every saved resume in the encrypted vault against the given job
 * posting (100% locally using Level 1 + optional Level 2 hybrid matching with
 * shared requirement embeddings) and ranks them from strongest to weakest fit.
 */
export async function compareAllResumesForJob(
  job: JobSnapshot,
  overrideActiveResumeId?: string | null,
): Promise<ServiceResult<MultiResumeComparisonReport>> {
  try {
    const [settings, resumes] = await Promise.all([getSettings(), listResumeRecords()]);
    const now = new Date().toISOString();
    const activeResumeId =
      overrideActiveResumeId !== undefined ? overrideActiveResumeId : settings.activeResumeId;

    if (resumes.length === 0) {
      return {
        ok: true,
        data: buildMultiResumeComparisonReport({
          jobId: job.id,
          activeResumeId,
          analyzedAt: now,
          resumes: [],
        }),
      };
    }

    const provider = localSubwordEmbeddingProvider;
    const requirementVectors = new Map<string, Float32Array>();
    if (settings.semanticConfig.enabled && job.requirements.length > 0) {
      const reqTexts = job.requirements.map((r) =>
        buildRequirementQueryText(r.normalizedDescription, r.sourceText),
      );
      const reqVecArray = await provider.embed(reqTexts);
      for (let i = 0; i < job.requirements.length; i++) {
        const vec = reqVecArray[i];
        if (vec) requirementVectors.set(job.requirements[i]!.id, vec);
      }
    }

    const compared: ResumeComparisonInput[] = [];
    for (const resume of resumes) {
      const resumePool = buildEvidencePoolFromResume(resume);
      const baseEvals = evaluateRequirementsDeterministically(job.requirements, resumePool, now, {
        allowTransferableSkills: settings.semanticConfig.allowTransferableSkills,
      });

      let finalEvals = baseEvals;
      if (settings.semanticConfig.enabled) {
        const resumeDocs = buildIndexableEvidenceDocuments(resumePool);
        const resumeEmbeds = await getOrComputeEvidenceEmbeddings({
          sourceId: resumeEmbeddingSourceId(resume.id),
          documents: resumeDocs,
          provider,
        });
        const hybrid = applyHybridSemanticMatching({
          baseEvaluations: baseEvals,
          documents: resumeDocs,
          requirementVectors,
          documentVectors: resumeEmbeds.vectors,
          config: settings.semanticConfig,
        });
        finalEvals = hybrid.evaluations;
      }

      compared.push({
        resumeId: resume.id,
        resumeName: resume.name,
        updatedAt: resume.updatedAt,
        score: scoreQualificationFit(finalEvals, settings.scoringWeights),
      });
    }

    return {
      ok: true,
      data: buildMultiResumeComparisonReport({
        jobId: job.id,
        activeResumeId,
        analyzedAt: now,
        resumes: compared,
      }),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to compare saved resumes.',
    };
  }
}
