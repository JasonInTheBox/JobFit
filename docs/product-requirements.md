# JobFit — Product Requirements Document (PRD)

**Status:** Draft (Phase 0 — Architecture & Planning)  
**Working Name:** JobFit  
**Target Platform:** Google Chrome (Manifest V3)

---

## 1. Vision & Problem Statement

Job seekers across all industries and experience levels spend significant time evaluating whether job postings match their background and manually re-entering identical factual information into repetitive application forms. Existing tools often require user accounts, upload personal resumes to centralized servers, produce opaque "ATS scores" with no supporting evidence, or aggressively autofill forms with fabricated or unverified data.

**JobFit** is a free, open-source, local-first, AI-augmented Chrome extension that helps job seekers:

1. **Evaluate their qualifications** against job descriptions with explainable, evidence-backed, reproducible fit scores.
2. **Automatically fill job application forms** using verified personal information under strict user control.
3. **Manage their master candidate profile**, multiple resumes, reusable custom answers, and job preferences locally.
4. **Optionally connect their own AI providers** (on-device, local, or Bring Your Own Key) for deeper requirement evaluation, field classification, and grounded answer drafting.

---

## 2. Non-Negotiable Principles

| Principle                                  | Concrete Requirement                                                                                                                                                                                             |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Free & Open-Source**                     | Permissive open-source license (MIT proposed; pending owner approval). No paywalls or telemetry.                                                                                                                 |
| **No Accounts / No Mandatory Backend**     | Works 100% locally out of the box with zero developer-operated servers.                                                                                                                                          |
| **Local-First & Privacy by Design**        | All profile, resume, and preference data stays on the user's device unless the user explicitly enables an external AI provider. Sensitive persisted data is encrypted in a local vault.                          |
| **Core Works Without External AI**         | Profile management, resume parsing, job extraction, deterministic 3-score fit analysis, and basic autofill work completely offline without any AI API key.                                                       |
| **Explainable & Reproducible Fit Scores**  | Identical inputs + scoring weights produce identical scores. Every matched qualification cites traceable resume or profile evidence. Scores are never presented as ATS scores or hiring/interview probabilities. |
| **Conservative, User-Controlled Autofill** | Preview → Edit → Confirm → Fill → Verify. Never auto-submit. Never click legal/consent checkboxes. Never overwrite non-empty fields by default. Never fabricate qualifications or answers.                       |
| **Industry-Agnostic**                      | Supports job seekers across healthcare, finance, operations, education, trades, creative roles, and engineering — not only software engineers.                                                                   |

---

## 3. Target Users

- **General job seekers** applying across varied company career sites and ATS platforms (Greenhouse, Lever, Ashby, Workday, custom career portals).
- **Multi-track applicants** who maintain several tailored resumes derived from one verified master career history.
- **Privacy-conscious professionals** who refuse to upload resumes or personal contact information to third-party SaaS tools.

---

## 4. MVP Scope vs. Deferred Scope

### 4.1 MVP Scope (Phases 1–4)

The MVP delivers a complete, usable, zero-AI-required local-first extension:

1. **Extension Foundation (Phase 1):**
   - WXT + React + TypeScript (strict) + Tailwind CSS v4 + Manifest V3.
   - Popup, Side Panel, and Dashboard/Options UI with light & dark themes.
   - Background service worker, typed runtime messaging, and on-demand content script injection (`activeTab` + `scripting`).
   - Minimal initial permissions (`storage`, `activeTab`, `scripting`, `sidePanel`).
2. **Candidate Profile & Resume Management (Phase 2):**
   - One verified **Master Candidate Profile** (identity, contact, links, education, employment, projects, skills, certifications, licenses, languages, achievements, custom fields).
   - **Job Preferences** (titles, industries, seniority, employment types, compensation, locations, work arrangement, relocation, work authorization, sponsorship, travel, availability).
   - **Multiple Resumes** with active resume selection, PDF (bundled PDF.js) and plain-text import, manual entry, review/correction workflow, conflict detection against the master profile, and stable **Evidence Records**.
   - Local persistence (IndexedDB + Chrome Storage) with **Web Crypto AES-GCM encrypted vault**, versioned JSON import/export, and full data deletion.
3. **Deterministic Job Fit Engine (Phase 3):**
   - Generic job extraction pipeline (JSON-LD `JobPosting` → platform adapters for Greenhouse & Lever → semantic containers → visible text → user selection → manual paste) with editable preview.
   - Atomic requirement extraction and deduplication.
   - Level 1 deterministic matching (normalized keywords, extensible industry-agnostic skill aliases, education/experience checks).
   - Three separate scores: **Resume Fit**, **Candidate Fit**, and **Preference Fit**, plus separate **Eligibility Evaluation**.
   - Customizable scoring weights with reset, unknown/coverage reporting, and evidence-backed Side Panel UI.
4. **Basic Intelligent Autofill (Phase 4):**
   - Controlled pipeline: Scan → Extract Metadata → Classify → Retrieve Verified Value → Plan → Preview/Edit → Confirm → Fill → Verify.
   - Support for standard HTML inputs, textareas, `<select>` elements, radio groups, and non-consent checkboxes.
   - Strict safety invariants (no auto-submit, no consent clicks, no overwriting populated fields by default, no sensitive/protected fields, stale-plan invalidation).
   - Site-specific and global learned field mappings + reusable custom answers.

### 4.2 Post-MVP Core Phases (Phases 5–8)

- **Phase 5 — Optional AI Integration:** Provider-independent AI abstraction, Chrome built-in AI (`LanguageModel` Prompt API), secure local companion gateway for cloud BYOK, Gemini & OpenAI adapters, structured Zod-validated outputs, LLM requirement evaluation, AI-assisted field classification, grounded answer drafting, and deterministic fallbacks.
- **Phase 6 — Semantic Matching & AI Evaluation:** Local Transformers.js embeddings, cached resume evidence embeddings, cosine similarity retrieval, hybrid matching, benchmark dataset, and measured accuracy/latency/cost evaluation.
- **Phase 7 — Advanced Platform Compatibility:** Ashby, Workday, custom dropdowns, searchable comboboxes, React-controlled inputs, repeating employment/education sections, date fields, multi-step forms, supported shadow DOM/iframes, and resume attachment fields.
- **Phase 8 — Production Readiness:** Accessibility, security, privacy, dependency, permission, bundle-size, and Chrome Web Store policy reviews; release packaging and documentation.

### 4.3 Explicitly Deferred (Phase 9 — Not in MVP)

Do not implement without explicit approval:

- Application tracker / CRM and job history analytics.
- Automatic multi-resume comparison and automated resume tailoring.
- DOCX import (Mammoth.js).
- Additional AI providers beyond initial set (Anthropic, Ollama, custom OpenAI-compatible endpoints are phased in after Phase 5 foundation).
- Internationalization / multilingual support.
- Non-Chrome browsers, cross-device sync, and MCP integration.

---

## 5. UX & Interface Requirements

1. **Popup:** Active resume selector, quick "Analyze Current Job" trigger, quick "Scan & Plan Autofill" trigger, buttons to open Side Panel and Dashboard, vault lock/unlock status indicator.
2. **Side Panel:** Primary job workspace — editable job preview (when extraction is incomplete), three fit score cards (Resume, Candidate, Preference), eligibility banner, category breakdown, matched/partial/missing requirements with clickable resume evidence excerpts, autofill preview/edit/confirm/undo panel, saved & drafted answers.
3. **Dashboard / Options Page:** Full-page workspace for Master Profile, Resumes, Job Preferences, Custom Answers, AI Providers, Scoring Weights, Learned Field Mappings, and Privacy/Vault/Import/Export/Delete controls.
4. **Visual Design:** Minimalist, professional, responsive, accessible (WCAG 2.1 AA target), light and dark themes, no decorative clutter or unnecessary animations.
