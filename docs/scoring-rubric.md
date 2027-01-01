# JobFit — Job Fit Scoring Rubric & Matching Engine

**Status:** Draft (Phase 0 — Architecture & Planning)

---

## 1. Guiding Principles

1. **Three Distinct Scores + Separate Eligibility:**
   - **Resume Fit (0–100):** How well the _currently selected resume_ demonstrates the job's qualifications. Uses ONLY evidence from that resume.
   - **Candidate Fit (0–100):** How well the user's _complete verified Master Profile_ aligns with the job's qualifications (may include qualifications absent from the active resume).
   - **Preference Fit (0–100):** How well the job aligns with the user's _configured Job Preferences_.
   - **Eligibility Evaluation (Categorical, NOT numerical):** Evaluated separately so a missing license or work authorization conflict is never hidden inside a blended percentage.
2. **Deterministic & Reproducible:** Given the same `JobSnapshot`, evidence set, evaluation outputs, and scoring weights, the scoring function MUST return the exact same result.
3. **Honest About Uncertainty:** Never represent any score as an ATS score, hiring probability, or interview guarantee. Missing job info or unevaluated requirements are reported as **Unknown** with an explicit **Evaluation Coverage %** and, when coverage is low, a **score range** rather than a misleading single point estimate.

---

## 2. Three-Level Matching Architecture

All three levels produce the same normalized `RequirementEvaluation` structure, which feeds the **deterministic scorer**:

```typescript
export type MatchStatus =
  'fully_supported' | 'partially_supported' | 'not_evidenced' | 'contradicted' | 'unknown';

export interface RequirementEvaluation {
  requirementId: string;
  category: RequirementCategory;
  status: MatchStatus;
  supportingEvidenceIds: string[]; // MUST exist in supplied evidence set
  explanation: string;
  limitations?: string;
  method: 'deterministic' | 'semantic_hybrid' | 'llm_verified';
}
```

### Level 1 — Deterministic Matching (Phase 3, Zero AI)

- **Skill Normalization & Alias Dictionary:** Industry-agnostic, extensible canonical map (e.g., `"JS"` / `"ECMAScript"` → `javascript`; `"RN"` / `"Registered Nurse"` → `registered_nurse`; `"CPA"` → `cpa`). Strictly avoids false equivalence (`react` is never `fully_supported` for `angular`).
- **One-Way Capability Implications & Optional Transferable Sibling Partial Credit:** Verified specific tools can evidence broader umbrella capabilities one-way (e.g., `GitHub Actions` → `CI/CD`, `Pinecone` → `Vector Databases`, `React` → `Frontend Development`). When enabled in **Scoring Weights**, same-family sibling tools (e.g., `React` for `Angular`, `PyTorch` for `TensorFlow`, `AWS` for `GCP`) award transparent **`partially_supported` (0.5×)** credit citing the actual sibling evidence — never `fully_supported`, never for regulated licenses/certifications, and never across distinct programming languages.
- **Exact & Tokenized Keyword Comparison:** Boundary-aware matching on normalized text (prevents `"Java"` matching `"JavaScript"` or `"R"` matching arbitrary words).
- **Experience Duration Calculation:** Computes non-overlapping date intervals from `ExperienceItem[]` using an explicit `referenceDate` argument (never `new Date()`, preserving determinism for `isCurrent: true` roles). `YYYY`-only start/end dates default to conservative month intervals (`YYYY-01` to `YYYY-12` or `referenceDate`) and are tagged as approximate when close to a threshold. Distinguishes total professional experience from role/skill-relevant experience when matching constraints.
- **Education & Credential Checks:** Ordered degree hierarchy (`high_school < associate < bachelor < master < doctorate`) plus exact/alias matching on licenses and certifications (respecting expiration dates and jurisdiction when specified).
- **Evidence Binding:** Every `fully_supported` or `partially_supported` match MUST attach at least one valid `evidenceId`.

### Level 2 — Semantic Matching (Phase 6, Local Embeddings & BM25 Hybrid)

- Embeds each resume/profile evidence document locally through the interchangeable `EmbeddingProvider` interface (default: zero-download, zero-WASM `local-subword-concept-v1` per `docs/adr/0005-local-hybrid-retrieval-and-embedding-strategy.md`) and caches encrypted vectors in IndexedDB `STORE_EMBEDDINGS` keyed by `(sourceNamespace, evidenceId, contentHash, modelId, modelVersion)`.
- Computes cosine similarity between each `AtomicRequirement` and candidate evidence records.
- **Role of Semantic Similarity:** Retrieves top-$k$ candidate evidence above a configurable threshold. Semantic similarity alone yields at most `partially_supported` (or feeds Level 3 LLM verification) — it NEVER automatically marks a strict technical/credential requirement as `fully_supported`.

### Level 3 — Optional LLM Extraction & Evaluation (Phase 5, Opt-In)

- **Dual-Path Extraction & Deterministic Floor:** When Level 3 AI is enabled, JobFit runs an optional, cached (`providerId | model | descriptionHash`, cleared on vault lock) structured extraction pass (`/v1/extract-requirements` on the Local Companion, or equivalent provider prompt) on the sanitized JD inside `<UNTRUSTED_JOB_METADATA>` / `<UNTRUSTED_JOB_DESCRIPTION>`.
  - Both `sourceQuote` and `description` are verified against the JD via whole-token / canonical-skill grounding; ungrounded constraints (`minYearsExperience`, `requiredDegreeLevel`) are stripped and eligibility items are rejected.
  - Sensitive eligibility checks remain **100% deterministic**. Structured deterministic constraints (degrees, credentials, years, canonical skills) are preserved (with `required_skills` taking precedence over `preferred_qualifications`), while noisy deterministic open-vocab guesses are replaced by clean AI-extracted domain items.
  - Concrete structured requirements already deterministically `fully_supported` stay locked (`method: 'deterministic'`) and are **not** re-sent to the LLM.
  - If extraction fails or returns invalid JSON, JobFit transparently falls back to the hardened deterministic extractor and never reports `llm_assisted` if zero AI calls succeeded.
- **Evaluation:** Receives ONLY the unmatched/partial/conceptual atomic requirements and the top retrieved evidence records (contact PII stripped).
- Returns Zod-validated JSON containing `requirementId`, `status`, `supportingEvidenceIds`, `explanation`, and `limitations`.
- **Anti-Fabrication Guard:** Unknown or duplicate `requirementId`s are rejected. Any `supportingEvidenceId` not present in the supplied evidence list is stripped; if a `fully_supported` **or** `partially_supported` claim has zero valid evidence IDs left, it is downgraded to `unknown` with a validation warning.
- **Non-Requirement & Unscored Context Safeguard (`not_applicable` / `unscoredContext`):** Both deterministic extraction and Level 3 AI route unverifiable soft traits/values (`soft_signal`), company-specific future duties (`role_duty`), and routine universal workplace practices (`routine_practice`) into `unscoredContext` (excluded from numerical scoring and displayed in a collapsed-by-default disclosure). `not_applicable` is also permitted on unstructured narrative boilerplate (benefits, hiring steps, EEO statements, post-hire onboarding goals) and rejected on concrete structured requirements so prompt injection can never erase real gaps.

---

## 3. Resume Fit & Candidate Fit Scoring Algorithm

Both **Resume Fit** and **Candidate Fit** run the exact same deterministic scoring function — only the input evidence pool differs (Active Resume evidence vs. Master Profile evidence).

### 3.1 Default Category Weights (User-Customizable & Resettable)

| Category                               | Key                           | Default Weight |
| -------------------------------------- | ----------------------------- | -------------: |
| Required skills                        | `required_skills`             |            35% |
| Relevant experience & responsibilities | `experience_responsibilities` |            30% |
| Preferred qualifications               | `preferred_qualifications`    |            15% |
| Education & certifications             | `education_certifications`    |            10% |
| Other required qualifications          | `other_required`              |            10% |
| **Total**                              |                               |       **100%** |

_(Note: `eligibility` requirements are excluded from numerical weights and handled in Section 5.)_

### 3.2 Match Status Values

| Status                | Score Value | Included in Denominator?                   |
| --------------------- | ----------: | ------------------------------------------ |
| `fully_supported`     |       `1.0` | Yes                                        |
| `partially_supported` |       `0.5` | Yes                                        |
| `not_evidenced`       |       `0.0` | Yes                                        |
| `contradicted`        |       `0.0` | Yes                                        |
| `unknown`             |         N/A | **No** (tracked in coverage & score range) |

### 3.3 Weight Redistribution & Score Range Calculation

1. **Deduplication:** Duplicate requirements within the same category are merged before scoring; if the same canonical requirement appears in both `required_skills` and `preferred_qualifications`, `required_skills` takes precedence and the duplicate is removed from `preferred_qualifications`.
2. **Weight Validation & Absent Categories:** Customizable weights must have at least one category with `weight > 0` (validated to sum to 100%). If a category has **zero** requirements in the job description, its weight is redistributed proportionally across the remaining present categories:
   $$w'_c = \frac{w_c}{\sum_{k \in \text{Present}} w_k}$$
   _(If `Present` is empty or $\sum\_{k \in \text{Present}} w_k = 0$, return `status: 'insufficient_data'`, `pointScore: null`, `scoreRange: null`, `coverage: 0`.)_
3. **Evaluated Score & Bounds per Present Category $c$:**
   Let $N_c$ be total requirements in category $c$, $E_c$ be evaluated requirements (`status !== 'unknown'`), $U_c = N_c - E_c$ be unknown requirements, and $S_c = \sum_{r \in E_c} \text{val}(r)$.
   - **Point Estimate (known requirements only):** If $E_c > 0$, $\text{catPoint}_c = S_c / E_c$.
   - **Pessimistic Lower Bound (all unknowns = 0):** $\text{catMin}_c = S_c / N_c$.
   - **Optimistic Upper Bound (all unknowns = 1):** $\text{catMax}_c = (S_c + U_c) / N_c$.
4. **Overall Score (0–100) & Degenerate States:**
   - `coverage` = $\frac{\sum_{c} w'_c \cdot (E_c / N_c)}{\sum_{c} w'_c}$ (weighted evaluation coverage, 0–100%).
   - If `coverage === 0` (i.e. all present requirements are `unknown`), return `status: 'insufficient_data'`, `pointScore: null`, `scoreRange: [0, 100]`, `coverage: 0`.
   - Otherwise:
     - `scoreMin` = $\text{round}\!\left(100 \cdot \sum_{c} w'_c \cdot \text{catMin}_c\right)$
     - `scoreMax` = $\text{round}\!\left(100 \cdot \sum_{c} w'_c \cdot \text{catMax}_c\right)$
     - `pointScore` = $\text{round}\!\left(100 \cdot \frac{\sum_{c: E_c > 0} w'_c \cdot \text{catPoint}_c}{\sum_{c: E_c > 0} w'_c}\right)$
     - `status` = `coverage < 0.8 ? 'low_coverage' : 'scored'`
   - **Display Rule:** When `status === 'low_coverage'` (`coverage < 80%`), the UI prominently displays `scoreRange` (`scoreMin–scoreMax`) alongside `coverage%` rather than presenting `pointScore` as artificially precise. When `status === 'insufficient_data'`, display `"Insufficient Data"` instead of a numeric score.

---

## 4. Preference Fit Scoring Algorithm

Preference Fit evaluates ONLY the preference dimensions that the user has **explicitly configured** AND that are **present** in the `JobSnapshot`.

| Dimension            | Configured Condition            | Match (`1.0`)                                                                                        | Partial (`0.5`)                                                       | Mismatch (`0.0`)                  | Missing in Job                                   |
| -------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------ |
| **Work Arrangement** | `workArrangements.length > 0`   | Job arrangement in user list                                                                         | Hybrid when user wants Remote or Onsite                               | Contradicts user list             | `unknown`                                        |
| **Location**         | `preferredLocations.length > 0` | Matches preferred city/region (or job is Remote & Remote accepted)                                   | Same state/country or user `willingToRelocate === 'yes'               | 'conditional'`                    | Outside preferred & `willingToRelocate === 'no'` | `unknown` |
| **Compensation**     | `minimum` or `preferred` set    | Same currency & period (or normalized annual/hourly), job upper bound ≥ `preferred` (or ≥ `minimum`) | Range overlaps `[min, preferred]` or single-bound job min ≥ `minimum` | Job upper bound < `minimum`       | `unknown` (also `unknown` on currency mismatch)  |
| **Employment Type**  | `employmentTypes.length > 0`    | Job type in user list                                                                                | —                                                                     | Not in user list                  | `unknown`                                        |
| **Seniority**        | `seniorityLevels.length > 0`    | Exact match                                                                                          | Adjacent level (±1 step)                                              | ≥ 2 steps away                    | `unknown`                                        |
| **Role / Title**     | `targetTitles.length > 0`       | Normalized title match                                                                               | Partial keyword overlap                                               | No overlap                        | `unknown`                                        |
| **Industry**         | `targetIndustries.length > 0`   | Normalized industry match                                                                            | —                                                                     | Explicitly different industry     | `unknown`                                        |
| **Travel**           | `maxTravelPercent` set          | Job travel % ≤ `maxTravelPercent`                                                                    | —                                                                     | Job travel % > `maxTravelPercent` | `unknown`                                        |

- **Zero Penalty for Unconfigured Preferences:** Dimensions left blank by the user are excluded completely. (`availabilityDate` is used for autofill and surfaced as a review note if a job specifies an earlier mandatory start date.)
- **Zero Penalty for Missing Job Info:** Missing compensation, industry, or work arrangement is reported as `unknown` (lowering Preference Coverage) rather than penalized as a mismatch.
- Equal weight across configured-and-known dimensions by default; returns `{ score: number | null, evaluatedCount, unknownCount, unconfiguredCount, breakdown }` (`score` is `null` when `evaluatedCount === 0`).

---

## 5. Separate Eligibility Evaluation

Eligibility checks run independently and produce a categorical status plus item-level reasons:

| Overall Status              | Trigger Condition                                                                                                                                                                                                 |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `no_known_conflicts`        | No eligibility requirements conflict with user's verified profile/preferences.                                                                                                                                    |
| `potential_conflict_review` | Job states an eligibility requirement (e.g., security clearance, state license, sponsorship restriction, onsite-only location) and user's profile/preferences either lack that info or have partial evidence.     |
| `confirmed_conflict`        | Explicit contradiction (e.g., job states "No visa sponsorship available" and user configured `requiresSponsorship: true` for that country; or job requires active RN license in CA and user has no such license). |

_Rule:_ Sensitive eligibility attributes (work authorization, sponsorship) are NEVER inferred from a resume; if unconfigured, any job eligibility constraint surfaces as `potential_conflict_review`.
