# JobFit — Measured Evaluation Results

**Date:** 2026-12-30  
**Dataset:** `tests/evaluation/benchmark-dataset.ts` (synthetic, zero real PII, **10 industries / evaluation suites**: Software Engineering, Healthcare/Nursing, Finance/Accounting, Operations/Supply Chain, Marketing, Customer Success, DevOps/Platform Engineering, Data Science & Analytics, Product Design/UX, and Reverse-Directionality & Experience Guard; **44 gold requirements** including **14 one-way capability implications**, **13 false-equivalence & reverse-direction traps**, **9 narrative responsibilities**, **1 prompt-injection case**; plus **12 autofill benchmark fields**).  
**Command:** `corepack pnpm test` (`tests/evaluation/benchmark.test.ts`, Node.js v24.20.0, Vitest 3.2.7).  
**Embedding Model:** `local-subword-concept-v1` (384 dimensions, 100% offline, 0 KB WASM, strict MV3 CSP preserved; see `docs/adr/0005-local-hybrid-retrieval-and-embedding-strategy.md`).

---

## 1. Retrieval & Matching Comparison (Actual Measured Results)

| Configuration                                                    | Gold Label Agreement | One-Way Taxonomy Accuracy (14 cases) | False-Equivalence & Reverse Trap FPs (13 traps) | Narrative Evidence Recall@1 | Narrative Evidence Recall@3 | Notes                                                                                                                                                  |
| ---------------------------------------------------------------- | -------------------: | -----------------------------------: | ----------------------------------------------: | --------------------------: | --------------------------: | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. Exact Keyword Substring                                       |      21 / 44 (47.7%) |                        1 / 14 (7.1%) |                                          0 / 13 |                         N/A |                         N/A | Misses nearly all one-way capability implications (`GitHub Actions → CI/CD`, `React → Frontend`, `Epic EHR → EHR`) and all narrative responsibilities. |
| 2. Level 1 Deterministic (Keywords + Aliases + One-Way Taxonomy) |      35 / 44 (79.5%) |                   **14 / 14 (100%)** |                                 **0 / 13 (0%)** |                         N/A |                         N/A | Satisfies all 14 one-way implications & partial multi-group rules with zero sibling (`React ≠ Angular`, `GitHub Actions ≠ Jenkins`) or reverse FPs.    |
| 3. TF-IDF Cosine Retrieval                                       |   — (retrieval only) |                                    — |                                               — |               8 / 9 (88.9%) |                9 / 9 (100%) | Pure lexical cosine ranking over candidate evidence.                                                                                                   |
| 4. Okapi BM25+ Retrieval                                         |   — (retrieval only) |                                    — |                                               — |               7 / 9 (77.8%) |                9 / 9 (100%) | Calibrated (`b = 0.45`, BM25+ floor) for heterogeneous resume excerpts.                                                                                |
| 5. Local Semantic Embeddings (`local-subword-concept-v1`)        |   — (retrieval only) |                                    — |                                               — |               7 / 9 (77.8%) |                9 / 9 (100%) | 384-dim L2-normalized offline vectors; zero model download; zero cross-industry pollution.                                                             |
| 6. **Hybrid Local (Level 1 + Level 2 BM25+/Semantic)**           |  **43 / 44 (97.7%)** |                   **14 / 14 (100%)** |                                 **0 / 13 (0%)** |           **7 / 9 (77.8%)** |            **9 / 9 (100%)** | +18.2 pp over Level 1 alone and +50.0 pp over exact keywords with zero external AI; 1 narrative bullet remains conservatively below threshold.         |

---

## 2. Security Guard, Latency, Reproducibility & Autofill Metrics

| Metric                                                                            | Measured Result                         |
| --------------------------------------------------------------------------------- | --------------------------------------- |
| Raw Job Description Extraction Coverage (`extractAtomicRequirements`)             | **10 / 10** industry postings extracted |
| Score consistency across repeated identical runs                                  | **100%** (bit-identical)                |
| Anti-Fabrication / Prompt-Injection Guard (`ev_fake_999` downgraded to `unknown`) | **1 / 1 (100%)** blocked                |
| Cold Hybrid Analysis Latency (embed + BM25+ + hybrid + score) — **p50**           | **5.91 ms**                             |
| Cold Hybrid Analysis Latency — **p95**                                            | **9.72 ms**                             |
| Autofill Precision (fillable fields proposed)                                     | **7 / 7 (100%)**                        |
| Autofill Coverage (on 7 fillable profile fields)                                  | **7 / 7 (100%)**                        |
| Autofill Incorrect-Fill Rate (among proposed fills)                               | **0 / 7 (0%)**                          |
| Safety-Blocked Prohibited Fields (SSN, Password, EEO, Consent)                    | **4 / 4 (100%)**                        |

---

## 3. Honest Limitations

- This benchmark uses a 10-suite synthetic dataset (44 gold requirements + 12 autofill fields; 5–7 evidence documents per synthetic resume) designed for fast, deterministic CI regression testing; it is not a large-scale real-world hiring study, and Recall@3 saturates more easily on short resumes than on multi-page resumes.
- Live external LLM accuracy is intentionally omitted from the comparison table above because CI runs offline without live cloud API keys; only the deterministic anti-fabrication validator (`validateRequirementEvaluationOutputs`) is asserted in CI.
- `local-subword-concept-v1` captures lexical/morphological similarity and curated cross-industry workflow themes offline, but has narrower open-domain paraphrase coverage than a large neural Transformer model when wording shares neither subwords nor curated themes. Users can enable **Enhance with AI** (Level 3) for deeper paraphrase reasoning backed by hybrid-retrieved evidence.
