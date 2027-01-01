# Chrome Web Store Listing & Policy Readiness Package

> **Note:** This document prepares all copy, permission justifications, privacy disclosures, and pre-submission checks for an eventual Chrome Web Store submission. No external publishing actions have been executed.

---

## 1. Store Listing Copy

- **Extension Name:** JobFit — Local-First Job Fit & Controlled Autofill
- **Short Summary (≤ 132 chars):**  
  Local-first job fit evaluator and conservative application autofill assistant with an encrypted vault and optional BYOK AI.
- **Category:** Productivity
- **Language:** English

### Detailed Description

JobFit is a free, open-source, privacy-first Chrome extension that helps job seekers across industries evaluate job postings and fill out applications accurately — without creating an account, uploading resumes to a third-party cloud, or surrendering control of your submissions.

**Explainable 3-Score Job Fit (Works 100% Offline)**

- **Resume Fit:** Evaluates your currently selected resume strictly against evidence present on that resume.
- **Candidate Fit:** Evaluates your complete verified Master Profile across all experience, skills, and credentials.
- **Preference Fit & Eligibility:** Evaluates compensation (multi-currency), target experience range, work arrangement, location, employment type, work authorization, visa sponsorship, DoD/DOE security clearance hierarchy, ITAR/EAR export control, and Apply-By deadlines separately so missing posting info is never confused with a mismatch.
- **Local Hybrid Matching, Grounded Tailoring & Cover Letters:** Combines deterministic skill/alias rules, one-way capability implications, optional transferable sibling partial credit (0.5×), and offline BM25+ / local embeddings with Multi-Resume Comparison, Grounded Resume Tailoring, Cover Letter & Role Pitch outlines/drafts (never fabricating skills), and a local Application Tracker (with Due-Soon filtering, sorting, inline deadline editing, and formula-safe CSV export/import) — all with zero external API required.

**Conservative, User-Controlled Autofill**

- Preview, edit, and selectively approve every field before anything touches the webpage; sensitive and consequential fields stay unchecked for explicit review by default.
- Supports standard HTML forms, React-controlled inputs, open Shadow DOM, custom ARIA radio groups, async searchable comboboxes, sibling labels, repeated Work Experience / Education sections, live conditional-field notices, multi-step forms, and opt-in Resume PDF attachment across 18 major job boards and ATS platforms.
- **Strict safety boundaries:** Never auto-submits applications, never clicks legal/consent checkboxes, preserves existing values by default, blocks passwords/SSN/driver's license/payment/EEO fields, invalidates stale plans on step changes, supports one-click Undo, and displays a submission confirmation warning before you submit.

**Local-First Privacy & Encrypted Vault**

- Stores your Master Profile, multiple tailored resumes (PDF, DOCX & plain text), tracked applications, custom answers, and learned site mappings locally in an AES-256-GCM encrypted IndexedDB vault protected by your passphrase (with inline Side Panel/Popup unlock and 5 eye-comfort themes + High Contrast).
- Zero JobFit servers, zero user accounts, zero analytics or telemetry.
- Optional local Ollama, Chrome Built-in AI, Local Companion Gateway (Gemini, OpenAI, Anthropic Claude), OpenAI-compatible endpoints, or direct BYOK for deeper requirement reasoning and grounded answer/cover-letter drafts (with contact PII redacted before external calls).

---

## 2. Single-Purpose Statement

JobFit's single purpose is to help job seekers evaluate how well their qualifications match a job posting and selectively autofill job application forms using their own locally stored, user-verified profile and resume data.

---

## 3. Manifest Permission Justifications

| Permission                                                                              | Justification                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage`                                                                               | Stores non-sensitive extension preferences (theme, scoring weights, active resume ID, submit confirmation preference), encrypted vault metadata, and temporary unlocked session keys (`chrome.storage.local` & `chrome.storage.session`, locked to `TRUSTED_CONTEXTS`).                                                                                                                             |
| `activeTab`                                                                             | Grants temporary, user-initiated access to the currently active tab strictly when the user invokes JobFit to analyze a job description or scan/fill an application form, avoiding permanent `<all_urls>` host permissions.                                                                                                                                                                          |
| `scripting`                                                                             | Injects the on-demand `page-agent.js` script into the active tab (and accessible ATS form iframes) only when the user clicks Analyze or Scan, rather than running persistent content scripts on every website.                                                                                                                                                                                      |
| `sidePanel`                                                                             | Hosts JobFit's primary Job Fit Analysis and Autofill Preview workspace alongside the job posting or application page.                                                                                                                                                                                                                                                                               |
| `alarms`                                                                                | Enforces the user-configured vault auto-lock timer reliably across Manifest V3 service worker restarts.                                                                                                                                                                                                                                                                                             |
| `idle`                                                                                  | Supports the optional user-configurable "Strict idle lock" setting that locks the encrypted vault immediately when the user's device sleeps or becomes idle.                                                                                                                                                                                                                                        |
| `optional_host_permissions` (`https://*/*`, `http://127.0.0.1/*`, `http://localhost/*`) | Never requested at install time. Requested strictly per-origin via `chrome.permissions.request()` only when the user explicitly opts in to remember a specific HTTPS job site origin or connects an optional AI provider endpoint (e.g. `https://generativelanguage.googleapis.com/*`, `https://api.openai.com/*`, or loopback-only `http://127.0.0.1/*` / `http://localhost/*` companion gateway). |

---

## 4. Chrome Web Store Privacy Practices Disclosures

- **Data Collected by Developer:** None. JobFit has no backend server and does not collect, receive, or transmit user data to the developer.
- **Data Handled Locally on Device:** Personal & employment information, resumes, job preferences, and application answers entered by the user are stored locally inside Chrome's encrypted IndexedDB vault.
- **Third-Party Transfers:** None by default. If the user explicitly configures an optional external AI provider (Gemini, OpenAI, or their own Local Companion Gateway), sanitized job requirements and non-PII resume evidence snippets are sent directly to the user's chosen provider only on user-initiated or explicitly opted-in requests.
- **Remote Code Certification:** **No remotely hosted code.** All JavaScript, CSS, and the PDF.js worker (`assets/pdf.worker.min-*.mjs`) are bundled locally inside the extension package and enforced by `script-src 'self'; object-src 'self'` and `pnpm audit:bundle`.
- **Limited Use Certification:** Complies fully with the Chrome Web Store User Data Policy and Limited Use requirements.

---

## 5. Chrome Web Store Visual Assets (`docs/store-assets/`)

Generated deterministically from `.output/chrome-mv3` using 100% synthetic data via `pnpm capture:store-assets` ([scripts/capture-store-assets.mjs](../scripts/capture-store-assets.mjs)):

| Asset                                                                                         | Dimensions | Showcase                                                                                                        |
| --------------------------------------------------------------------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------- |
| [01-job-fit-sidepanel.png](store-assets/01-job-fit-sidepanel.png)                             | 1280×800   | 3-Score Job Fit Analysis (Resume Fit, Candidate Fit, Preference Fit, Eligibility, Apply-By countdown)           |
| [02-controlled-autofill-preview.png](store-assets/02-controlled-autofill-preview.png)         | 1280×800   | Conservative Autofill Preview & Confirm (per-field approval, EEO/consent protection, submit warning)            |
| [03-grounded-tailoring-cover-letter.png](store-assets/03-grounded-tailoring-cover-letter.png) | 1280×800   | Grounded Resume Tailoring (verified Master Profile additions, Clarify Phrasing, anti-fabrication)               |
| [04-dashboard-master-profile.png](store-assets/04-dashboard-master-profile.png)               | 1280×800   | Local-First Master Candidate Profile & Encrypted Vault (Warm Paper theme)                                       |
| [05-application-tracker-dark.png](store-assets/05-application-tracker-dark.png)               | 1280×800   | Encrypted Application Tracker (Due-Soon filter, sorting, deadlines, CSV import/export, Warm Charcoal dark mode) |
| [promo-tile-440x280.png](store-assets/promo-tile-440x280.png)                                 | 440×280    | Chrome Web Store Small Promotional Tile                                                                         |

- **Public Privacy Policy URL:** `https://github.com/JasonInTheBox/JobFit/blob/main/PRIVACY.md`

---

## 6. Pre-Release Checklist

- [x] Manifest V3 with strict CSP (`script-src 'self'; object-src 'self'`) and empty `web_accessible_resources`
- [x] Extension icons bundled (`16`, `32`, `48`, `128` px PNGs)
- [x] Automated MV3 bundle audit (`pnpm audit:bundle`) passes with 0 failures and 0 remote-code indicators
- [x] Production dependency audit (`pnpm audit --prod --audit-level=moderate`) reports 0 vulnerabilities
- [x] Unit, integration, multi-industry evaluation, and Playwright Chromium E2E suites pass (local + GitHub Actions CI)
- [x] Privacy Policy ([PRIVACY.md](../PRIVACY.md)) and Security Policy ([SECURITY.md](../SECURITY.md)) finalized
- [x] Chrome Web Store screenshots (`1280×800`) and Small Promo Tile (`440×280`) captured using 100% synthetic data ([docs/store-assets/](store-assets/))
- [x] `PRIVACY.md` hosted at stable public HTTPS URL (`https://github.com/JasonInTheBox/JobFit/blob/main/PRIVACY.md`)
- [x] Release package built and verified (`pnpm build && pnpm audit:bundle && pnpm zip` → `.output/jobfit-0.1.0-chrome.zip`)
- [ ] Manually upload `.output/jobfit-0.1.0-chrome.zip` and `docs/store-assets/*` in the Chrome Web Store Developer Dashboard when ready to publish
