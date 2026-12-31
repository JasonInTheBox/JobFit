# JobFit — Testing & Evaluation Plan

**Status:** Draft (Phase 0 — Architecture & Planning)

---

## 1. Automated Testing Pyramid

### 1.1 Unit Tests (Vitest — Pure TypeScript, Zero Chrome Dependency)

Run on every commit and in CI (`pnpm test:unit`):

- **Domain Schemas:** Valid/invalid Master Profile, Job Preferences, Resume, Job Snapshot, Custom Answer, and Learned Mapping fixtures.
- **Skill Normalization & Matching:** Alias resolution, boundary safety (`Java` vs `JavaScript`, `C` vs `C++`, `React` ≠ `Angular`), non-overlapping experience duration math, degree hierarchy comparison.
- **Requirement Extraction & Deduplication:** Separating requirements from company blurbs/benefits; merging duplicate skill mentions.
- **Scoring Engine:** Default & custom weights, absent-category proportional weight redistribution, unknown/coverage/score-range math, determinism checks, Preference Fit zero-penalty rules, Eligibility conflict states.
- **Autofill Engine:** 7-tier classification priority, safety denylist (passwords, SSN, EEO, consent checkboxes, submit buttons), existing-value preservation, consequential-field confirmation flags, learned mapping matching.
- **Crypto & Migrations:** Web Crypto AES-GCM encrypt/decrypt roundtrips, wrong-passphrase failure, AAD tamper rejection, unique IV verification, schema version migrations.

### 1.2 Integration Tests (Vitest + fake-indexeddb / mocked Chrome APIs)

Run in CI (`pnpm test:integration`):

- Runtime message envelope validation and sender-trust rejection (content script attempting trusted-only command).
- Service worker statelessness (re-initializing state cleanly from `chrome.storage.session` + IndexedDB).
- Storage repositories (encrypt → store → restart/reload → unlock → decrypt).
- PDF.js text extraction on synthetic PDF fixtures (multi-page text PDF + image-only scanned PDF warning).
- Job extraction adapters against saved HTML fixtures (JSON-LD, Greenhouse, Lever, generic).
- AI provider adapter contract tests using deterministic mocked HTTP/API responses + anti-fabrication `evidenceId` stripping.

### 1.3 End-to-End Tests (Playwright + Persistent Chromium Context)

Run against the **unpacked production build** (`.output/chrome-mv3`):

- Local test server serving synthetic mock job & application pages:
  - Standard HTML form, React-controlled form, dynamic conditional fields, duplicate labels across sections, required/optional fields, hidden/disabled fields, pre-filled fields, and multi-section forms.
- Full user journeys:
  - Vault creation → Profile & resume upload → Review → Save → Browser restart → Vault unlock → Data intact.
  - Job page analysis → 3-score display → Switch active resume → Resume Fit updates while Candidate Fit holds steady.
  - Autofill scan → Preview → Deselect/edit field → Confirm → Verify DOM values → Undo.
  - Full data deletion wipes all persisted records.
- **Security Regression E2E:**
  - Malicious job posting containing prompt-injection text inside hidden elements.
  - Navigation or DOM mutation between Preview and Confirm triggers `STALE_PLAN` and refuses to write.
  - Malformed AI response is rejected and falls back cleanly.

---

## 2. AI & Retrieval Benchmark Evaluation (Phase 6)

No accuracy percentage will be claimed until measured on a manually reviewed, synthetic multi-industry benchmark dataset (`tests/evaluation/`).

### 2.1 Synthetic Benchmark Dataset

- **Industries covered:** Software engineering, healthcare/nursing, finance/accounting, operations/supply chain, marketing, and customer success (zero real user PII).
- **Artifacts:** Synthetic resumes, corresponding master profiles, job descriptions, gold-standard atomic requirements, expected evidence matches, expected field classifications, expected autofill values, ambiguous/unknown cases, and adversarial prompt-injection cases.

### 2.2 Evaluation Matrix & Metrics

We will compare six retrieval/matching configurations on identical inputs and record actual measured results:

1. Exact keyword matching
2. Keyword + alias dictionary (Phase 3 baseline)
3. TF-IDF / BM25
4. Local semantic retrieval (Transformers.js)
5. Hybrid (deterministic + semantic)
6. Hybrid + LLM verification (Phase 5/6)

**Tracked Metrics:**

- Requirement extraction precision & recall
- Evidence retrieval recall@k & accuracy
- Requirement evaluation agreement with human gold labels
- Field classification accuracy
- **Autofill precision (prioritized over coverage)**, coverage, and incorrect-fill rate
- Score consistency across repeated runs
- Analysis latency (p50/p95), model initialization latency, peak memory usage, and API token/cost estimates
