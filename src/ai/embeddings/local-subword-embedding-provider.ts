import { tokenizeForIR } from '../../domain/matching/bm25';
import { l2Normalize } from '../../domain/matching/vector-math';
import type { EmbeddingProvider } from './provider-interface';

const TOTAL_DIMS = 384;
const LEXICAL_DIMS = 256;
const CONCEPT_OFFSET = 256;

/**
 * Curated cross-industry conceptual themes for local semantic retrieval.
 *
 * Design invariant: Clusters represent functional responsibilities, domain
 * workflows, and transferable activities — NEVER distinct hard technologies or
 * regulated credentials (so React != Angular, AWS != GCP, RN != LPN, CPA != CFA).
 */
const CONCEPT_CLUSTERS: ReadonlyArray<readonly string[]> = [
  // Software & Engineering Workflows
  ['agile', 'scrum', 'sprint', 'kanban', 'standup', 'retrospective', 'iterative', 'jira'],
  [
    'architect',
    'architecture',
    'design',
    'scalabl',
    'distributed',
    'system',
    'microservice',
    'reliability',
  ],
  ['api', 'endpoint', 'rest', 'graphql', 'webhook', 'backend', 'service', 'integration'],
  [
    'frontend',
    'ui',
    'ux',
    'interface',
    'component',
    'accessibility',
    'a11y',
    'responsive',
    'browser',
  ],
  [
    'pipeline',
    'etl',
    'elt',
    'warehouse',
    'ingestion',
    'analytics',
    'dataset',
    'telemetry',
    'metric',
  ],
  ['testing', 'automated', 'qa', 'unit', 'e2e', 'regression', 'quality', 'coverage', 'ci/cd'],
  [
    'security',
    'privacy',
    'encryption',
    'auth',
    'vulnerability',
    'compliance',
    'hardening',
    'audit',
  ],
  ['performance', 'latency', 'optimization', 'profiling', 'throughput', 'caching', 'memory'],
  ['mentor', 'mentorship', 'coaching', 'review', 'onboarding', 'leadership', 'lead', 'guiding'],
  ['cross-functional', 'stakeholder', 'collaborat', 'partner', 'product', 'align', 'communication'],
  [
    'incident',
    'on-call',
    'monitoring',
    'observability',
    'triage',
    'debugging',
    'root',
    'postmortem',
  ],
  ['documentation', 'rfc', 'specification', 'runbook', 'handbook', 'technical', 'writing'],

  // Healthcare & Clinical Care
  ['patient', 'bedside', 'clinical', 'care', 'nursing', 'acute', 'inpatient', 'outpatient'],
  ['icu', 'critical', 'telemetry', 'ventilator', 'hemodynamic', 'emergency', 'trauma', 'triage'],
  ['medication', 'pharmacology', 'dosage', 'infusion', 'iv', 'administration', 'mar'],
  ['ehr', 'emr', 'charting', 'chart', 'documentation', 'epic', 'cerner', 'hipaa'],
  ['discharge', 'careplan', 'interdisciplinary', 'physician', 'family', 'education', 'rounding'],
  ['infection', 'safety', 'protocol', 'jcaho', 'accreditation', 'sterile', 'regulatory'],

  // Finance & Accounting
  ['gaap', 'ifrs', 'accounting', 'ledger', 'journal', 'accrual', 'reconciliation', 'close'],
  ['audit', 'sox', 'control', 'internal', 'external', 'compliance', 'governance', 'risk'],
  ['forecast', 'forecasting', 'budget', 'budgeting', 'variance', 'fp&a', 'modeling', 'valuation'],
  ['financial', 'statement', 'balance', 'income', 'cashflow', 'reporting', 'sec', '10-k'],
  ['tax', 'filing', 'payable', 'receivable', 'payroll', 'invoicing', 'billing', 'treasury'],

  // Operations & Supply Chain
  [
    'supply',
    'inventory',
    'procurement',
    'vendor',
    'supplier',
    'sourcing',
    'purchasing',
    'negotiation',
  ],
  ['logistics', 'freight', 'shipping', 'fulfillment', 'warehouse', 'distribution', 'routing'],
  ['lean', 'kaizen', 'six', 'sigma', 'throughput', 'bottleneck', 'efficiency', 'continuous'],
  ['sop', 'process', 'workflow', 'standardization', 'operations', 'scheduling', 'capacity'],
  ['erp', 'sap', 'oracle', 'netsuite', 'demand', 'planning', 'mrp', 'kpi'],

  // Marketing & Growth
  ['campaign', 'acquisition', 'funnel', 'conversion', 'growth', 'demand', 'leadgen', 'pipeline'],
  ['seo', 'sem', 'ppc', 'paid', 'search', 'organic', 'keyword', 'attribution', 'roas'],
  ['content', 'copywriting', 'editorial', 'messaging', 'positioning', 'storytelling', 'brand'],
  ['lifecycle', 'email', 'crm', 'retention', 'segmentation', 'nurture', 'automation'],
  ['launch', 'gtm', 'go-to-market', 'enablement', 'competitive', 'research', 'persona'],

  // Customer Success & Account Management
  ['onboarding', 'implementation', 'adoption', 'training', 'enablement', 'kickoff', 'playbook'],
  ['renewal', 'churn', 'retention', 'expansion', 'upsell', 'ndr', 'nrr', 'qbr'],
  ['escalation', 'troubleshooting', 'ticket', 'sla', 'support', 'resolution', 'csat', 'nps'],
  ['executive', 'presentation', 'roadmap', 'relationship', 'advisory', 'account', 'portfolio'],
];

function fnv1a32(str: string, seed: number): number {
  let hash = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function addHashedFeature(vec: Float32Array, feature: string, weight: number): void {
  const h1 = fnv1a32(feature, 0x811c9dc5);
  const h2 = fnv1a32(feature, 0x9e3779b9);
  const idx = h1 % LEXICAL_DIMS;
  const sign = (h2 & 1) === 0 ? 1 : -1;
  vec[idx] = (vec[idx] ?? 0) + sign * weight;
}

function embedSingleText(text: string): Float32Array {
  const vec = new Float32Array(TOTAL_DIMS);
  const tokens = tokenizeForIR(text);
  if (tokens.length === 0) return vec;

  // 1. Lexical stemmed tokens + bigrams + character subword 3/4-grams
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    addHashedFeature(vec, `t:${tok}`, 1.0);

    if (i + 1 < tokens.length) {
      addHashedFeature(vec, `b:${tok}_${tokens[i + 1]!}`, 0.7);
    }

    if (tok.length >= 4) {
      const padded = `^${tok}$`;
      for (let j = 0; j + 3 <= padded.length; j++) {
        addHashedFeature(vec, `g3:${padded.slice(j, j + 3)}`, 0.25);
      }
      if (tok.length >= 5) {
        for (let j = 0; j + 4 <= padded.length; j++) {
          addHashedFeature(vec, `g4:${padded.slice(j, j + 4)}`, 0.2);
        }
      }
    }
  }

  // 2. Cross-industry functional concept clusters (channels 256..383)
  // Security/accuracy invariant (H3): Never use unanchored substring `.includes()`,
  // which causes short acronyms ('ui' in 'built', 'iv' in 'delivered', 'mar' in
  // 'marketing') to pollute unrelated industries. Match short terms (< 5 chars)
  // strictly by exact token membership, and prefix-match only stems >= 5 chars.
  const tokenSet = new Set(tokens);
  const rawWordSet = new Set((text.toLowerCase().match(/[a-z0-9&+#/-]+/g) ?? []).map((w) => w));

  for (let cIdx = 0; cIdx < CONCEPT_CLUSTERS.length; cIdx++) {
    const terms = CONCEPT_CLUSTERS[cIdx]!;
    let hits = 0;
    for (const term of terms) {
      const matched =
        term.length < 5
          ? tokenSet.has(term) || rawWordSet.has(term)
          : tokenSet.has(term) || rawWordSet.has(term) || tokens.some((t) => t.startsWith(term));
      if (matched) {
        hits += 1;
      }
    }
    if (hits > 0) {
      const slot = CONCEPT_OFFSET + ((cIdx * 2) % (TOTAL_DIMS - CONCEPT_OFFSET));
      const activation = Math.min(2.2, 0.85 + Math.log1p(hits) * 0.75);
      vec[slot] = (vec[slot] ?? 0) + activation;
      vec[slot + 1] = (vec[slot + 1] ?? 0) + activation * 0.5;
    }
  }

  return l2Normalize(vec);
}

/**
 * Default zero-download, zero-WASM, 100% offline local embedding provider.
 * Preserves MV3 strict CSP (`script-src 'self'; object-src 'self'`) and zero
 * bundle bloat while capturing morphological similarity and cross-industry
 * responsibility themes.
 */
export const localSubwordEmbeddingProvider: EmbeddingProvider = {
  id: 'local_subword_concept',
  displayName: 'Local Hybrid Subword-Concept Embeddings (Offline)',
  modelId: 'local-subword-concept',
  modelVersion: 'local-subword-concept-v1',
  dimensions: TOTAL_DIMS,
  runsLocally: true,

  async embed(texts: readonly string[]): Promise<Float32Array[]> {
    return texts.map((t) => embedSingleText(t));
  },
};
