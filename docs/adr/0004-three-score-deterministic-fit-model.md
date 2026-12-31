# ADR-0004: Three-Score Deterministic Fit Model with Separate Eligibility Evaluation

- **Status:** Accepted (2026-12-24)
- **Date:** 2026-12-24

## Context

Single opaque "match percentages" conflate three distinct questions: (1) Does my _active resume_ show what the job asks for? (2) Do _I_ actually have those qualifications across my full background? (3) Do _I_ even want this job? Blending eligibility blockers (like visa sponsorship or required licenses) into a percentage also misleads job seekers.

## Decision

1. Compute three independent scores using pure deterministic TypeScript functions in `src/domain/scoring/`:
   - **Resume Fit** (active resume evidence only)
   - **Candidate Fit** (verified Master Profile evidence)
   - **Preference Fit** (configured preferences only; zero penalty for unconfigured preferences or missing job fields)
2. Evaluate **Eligibility** separately as a categorical status (`no_known_conflicts` | `potential_conflict_review` | `confirmed_conflict`).
3. Redistribute category weights proportionally when a category is genuinely absent from a job description, while keeping `unknown` requirements out of the point-score denominator and displaying **Evaluation Coverage %** and a **score range (`min–max`)** when coverage is below 80%.
4. Keep scoring strictly independent of AI providers: Level 1 (deterministic), Level 2 (semantic retrieval), and Level 3 (LLM evaluation) all emit `RequirementEvaluation[]` consumed by the same deterministic scorer.

## Consequences

- **Positive:** Reproducible, auditable, explainable scores; immediately highlights when a candidate is qualified (`Candidate Fit` high) but their current resume omits key evidence (`Resume Fit` lower); honest about missing data.
- **Negative / Tradeoffs:** Slightly richer UI needed in the Side Panel to present three scores, coverage/ranges, and eligibility cleanly without visual clutter.
