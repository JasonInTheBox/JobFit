# JobFit Privacy Policy

**Effective Date:** December 2026  
**Project:** JobFit (Open-Source Chrome Extension)

JobFit is designed from the ground up as a **local-first, privacy-by-design** browser extension. There are **no JobFit user accounts**, **no JobFit backend servers**, and **no analytics, tracking, or telemetry**.

---

## 1. What Data JobFit Stores Locally

All user data you enter or import into JobFit is stored exclusively inside your own Chrome browser profile:

- **Encrypted IndexedDB Vault (`jobfit_db`):**
  - Master Candidate Profile (identity, pronouns, contact info, employment history, education, skills, credentials, projects, languages, links, and user-defined custom fields)
  - Job Preferences (work arrangement, compensation, experience range, work authorization, visa/export-control status, security clearance, notice period, availability, application defaults, and operational preferences — sensitive eligibility fields are never inferred from resumes)
  - Uploaded Resumes (extracted text, structured evidence records, and original PDF binaries; DOCX text extracted locally)
  - Local Application Tracker / Job History (saved postings, statuses, fit snapshots, Apply-By deadlines, and notes)
  - Saved Custom Answers and Learned Field Mappings
  - Cached Local Evidence Embeddings (computed offline for hybrid semantic retrieval)
  - Optional AI Provider Credentials (stored in an isolated `credentials` store and **excluded from all exports and backups**)
- **Chrome Local Storage (`chrome.storage.local`, restricted to `TRUSTED_CONTEXTS`):**
  - Non-sensitive UI settings (theme/color preset, font scale, active resume ID, scoring weights, transferable-skill and semantic thresholds, AI provider configuration without secrets, submit confirmation preference)
  - Vault cryptographic metadata (PBKDF2 salt, iteration count, and wrapped Data Encryption Key — never your passphrase)
  - Non-PII cross-view synchronization revision tokens
- **Chrome Session Storage (`chrome.storage.session`, restricted to `TRUSTED_CONTEXTS`):**
  - Temporary unlocked session Data Encryption Key (kept in memory only until auto-lock timeout, manual lock, idle lock, or browser close)

JobFit **never** uses `chrome.storage.sync` for personal profile data, resumes, or credentials.

---

## 2. Encryption & Local Vault Protection

Sensitive records in IndexedDB are encrypted using the browser's built-in **Web Crypto API**:

- **Key Derivation:** PBKDF2-SHA256 (`>= 100,000` iterations, default `600,000`) with a cryptographically random 128-bit salt per vault.
- **Record Encryption:** AES-256-GCM with unique random 96-bit IVs per write and Additional Authenticated Data (AAD) binding each ciphertext to its store name and record key.
- **Limitations:** Browser-based encryption protects data at rest when the vault is locked, but cannot defend against a compromised operating system, malicious Chrome profile access while unlocked, or malicious third-party extensions with elevated privileges. See [docs/threat-model.md](docs/threat-model.md) for the full threat model.

---

## 3. Network Access & Optional AI Providers

- **Default Mode (100% Offline):** By default, JobFit makes **zero external network requests**. PDF parsing, job description extraction, Level 1 deterministic matching, Level 2 local hybrid semantic matching, and form autofill all run locally inside your browser.
- **Optional On-Device / Local AI (Chrome Built-in AI, Ollama, Loopback LM Studio/vLLM):** Runs locally on your device (`127.0.0.1` / `localhost` or on-device `LanguageModel`) without transmitting data to external cloud servers.
- **Optional Local Companion Gateway (`companion/server.mjs`):** Runs on your own machine (`127.0.0.1`), holding your Gemini, OpenAI, or Anthropic Claude API keys outside the browser and forwarding only sanitized prompts to your chosen provider.
- **Optional Bring Your Own Key (BYOK — Gemini / OpenAI / Custom HTTPS OpenAI-Compatible):** Only activated if you explicitly choose a provider, acknowledge the browser credential risk disclosure, grant per-origin host permission, and trigger an AI action (or explicitly opt in to auto-run AI reasoning on Analyze). Custom endpoint credentials are bound to their saved origin.
- **Data Minimization:** Before sending any optional AI request, JobFit redacts direct contact identifiers (name, email, phone, street address, profile links) and transmits only sanitized job requirements, non-PII resume evidence snippets, or field labels (never field values). Optional Level 3 AI requirement extraction transmits only sanitized job metadata/descriptions (zero candidate PII) and caches extracted results strictly in memory, cleared automatically when the vault locks.
- **Zero Developer Access:** The JobFit maintainers never receive, log, proxy, sell, or have access to your resumes, profile data, job descriptions, or API keys.

---

## 4. Website Access & Controlled Autofill

- JobFit does **not** request permanent access to all websites (`<all_urls>`).
- Page analysis and form scanning run strictly **on demand** on the active tab when you click Analyze or Scan (or on specific origins you explicitly authorize via Chrome's optional host permissions).
- Injected content scripts (`page-agent.js`) **never** receive your full candidate profile or AI API keys — only the specific field values you explicitly approve in the preview UI.
- JobFit **never** automatically submits job applications, clicks legal/consent checkboxes, or fills passwords, government IDs, payment fields, or demographic/EEO disclosures.

---

## 5. User Control, Export, and Deletion

You have complete control over your data at all times from **Dashboard → Privacy & Vault**:

- **Encrypted Backup Export:** Downloads your AES-GCM encrypted vault records (excluding AI credentials).
- **Plaintext JSON Export:** Available only after explicit confirmation (excluding AI credentials).
- **Application Tracker CSV Export & Import:** Downloads a formula-safe RFC-4180 CSV of your tracked applications on demand, and imports validated CSV spreadsheets locally with URL/title deduplication.
- **Site Permission Revocation:** Revoke any granted optional website or AI host permissions anytime from **Dashboard → Privacy & Vault**.
- **Full Deletion:** Typing `DELETE` and clicking **Permanently Delete Everything** immediately erases session keys, local storage settings, and the entire IndexedDB database.
- **Uninstalling JobFit** removes all extension storage from Chrome.

---

## 6. Chrome Web Store Limited Use Compliance

JobFit's use of browser data is strictly limited to providing user-facing job fit evaluation and user-confirmed application autofill within the extension. Data is never transferred to third parties (except to an AI provider you explicitly configure and invoke), never used for advertising, and never used to build user profiles or creditworthiness assessments.

---

## 7. Contact & Policy Updates

Because JobFit is an open-source project without user accounts, updates to this policy are published alongside releases in this repository. For privacy or security questions, see [SECURITY.md](SECURITY.md).
