# JobFit — System Architecture

**Status:** Draft (Phase 0 — Architecture & Planning)

---

## 1. Architectural Overview

JobFit uses a **layered, local-first Manifest V3 extension architecture** that strictly separates pure domain logic from Chrome APIs, React UI, storage adapters, and AI providers.

### Layer Dependency Rules (Strict Acyclic Graph)

```text
Presentation Layer (entrypoints/popup, sidepanel, options + src/components, src/features)
        │
        ▼
Application Layer (src/application/* — use-case coordinators & services)
        │
        ├──────────────────────────┬──────────────────────────┐
        ▼                          ▼                          ▼
Domain Layer               Browser Integration Layer    Infrastructure Layer
(src/domain/*)             (src/browser/*)              (src/storage/*, src/parsers/*, src/ai/*)
[ZERO Chrome/React/IO]     [Chrome APIs, DOM, Adapters] [IDB, Crypto, PDF.js, AI Providers]
```

**Invariants:**

- `src/domain/` MUST NOT import from `chrome`, `wxt`, `react`, `src/browser/`, `src/storage/`, `src/ai/`, or `src/features/`. Every domain module is testable as plain TypeScript in Vitest.
- `entrypoints/page-agent.ts` (injected content script) MUST NOT receive the full candidate profile, raw API keys, or vault keys. It operates strictly on untrusted webpage DOM and receives only minimal, user-approved autofill payloads.
- Circular dependencies between layers are forbidden and will be enforced via ESLint import boundaries in Phase 1.

---

## 2. Extension Surfaces & WXT Entrypoints

Following WXT's file-based entrypoint conventions:

| Entrypoint                  | WXT Type               | Runtime Context                                    | Responsibility                                                                                                                                                                                                                               |
| --------------------------- | ---------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entrypoints/background.ts` | `defineBackground`     | MV3 Service Worker (ephemeral)                     | Message router, script injection coordinator, permission checks, vault session lifecycle coordination, AI network requests (trusted context). Never assumes in-memory variables persist across idle suspension.                              |
| `entrypoints/page-agent.ts` | `defineUnlistedScript` | Isolated World Content Script (injected on demand) | Extracts job description data, scans form fields, validates document/field state, applies user-approved autofill actions, and verifies resulting DOM values. Compiled to `/page-agent.js` and injected via `chrome.scripting.executeScript`. |
| `entrypoints/popup/`        | HTML + React           | Trusted Extension Page                             | Compact launcher: active resume selector, quick analyze/autofill triggers, vault status, open Side Panel / Dashboard.                                                                                                                        |
| `entrypoints/sidepanel/`    | HTML + React           | Trusted Extension Page                             | Primary job analysis, evidence inspection, autofill preview/edit/confirm/undo, and answer drafting workspace.                                                                                                                                |
| `entrypoints/options/`      | HTML + React           | Trusted Extension Page                             | Full-screen Dashboard for Master Profile, Resume import/management (runs PDF.js worker here), Job Preferences, Custom Answers, Scoring Weights, Learned Mappings, AI Providers, and Vault/Privacy controls.                                  |

**Why `defineUnlistedScript` instead of static `content_scripts`?**  
Declaring static content scripts with `<all_urls>` requires broad permanent host permissions and injects code into every webpage the user visits. Using `defineUnlistedScript` + `activeTab` + `chrome.scripting.executeScript` injects `/page-agent.js` only when the user invokes JobFit on a tab (or on origins the user explicitly grants via optional host permissions in later phases).

---

## 3. End-to-End Data Flow Diagram

```mermaid
flowchart TD
    User["User"]

    subgraph UI["Presentation Layer (Trusted Extension Pages)"]
        Popup["Popup UI"]
        SidePanel["Side Panel UI"]
        Options["Dashboard / Options UI"]
    end

    subgraph BG["Background Service Worker (Trusted, Ephemeral)"]
        Router["Typed Message Router"]
        Perm["Permission & Origin Guard"]
        Injector["On-Demand Script Injector"]
        AICoord["AI Provider Coordinator"]
    end

    subgraph Core["Application & Domain Layers"]
        ProfileSvc["Profile & Resume Service"]
        FitEngine["Job Fit Engine (3 Scores + Eligibility)"]
        AutofillPlanner["Autofill Planner & Classifier"]
    end

    subgraph Infra["Infrastructure Layer (Local-First)"]
        Vault["Web Crypto Vault (AES-GCM + PBKDF2)"]
        IDB["IndexedDB (Resumes, Files, Embeddings, Snapshots)"]
        ChromeStore["chrome.storage.local & session (TRUSTED_CONTEXTS)"]
        PDF["Bundled PDF.js + Local Worker"]
    end

    subgraph Page["Active Browser Tab (Untrusted Renderer)"]
        DOM["Webpage DOM"]
        Agent["Injected page-agent.js (Isolated World)"]
    end

    subgraph OptionalAI["Optional AI Providers (Opt-In Only)"]
        BuiltIn["Chrome Built-in AI (LanguageModel)"]
        Companion["Local Companion Gateway (127.0.0.1)"]
        Cloud["Cloud APIs (Gemini / OpenAI / Custom)"]
    end

    User --> Popup
    User --> SidePanel
    User --> Options

    Options -->|"PDF Upload"| PDF
    PDF -->|"Extracted Text + Pages"| ProfileSvc
    ProfileSvc --> Vault
    Vault --> IDB
    Vault --> ChromeStore

    SidePanel -->|"1. Analyze Active Tab"| Router
    Router --> Perm
    Perm --> Injector
    Injector -->|"executeScript(/page-agent.js)"| Agent
    Agent -->|"Read-only DOM scrape"| DOM
    Agent -->|"Untrusted JobSnapshot"| Router
    Router -->|"Validated JobSnapshot"| FitEngine
    FitEngine -->|"Read Verified Profile + Active Resume"| Vault
    FitEngine -->|"3 Scores + Evidence + Eligibility"| SidePanel

    SidePanel -->|"Optional AI Eval (Explicit Opt-In)"| AICoord
    AICoord -.->|"On-device"| BuiltIn
    AICoord -.->|"Sanitized Payload + Local Token"| Companion
    Companion -.->|"API Key Server-Side"| Cloud

    SidePanel -->|"2. Scan Form"| Router
    Router --> Agent
    Agent -->|"FieldMetadata[] + DocumentToken"| Router
    Router --> AutofillPlanner
    AutofillPlanner -->|"AutofillPlan (Preview)"| SidePanel
    User -->|"3. Review, Edit & Confirm"| SidePanel
    SidePanel -->|"Approved Actions Only (No Full Profile)"| Router
    Router --> Agent
    Agent -->|"Revalidate Token + Write + Verify"| DOM
    Agent -->|"FillResult[]"| SidePanel
```

---

## 4. Runtime Messaging Protocol

All messages between UI pages, the Background Service Worker, and the injected `page-agent.js` use a **strictly typed, Zod-validated request/response envelope**.

### 4.1 Envelope Contract

```typescript
export interface MessageEnvelope<TType extends string, TPayload> {
  protocolVersion: 1;
  requestId: string; // crypto.randomUUID()
  type: TType;
  timestamp: string; // ISO-8601
  payload: TPayload;
}

export type MessageResponse<TData> =
  | { ok: true; requestId: string; data: TData }
  | { ok: false; requestId: string; error: ExtensionError };

export interface ExtensionError {
  code:
    | 'INVALID_MESSAGE'
    | 'UNAUTHORIZED_SENDER'
    | 'RESTRICTED_PAGE'
    | 'PERMISSION_REQUIRED'
    | 'PERMISSION_DENIED'
    | 'VAULT_LOCKED'
    | 'STALE_PLAN'
    | 'EXTRACTION_FAILED'
    | 'AI_UNAVAILABLE'
    | 'AI_PROVIDER_ERROR'
    | 'INTERNAL_ERROR';
  message: string;
  recoverable: boolean;
  details?: Record<string, unknown>;
}
```

### 4.2 Sender Validation & State Synchronization Rules

Every `chrome.runtime.onMessage` handler in `background.ts` validates `sender` before dispatching:

1. `sender.id === chrome.runtime.id` (reject all external extension/webpage messages).
2. **Trusted UI commands** (vault unlock/lock, profile read/write, AI requests, settings updates, export/delete) MUST verify:
   - `sender.origin === new URL(chrome.runtime.getURL('')).origin`
   - `sender.frameId === 0`
   - `sender.url` matches an exact allowlist of extension HTML entrypoints (`popup.html`, `sidepanel.html`, `options.html`) — note that `options.html` opens in a tab and therefore _has_ a `sender.tab`, so we never rely on `!sender.tab` alone.
   - Zero extension HTML pages or `/page-agent.js` are exposed in `web_accessible_resources`.
3. **Page-agent commands** are initiated by `background.ts` via `chrome.tabs.sendMessage(tabId, msg, { frameId })` after verifying target tab/frame eligibility. Inside `page-agent.js`, an idempotency guard (`window.__JOBFIT_PAGE_AGENT_LOADED__`) prevents duplicate listeners, incoming messages verify `sender.id === chrome.runtime.id`, and `page-agent.js` NEVER listens to `window.postMessage` from the webpage.
4. **Cross-Surface Synchronization:** Open extension surfaces (Popup, Side Panel, Options) subscribe to `chrome.storage.onChanged` (for settings/active resume/vault status) and background broadcast events (`VAULT_LOCKED`, `DATA_CHANGED`) so all surfaces immediately purge decrypted React state upon vault lock and refresh when profile/resume data changes.

### 4.3 Message Catalog (Phases 1–5)

| Message Type                  | Direction            | Trust Level | Purpose                                                                                                                                               |
| ----------------------------- | -------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PING_PAGE_AGENT`             | BG → Page Agent      | Tab         | Check if `/page-agent.js` is already injected in target tab/frame before injecting again.                                                             |
| `EXTRACT_JOB_DESCRIPTION`     | UI → BG → Page Agent | Trusted UI  | Extract structured `JobSnapshot` (JSON-LD, adapter, semantic DOM, selection).                                                                         |
| `SCAN_FORM_FIELDS`            | UI → BG → Page Agent | Trusted UI  | Scan visible editable form controls and return `FormScanResult` with `documentSessionToken`.                                                          |
| `EXECUTE_AUTOFILL_PLAN`       | UI → BG → Page Agent | Trusted UI  | Send ONLY user-approved `{ fieldId, value, expectedCurrentValue }` actions + `documentSessionToken` to Page Agent; returns `AutofillExecutionReport`. |
| `UNDO_AUTOFILL_EXECUTION`     | UI → BG → Page Agent | Trusted UI  | Revert fields modified in the last execution (typed by control kind: `text` / `select` / `checkbox` / `radio_group`) if still unchanged since fill.   |
| `VAULT_GET_STATUS`            | UI → BG              | Trusted UI  | Query whether vault is initialized, locked, or unlocked (and auto-lock deadline).                                                                     |
| `VAULT_UNLOCK` / `VAULT_LOCK` | UI → BG              | Trusted UI  | Unlock vault with passphrase or immediately wipe all sensitive `chrome.storage.session` keys and broadcast `VAULT_LOCKED`.                            |
| `AI_CHECK_AVAILABILITY`       | UI → BG              | Trusted UI  | Check active AI provider health / Chrome `LanguageModel.availability()`.                                                                              |
| `AI_EVALUATE_REQUIREMENTS`    | UI → BG              | Trusted UI  | Run Level 3 LLM requirement evaluation on PII-redacted evidence + requirements (Phase 5).                                                             |
| `AI_DRAFT_ANSWER`             | UI → BG              | Trusted UI  | Draft grounded response to an application question (Phase 5).                                                                                         |

_(Note: Opening the Side Panel from Popup calls `chrome.sidePanel.open({ windowId })` **directly** inside the Popup's click handler rather than routing through `background.ts`, preserving Chrome's strict user-gesture requirement.)_

---

## 5. Job Description Extraction Pipeline

Executed inside `page-agent.js` (read-only DOM inspection) with a deterministic 6-step fallback chain:

1. **Structured JSON-LD (`JobPosting`):** Parse `<script type="application/ld+json">` blocks matching `@type: "JobPosting"` (including `@graph` arrays).
2. **Platform Adapters:** Registry keyed by hostname/URL pattern. Phase 3 ships `GreenhouseAdapter` and `LeverAdapter`; Phase 7 adds `AshbyAdapter`, `WorkdayAdapter`, etc.
3. **Semantic HTML Containers:** Look for `<main>`, `<article>`, `[role="main"]`, and high-signal job container selectors while stripping `<nav>`, `<header>`, `<footer>`, `<aside>`, ads, and "similar jobs" sections.
4. **Visible Page Text Heuristic:** Largest coherent text block with job-posting density signals (responsibilities, qualifications, requirements).
5. **User-Selected Text:** `window.getSelection()?.toString()` when the user highlights a job description.
6. **Manual Paste Fallback:** Editable job description input in the Side Panel whenever extraction is incomplete, blocked, or on a restricted page.

Every extraction produces a `JobSnapshot` tagged with `extractionMethod`, `confidence`, `warnings`, and `sourceUrl` so the user always sees how the text was obtained and can edit it before scoring.

---

## 6. Autofill Classification & Execution Pipeline

```text
Scan → Extract Metadata → Classify → Retrieve Verified Value → Plan → Preview/Edit → Confirm → Fill → Verify
```

### 6.1 Stage Breakdown

1. **Scan (`page-agent.js`):**
   - Collects visible, enabled, non-read-only `input`, `textarea`, `select`, radio groups, and non-consent checkboxes.
   - Skips `type="hidden"`, `type="password"`, `type="file"`, `type="submit"`, `type="button"`, `disabled`, `readOnly`, `aria-hidden="true"`, `inert` ancestors, zero/tiny rendered boxes (`< 4×4 px`), clipped/offscreen containers, and invisible elements via `element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })` plus occlusion checks.
   - Stores `fieldInstanceId → { element, securityFingerprint }` strictly in an in-memory `Map` inside `page-agent.js` (never in DOM `data-*` attributes), scoped to `documentSessionToken` and `origin + pathname`.
   - Reads/writes DOM attributes exclusively through prototype methods/descriptors (`Element.prototype.getAttribute.call`, `HTMLInputElement.prototype` value/checked descriptors, `instanceof` checks) to defend against DOM clobbering.
   - Captures section context (nearest `<fieldset><legend>`, heading `h1–h6`, or repeating-group container index) so duplicate labels like "Start Date" in two employment blocks remain distinct.
2. **Classify (`src/domain/autofill/classifier.ts`):**
   Prioritized 7-tier cascade:
   1. Explicit platform-specific rules (e.g., Greenhouse/Lever known field names).
   2. Standard HTML `autocomplete` tokens (`given-name`, `family-name`, `email`, `tel`, `postal-code`, etc.).
   3. User-confirmed site-specific learned mappings (matched by `origin + fieldSignature`).
   4. Global alias dictionaries (normalized label/name/placeholder synonyms).
   5. Normalized metadata heuristics (combining label, `aria-label`, `placeholder`, `name`, `id`, and surrounding question text).
   6. Optional semantic matching against saved custom answer questions (Phase 6).
   7. Optional LLM classification (Phase 5) — **classification only**, never value fabrication.
3. **Safety Filter & Value Retrieval (`src/domain/autofill/planner.ts`):**
   - Hard-blocks prohibited categories: passwords, payment/card fields, SSN/government IDs, EEO/demographic disclosures, disability/veteran self-identification, and legal/terms/consent checkboxes.
   - Retrieves values **exclusively** from the verified Master Candidate Profile or user-saved Custom Answers.
   - Marks fields already containing non-empty values as `skipByDefault: true` (`reason: 'EXISTING_VALUE'`).
   - Marks consequential fields (salary expectations, work authorization, sponsorship, relocation, availability) as `requiresExplicitConfirmation: true`.
   - Leaves unclassified or missing-value fields as `UNFILLED` (never guesses).
4. **Preview, Edit & Confirm (`Side Panel UI`):**
   - Displays every planned field, proposed value, source (e.g., `Master Profile → Email`), confidence badge, and classification reason.
   - User can check/uncheck individual actions, edit values inline, and optionally save corrections as a site-specific mapping or custom answer.
5. **Revalidate, Fill & Verify (`page-agent.js`):**
   - Revalidates `documentSessionToken`, `origin + pathname`, and per-field security fingerprint (`isConnected`, `tagName`, `inputType`, `nameAttr`, `autocompleteAttr`, `normalizedLabelText`, `formActionOrigin`, visibility/editability, and unchanged `expectedCurrentValue`) — avoiding brittle whole-DOM hashing while still blocking DOM-swap/clickjacking attacks.
   - Executes approved fills **sequentially** with a microtask settle check before each subsequent field (handling cascading framework re-renders such as Country → State), re-checking `isConnected` immediately before each write.
   - Writes values using native HTML element property setters (`Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set`, etc.) and dispatches `input`, `change`, and `blur` events for framework compatibility.
   - Reads back the DOM value after writing to confirm acceptance and returns per-field `VERIFIED | MISMATCH | SKIPPED | FAILED` status plus a control-typed undo snapshot (`text` | `select` | `checkbox` | `radio_group`).

---

## 7. Manifest V3 Compatibility & Constraints

| MV3 Constraint                                             | Architectural Response                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Ephemeral Service Worker**                               | Service worker holds zero authoritative state in module globals. Session state lives in `chrome.storage.session`; persistent state lives in IndexedDB / `chrome.storage.local`.                                                                                                                                                                                                                                                                                                                                                                           |
| **No Remotely Hosted Code**                                | All JS, CSS, PDF.js worker (`pdf.worker.mjs`), and future Transformers.js ONNX/WASM binaries are bundled locally in the extension package. Production builds are audited for external script URLs.                                                                                                                                                                                                                                                                                                                                                        |
| **No DOM in Service Worker**                               | PDF.js text extraction runs in the Options/Dashboard page (using a local Web Worker). Future Transformers.js inference runs in a dedicated extension page or Offscreen Document if needed.                                                                                                                                                                                                                                                                                                                                                                |
| **Restricted URLs**                                        | `chrome://`, `chrome-extension://`, `edge://`, `about:`, `file://` (unless user-enabled), and Chrome Web Store pages cannot be scripted. `background.ts` detects these before calling `executeScript` and returns a clean `RESTRICTED_PAGE` error with manual paste guidance.                                                                                                                                                                                                                                                                             |
| **Minimal Host Permissions & Side Panel `activeTab` Flow** | Start with `permissions: ['storage', 'activeTab', 'scripting', 'sidePanel', 'alarms']` and **no** permanent `host_permissions`. Because `activeTab` expires upon cross-origin navigation (and clicking inside an already-open Side Panel does not re-grant it), when injection lacks access `background.ts` returns `PERMISSION_REQUIRED` (distinct from `RESTRICTED_PAGE`), offering either a toolbar-icon/shortcut click to re-grant temporary `activeTab` or a one-click per-origin `chrome.permissions.request({ origins: [origin + '/*'] })` prompt. |

---

## 8. Technical Risks & Architectural Alternatives

| Risk                                                                     | Impact                                                    | Mitigation                                                                                                                                                                              | Alternative Considered                                                                                                                             |
| ------------------------------------------------------------------------ | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Service worker terminates mid-AI-request or loses unlocked vault key** | Interrupted analysis or frequent passphrase prompts       | Persist unlocked AES `CryptoKey` wrapped or derived session material carefully via `chrome.storage.session` (see `threat-model.md` for exact tradeoffs) and checkpoint long operations. | Keep an Offscreen Document alive indefinitely — rejected as unnecessary memory overhead for MVP; revisit only if Phase 6 local embeddings need it. |
| **PDF.js fails on multi-column or scanned resumes**                      | Garbled or empty extracted text                           | Preserve page/line ordering heuristics, detect low-text-density pages (likely scanned), show extracted text in an editable review step, and always provide plain-text paste fallback.   | Server-side OCR — rejected (violates local-first & privacy principles).                                                                            |
| **ATS DOM churn (Greenhouse, Lever, Workday)**                           | Platform adapters break over time                         | Generic JSON-LD + semantic extractor and generic form scanner always serve as primary fallbacks; adapters are small, isolated, fixture-tested modules.                                  | Hardcoded per-site scrapers only — rejected (fragile and high maintenance).                                                                        |
| **Browser BYOK key exposure**                                            | User API key theft if browser profile is compromised      | Recommend local companion gateway (`127.0.0.1`) for cloud providers; encrypt any locally stored key in vault; never send keys to content scripts.                                       | Developer-hosted proxy — rejected (violates zero-mandatory-backend and no-key-collection principles).                                              |
| **Tailwind CSS v4 / WXT Vite bundling edge cases**                       | CSS not applied or worker asset path broken in prod build | Verify `wxt build` output in Phase 1 CI and Playwright E2E against the unpacked production bundle, not only `wxt dev`.                                                                  | Tailwind v3 PostCSS pipeline — viable fallback if `@tailwindcss/vite` hits any WXT incompatibility.                                                |
