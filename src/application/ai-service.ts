import { localSubwordEmbeddingProvider } from '../ai/embeddings/local-subword-embedding-provider';
import type { EvidencePromptItem, RequirementPromptItem } from '../ai/prompts/builders';
import { chromeBuiltInProvider } from '../ai/providers/chrome-builtin-provider';
import { DEFAULT_GEMINI_BASE_URL } from '../ai/providers/gemini-provider';
import { DEFAULT_COMPANION_ENDPOINT } from '../ai/providers/local-companion-provider';
import { DEFAULT_OLLAMA_BASE_URL } from '../ai/providers/ollama-provider';
import { DEFAULT_OPENAI_COMPATIBLE_BASE_URL } from '../ai/providers/openai-compatible-provider';
import { DEFAULT_OPENAI_BASE_URL } from '../ai/providers/openai-provider';
import {
  getNormalizedEndpointOrigin,
  getRequiredEndpointOriginPattern,
  isRemoteDirectCloudConfig,
  resolveAIProvider,
} from '../ai/providers/registry';
import {
  redactPiiFromText,
  sanitizeFieldsForAIClassification,
  sanitizeUntrustedText,
  validateAnswerDraftOutputs,
  validateExtractedRequirements,
  validateRequirementEvaluationOutputs,
} from '../ai/sanitizer';
import {
  AIProviderConfigSchema,
  type AIAnswerDraftResponse,
  type AIAvailabilityResult,
  type AIFieldClassificationResponse,
  type AIProviderConfig,
  type AIProviderId,
  type AIRequirementEvaluationResponse,
  type AIRequirementExtractionResponse,
} from '../ai/schemas';
import {
  requestAICheckAvailability,
  requestAIClassifyFields,
  requestAIDraftAnswer,
  requestAIEvaluateRequirements,
  requestAIExtractRequirements,
} from '../browser/messaging/client';
import { matchOptionValue, resolveProfileFieldValue } from '../domain/autofill/planner';
import { checkAutofillFieldSafety } from '../domain/autofill/safety';
import type {
  AutofillPlannedAction,
  CanonicalProfileField,
  ScannedFieldMetadata,
} from '../domain/autofill/types';
import {
  isCompanySpecificFutureDutyLine,
  isCompensationOrBoilerplateLine,
  isRoutineWorkplacePracticeLine,
  isSoftTraitOrValueLine,
  stableContextId,
} from '../domain/job/requirement-extractor';
import type {
  AtomicRequirement,
  JobSnapshot,
  RequirementCategory,
  UnscoredJobContextItem,
} from '../domain/job/schemas';
import {
  canonicalizeSkillName,
  extractKnownSkillKeysFromText,
} from '../domain/matching/skill-aliases';
import {
  buildEvidencePoolFromMasterProfile,
  buildEvidencePoolFromResume,
  evaluateEligibility,
  evaluateRequirementsDeterministically,
  type CandidateEvidencePool,
  type RequirementEvaluation,
  type SupportingEvidenceSnippet,
} from '../domain/matching/deterministic-matcher';
import {
  applyHybridSemanticMatching,
  buildIndexableEvidenceDocuments,
  buildRequirementQueryText,
  type SemanticMatchingConfig,
} from '../domain/matching/hybrid-matcher';
import { createEmptyMasterProfile, type MasterProfile } from '../domain/profile/schemas';
import {
  scorePreferenceFit,
  scoreQualificationFit,
  type JobFitAnalysisReport,
  type QualificationFitScore,
} from '../domain/scoring/fit-scorer';
import {
  deleteProviderCredential,
  hasProviderCredential,
  loadJobPreferences,
  loadMasterProfile,
  loadResumeRecord,
  saveProviderCredential,
} from '../storage/repositories/vault-repository';
import { getSettings, updateSettings } from '../storage/settings-store';
import {
  getOrComputeEvidenceEmbeddings,
  MASTER_PROFILE_EMBEDDING_SOURCE,
  resumeEmbeddingSourceId,
} from './embedding-service';
import { runLocalJobFitAnalysis } from './job-fit-service';
import type { ServiceResult } from './profile-service';

export {
  DEFAULT_COMPANION_ENDPOINT,
  DEFAULT_GEMINI_BASE_URL,
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENAI_COMPATIBLE_BASE_URL,
  getNormalizedEndpointOrigin,
  getRequiredEndpointOriginPattern,
  isRemoteDirectCloudConfig,
};

const BOOLEAN_CHECKBOX_FIELDS = new Set<CanonicalProfileField>([
  'preferences.workAuthorized',
  'preferences.requiresSponsorship',
  'preferences.willingToRelocate',
  'experience.isCurrent',
]);

export async function getAIConfig(): Promise<AIProviderConfig> {
  const settings = await getSettings();
  return settings.aiConfig;
}

export async function hasEndpointHostPermission(config: AIProviderConfig): Promise<boolean> {
  const pattern = getRequiredEndpointOriginPattern(config);
  if (!pattern) return config.providerId === 'disabled' || config.providerId === 'chrome_builtin';
  if (typeof chrome === 'undefined' || !chrome.permissions?.contains) return true;
  return chrome.permissions.contains({ origins: [pattern] });
}

export async function requestEndpointHostPermission(config: AIProviderConfig): Promise<boolean> {
  const pattern = getRequiredEndpointOriginPattern(config);
  if (!pattern) return config.providerId === 'disabled' || config.providerId === 'chrome_builtin';
  if (typeof chrome === 'undefined' || !chrome.permissions?.request) return false;
  return chrome.permissions.request({ origins: [pattern] });
}

export async function saveAIConfig(
  nextConfig: AIProviderConfig,
): Promise<ServiceResult<AIProviderConfig>> {
  const parsed = AIProviderConfigSchema.safeParse(nextConfig);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues.map((i) => i.message).join('; '),
    };
  }

  const previous = (await getSettings()).aiConfig;
  const prevOrigin = getRequiredEndpointOriginPattern(previous);
  const nextOrigin = getRequiredEndpointOriginPattern(parsed.data);

  const updated = await updateSettings({ aiConfig: parsed.data });

  // Revoke unused optional AI endpoint host permission when switching or disabling providers.
  if (
    prevOrigin &&
    prevOrigin !== nextOrigin &&
    typeof chrome !== 'undefined' &&
    chrome.permissions?.remove
  ) {
    try {
      await chrome.permissions.remove({ origins: [prevOrigin] });
    } catch {
      // Best-effort revocation; do not block saving settings.
    }
  }

  return { ok: true, data: updated.aiConfig };
}

export async function saveAICredential(
  providerId: Exclude<AIProviderId, 'disabled' | 'chrome_builtin'>,
  secret: string,
  boundOrigin?: string,
): Promise<ServiceResult<{ saved: true }>> {
  try {
    await saveProviderCredential(providerId, secret, boundOrigin);
    return { ok: true, data: { saved: true } };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to save encrypted credential.',
    };
  }
}

export async function clearAICredential(
  providerId: Exclude<AIProviderId, 'disabled' | 'chrome_builtin'>,
): Promise<ServiceResult<{ cleared: true }>> {
  try {
    await deleteProviderCredential(providerId);
    return { ok: true, data: { cleared: true } };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to clear credential.',
    };
  }
}

export async function checkHasAICredential(
  providerId: Exclude<AIProviderId, 'disabled' | 'chrome_builtin'>,
  expectedOrigin?: string,
): Promise<boolean> {
  try {
    return await hasProviderCredential(providerId, expectedOrigin);
  } catch {
    return false;
  }
}

export async function testAIConnection(): Promise<ServiceResult<AIAvailabilityResult>> {
  const config = await getAIConfig();
  if (config.providerId === 'disabled') {
    return {
      ok: true,
      data: {
        providerId: 'disabled',
        state: 'not_configured',
        model: config.model,
        message: 'AI integration is disabled. Core JobFit features run deterministically offline.',
      },
    };
  }

  // Run Chrome Built-in AI checks directly in the UI window context where
  // global `LanguageModel` is exposed and user gesture activation is preserved.
  if (config.providerId === 'chrome_builtin') {
    const result = await chromeBuiltInProvider.checkAvailability({ config });
    return { ok: true, data: result };
  }

  const res = await requestAICheckAvailability();
  if (!res.ok) {
    return { ok: false, error: res.error.message };
  }
  return { ok: true, data: res.data };
}

interface BuiltEvidenceBundle {
  promptItems: EvidencePromptItem[];
  snippetById: Map<string, SupportingEvidenceSnippet>;
}

/**
 * Builds the exact bounded set of PII-redacted evidence items sent to the LLM
 * alongside a lookup map of ONLY those supplied IDs.
 *
 * When `prioritizedIds` is supplied (from Phase 6 hybrid BM25 + semantic
 * retrieval), top-ranked evidence items are placed FIRST so long resumes do
 * not truncate high-signal excerpts before sending to Level 3 AI.
 */
function buildSuppliedEvidenceBundle(
  pool: CandidateEvidencePool,
  masterProfile: MasterProfile,
  maxItems = 80,
  prioritizedScores?: ReadonlyMap<string, number>,
): BuiltEvidenceBundle {
  const promptItems: EvidencePromptItem[] = [];
  const snippetById = new Map<string, SupportingEvidenceSnippet>();
  const allDocs = buildIndexableEvidenceDocuments(pool);

  const orderedDocs = prioritizedScores?.size
    ? [
        ...allDocs
          .filter((d) => prioritizedScores.has(d.id))
          .sort((a, b) => (prioritizedScores.get(b.id) ?? 0) - (prioritizedScores.get(a.id) ?? 0)),
        ...allDocs.filter((d) => !prioritizedScores.has(d.id)),
      ]
    : allDocs;

  for (const doc of orderedDocs) {
    if (promptItems.length >= maxItems || snippetById.has(doc.id)) continue;
    const redacted = redactPiiFromText(doc.text, masterProfile, 1000);
    if (!redacted) continue;
    promptItems.push({ id: doc.id, section: doc.section, excerpt: redacted });
    snippetById.set(doc.id, {
      evidenceId: doc.id,
      section: doc.section,
      excerpt: doc.text.slice(0, 400),
      pageNumber: doc.pageNumber,
    });
  }

  return { promptItems, snippetById };
}

async function computeHybridPrioritization(params: {
  sourceId: string;
  pool: CandidateEvidencePool;
  baseEvaluations: readonly RequirementEvaluation[];
  requirementVectors?: ReadonlyMap<string, Float32Array>;
  semanticConfig: SemanticMatchingConfig;
}): Promise<{
  fallbackEvaluations: RequirementEvaluation[];
  prioritizedScores: Map<string, number>;
}> {
  const prioritizedScores = new Map<string, number>();
  const docs = buildIndexableEvidenceDocuments(params.pool);
  if (docs.length === 0) {
    return { fallbackEvaluations: [...params.baseEvaluations], prioritizedScores };
  }

  let documentVectors: Map<string, Float32Array> | undefined;
  if (params.semanticConfig.enabled && params.requirementVectors?.size) {
    const embeds = await getOrComputeEvidenceEmbeddings({
      sourceId: params.sourceId,
      documents: docs,
      provider: localSubwordEmbeddingProvider,
    });
    documentVectors = embeds.vectors;
  }

  // Always rank candidate excerpts (via hybrid when enabled, or BM25-only when
  // semantic matching is disabled) so Level 3 receives the highest-signal items first.
  const retrievalPass = applyHybridSemanticMatching({
    baseEvaluations: params.baseEvaluations,
    documents: docs,
    requirementVectors: documentVectors ? params.requirementVectors : undefined,
    documentVectors,
    config: { ...params.semanticConfig, enabled: true },
  });

  for (const matches of retrievalPass.retrievedByRequirement.values()) {
    for (const m of matches) {
      const prev = prioritizedScores.get(m.evidenceId) ?? 0;
      if (m.hybridScore > prev) prioritizedScores.set(m.evidenceId, m.hybridScore);
    }
  }

  return {
    fallbackEvaluations: params.semanticConfig.enabled
      ? retrievalPass.evaluations
      : [...params.baseEvaluations],
    prioritizedScores,
  };
}

const MAX_REQS_PER_AI_BATCH = 15;
const MAX_EXTRACTION_CACHE_ENTRIES = 25;

interface CachedAIExtraction {
  requirements: AtomicRequirement[];
  unscoredContext: UnscoredJobContextItem[];
  warnings: string[];
}

const aiExtractionCache = new Map<string, CachedAIExtraction>();

export function clearAIExtractionCache(): void {
  aiExtractionCache.clear();
}

function fnv1aHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function stableAiRequirementId(category: RequirementCategory, key: string): string {
  return `req_ai_${fnv1aHash(`${category}|${key}`)}`;
}

function mergeUnscoredContextLists(
  primary: readonly UnscoredJobContextItem[],
  secondary: readonly UnscoredJobContextItem[],
): UnscoredJobContextItem[] {
  const seen = new Set<string>();
  const out: UnscoredJobContextItem[] = [];
  for (const item of [...primary, ...secondary]) {
    const key = item.label.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function hasStructuredConstraint(req: AtomicRequirement): boolean {
  return (
    req.constraints.requiredSkillKeys.length > 0 ||
    req.constraints.minYearsExperience !== undefined ||
    req.constraints.requiredDegreeLevel !== undefined ||
    req.constraints.requiredCredentialNames.length > 0
  );
}

function mergeAiAndDeterministicRequirements(
  deterministicReqs: readonly AtomicRequirement[],
  deterministicContext: readonly UnscoredJobContextItem[],
  validatedAi: ReturnType<typeof validateExtractedRequirements>,
): { requirements: AtomicRequirement[]; unscoredContext: UnscoredJobContextItem[] } {
  // 1. Convert validated AI items into AtomicRequirement records.
  const aiAtomic: AtomicRequirement[] = validatedAi.requirements.map((item) => {
    const skillKeys = extractKnownSkillKeysFromText(item.description);
    const hasHardConstraint =
      item.minYearsExperience !== undefined || item.requiredDegreeLevel !== undefined;
    const category: RequirementCategory =
      item.category === 'preferred_qualifications'
        ? 'preferred_qualifications'
        : hasHardConstraint
          ? item.requiredDegreeLevel
            ? 'education_certifications'
            : 'experience_responsibilities'
          : item.category;
    return {
      id: stableAiRequirementId(category, item.description.toLowerCase().slice(0, 80)),
      sourceText: item.sourceQuote,
      normalizedDescription: item.description,
      category,
      priority: category === 'preferred_qualifications' ? 'preferred' : item.priority,
      constraints: {
        requiredSkillKeys: skillKeys,
        requiredCredentialNames: [],
        ...(item.minYearsExperience !== undefined
          ? { minYearsExperience: item.minYearsExperience }
          : {}),
        ...(item.requiredDegreeLevel !== undefined
          ? { requiredDegreeLevel: item.requiredDegreeLevel }
          : {}),
      },
      sourceLocation: 'AI-extracted',
    };
  });

  // 2. Deterministic Floor:
  // - Eligibility stays 100% deterministic (LLM can never add, remove, or alter it).
  // - Structured degrees, credentials, years, and canonical skills from the
  //   deterministic parser are preserved.
  // - Noisy deterministic open-vocab guesses are replaced by AI's clean items.
  const eligibility = deterministicReqs.filter((r) => r.category === 'eligibility');
  const detStructured = deterministicReqs.filter(
    (r) => r.category !== 'eligibility' && hasStructuredConstraint(r),
  );

  const requiredSkillKeys = new Set<string>();
  const preferredSkillKeys = new Set<string>();
  const coveredDegrees = new Set<string>();
  const coveredYears = new Set<number>();
  const coveredCredentials = new Set<string>();

  for (const r of detStructured) {
    if (r.constraints.requiredDegreeLevel) coveredDegrees.add(r.constraints.requiredDegreeLevel);
    if (r.constraints.minYearsExperience !== undefined) {
      coveredYears.add(r.constraints.minYearsExperience);
    }
    for (const cName of r.constraints.requiredCredentialNames) {
      const canonCred = canonicalizeSkillName(cName);
      if (canonCred) coveredCredentials.add(canonCred);
    }
    if (r.category === 'required_skills') {
      for (const k of r.constraints.requiredSkillKeys) requiredSkillKeys.add(k);
    } else if (r.category === 'preferred_qualifications') {
      for (const k of r.constraints.requiredSkillKeys) preferredSkillKeys.add(k);
    }
  }

  let mergedNonEligibility: AtomicRequirement[] = [...detStructured];
  const seenDescs = new Set(detStructured.map((r) => r.normalizedDescription.toLowerCase()));

  for (const aiReq of aiAtomic) {
    if (
      aiReq.constraints.requiredDegreeLevel &&
      coveredDegrees.has(aiReq.constraints.requiredDegreeLevel)
    ) {
      continue;
    }
    if (
      aiReq.constraints.minYearsExperience !== undefined &&
      coveredYears.has(aiReq.constraints.minYearsExperience)
    ) {
      continue;
    }

    // Deduplicate credentials already extracted deterministically
    const aiCanonDesc = canonicalizeSkillName(aiReq.normalizedDescription);
    if (
      (aiCanonDesc && coveredCredentials.has(aiCanonDesc)) ||
      (aiReq.constraints.requiredSkillKeys.length === 1 &&
        coveredCredentials.has(aiReq.constraints.requiredSkillKeys[0]!))
    ) {
      continue;
    }

    if (
      aiReq.constraints.requiredSkillKeys.length === 1 &&
      !aiReq.constraints.minYearsExperience &&
      !aiReq.constraints.requiredDegreeLevel
    ) {
      const k = aiReq.constraints.requiredSkillKeys[0]!;
      if (requiredSkillKeys.has(k)) {
        continue;
      }
      if (preferredSkillKeys.has(k)) {
        // Required-beats-preferred reconciliation: upgrade deterministic preferred
        // skill to required_skills when AI marks it required.
        if (aiReq.category === 'required_skills') {
          preferredSkillKeys.delete(k);
          requiredSkillKeys.add(k);
          mergedNonEligibility = mergedNonEligibility.map((existing) =>
            existing.category === 'preferred_qualifications' &&
            existing.constraints.requiredSkillKeys.length === 1 &&
            existing.constraints.requiredSkillKeys[0] === k &&
            existing.constraints.minYearsExperience === undefined &&
            existing.constraints.requiredDegreeLevel === undefined
              ? { ...existing, category: 'required_skills', priority: 'required' }
              : existing,
          );
        }
        continue;
      }
      if (aiReq.category === 'required_skills') requiredSkillKeys.add(k);
      else if (aiReq.category === 'preferred_qualifications') preferredSkillKeys.add(k);
    } else if (
      aiReq.constraints.requiredSkillKeys.length > 1 &&
      !aiReq.constraints.minYearsExperience &&
      !aiReq.constraints.requiredDegreeLevel
    ) {
      // Multi-skill compound AI items: if every constituent skill is already covered,
      // skip as duplicate. Otherwise clear requiredSkillKeys so deterministic-matcher
      // evaluates the full compound concept via Level 2/3 instead of locking on [0] only.
      const allCovered = aiReq.constraints.requiredSkillKeys.every(
        (k) => requiredSkillKeys.has(k) || preferredSkillKeys.has(k),
      );
      if (allCovered) continue;
      aiReq.constraints = { ...aiReq.constraints, requiredSkillKeys: [] };
    }

    const descKey = aiReq.normalizedDescription.toLowerCase();
    if (seenDescs.has(descKey)) continue;
    seenDescs.add(descKey);
    mergedNonEligibility.push(aiReq);
  }

  // Cross-category precedence: required_skills beats preferred_qualifications for the same skill key
  const finalReqs: AtomicRequirement[] = [...eligibility];
  for (const r of mergedNonEligibility) {
    if (
      r.category === 'preferred_qualifications' &&
      r.constraints.requiredSkillKeys.length === 1 &&
      r.constraints.minYearsExperience === undefined &&
      r.constraints.requiredDegreeLevel === undefined &&
      requiredSkillKeys.has(r.constraints.requiredSkillKeys[0]!)
    ) {
      continue;
    }
    finalReqs.push(r);
  }

  const aiContext: UnscoredJobContextItem[] = validatedAi.unscoredContext.map((c) => ({
    id: stableContextId(c.kind, c.label.toLowerCase().slice(0, 80)),
    kind: c.kind,
    label: c.label,
    sourceText: c.sourceQuote || c.label,
    reason: c.reason,
  }));

  return {
    requirements: finalReqs,
    unscoredContext: mergeUnscoredContextLists(aiContext, deterministicContext),
  };
}

async function resolveLevel3RequirementsForJob(params: {
  job: JobSnapshot;
  aiConfig: AIProviderConfig;
  onDownloadProgress?: (loaded: number, total: number) => void;
}): Promise<{
  requirements: AtomicRequirement[];
  unscoredContext: UnscoredJobContextItem[];
  usedAiExtraction: boolean;
  warnings: string[];
  extractionError?: string;
}> {
  const detReqs = params.job.requirements;
  const detContext = params.job.unscoredContext ?? [];
  const rawJd = sanitizeUntrustedText(params.job.rawDescription, 16_000);

  if (rawJd.length < 20) {
    return {
      requirements: [...detReqs],
      unscoredContext: [...detContext],
      usedAiExtraction: false,
      warnings: [],
    };
  }

  const modelKey =
    params.aiConfig.providerId === 'chrome_builtin' ? 'chrome-on-device' : params.aiConfig.model;
  const cacheKey = `${params.aiConfig.providerId}|${modelKey}|${fnv1aHash(params.job.rawDescription)}`;
  const cached = aiExtractionCache.get(cacheKey);
  if (cached) {
    aiExtractionCache.delete(cacheKey);
    aiExtractionCache.set(cacheKey, cached);
    return {
      requirements: cached.requirements,
      unscoredContext: cached.unscoredContext,
      usedAiExtraction: true,
      warnings: cached.warnings,
    };
  }

  const payload = {
    jobTitle: params.job.title ? sanitizeUntrustedText(params.job.title, 200) : undefined,
    company: params.job.company ? sanitizeUntrustedText(params.job.company, 200) : undefined,
    rawDescription: rawJd,
  };

  let rawExtraction: AIRequirementExtractionResponse | null = null;
  let extractionError: string | undefined;
  try {
    if (params.aiConfig.providerId === 'chrome_builtin') {
      if (chromeBuiltInProvider.extractRequirements) {
        rawExtraction = await chromeBuiltInProvider.extractRequirements(payload, {
          config: params.aiConfig,
          onDownloadProgress: params.onDownloadProgress,
        });
      }
    } else {
      const res = await requestAIExtractRequirements(payload);
      if (res.ok) {
        rawExtraction = res.data;
      } else {
        extractionError = res.error.message;
      }
    }
  } catch (err) {
    rawExtraction = null;
    extractionError = err instanceof Error ? err.message : 'AI requirement extraction failed.';
  }

  if (!rawExtraction || rawExtraction.requirements.length === 0) {
    return {
      requirements: [...detReqs],
      unscoredContext: [...detContext],
      usedAiExtraction: false,
      warnings: [],
      extractionError,
    };
  }

  const validated = validateExtractedRequirements(rawExtraction, params.job.rawDescription);
  if (validated.requirements.length === 0) {
    return {
      requirements: [...detReqs],
      unscoredContext: [...detContext],
      usedAiExtraction: false,
      warnings: validated.warnings,
    };
  }

  const merged = mergeAiAndDeterministicRequirements(detReqs, detContext, validated);
  const entry: CachedAIExtraction = {
    requirements: merged.requirements,
    unscoredContext: merged.unscoredContext,
    warnings: validated.warnings,
  };
  aiExtractionCache.set(cacheKey, entry);
  if (aiExtractionCache.size > MAX_EXTRACTION_CACHE_ENTRIES) {
    const oldestKey = aiExtractionCache.keys().next().value;
    if (oldestKey !== undefined) aiExtractionCache.delete(oldestKey);
  }

  return {
    requirements: merged.requirements,
    unscoredContext: merged.unscoredContext,
    usedAiExtraction: true,
    warnings: validated.warnings,
  };
}

async function invokeRequirementEvaluationBatch(
  config: AIProviderConfig,
  requirements: RequirementPromptItem[],
  evidence: EvidencePromptItem[],
  onDownloadProgress?: (loaded: number, total: number) => void,
): Promise<ServiceResult<AIRequirementEvaluationResponse>> {
  if (config.providerId === 'chrome_builtin') {
    try {
      const data = await chromeBuiltInProvider.evaluateRequirements(
        { requirements, evidence },
        { config, onDownloadProgress },
      );
      return { ok: true, data };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Chrome Built-in AI evaluation failed.',
      };
    }
  }

  const res = await requestAIEvaluateRequirements({ requirements, evidence });
  if (!res.ok) {
    return { ok: false, error: res.error.message };
  }
  return { ok: true, data: res.data };
}

async function invokeRequirementEvaluationProvider(
  config: AIProviderConfig,
  requirements: RequirementPromptItem[],
  evidence: EvidencePromptItem[],
  onDownloadProgress?: (loaded: number, total: number) => void,
): Promise<ServiceResult<AIRequirementEvaluationResponse>> {
  if (requirements.length <= MAX_REQS_PER_AI_BATCH) {
    return invokeRequirementEvaluationBatch(config, requirements, evidence, onDownloadProgress);
  }

  // Split large enterprise job descriptions into bounded batches so structured
  // JSON output never truncates mid-array (MAX_TOKENS).
  const combinedEvaluations: AIRequirementEvaluationResponse['evaluations'] = [];
  for (let i = 0; i < requirements.length; i += MAX_REQS_PER_AI_BATCH) {
    const chunk = requirements.slice(i, i + MAX_REQS_PER_AI_BATCH);
    const batchRes = await invokeRequirementEvaluationBatch(
      config,
      chunk,
      evidence,
      onDownloadProgress,
    );
    if (!batchRes.ok) {
      if (combinedEvaluations.length > 0) {
        // Keep already-evaluated batches rather than discarding everything on a later chunk failure.
        break;
      }
      return batchRes;
    }
    combinedEvaluations.push(...batchRes.data.evaluations);
  }

  return { ok: true, data: { evaluations: combinedEvaluations } };
}

function mergeLlmEvaluationsWithDeterministic(
  baseEvaluations: readonly RequirementEvaluation[],
  llmResponse: AIRequirementEvaluationResponse,
  suppliedRequirementIds: ReadonlySet<string>,
  suppliedSnippetsById: ReadonlyMap<string, SupportingEvidenceSnippet>,
): {
  merged: RequirementEvaluation[];
  warnings: string[];
  excludedNonRequirements: number;
  excludedItems: UnscoredJobContextItem[];
} {
  // Security invariant (H5): Validate strictly against the EXACT sets of
  // requirement IDs and evidence IDs that were actually transmitted in the prompt.
  const suppliedEvidenceIds = new Set(suppliedSnippetsById.keys());
  const validated = validateRequirementEvaluationOutputs(
    llmResponse,
    suppliedRequirementIds,
    suppliedEvidenceIds,
  );
  const llmById = new Map(validated.evaluations.map((e) => [e.requirementId, e]));
  const warnings = [...validated.warnings];
  let excludedNonRequirements = 0;
  const excludedItems: UnscoredJobContextItem[] = [];

  const merged: RequirementEvaluation[] = [];
  for (const base of baseEvaluations) {
    const aiItem = llmById.get(base.requirementId);
    if (!aiItem) {
      merged.push(base);
      continue;
    }

    // Q4 defense-in-depth: allow `not_applicable` ONLY on unstructured narrative lines
    // (benefits, EEO, hiring process, post-hire goals, soft traits, routine practices)
    // so prompt injection can never erase real deterministic skill, degree, years, or credential requirements.
    if (aiItem.status === 'not_applicable') {
      if (base.isNarrativeResponsibility) {
        excludedNonRequirements += 1;
        const combinedText = `${base.description} ${base.sourceText}`;
        const isBoilerplate =
          isCompensationOrBoilerplateLine(combinedText) ||
          /\b(catered\s+lunches|free\s+snacks|team\s+offsites|employer\s+perk|benefits?|unlimited\s+pto|health\s+insurance|equal\s+opportunity)\b/i.test(
            `${combinedText} ${aiItem.explanation}`,
          );
        if (!isBoilerplate) {
          const kind: UnscoredJobContextItem['kind'] = isRoutineWorkplacePracticeLine(combinedText)
            ? 'routine_practice'
            : isCompanySpecificFutureDutyLine(combinedText, 'responsibilities')
              ? 'role_duty'
              : isSoftTraitOrValueLine(combinedText)
                ? 'soft_signal'
                : 'role_duty';
          const label =
            base.description.length > 90
              ? `${base.description.slice(0, 87).trimEnd()}...`
              : base.description;
          excludedItems.push({
            id: stableContextId(kind, label.toLowerCase().slice(0, 80)),
            kind,
            label,
            sourceText: base.sourceText,
            reason: aiItem.explanation || 'Excluded as non-scorable context by AI review.',
          });
        }
        continue;
      }
      warnings.push(
        `Ignored AI "not_applicable" on structured requirement "${base.description}" and kept deterministic check.`,
      );
      merged.push(base);
      continue;
    }

    const supportingExcerpts = aiItem.supportingEvidenceIds
      .map((id) => suppliedSnippetsById.get(id))
      .filter((ev): ev is SupportingEvidenceSnippet => ev !== undefined);

    merged.push({
      ...base,
      status: aiItem.status,
      supportingEvidenceIds: supportingExcerpts.map((s) => s.evidenceId),
      supportingExcerpts,
      explanation: aiItem.explanation,
      limitations: aiItem.limitations,
      method: 'llm_verified',
    });
  }

  return { merged, warnings, excludedNonRequirements, excludedItems };
}

function buildRequirementPromptItems(
  requirements: readonly AtomicRequirement[],
  evaluations: readonly RequirementEvaluation[],
): RequirementPromptItem[] {
  const reqById = new Map(requirements.map((r) => [r.id, r]));
  const items: RequirementPromptItem[] = [];

  for (const ev of evaluations) {
    // Deterministic Floor (Q5=A): Keep concrete structured requirements already
    // proven `fully_supported` locked as deterministic (zero wasted tokens, zero
    // LLM drift or prompt-injection surface on proven matches).
    if (!ev.isNarrativeResponsibility && ev.status === 'fully_supported') {
      continue;
    }
    const req = reqById.get(ev.requirementId);
    if (!req || req.category === 'eligibility') continue;
    items.push({
      id: req.id,
      category: req.category,
      priority: req.priority,
      description: sanitizeUntrustedText(req.normalizedDescription, 400),
      sourceText: sanitizeUntrustedText(req.sourceText, 600),
    });
    if (items.length >= 60) break;
  }

  return items;
}

export interface Level3AnalysisResult {
  report: JobFitAnalysisReport;
  usedFallback: boolean;
  notice?: string;
}

/**
 * Runs optional Level 3 LLM requirement evaluation on top of deterministic
 * extraction, validates all returned evidence IDs against the exact supplied
 * verified records, and computes final fit scores strictly with the
 * deterministic scorer.
 */
export async function runLevel3JobFitAnalysis(params: {
  job: JobSnapshot;
  overrideResumeId?: string | null;
  precomputedLocalReport?: JobFitAnalysisReport;
  onDownloadProgress?: (loaded: number, total: number) => void;
}): Promise<ServiceResult<Level3AnalysisResult>> {
  try {
    const [settings, masterProfileRaw, preferences] = await Promise.all([
      getSettings(),
      loadMasterProfile(),
      loadJobPreferences(),
    ]);

    const masterProfile = masterProfileRaw ?? createEmptyMasterProfile();
    const resumeId =
      params.overrideResumeId !== undefined ? params.overrideResumeId : settings.activeResumeId;
    const activeResume = resumeId ? await loadResumeRecord(resumeId) : null;
    const now = new Date().toISOString();

    let localFallbackReport: JobFitAnalysisReport;
    if (
      params.precomputedLocalReport &&
      params.precomputedLocalReport.jobId === params.job.id &&
      params.precomputedLocalReport.activeResumeId === (activeResume?.id ?? null)
    ) {
      localFallbackReport = params.precomputedLocalReport;
    } else {
      const localRes = await runLocalJobFitAnalysis(params.job, resumeId);
      if (!localRes.ok) {
        return { ok: false, error: localRes.error };
      }
      localFallbackReport = localRes.data;
    }
    const fallbackLabel =
      localFallbackReport.mode === 'semantic_hybrid'
        ? 'hybrid local (Level 1 + Level 2)'
        : 'deterministic Level 1';

    const aiConfig = settings.aiConfig;
    const provider = resolveAIProvider(aiConfig.providerId);
    if (!aiConfig.enabled || !provider) {
      return {
        ok: true,
        data: {
          report: localFallbackReport,
          usedFallback: true,
          notice: `AI evaluation is disabled; showing ${fallbackLabel} results.`,
        },
      };
    }

    // Resolve requirements via cached optional AI extraction + deterministic floor merge.
    // Falls back silently to deterministic extraction if provider fails or returns invalid JSON.
    const resolvedReqs = await resolveLevel3RequirementsForJob({
      job: params.job,
      aiConfig,
      onDownloadProgress: params.onDownloadProgress,
    });
    const activeRequirements = resolvedReqs.requirements;
    let combinedUnscoredContext = resolvedReqs.unscoredContext;

    const scorableCount = activeRequirements.filter((r) => r.category !== 'eligibility').length;
    if (scorableCount === 0) {
      return {
        ok: true,
        data: {
          report: localFallbackReport,
          usedFallback: true,
          notice: 'No scorable requirements were extracted for AI evaluation.',
        },
      };
    }

    // Embed requirements once (only when local semantic matching is enabled).
    let requirementVectors: Map<string, Float32Array> | undefined;
    if (settings.semanticConfig.enabled) {
      const reqVecArray = await localSubwordEmbeddingProvider.embed(
        activeRequirements.map((r) =>
          buildRequirementQueryText(r.normalizedDescription, r.sourceText),
        ),
      );
      requirementVectors = new Map<string, Float32Array>();
      for (let i = 0; i < activeRequirements.length; i++) {
        const vec = reqVecArray[i];
        if (vec) requirementVectors.set(activeRequirements[i]!.id, vec);
      }
    }

    // 1. Evaluate Candidate Fit (Master Profile evidence pool, ranked by hybrid score)
    const matcherOptions = {
      allowTransferableSkills: settings.semanticConfig.allowTransferableSkills,
    };
    const masterPool = buildEvidencePoolFromMasterProfile(masterProfile);
    const detCandidateEvals = evaluateRequirementsDeterministically(
      activeRequirements,
      masterPool,
      now,
      matcherOptions,
    );
    const masterPrior = await computeHybridPrioritization({
      sourceId: MASTER_PROFILE_EMBEDDING_SOURCE,
      pool: masterPool,
      baseEvaluations: detCandidateEvals,
      requirementVectors,
      semanticConfig: settings.semanticConfig,
    });

    const masterReqPromptItems = buildRequirementPromptItems(
      activeRequirements,
      masterPrior.fallbackEvaluations,
    );
    const masterSuppliedReqIds = new Set(masterReqPromptItems.map((r) => r.id));

    let masterMerged: ReturnType<typeof mergeLlmEvaluationsWithDeterministic>;
    if (masterReqPromptItems.length === 0) {
      if (!resolvedReqs.usedAiExtraction) {
        return {
          ok: true,
          data: {
            report: localFallbackReport,
            usedFallback: true,
            notice: resolvedReqs.extractionError
              ? `AI extraction unavailable (${resolvedReqs.extractionError}). Showing ${fallbackLabel} scores.`
              : `All extracted requirements were already verified locally; showing ${fallbackLabel} scores.`,
          },
        };
      }
      // AI extraction succeeded and every requirement is already deterministically fully_supported.
      masterMerged = {
        merged: masterPrior.fallbackEvaluations,
        warnings: [],
        excludedNonRequirements: 0,
        excludedItems: [],
      };
    } else {
      const masterBundle = buildSuppliedEvidenceBundle(
        masterPool,
        masterProfile,
        60,
        masterPrior.prioritizedScores,
      );
      const masterRes = await invokeRequirementEvaluationProvider(
        aiConfig,
        masterReqPromptItems,
        masterBundle.promptItems,
        params.onDownloadProgress,
      );

      if (!masterRes.ok) {
        return {
          ok: true,
          data: {
            report: localFallbackReport,
            usedFallback: true,
            notice: `AI evaluation unavailable (${masterRes.error}). Showing ${fallbackLabel} scores.`,
          },
        };
      }

      masterMerged = mergeLlmEvaluationsWithDeterministic(
        masterPrior.fallbackEvaluations,
        masterRes.data,
        masterSuppliedReqIds,
        masterBundle.snippetById,
      );
    }

    const candidateFit = scoreQualificationFit(masterMerged.merged, settings.scoringWeights);

    // 2. Evaluate Resume Fit separately (using ONLY active resume evidence!)
    let resumeFit: QualificationFitScore | null = null;
    const warnings: string[] = [
      ...(resolvedReqs.extractionError
        ? [
            `AI requirement extraction fell back to deterministic parsing (${resolvedReqs.extractionError}).`,
          ]
        : []),
      ...resolvedReqs.warnings,
      ...masterMerged.warnings,
    ];
    let excludedCount = masterMerged.excludedNonRequirements;
    combinedUnscoredContext = mergeUnscoredContextLists(
      combinedUnscoredContext,
      masterMerged.excludedItems,
    );

    if (activeResume) {
      const resumePool = buildEvidencePoolFromResume(activeResume);
      const detResumeEvals = evaluateRequirementsDeterministically(
        activeRequirements,
        resumePool,
        now,
        matcherOptions,
      );
      const resumePrior = await computeHybridPrioritization({
        sourceId: resumeEmbeddingSourceId(activeResume.id),
        pool: resumePool,
        baseEvaluations: detResumeEvals,
        requirementVectors,
        semanticConfig: settings.semanticConfig,
      });

      const resumeReqPromptItems = buildRequirementPromptItems(
        activeRequirements,
        resumePrior.fallbackEvaluations,
      );
      const resumeSuppliedReqIds = new Set(resumeReqPromptItems.map((r) => r.id));

      if (resumeReqPromptItems.length === 0) {
        resumeFit = scoreQualificationFit(resumePrior.fallbackEvaluations, settings.scoringWeights);
      } else {
        const resumeBundle = buildSuppliedEvidenceBundle(
          resumePool,
          masterProfile,
          60,
          resumePrior.prioritizedScores,
        );
        const resumeRes = await invokeRequirementEvaluationProvider(
          aiConfig,
          resumeReqPromptItems,
          resumeBundle.promptItems,
          params.onDownloadProgress,
        );
        if (resumeRes.ok) {
          const resumeMerged = mergeLlmEvaluationsWithDeterministic(
            resumePrior.fallbackEvaluations,
            resumeRes.data,
            resumeSuppliedReqIds,
            resumeBundle.snippetById,
          );
          resumeFit = scoreQualificationFit(resumeMerged.merged, settings.scoringWeights);
          warnings.push(...resumeMerged.warnings);
          excludedCount = Math.max(excludedCount, resumeMerged.excludedNonRequirements);
          combinedUnscoredContext = mergeUnscoredContextLists(
            combinedUnscoredContext,
            resumeMerged.excludedItems,
          );
        } else {
          // Keep resumeFit aligned with the same activeRequirements IDs used by candidateFit.
          resumeFit = scoreQualificationFit(
            resumePrior.fallbackEvaluations,
            settings.scoringWeights,
          );
          warnings.push(
            `Active resume AI pass failed (${resumeRes.error}); Resume Fit uses ${fallbackLabel} matching.`,
          );
        }
      }
    }

    if (excludedCount > 0) {
      warnings.push(
        `Excluded ${excludedCount} non-requirement employer statement(s) (benefits, hiring steps, or post-hire goals) from scoring.`,
      );
    }

    // Recompute suggestions & skillsToLearn from the merged evaluations
    const resumeImprovementSuggestions: string[] = [];
    if (resumeFit) {
      const resumeEvalById = new Map(resumeFit.evaluations.map((e) => [e.requirementId, e]));
      for (const candEv of candidateFit.evaluations) {
        if (candEv.status !== 'fully_supported' && candEv.status !== 'partially_supported') {
          continue;
        }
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

    const report: JobFitAnalysisReport = {
      jobId: params.job.id,
      mode: 'llm_assisted',
      providerId: provider.id,
      providerLabel: provider.displayName,
      model: aiConfig.providerId === 'chrome_builtin' ? 'chrome-on-device' : aiConfig.model,
      analyzedAt: now,
      activeResumeId: activeResume?.id ?? null,
      activeResumeName: activeResume?.name ?? null,
      resumeFit,
      candidateFit,
      preferenceFit: scorePreferenceFit(params.job, preferences),
      eligibility: evaluateEligibility(params.job, preferences),
      resumeImprovementSuggestions,
      skillsToLearn,
      unscoredContext: combinedUnscoredContext,
      limitations: [
        ...params.job.extractionWarnings,
        ...warnings,
        `AI-assisted Level 3 evaluation via ${provider.displayName} (${aiConfig.providerId === 'chrome_builtin' ? 'chrome-on-device' : aiConfig.model})${resolvedReqs.usedAiExtraction ? ' (AI extraction + deterministic floor)' : ' (deterministic extraction)'}. Final scores are computed deterministically from evidence-verified statuses and are not ATS scores or hiring probabilities.`,
      ],
    };

    return { ok: true, data: { report, usedFallback: false } };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to run AI job fit evaluation.',
    };
  }
}

/**
 * Uses the configured AI provider strictly to classify currently unclassified
 * (and non-blocked) form fields into canonical profile keys.
 */
export async function classifyUnclassifiedFieldsWithAI(params: {
  actions: readonly AutofillPlannedAction[];
  scannedFields: readonly ScannedFieldMetadata[];
}): Promise<ServiceResult<{ updatedActions: AutofillPlannedAction[]; classifiedCount: number }>> {
  try {
    const [settings, masterProfileRaw, preferences] = await Promise.all([
      getSettings(),
      loadMasterProfile(),
      loadJobPreferences(),
    ]);

    const aiConfig = settings.aiConfig;
    const provider = resolveAIProvider(aiConfig.providerId);
    if (!aiConfig.enabled || !provider) {
      return { ok: false, error: 'AI integration is disabled in Settings → AI Providers.' };
    }

    const fieldById = new Map(params.scannedFields.map((f) => [f.fieldId, f]));
    const candidateFields: ScannedFieldMetadata[] = [];

    for (const action of params.actions) {
      if (action.targetKind !== 'unknown') continue;
      if (action.controlKind === 'file_upload' || action.inputType.toLowerCase() === 'file') {
        continue;
      }
      const scanned = fieldById.get(action.fieldId);
      if (!scanned) continue;
      if (scanned.controlKind === 'file_upload' || scanned.inputType.toLowerCase() === 'file') {
        continue;
      }
      if (checkAutofillFieldSafety(scanned).blocked) continue;
      candidateFields.push(scanned);
    }

    if (candidateFields.length === 0) {
      return {
        ok: true,
        data: { updatedActions: [...params.actions], classifiedCount: 0 },
      };
    }

    const sanitized = sanitizeFieldsForAIClassification(candidateFields, masterProfileRaw);
    let aiResult: AIFieldClassificationResponse;

    if (aiConfig.providerId === 'chrome_builtin') {
      aiResult = await chromeBuiltInProvider.classifyFields(
        { fields: sanitized },
        { config: aiConfig },
      );
    } else {
      const res = await requestAIClassifyFields({ fields: sanitized });
      if (!res.ok) {
        return { ok: false, error: res.error.message };
      }
      aiResult = res.data;
    }

    const classById = new Map(aiResult.classifications.map((c) => [c.fieldId, c]));
    const profile = masterProfileRaw ?? createEmptyMasterProfile();
    let classifiedCount = 0;

    const updatedActions = params.actions.map((action): AutofillPlannedAction => {
      if (action.targetKind !== 'unknown') return action;
      if (action.controlKind === 'file_upload' || action.inputType.toLowerCase() === 'file') {
        return action;
      }
      const match = classById.get(action.fieldId);
      if (!match || !match.canonicalField) return action;

      const scanned = fieldById.get(action.fieldId);
      if (
        !scanned ||
        scanned.controlKind === 'file_upload' ||
        scanned.inputType.toLowerCase() === 'file' ||
        checkAutofillFieldSafety(scanned).blocked
      ) {
        return action;
      }

      const profileKey = match.canonicalField as CanonicalProfileField;
      const resolved = resolveProfileFieldValue(profileKey, profile, preferences, {
        sectionIndex: action.sectionIndex,
        inputType: action.inputType,
      });
      let rawValue = resolved.value;
      let finalValue = rawValue ?? '';

      if (
        rawValue &&
        (action.controlKind === 'select' ||
          action.controlKind === 'radio_group' ||
          (action.controlKind === 'combobox' && action.options.length > 0))
      ) {
        const opt = matchOptionValue(rawValue, action.options, profileKey);
        if (!opt) {
          rawValue = null;
          finalValue = '';
        } else {
          finalValue = opt;
        }
      } else if (action.controlKind === 'checkbox') {
        // Strictly allow boolean-compatible fields for checkboxes and normalize to 'true'/'false'.
        const norm = rawValue?.trim().toLowerCase();
        if (
          BOOLEAN_CHECKBOX_FIELDS.has(profileKey) &&
          (norm === 'yes' || norm === 'no' || norm === 'true' || norm === 'false')
        ) {
          finalValue = norm === 'yes' || norm === 'true' ? 'true' : 'false';
        } else {
          rawValue = null;
          finalValue = '';
        }
      }

      const hasExistingValue =
        action.controlKind === 'checkbox'
          ? Boolean(action.currentChecked)
          : action.currentValue.trim().length > 0;

      const crossOriginFormAction =
        Boolean(scanned.formActionOrigin) && scanned.formActionOrigin !== scanned.frameOrigin;

      classifiedCount += 1;

      if (!rawValue) {
        return {
          ...action,
          formActionOrigin: scanned.formActionOrigin,
          crossOriginFormAction,
          targetKind: 'profile_field',
          targetKey: profileKey,
          proposedValue: '',
          valueSource: resolved.source || 'No verified value configured',
          confidence: match.confidence,
          classificationTier: 'ai_classification',
          reason: `AI (${provider.displayName}): ${match.reason}`,
          requiresConfirmation: true,
          skipByDefault: true,
          skipReason: 'NO_VERIFIED_VALUE',
          approved: false,
        };
      }

      return {
        ...action,
        formActionOrigin: scanned.formActionOrigin,
        crossOriginFormAction,
        targetKind: 'profile_field',
        targetKey: profileKey,
        proposedValue: finalValue,
        valueSource: resolved.source,
        confidence: match.confidence,
        classificationTier: 'ai_classification',
        reason: `AI (${provider.displayName}): ${match.reason}`,
        requiresConfirmation: true,
        skipByDefault: hasExistingValue,
        skipReason: hasExistingValue ? 'EXISTING_VALUE' : undefined,
        approved: false,
      };
    });

    return { ok: true, data: { updatedActions, classifiedCount } };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'AI field classification failed.',
    };
  }
}

export interface GroundedAnswerDraftResult {
  draft: AIAnswerDraftResponse;
  providerLabel: string;
  model: string;
  warnings: string[];
  generatedAt: string;
}

/**
 * Generates an editable, evidence-grounded draft response to an open-ended
 * application question using verified candidate records and PII-redacted context.
 */
export async function draftGroundedApplicationAnswer(params: {
  question: string;
  job: JobSnapshot | null;
  overrideResumeId?: string | null;
  userInstructions?: string;
  onDownloadProgress?: (loaded: number, total: number) => void;
}): Promise<ServiceResult<GroundedAnswerDraftResult>> {
  const initialQuestion = sanitizeUntrustedText(params.question, 1_500);
  if (initialQuestion.length < 5) {
    return { ok: false, error: 'Enter an application question (at least 5 characters).' };
  }

  try {
    const [settings, masterProfileRaw] = await Promise.all([getSettings(), loadMasterProfile()]);
    const aiConfig = settings.aiConfig;
    const provider = resolveAIProvider(aiConfig.providerId);
    if (!aiConfig.enabled || !provider) {
      return {
        ok: false,
        error: 'AI integration is disabled. Enable an AI provider in Settings → AI Providers.',
      };
    }

    const masterProfile = masterProfileRaw ?? createEmptyMasterProfile();
    const resumeId =
      params.overrideResumeId !== undefined ? params.overrideResumeId : settings.activeResumeId;
    const activeResume = resumeId ? await loadResumeRecord(resumeId) : null;

    const masterPool = buildEvidencePoolFromMasterProfile(masterProfile);
    const resumePool = activeResume ? buildEvidencePoolFromResume(activeResume) : null;

    const masterBundle = buildSuppliedEvidenceBundle(masterPool, masterProfile, 60);
    const resumeBundle = resumePool
      ? buildSuppliedEvidenceBundle(resumePool, masterProfile, 60)
      : null;

    const seenIds = new Set<string>();
    const combinedEvidence: EvidencePromptItem[] = [];
    // Interleave active resume & Master Profile evidence and enforce a strict
    // serialized byte budget so downstream gateways never truncate active resume items.
    const resumeItems = resumeBundle ? resumeBundle.promptItems : [];
    const masterItems = masterBundle.promptItems;
    const maxPairs = Math.max(resumeItems.length, masterItems.length);
    let approxSerializedChars = 2;
    const MAX_EVIDENCE_BUDGET_CHARS = 52_000;

    for (let i = 0; i < maxPairs; i += 1) {
      const pair = [resumeItems[i], masterItems[i]];
      for (const item of pair) {
        if (!item || seenIds.has(item.id)) continue;
        const itemCost = JSON.stringify(item).length + 2;
        if (approxSerializedChars + itemCost > MAX_EVIDENCE_BUDGET_CHARS) continue;
        seenIds.add(item.id);
        combinedEvidence.push(item);
        approxSerializedChars += itemCost;
      }
    }

    const payload = {
      question: redactPiiFromText(params.question, masterProfile, 1_500),
      jobTitle: params.job?.title
        ? redactPiiFromText(params.job.title, masterProfile, 200)
        : undefined,
      company: params.job?.company
        ? redactPiiFromText(params.job.company, masterProfile, 200)
        : undefined,
      jobSummary: params.job
        ? redactPiiFromText(params.job.rawDescription, masterProfile, 5_000)
        : 'No specific job posting provided.',
      evidence: combinedEvidence,
      userInstructions: params.userInstructions?.trim()
        ? redactPiiFromText(params.userInstructions, masterProfile, 500)
        : undefined,
    };

    let rawDraft: AIAnswerDraftResponse;
    if (aiConfig.providerId === 'chrome_builtin') {
      rawDraft = await chromeBuiltInProvider.draftAnswer(payload, {
        config: aiConfig,
        onDownloadProgress: params.onDownloadProgress,
      });
    } else {
      const res = await requestAIDraftAnswer(payload);
      if (!res.ok) {
        return { ok: false, error: res.error.message };
      }
      rawDraft = res.data;
    }

    const validated = validateAnswerDraftOutputs(rawDraft, seenIds);

    return {
      ok: true,
      data: {
        draft: validated.draft,
        providerLabel: provider.displayName,
        model: aiConfig.providerId === 'chrome_builtin' ? 'chrome-on-device' : aiConfig.model,
        warnings: validated.warnings,
        generatedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to generate grounded answer draft.',
    };
  }
}
