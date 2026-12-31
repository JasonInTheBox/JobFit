import { z } from 'zod';
import { createBM25Index, type IRDocument } from './bm25';
import type {
  CandidateEvidencePool,
  RequirementEvaluation,
  SupportingEvidenceSnippet,
} from './deterministic-matcher';
import { cosineSimilarity } from './vector-math';

export const SemanticMatchingConfigSchema = z
  .object({
    enabled: z.boolean().default(true),
    // Optional transparent 0.5x partial credit for same-family sibling tools
    // (e.g. React -> Angular, PyTorch -> TensorFlow). NEVER grants full support
    // and NEVER applies to regulated licenses.
    allowTransferableSkills: z.boolean().default(true),
    // Minimum hybrid similarity (0–1) to surface an evidence snippet as candidate context
    retrievalThreshold: z.number().min(0.1).max(0.95).default(0.28),
    // Minimum hybrid similarity (0–1) to upgrade an `unknown` narrative requirement
    // to `partially_supported` (NEVER `fully_supported`!)
    partialSupportThreshold: z.number().min(0.2).max(0.95).default(0.42),
    topKPerRequirement: z.number().int().min(1).max(10).default(3),
    // Fusion weight: semanticWeight * cosine + (1 - semanticWeight) * normalizedBM25
    semanticWeight: z.number().min(0).max(1).default(0.6),
  })
  .refine((c) => c.retrievalThreshold <= c.partialSupportThreshold, {
    message: 'Candidate excerpt threshold cannot exceed the partial-support threshold.',
    path: ['retrievalThreshold'],
  });

export type SemanticMatchingConfig = z.infer<typeof SemanticMatchingConfigSchema>;

export const DEFAULT_SEMANTIC_CONFIG: SemanticMatchingConfig = {
  enabled: true,
  allowTransferableSkills: true,
  retrievalThreshold: 0.28,
  partialSupportThreshold: 0.42,
  topKPerRequirement: 3,
  semanticWeight: 0.6,
};

export interface EvidenceDocumentItem {
  id: string;
  section: string;
  text: string;
  pageNumber?: number;
}

export interface RetrievedEvidenceMatch {
  evidenceId: string;
  section: string;
  excerpt: string;
  pageNumber?: number;
  bm25Score: number;
  semanticScore: number;
  hybridScore: number;
}

/**
 * Builds a single non-duplicated query string for embedding and BM25 retrieval
 * so identical `description` and `sourceText` fields do not double lexical weights.
 */
export function buildRequirementQueryText(description: string, sourceText: string): string {
  const desc = description.trim();
  const src = sourceText.trim();
  if (!src) return desc;
  if (!desc) return src;
  const dLower = desc.toLowerCase();
  const sLower = src.toLowerCase();
  if (dLower === sLower || sLower.includes(dLower)) return src;
  if (dLower.includes(sLower)) return desc;
  return `${desc} ${src}`;
}

/**
 * Builds the canonical, deduplicated list of candidate evidence documents from
 * either a Resume pool or Master Profile pool (including structured skills,
 * experience, education, and credentials so manual profile entries are indexed).
 */
export function buildIndexableEvidenceDocuments(
  pool: CandidateEvidencePool,
): EvidenceDocumentItem[] {
  const prefix = pool.sourceKind === 'resume' ? 'res' : 'mp';
  const docs: EvidenceDocumentItem[] = [];
  const seenIds = new Set<string>();

  const pushDoc = (id: string, section: string, text: string, pageNumber?: number): void => {
    const trimmed = text.trim();
    if (!trimmed || seenIds.has(id)) return;
    seenIds.add(id);
    docs.push({ id, section, text: trimmed, pageNumber });
  };

  for (const ev of pool.evidence) {
    pushDoc(ev.id, ev.section, ev.excerpt, ev.pageNumber);
  }

  if (pool.skills.length > 0) {
    pushDoc(
      `${prefix}_skills_list`,
      'skills',
      `Verified skills: ${pool.skills.map((s) => s.name).join(', ')}`,
    );
  }

  for (const exp of pool.experience) {
    const range = `${exp.startDate} - ${exp.isCurrent ? 'Present' : (exp.endDate ?? 'Present')}`;
    const details = [
      `${exp.title} at ${exp.company} (${range})`,
      ...exp.highlights,
      exp.skillsUsed.length > 0 ? `Skills: ${exp.skillsUsed.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    pushDoc(`${prefix}_exp_${exp.id}`, 'experience', details);
  }

  for (const edu of pool.education) {
    const parts = [edu.degree, edu.fieldOfStudy, edu.institution].filter(Boolean).join(', ');
    if (parts) pushDoc(`${prefix}_edu_${edu.id}`, 'education', parts);
  }

  for (const cred of pool.credentials) {
    const parts = [cred.name, cred.issuer ? `(${cred.issuer})` : ''].filter(Boolean).join(' ');
    if (parts) pushDoc(`${prefix}_cred_${cred.id}`, 'certifications', parts);
  }

  return docs;
}

/**
 * Ranks candidate evidence documents for a single requirement using hybrid
 * BM25 lexical + dense cosine similarity fusion.
 */
export function retrieveHybridEvidenceForQuery(params: {
  queryText: string;
  queryVector?: Float32Array | null;
  documents: readonly EvidenceDocumentItem[];
  documentVectors?: ReadonlyMap<string, Float32Array>;
  bm25Index?: ReturnType<typeof createBM25Index>;
  config?: SemanticMatchingConfig;
}): RetrievedEvidenceMatch[] {
  const cfg = params.config ?? DEFAULT_SEMANTIC_CONFIG;
  if (params.documents.length === 0) return [];

  const irDocs: IRDocument[] = params.documents.map((d) => ({ id: d.id, text: d.text }));
  const bm25 = params.bm25Index ?? createBM25Index(irDocs);
  const bm25Matches = bm25.scoreQuery(params.queryText, Math.max(20, params.documents.length));
  const bm25ById = new Map(bm25Matches.map((m) => [m.id, m.normalizedScore]));

  const hasVectors = Boolean(params.queryVector && params.documentVectors?.size);
  const results: RetrievedEvidenceMatch[] = [];

  for (const doc of params.documents) {
    const bm25Score = bm25ById.get(doc.id) ?? 0;
    let semanticScore = 0;
    if (hasVectors && params.queryVector) {
      const docVec = params.documentVectors?.get(doc.id);
      if (docVec) {
        semanticScore = Math.max(0, cosineSimilarity(params.queryVector, docVec));
      }
    }

    const hybridScore = hasVectors
      ? cfg.semanticWeight * semanticScore + (1 - cfg.semanticWeight) * bm25Score
      : bm25Score;

    if (hybridScore >= cfg.retrievalThreshold) {
      results.push({
        evidenceId: doc.id,
        section: doc.section,
        excerpt: doc.text.slice(0, 400),
        pageNumber: doc.pageNumber,
        bm25Score: Math.round(bm25Score * 1000) / 1000,
        semanticScore: Math.round(semanticScore * 1000) / 1000,
        hybridScore: Math.round(hybridScore * 1000) / 1000,
      });
    }
  }

  results.sort((a, b) => b.hybridScore - a.hybridScore || a.evidenceId.localeCompare(b.evidenceId));
  return results.slice(0, cfg.topKPerRequirement);
}

/**
 * Applies Level 2 Hybrid Semantic + BM25 enhancement on top of Level 1
 * deterministic requirement evaluations.
 *
 * Non-negotiable Rubric Invariants (docs/scoring-rubric.md §2):
 * 1. NEVER overrides deterministic matches (`fully_supported`, `partially_supported`,
 *    `contradicted`) or strict skill/credential misses (`required_skills`,
 *    `education_certifications`, `eligibility`) — prevents false equivalence
 *    (e.g., React cannot satisfy Angular via cosine similarity).
 * 2. Only upgrades `unknown` narrative requirements (`experience_responsibilities`,
 *    `other_required`, `preferred_qualifications` without canonical skills) to
 *    at most `partially_supported` when hybrid similarity >= `partialSupportThreshold`.
 * 3. Every semantic-hybrid claim attaches traceable `supportingEvidenceIds` and
 *    explicit similarity/limitation transparency.
 */
export function applyHybridSemanticMatching(params: {
  baseEvaluations: readonly RequirementEvaluation[];
  documents: readonly EvidenceDocumentItem[];
  requirementVectors?: ReadonlyMap<string, Float32Array>;
  documentVectors?: ReadonlyMap<string, Float32Array>;
  config?: SemanticMatchingConfig;
}): {
  evaluations: RequirementEvaluation[];
  retrievedByRequirement: Map<string, RetrievedEvidenceMatch[]>;
  upgradedCount: number;
} {
  const cfg = params.config ?? DEFAULT_SEMANTIC_CONFIG;
  const retrievedByRequirement = new Map<string, RetrievedEvidenceMatch[]>();

  if (!cfg.enabled || params.documents.length === 0) {
    return {
      evaluations: [...params.baseEvaluations],
      retrievedByRequirement,
      upgradedCount: 0,
    };
  }

  const irDocs: IRDocument[] = params.documents.map((d) => ({ id: d.id, text: d.text }));
  const bm25Index = createBM25Index(irDocs);
  let upgradedCount = 0;

  const evaluations = params.baseEvaluations.map((base): RequirementEvaluation => {
    const queryText = buildRequirementQueryText(base.description, base.sourceText);
    const retrieved = retrieveHybridEvidenceForQuery({
      queryText,
      queryVector: params.requirementVectors?.get(base.requirementId) ?? null,
      documents: params.documents,
      documentVectors: params.documentVectors,
      bm25Index,
      config: cfg,
    });

    if (retrieved.length > 0) {
      retrievedByRequirement.set(base.requirementId, retrieved);
    }

    // Strict rubric invariant (H2): Semantic similarity NEVER overrides
    // deterministic verdicts OR structured constraints (e.g., minYearsExperience
    // marked unknown due to empty employment dates). Only unstructured narrative
    // bullets (`isNarrativeResponsibility === true`) are eligible for Level 2 upgrade.
    const eligibleForHybridUpgrade =
      base.status === 'unknown' &&
      base.isNarrativeResponsibility === true &&
      (base.category === 'experience_responsibilities' ||
        base.category === 'other_required' ||
        base.category === 'preferred_qualifications');

    if (!eligibleForHybridUpgrade || retrieved.length === 0) {
      return base;
    }

    const best = retrieved[0]!;
    const snippets: SupportingEvidenceSnippet[] = retrieved.map((r) => ({
      evidenceId: r.evidenceId,
      section: r.section,
      excerpt: r.excerpt,
      pageNumber: r.pageNumber,
    }));

    if (best.hybridScore >= cfg.partialSupportThreshold) {
      upgradedCount += 1;
      const pct = Math.round(best.hybridScore * 100);
      return {
        ...base,
        status: 'partially_supported',
        supportingEvidenceIds: snippets.map((s) => s.evidenceId),
        supportingExcerpts: snippets,
        explanation: `Retrieved related experience evidence via local hybrid matching (top similarity ${pct}%).`,
        limitations:
          'Semantic/BM25 similarity indicates related context and counts as partial support at most—verify relevance manually or run Level 3 AI.',
        method: 'semantic_hybrid',
      };
    }

    // Below partialSupportThreshold but above retrievalThreshold: keep status `unknown`
    // while surfacing candidate excerpts so the user can review them quickly.
    return {
      ...base,
      supportingExcerpts: snippets,
      explanation: `${base.explanation} Related candidate excerpts surfaced below the partial-match threshold (${Math.round(best.hybridScore * 100)}%).`,
      method: 'semantic_hybrid',
    };
  });

  return { evaluations, retrievedByRequirement, upgradedCount };
}
