# JobFit

**JobFit** is a free, open-source, local-first Chrome Manifest V3 extension that helps job seekers across industries evaluate their qualifications against job descriptions and fill application forms with verified personal information under strict user control.

## Core Principles

- **Local-first, zero mandatory backend, no user accounts.**
- **Core functionality works 100% offline without any external AI API.**
- **Explainable, reproducible 3-score evaluation** (Resume Fit, Candidate Fit, Preference Fit, plus separate categorical Eligibility checks).
- **Conservative, user-controlled autofill** (preview/edit before fill, never auto-submits, never clicks consent checkboxes, never fabricates answers, includes Undo and a submission confirmation warning).
- **Minimal browser permissions** (`storage`, `activeTab`, `scripting`, `sidePanel`, `alarms`, `idle` — zero permanent `<all_urls>` host permissions).
- **AES-256-GCM encrypted local vault** powered by Web Crypto (PBKDF2-SHA256) and IndexedDB.

## Key Features

- **Master Candidate Profile & Multiple Resumes:** Maintain one verified Master Profile (including Pronouns, Phone Country Code/Device Type, and Custom Profile Fields) plus multiple tailored resumes (local PDF.js, Mammoth.js DOCX, plain-text, or manual entry) with **Resume-to-Profile Sync**, conflict detection, multi-line Education grouping, and deduplicated evidence records.
- **Job Extraction & 18 Platform Adapters:** Extracts job postings and **Apply-By deadlines** via JSON-LD, 18 platform adapters (Greenhouse, Lever, Ashby, Workday, LinkedIn, Indeed, SmartRecruiters, Workable, Rippling, BambooHR, iCIMS, Oracle Taleo, Oracle Cloud HCM, Jobvite, Wellfound, Handshake, Glassdoor, Built In), semantic HTML fallback, or manual paste — with hardened section/sub-heading recognition (`Preferred → Technical`, `Nice to Haves`), boilerplate isolation, and **Unscored Context & Soft Signals** separation (unverifiable soft traits, routine workplace practices, and company-specific future duties excluded from Fit % and surfaced in a collapsed Evidence disclosure).
- **Hybrid Local Matching (Levels 1 & 2) + Optional AI (Level 3):**
  - Deterministic skill/alias matching, one-way capability implications (`GitHub Actions → CI/CD`, `React → Frontend`, `AWS CDK → IaC`), optional transparent **Transferable Sibling Partial Credit (0.5×)**, experience, education, and separate categorical **Eligibility checks** (Work Authorization, Visa Sponsorship, DoD/DOE Security Clearance hierarchy, ITAR/EAR Export Control, Minimum Legal Age, Driver's License).
  - Local BM25+ and offline subword-concept embeddings with encrypted caching.
  - Optional AI integration supporting Chrome Built-in AI (`LanguageModel`), 100% local **Ollama** (`http://127.0.0.1:11434`, zero API key), a zero-dependency **Local Companion Gateway** ([companion/README.md](companion/README.md) supporting Gemini, OpenAI, and Anthropic Claude), **OpenAI-compatible endpoints** (LM Studio, vLLM, OpenRouter, Groq), or direct BYOK (Google Gemini / OpenAI) with PII redaction, origin-bound credentials, guarded **Level 3 AI requirement extraction + deterministic floor** (cached in memory and cleared on vault lock, keeping proven deterministic matches locked and eligibility 100% deterministic), anti-fabrication grounding validation, `not_applicable` boilerplate safeguard, grounded answer/cover-letter drafting, and opt-in auto-enhance.
- **Multi-Resume Comparison, Grounded Tailoring & Cover Letters, and Application Tracker:** Compare all saved resumes locally against any job, generate grounded resume tailoring checklists and **Cover Letter & Role Pitch outlines/drafts** (100% offline outline + optional AI draft, never fabricating skills or motivation), and track applications locally in your encrypted vault with **Due-Soon (≤7d)** filtering, multi-mode sorting, inline deadline editing, and formula-safe RFC-4180 CSV export & import.
- **Advanced Controlled Autofill (56 Canonical Fields):** Supports standard HTML forms, React-controlled components, open Shadow DOM, custom ARIA radio groups, async searchable comboboxes, sibling label recovery, repeated Work Experience / Education sections, live conditional-field notices, multi-step staleness invalidation, opt-in Resume PDF attachment, learned site/global field mappings, reusable custom answers, Undo, and a configurable pre-submission confirmation warning.
- **Eye-Comfort Appearance:** 5 calibrated themes (Light, Warm Paper, Soft Dusk, Warm Charcoal, Midnight), WCAG AAA High Contrast mode, adjustable text size, and zero-shift `scrollbar-gutter: stable` layouts.

## Documentation

- [Privacy Policy](PRIVACY.md)
- [Security Policy](SECURITY.md)
- [Contributing Guide](CONTRIBUTING.md)
- [Chrome Web Store Listing & Policy Prep](docs/chrome-web-store-listing.md)
- [Product Requirements](docs/product-requirements.md)
- [System Architecture](docs/architecture.md)
- [Data Model & Storage](docs/data-model.md)
- [Scoring Rubric](docs/scoring-rubric.md)
- [Security & Threat Model](docs/threat-model.md)
- [Development Roadmap](docs/development-roadmap.md)
- [Evaluation Plan](docs/evaluation-plan.md) & [Measured Evaluation Results](docs/evaluation-results.md)
- [Local Companion Gateway Guide](companion/README.md)
- [Architecture Decision Records (ADRs)](docs/adr/)

## Installation (Load Unpacked in Chrome)

1. Install prerequisites: **Node.js `>= 22`** and **pnpm** (`corepack enable`).
2. Install dependencies and build the production MV3 bundle:
   ```bash
   pnpm install
   pnpm build
   ```
3. Open `chrome://extensions/` in Chrome and enable **Developer mode**.
4. Click **Load unpacked** and select `.output/chrome-mv3`.
5. Click the JobFit icon, open **Dashboard**, create your local encrypted vault passphrase, and add your Master Profile and resume.

## Development & Testing Commands

```bash
pnpm install              # Install dependencies
pnpm dev                  # Launch Chrome with hot-reloading extension
pnpm build                # Build production MV3 bundle (.output/chrome-mv3)
pnpm audit:bundle         # Verify MV3 manifest, strict CSP, no remote code/secrets & size budgets
pnpm zip                  # Package Chrome Web Store release zip (.output/jobfit-*-chrome.zip)
pnpm typecheck            # Strict TypeScript checking
pnpm lint                 # ESLint with architecture layer-boundary enforcement
pnpm format:check         # Check Prettier formatting (`pnpm format` to write)
pnpm test                 # Run Vitest unit, integration, and multi-industry evaluation tests
pnpm test:smoke           # Run the 8-scenario multi-industry job parsing & scoring smoke suite
pnpm test:e2e             # Run Playwright Chromium E2E tests against .output/chrome-mv3
```

> **First-time E2E setup:** Run `pnpm exec playwright install chromium` once before `pnpm test:e2e`.

## Optional Local Companion Gateway

To keep long-lived Gemini, OpenAI, or Anthropic Claude API keys completely outside the Chrome browser, run the bundled zero-dependency companion service on `127.0.0.1`. See [companion/README.md](companion/README.md) for setup and security details.

## License

JobFit is open-source software licensed under the [MIT License](LICENSE).
