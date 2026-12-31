# JobFit — Development Roadmap, Git Strategy & Licensing

**Status:** Draft (Phase 0 — Architecture & Planning)

---

## 1. Phased Implementation Roadmap & Acceptance Criteria

### Phase 0 — Architecture and Planning (Current)

- **Deliverables:** PRD, System Architecture, Data Model & Storage Design, Scoring Rubric, Threat Model & BYOK Design, Development Roadmap, Evaluation Plan, initial ADRs, `AGENTS.md`, and independent architecture + security reviews.
- **Exit Gate:** All significant review findings resolved and plan approved by project owner.

### Phase 1 — Extension Foundation

- **Scope:** WXT + React 19 + TypeScript (strict) + Tailwind CSS v4 (`@tailwindcss/vite`) + Zod v4 + Vitest + ESLint (with layer-boundary rules) + Prettier + GitHub Actions CI. Manifest V3 with `storage`, `activeTab`, `scripting`, `sidePanel`, `alarms`. Popup (direct `chrome.sidePanel.open`), Side Panel, and Options shells (light/dark theme). Background service worker with typed Zod-validated runtime messaging, exact entrypoint sender allowlist, awaited `chrome.storage.local` `TRUSTED_CONTEXTS` hardening, on-demand `/page-agent.js` injection (with idempotency guard), active-tab text extraction, and distinct `RESTRICTED_PAGE` vs `PERMISSION_REQUIRED` error handling.
- **Acceptance Criteria:**
  - Extension loads cleanly in Chrome from unpacked production build.
  - Popup, Side Panel, and Options page open and switch themes cleanly.
  - Permitted active tab text is extracted on demand; `chrome://` / Chrome Web Store pages return clear, recoverable errors.
  - Zero permanent host permissions in built `manifest.json`.
  - `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build` all pass in CI.

### Phase 2 — Candidate Profile & Resume Storage (Split into 3 Testable Sub-Milestones)

- **Phase 2A — Domain Schemas & Encrypted Vault:** Zod v4 domain schemas (`http:`/`https:` URL validation, compensation periods, strict dates), Web Crypto KEK/DEK envelope encryption (`PBKDF2-SHA256` ≥ 600k iterations, recomputed AAD, binary blob encryption), IndexedDB repositories, `chrome.alarms` + `unlockedUntil` auto-lock, and cross-surface `VAULT_LOCKED` broadcast.
- **Phase 2B — Master Profile, Job Preferences & Data Management:** Master Profile editor, Job Preferences editor, versioned JSON import/export (encrypted backups excluding credentials + confirmed plaintext export), and full data deletion.
- **Phase 2C — Multi-Resume, Hardened PDF.js & Evidence Tracking:** Manual resume creation, plain-text import, bundled PDF.js + local worker (`isEvalSupported: false`, `enableXfa: false`, `disableFontFace: true`, scanned-PDF detection & manual fallback), editable structured-resume review/correction workflow with Master Profile conflict detection, stable Evidence Records, multiple resume management, and active resume selector.
- **Acceptance Criteria:**
  - Verified Master Profile saves and reloads across Chrome restarts after vault unlock.
  - Multiple resumes remain isolated with distinct evidence records.
  - Invalid JSON imports are rejected with clear validation errors.
  - Sensitive records in IndexedDB are stored as AES-GCM ciphertext envelopes.
  - Works 100% offline with zero external AI calls.

### Phase 3 — Deterministic Job Fit Engine

- **Scope:** 6-stage job extraction pipeline (JSON-LD → Greenhouse & Lever adapters → semantic DOM → visible text → selection → manual paste) with editable Side Panel preview. Atomic requirement extraction & deduplication. Level 1 deterministic matcher (industry-agnostic skill alias dictionary, boundary-safe keyword matching, non-overlapping experience duration calculator, education/credential checks). Resume Fit, Candidate Fit, Preference Fit, and separate Eligibility Evaluation. Customizable/resettable scoring weights and evidence-backed Side Panel UI.
- **Acceptance Criteria:**
  - Identical inputs + weights produce identical scores (100% deterministic).
  - Unknown/missing info is distinguished from mismatches and reflected in coverage/score range.
  - Switching active resume updates Resume Fit without altering Candidate Fit.
  - Every matched requirement links to traceable `evidenceId` excerpts.
  - Works 100% offline with zero external AI calls.

### Phase 4 — Basic Intelligent Autofill (MVP Complete)

- **Scope:** Form scanner (visible/editable inputs, textareas, selects, radio groups, non-consent checkboxes, section context), 7-tier classifier (tiers 1–5 deterministic), safety denylist, Autofill Planner, Side Panel Preview/Edit/Confirm/Undo UI, DOM revalidation + framework-safe native setter writing + post-fill verification, site-specific & global learned field mappings, and reusable Custom Answers.
- **Acceptance Criteria:**
  - Supported fields classify accurately; only approved values are written.
  - Existing non-empty fields are preserved by default; unknown, hidden, disabled, and prohibited fields remain untouched.
  - Applications are never submitted and consent checkboxes are never clicked.
  - Navigation or DOM changes invalidate stale plans (`STALE_PLAN`).
  - Playwright E2E tests pass against local mock application forms.

### Phase 5 — Optional AI Integration

- **Scope:** Provider-independent AI interface, Chrome Built-in AI (`LanguageModel` availability + download progress + user gesture handling), optional local companion gateway (`127.0.0.1`), Gemini & OpenAI adapters, structured Zod-validated outputs with anti-fabrication `evidenceId` validation, connection testing, Level 3 LLM requirement evaluation, AI-assisted field classification, grounded answer drafting, and deterministic fallbacks.
- **Acceptance Criteria:**
  - Full extension remains usable when AI is disabled, offline, rate-limited, or misconfigured.
  - All automated tests use mocked provider responses.
  - Security review passes before connecting real user credentials.

### Phase 6 — Semantic Matching & AI Evaluation

- **Scope:** Local Transformers.js embedding provider (bundled WASM/ONNX, cached by resume + model version), cosine similarity retrieval, hybrid matching, benchmark dataset across industries, and measured evaluation comparing exact keyword, alias, TF-IDF/BM25, semantic, hybrid, and LLM-assisted matching.
- **Acceptance Criteria:**
  - Measured accuracy, latency, memory, and token/cost benchmarks recorded in `docs/evaluation-plan.md` / benchmark reports (no fabricated metrics).

### Phase 7 — Advanced Platform Compatibility

- **Scope:** Ashby & Workday adapters, custom dropdowns/comboboxes, React-controlled components, repeating employment/education sections, date inputs, multi-step forms, supported shadow DOM / permitted iframes, resume attachment fields, and improved learned mappings.

### Phase 8 — Production Readiness

- **Scope:** Accessibility audit, security & privacy review, dependency & permission audit, bundle size & performance profiling, regression suite, Chrome Web Store policy compliance, privacy policy, README, CONTRIBUTING, SECURITY, and release packaging (no publishing without explicit owner approval).

### Phase 9 — Future Features (Out of Initial MVP)

- Application tracker, multi-resume comparison, resume tailoring, DOCX (Mammoth.js), analytics, additional AI providers (Anthropic, Ollama, custom OpenAI-compatible endpoints if not added earlier), i18n, additional Chromium browsers, optional sync, MCP integration.

---

## 2. Recommended Git Branch Strategy

Use a lightweight **trunk-based feature-branch workflow** (skipping a permanent `develop` branch until post-release maintenance warrants it, to keep solo/small-team history clean and reviewable):

- `main` — always green (passing typecheck, lint, unit/integration/E2E tests, and build).
- Feature branches per milestone/chunk:
  - `chore/phase-0-architecture` (or commit Phase 0 directly to `main` as initial commit once approved)
  - `feature/extension-foundation`
  - `feature/profile-management`
  - `feature/job-fit-engine`
  - `feature/autofill-engine`
  - `feature/ai-providers`
  - `feature/semantic-matching`
  - `feature/platform-adapters`

**Git Hygiene:**

- Never commit API keys, personal resumes, vault exports, `.wxt/`, `.output/`, `node_modules/`, or Playwright artifacts.
- Keep commits small, scoped, and aligned with testable chunks.

---

## 3. Open-Source License Recommendation

**Recommendation: MIT License**

- **Why MIT fits JobFit:**
  - Simple, widely understood permissive license standard in the TypeScript/browser-extension ecosystem.
  - Encourages community contributions, forks, and independent security audits with minimal legal friction.
  - Includes standard "AS IS" warranty and liability disclaimer (important for a job-application assistant that must not be treated as legal or hiring advice).
- **Alternative to consider:** **Apache-2.0** (adds an explicit patent grant and requires stating changes in modified files — slightly more verbose, often preferred if corporate contributors are expected).
- **Decision needed:** Please confirm whether you prefer **MIT** or **Apache-2.0** before we add `LICENSE` in Phase 1.
