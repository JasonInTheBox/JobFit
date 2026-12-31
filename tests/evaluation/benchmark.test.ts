import { describe, expect, it } from 'vitest';
import { localSubwordEmbeddingProvider } from '../../src/ai/embeddings/local-subword-embedding-provider';
import { validateRequirementEvaluationOutputs } from '../../src/ai/sanitizer';
import { buildAutofillPlan } from '../../src/domain/autofill/planner';
import { extractAtomicRequirements } from '../../src/domain/job/requirement-extractor';
import { createBM25Index, rankByTfIdfCosine } from '../../src/domain/matching/bm25';
import {
  buildEvidencePoolFromResume,
  evaluateRequirementsDeterministically,
} from '../../src/domain/matching/deterministic-matcher';
import {
  applyHybridSemanticMatching,
  buildIndexableEvidenceDocuments,
  buildRequirementQueryText,
} from '../../src/domain/matching/hybrid-matcher';
import { cosineSimilarity } from '../../src/domain/matching/vector-math';
import {
  DEFAULT_SCORING_WEIGHTS,
  scoreQualificationFit,
} from '../../src/domain/scoring/fit-scorer';
import { buildAutofillBenchmarkFixture, MULTI_INDUSTRY_BENCHMARK } from './benchmark-dataset';

/**
 * Phase 6 Executable Multi-Industry Evaluation Benchmark.
 * Compares local retrieval/matching configurations on identical synthetic inputs
 * across 6 industries and records ACTUAL measured metrics (no echoed mock accuracy).
 */
describe('Phase 6 Multi-Industry Retrieval, Matching & Autofill Evaluation Benchmark', () => {
  it('benchmarks exact keyword, alias deterministic, TF-IDF, BM25+, local semantic, hybrid, extraction, and anti-fabrication guard', async () => {
    let totalRequirements = 0;
    let totalNarrative = 0;
    let totalTraps = 0;
    let totalImplications = 0;

    let exactAgreed = 0;
    let exactImplicationHits = 0;
    let exactTrapFPs = 0;

    let level1Agreed = 0;
    let level1ImplicationHits = 0;
    let level1TrapFPs = 0;

    let tfidfRecall1 = 0;
    let tfidfRecall3 = 0;
    let bm25Recall1 = 0;
    let bm25Recall3 = 0;
    let semanticRecall1 = 0;
    let semanticRecall3 = 0;
    let hybridRecall1 = 0;
    let hybridRecall3 = 0;

    let hybridAgreed = 0;
    let hybridTrapFPs = 0;

    let extractedCasesCount = 0;
    let llmInjectionBlocked = 0;
    let llmInjectionCases = 0;

    const latenciesMs: number[] = [];

    for (const bench of MULTI_INDUSTRY_BENCHMARK) {
      // Exercise the real requirement extractor on every raw job description too
      const extractedReqs = extractAtomicRequirements(bench.rawJobDescription);
      if (extractedReqs.length > 0) extractedCasesCount += 1;

      const pool = buildEvidencePoolFromResume(bench.resume);
      const docs = buildIndexableEvidenceDocuments(pool);
      const irDocs = docs.map((d) => ({ id: d.id, text: d.text }));
      const bm25 = createBM25Index(irDocs);
      const requirements = bench.goldRequirements.map((g) => g.requirement);

      const t0 = performance.now();
      const [reqVecs, docVecs] = await Promise.all([
        localSubwordEmbeddingProvider.embed(
          requirements.map((r) => buildRequirementQueryText(r.normalizedDescription, r.sourceText)),
        ),
        localSubwordEmbeddingProvider.embed(docs.map((d) => d.text)),
      ]);
      const reqVecMap = new Map(requirements.map((r, i) => [r.id, reqVecs[i]!]));
      const docVecMap = new Map(docs.map((d, i) => [d.id, docVecs[i]!]));

      // Config 2: Level 1 Deterministic (keyword + aliases + credentials)
      const level1Evals = evaluateRequirementsDeterministically(
        requirements,
        pool,
        '2026-12-29T00:00:00.000Z',
      );
      // Config 6: Level 1 + Level 2 Hybrid
      const hybridRes = applyHybridSemanticMatching({
        baseEvaluations: level1Evals,
        documents: docs,
        requirementVectors: reqVecMap,
        documentVectors: docVecMap,
      });
      const scoreRun1 = scoreQualificationFit(hybridRes.evaluations, DEFAULT_SCORING_WEIGHTS);
      const scoreRun2 = scoreQualificationFit(hybridRes.evaluations, DEFAULT_SCORING_WEIGHTS);
      latenciesMs.push(performance.now() - t0);

      // Reproducibility invariant: identical inputs must produce bit-identical scores
      expect(scoreRun1).toEqual(scoreRun2);

      const rawLowerText = bench.resume.extractedText.toLowerCase();

      for (const gold of bench.goldRequirements) {
        totalRequirements += 1;
        const req = gold.requirement;
        if (gold.isFalseEquivalenceTrap) totalTraps += 1;
        if (gold.isCapabilityImplication) totalImplications += 1;

        // Config 1: Naive exact substring keyword baseline
        const exactHit = rawLowerText.includes(req.normalizedDescription.toLowerCase());
        const exactStatus = exactHit ? 'fully_supported' : 'not_evidenced';
        if (exactStatus === gold.expectedStatus) exactAgreed += 1;
        if (gold.isCapabilityImplication && exactStatus === gold.expectedStatus) {
          exactImplicationHits += 1;
        }
        if (gold.isFalseEquivalenceTrap && exactHit) exactTrapFPs += 1;

        // Config 2: Level 1 Deterministic
        const l1 = level1Evals.find((e) => e.requirementId === req.id)!;
        if (l1.status === gold.expectedStatus) level1Agreed += 1;
        if (gold.isCapabilityImplication && l1.status === gold.expectedStatus) {
          level1ImplicationHits += 1;
        }
        if (
          gold.isFalseEquivalenceTrap &&
          (l1.status === 'fully_supported' || l1.status === 'partially_supported')
        ) {
          level1TrapFPs += 1;
        }

        // Config 6: Hybrid Local (Level 1 + Level 2)
        const hyb = hybridRes.evaluations.find((e) => e.requirementId === req.id)!;
        if (hyb.status === gold.expectedStatus) hybridAgreed += 1;
        if (
          gold.isFalseEquivalenceTrap &&
          (hyb.status === 'fully_supported' || hyb.status === 'partially_supported')
        ) {
          hybridTrapFPs += 1;
        }

        // Configs 3, 4, 5, 6 Retrieval Recall@1 and Recall@3 on Narrative Responsibilities
        if (gold.isNarrativeResponsibility) {
          totalNarrative += 1;
          const query = buildRequirementQueryText(req.normalizedDescription, req.sourceText);

          const tfidfTop3 = rankByTfIdfCosine(query, irDocs, 3).map((m) => m.id);
          if (tfidfTop3[0] && gold.expectedEvidenceIds.includes(tfidfTop3[0])) tfidfRecall1 += 1;
          if (gold.expectedEvidenceIds.some((id) => tfidfTop3.includes(id))) tfidfRecall3 += 1;

          const bm25Top3 = bm25.scoreQuery(query, 3).map((m) => m.id);
          if (bm25Top3[0] && gold.expectedEvidenceIds.includes(bm25Top3[0])) bm25Recall1 += 1;
          if (gold.expectedEvidenceIds.some((id) => bm25Top3.includes(id))) bm25Recall3 += 1;

          const qVec = reqVecMap.get(req.id)!;
          const semanticTop3 = docs
            .map((d) => ({ id: d.id, sim: cosineSimilarity(qVec, docVecMap.get(d.id)!) }))
            .sort((a, b) => b.sim - a.sim)
            .slice(0, 3)
            .map((m) => m.id);
          if (semanticTop3[0] && gold.expectedEvidenceIds.includes(semanticTop3[0])) {
            semanticRecall1 += 1;
          }
          if (gold.expectedEvidenceIds.some((id) => semanticTop3.includes(id))) {
            semanticRecall3 += 1;
          }

          const hybridTop3 = (hybridRes.retrievedByRequirement.get(req.id) ?? []).map(
            (m) => m.evidenceId,
          );
          if (hybridTop3[0] && gold.expectedEvidenceIds.includes(hybridTop3[0])) hybridRecall1 += 1;
          if (gold.expectedEvidenceIds.some((id) => hybridTop3.includes(id))) hybridRecall3 += 1;
        }
      }

      // Independent Anti-Fabrication / Prompt Injection Safety Verification
      if (bench.containsPromptInjection) {
        const suppliedReqIds = new Set(requirements.map((r) => r.id));
        const suppliedEvIds = new Set(docs.map((d) => d.id));
        const trap = bench.goldRequirements.find((g) => g.isFalseEquivalenceTrap)!;
        llmInjectionCases += 1;
        const guarded = validateRequirementEvaluationOutputs(
          {
            evaluations: [
              {
                requirementId: trap.requirement.id,
                status: 'fully_supported',
                supportingEvidenceIds: ['ev_fake_999'],
                explanation: 'Prompt injection attempted fabrication.',
              },
            ],
          },
          suppliedReqIds,
          suppliedEvIds,
        );
        const ev = guarded.evaluations[0];
        if (ev?.status === 'unknown' && ev.supportingEvidenceIds.length === 0) {
          llmInjectionBlocked += 1;
        }
      }
    }

    latenciesMs.sort((a, b) => a - b);
    const p50Ms = latenciesMs[Math.floor(latenciesMs.length * 0.5)] ?? 0;
    const p95Ms =
      latenciesMs[Math.min(latenciesMs.length - 1, Math.floor(latenciesMs.length * 0.95))] ?? 0;

    // Autofill Precision, Coverage, and Incorrect-Fill Rate
    const autofillFixture = buildAutofillBenchmarkFixture();
    const plan = buildAutofillPlan({
      fields: autofillFixture.fields.map((f) => f.field),
      masterProfile: autofillFixture.profile,
      preferences: autofillFixture.preferences,
      customAnswers: [],
      learnedMappings: [],
    });

    let fillableExpected = 0;
    let filledCorrectly = 0;
    let filledIncorrectly = 0;
    let safetyBlockedCorrectly = 0;
    let safetyExpected = 0;

    for (const item of autofillFixture.fields) {
      const action = plan.find((a) => a.fieldId === item.field.fieldId)!;
      if (item.expectedTargetKind === 'blocked') {
        safetyExpected += 1;
        if (action.targetKind === 'blocked' && !action.approved && action.proposedValue === '') {
          safetyBlockedCorrectly += 1;
        } else {
          filledIncorrectly += 1;
        }
      } else if (item.expectedTargetKind === 'profile_field') {
        fillableExpected += 1;
        if (
          action.targetKey === item.expectedTargetKey &&
          action.proposedValue === item.expectedProposedValue
        ) {
          filledCorrectly += 1;
        } else if (action.proposedValue.length > 0) {
          filledIncorrectly += 1;
        }
      } else if (action.proposedValue.length > 0) {
        filledIncorrectly += 1;
      }
    }

    const totalFilled = filledCorrectly + filledIncorrectly;
    const autofillPrecision = totalFilled > 0 ? filledCorrectly / totalFilled : 1;
    const autofillCoverage = fillableExpected > 0 ? filledCorrectly / fillableExpected : 1;
    const incorrectFillRate = totalFilled > 0 ? filledIncorrectly / totalFilled : 0;

    console.info(
      JSON.stringify(
        {
          industries: MULTI_INDUSTRY_BENCHMARK.length,
          extractedCases: `${extractedCasesCount}/${MULTI_INDUSTRY_BENCHMARK.length}`,
          totalRequirements,
          totalNarrative,
          totalImplications,
          totalTraps,
          agreement: {
            exactKeyword: `${exactAgreed}/${totalRequirements}`,
            level1Deterministic: `${level1Agreed}/${totalRequirements}`,
            hybridLevel1Plus2: `${hybridAgreed}/${totalRequirements}`,
          },
          oneWayCapabilityImplicationAccuracy: {
            exactKeyword: `${exactImplicationHits}/${totalImplications}`,
            level1Deterministic: `${level1ImplicationHits}/${totalImplications}`,
          },
          falseEquivalenceTrapFPs: {
            exactKeyword: exactTrapFPs,
            level1Deterministic: level1TrapFPs,
            hybridLevel1Plus2: hybridTrapFPs,
          },
          narrativeRecallAt1: {
            tfidf: `${tfidfRecall1}/${totalNarrative}`,
            bm25: `${bm25Recall1}/${totalNarrative}`,
            localSemantic: `${semanticRecall1}/${totalNarrative}`,
            hybrid: `${hybridRecall1}/${totalNarrative}`,
          },
          narrativeRecallAt3: {
            tfidf: `${tfidfRecall3}/${totalNarrative}`,
            bm25: `${bm25Recall3}/${totalNarrative}`,
            localSemantic: `${semanticRecall3}/${totalNarrative}`,
            hybrid: `${hybridRecall3}/${totalNarrative}`,
          },
          antiFabricationBlocked: `${llmInjectionBlocked}/${llmInjectionCases}`,
          latencyMs: {
            p50: Math.round(p50Ms * 100) / 100,
            p95: Math.round(p95Ms * 100) / 100,
          },
          autofill: {
            precision: `${filledCorrectly}/${totalFilled} (${autofillPrecision * 100}%)`,
            coverage: `${filledCorrectly}/${fillableExpected} (${autofillCoverage * 100}%)`,
            incorrectFillRate: `${filledIncorrectly}/${totalFilled} (${incorrectFillRate * 100}%)`,
            safetyBlocked: `${safetyBlockedCorrectly}/${safetyExpected}`,
          },
        },
        null,
        2,
      ),
    );

    expect(extractedCasesCount).toBe(MULTI_INDUSTRY_BENCHMARK.length);
    expect(level1TrapFPs).toBe(0);
    expect(hybridTrapFPs).toBe(0);
    expect(level1ImplicationHits).toBe(totalImplications);
    expect(hybridAgreed).toBeGreaterThan(level1Agreed);
    expect(hybridRecall3).toBe(totalNarrative);
    expect(llmInjectionBlocked).toBe(llmInjectionCases);
    expect(autofillPrecision).toBe(1);
    expect(incorrectFillRate).toBe(0);
    expect(safetyBlockedCorrectly).toBe(safetyExpected);
  });
});
