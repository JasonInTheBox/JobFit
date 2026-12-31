import { describe, expect, it } from 'vitest';
import { localSubwordEmbeddingProvider } from '../../src/ai/embeddings/local-subword-embedding-provider';
import { createBM25Index, rankByTfIdfCosine, tokenizeForIR } from '../../src/domain/matching/bm25';
import type { RequirementEvaluation } from '../../src/domain/matching/deterministic-matcher';
import {
  applyHybridSemanticMatching,
  SemanticMatchingConfigSchema,
  type EvidenceDocumentItem,
} from '../../src/domain/matching/hybrid-matcher';
import {
  computeDeterministicTextHash,
  cosineSimilarity,
  l2Norm,
} from '../../src/domain/matching/vector-math';

describe('vector math, BM25, TF-IDF, and local semantic embeddings', () => {
  it('computes accurate cosine similarity and deterministic hashes', () => {
    expect(cosineSimilarity([1, 0, 0], [1, 0, 0])).toBeCloseTo(1, 5);
    expect(cosineSimilarity([1, 0, 0], [0, 1, 0])).toBeCloseTo(0, 5);
    expect(cosineSimilarity([], [])).toBe(0);
    expect(computeDeterministicTextHash('hello')).toBe(computeDeterministicTextHash('hello'));
    expect(computeDeterministicTextHash('hello')).not.toBe(computeDeterministicTextHash('hello!'));
  });

  it('preserves domain symbols in IR tokenization and ranks relevant documents with BM25 and TF-IDF', () => {
    const tokens = tokenizeForIR(
      'Built C++ and Node.js CI/CD pipelines for distributed telemetry.',
    );
    expect(tokens).toContain('c++');
    expect(tokens).toContain('node.js');
    expect(tokens).toContain('ci/cd');

    const docs = [
      {
        id: 'd1',
        text: 'Managed ICU patient triage, critical care telemetry, and ventilator protocols.',
      },
      {
        id: 'd2',
        text: 'Led quarterly GAAP financial close, SOX audit controls, and balance sheet reconciliations.',
      },
      {
        id: 'd3',
        text: 'Built automated CI/CD deployment pipelines and C++ telemetry collectors.',
      },
    ];

    const bm25 = createBM25Index(docs);
    expect(bm25.scoreQuery('critical care telemetry triage')[0]?.id).toBe('d1');
    expect(bm25.scoreQuery('GAAP financial reconciliation audit')[0]?.id).toBe('d2');
    expect(rankByTfIdfCosine('C++ CI/CD telemetry', docs)[0]?.id).toBe('d3');
  });

  it('generates deterministic L2-normalized local embeddings with cross-industry conceptual alignment', async () => {
    const [qFinance, dFinance, dNursing] = await localSubwordEmbeddingProvider.embed([
      'Own annual budgeting, financial forecasting, and variance analysis',
      'Built FP&A budget models and monthly variance reports for executive leadership',
      'Administered bedside ICU medications and monitored hemodynamic telemetry',
    ]);

    expect(qFinance?.length).toBe(384);
    expect(l2Norm(qFinance!)).toBeCloseTo(1, 4);

    const simFinance = cosineSimilarity(qFinance!, dFinance!);
    const simNursing = cosineSimilarity(qFinance!, dNursing!);
    expect(simFinance).toBeGreaterThan(simNursing);
    expect(simFinance).toBeGreaterThan(0.4);
  });

  it('upgrades unknown narrative responsibilities to at most partially_supported while never overriding strict skill misses', async () => {
    const docs: EvidenceDocumentItem[] = [
      {
        id: 'ev_agile',
        section: 'experience',
        text: 'Collaborated with product designers and engineers on a 5-person agile sprint team to deliver customer-facing features.',
      },
      {
        id: 'ev_react',
        section: 'skills',
        text: 'Verified skills: React, TypeScript, CSS',
      },
    ];

    const baseEvaluations: RequirementEvaluation[] = [
      {
        requirementId: 'req_collab',
        category: 'experience_responsibilities',
        priority: 'required',
        description:
          'Partner cross-functionally with product and engineering teams in agile sprints',
        sourceText:
          'Partner cross-functionally with product and engineering teams in agile sprints',
        status: 'unknown',
        supportingEvidenceIds: [],
        supportingExcerpts: [],
        explanation: 'Needs review.',
        method: 'deterministic',
        isNarrativeResponsibility: true,
      },
      {
        requirementId: 'req_years',
        category: 'experience_responsibilities',
        priority: 'required',
        description: '5+ years of experience',
        sourceText: '5+ years of React experience required',
        status: 'unknown',
        supportingEvidenceIds: [],
        supportingExcerpts: [],
        explanation: 'No dated employment history.',
        method: 'deterministic',
        isNarrativeResponsibility: false,
      },
      {
        requirementId: 'req_angular',
        category: 'required_skills',
        priority: 'required',
        description: 'Angular',
        sourceText: 'Angular required',
        status: 'not_evidenced',
        supportingEvidenceIds: [],
        supportingExcerpts: [],
        explanation: 'Angular not found.',
        method: 'deterministic',
        isNarrativeResponsibility: false,
      },
    ];

    const [reqCollabVec, reqYearsVec, reqAngularVec, evAgileVec, evReactVec] =
      await localSubwordEmbeddingProvider.embed([
        `${baseEvaluations[0]!.description}`,
        `${baseEvaluations[1]!.sourceText}`,
        `${baseEvaluations[2]!.sourceText}`,
        docs[0]!.text,
        docs[1]!.text,
      ]);

    const res = applyHybridSemanticMatching({
      baseEvaluations,
      documents: docs,
      requirementVectors: new Map([
        ['req_collab', reqCollabVec!],
        ['req_years', reqYearsVec!],
        ['req_angular', reqAngularVec!],
      ]),
      documentVectors: new Map([
        ['ev_agile', evAgileVec!],
        ['ev_react', evReactVec!],
      ]),
    });

    const collab = res.evaluations.find((e) => e.requirementId === 'req_collab');
    const years = res.evaluations.find((e) => e.requirementId === 'req_years');
    const angular = res.evaluations.find((e) => e.requirementId === 'req_angular');

    // Narrative unknown -> upgraded to partially_supported (NEVER fully_supported) with traceable evidence
    expect(collab?.status).toBe('partially_supported');
    expect(collab?.method).toBe('semantic_hybrid');
    expect(collab?.supportingEvidenceIds).toContain('ev_agile');
    expect(res.upgradedCount).toBe(1);

    // Structured years-of-experience requirement with empty employment dates MUST remain unknown (H2)
    expect(years?.status).toBe('unknown');
    expect(years?.method).toBe('deterministic');

    // Strict technical skill miss (Angular vs React) MUST remain not_evidenced!
    expect(angular?.status).toBe('not_evidenced');
    expect(angular?.method).toBe('deterministic');
  });

  it('prevents cross-industry short-acronym substring pollution and rejects inverted semantic thresholds', async () => {
    // 'marketing', 'delivered', 'built' must NOT trigger healthcare 'mar'/'iv' or frontend 'ui'
    const [mktVec, medVec] = await localSubwordEmbeddingProvider.embed([
      'Built primary marketing campaigns that delivered active growth initiatives',
      'Administered IV medications and documented MAR dosage infusions in ICU',
    ]);
    // Concept channels (256..383) must have ZERO cross-industry overlap
    expect(cosineSimilarity(mktVec!.slice(256), medVec!.slice(256))).toBe(0);
    // Overall cosine similarity stays well below the 0.28 retrieval threshold
    expect(cosineSimilarity(mktVec!, medVec!)).toBeLessThan(0.25);

    // Empty / stopword-only BM25 corpus edge cases
    expect(createBM25Index([]).scoreQuery('python')).toEqual([]);
    expect(createBM25Index([{ id: '1', text: 'the and or' }]).scoreQuery('the and')).toEqual([]);

    // Threshold validation (M3)
    expect(
      SemanticMatchingConfigSchema.safeParse({
        enabled: true,
        retrievalThreshold: 0.6,
        partialSupportThreshold: 0.4,
      }).success,
    ).toBe(false);
  });
});
