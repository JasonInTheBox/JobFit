# Security Policy

JobFit handles highly sensitive personal data (resumes, contact details, employment history, job preferences, and optional BYOK AI credentials). Security and privacy are first-class engineering requirements.

---

## Supported Versions

Security fixes are maintained on the `main` branch and latest tagged release.

---

## Reporting a Vulnerability

**Please do not open public GitHub issues for suspected security vulnerabilities.**

If you discover a security issue (for example: vault cryptography flaws, content-script privilege escalation, sender-validation bypass, prompt-injection execution, autofill safety bypass, or companion gateway auth issues):

1. Use GitHub's **Private Vulnerability Reporting** ("Report a vulnerability" under the repository's **Security** tab), or contact the repository maintainers privately.
2. Include a clear description of the vulnerability, reproduction steps, affected files/versions, and potential impact.
3. Allow reasonable time for triage, patch development, and coordinated disclosure before publishing details.

---

## Security Architecture Highlights

For the complete threat model and mitigations, see [docs/threat-model.md](docs/threat-model.md).

- **Strict Manifest V3 & CSP:** `script-src 'self'; object-src 'self'`; zero remotely hosted executable code; empty `web_accessible_resources`; no permanent `<all_urls>` host permissions.
- **Trusted Context Storage Isolation:** `chrome.storage.local` and `chrome.storage.session` are locked to `TRUSTED_CONTEXTS` via `setAccessLevel` before any content script is injected.
- **Authenticated Runtime Messaging:** Every privileged background command validates the sender's extension ID, origin, frame ID, and allowlisted entrypoint HTML path (`/popup.html`, `/sidepanel.html`, `/options.html`), and validates all payloads with Zod.
- **Minimal Content-Script Exposure:** `page-agent.js` never receives the full Master Profile, vault keys, or AI API keys; it receives only user-approved minimal field writes and revalidates DOM security fingerprints and session tokens before writing.
- **Encrypted Local Vault:** AES-256-GCM with PBKDF2-SHA256 (`600,000` iterations default), random salts/IVs, AAD binding, auto-lock alarms, optional idle lock, and isolated `credentials` store excluded from backups.
- **Prompt Injection & Anti-Fabrication Defenses:** Untrusted job metadata/descriptions, resumes, and DOM text are isolated from system instructions (`<UNTRUSTED_JOB_METADATA>`, `<UNTRUSTED_JOB_DESCRIPTION>`, `<UNTRUSTED_REQUIREMENTS>`), XML delimiters are neutralized, all LLM JSON outputs are schema-validated with Zod, AI-extracted requirements are grounded against the JD (with hard constraints verified and eligibility blocked), and every cited evidence ID is verified against the exact evidence pool supplied to the model.
- **Local Companion Gateway (`companion/server.mjs`):** Binds strictly to `127.0.0.1`, validates exact `Host` and `Origin: chrome-extension://<id>`, uses SHA-256 + `crypto.timingSafeEqual` bearer authentication, exposes only 5 narrow `POST` endpoints (`/v1/health`, `/v1/extract-requirements`, `/v1/evaluate-requirements`, `/v1/classify-fields`, `/v1/draft-answer`), disables HTTP redirects (`redirect: 'error'`), enforces request size/timeout caps, and never logs prompts or API keys.

---

## Automated Security Checks

Every pull request and release runs:

- `pnpm typecheck` (strict TypeScript + `noUncheckedIndexedAccess`)
- `pnpm lint` (ESLint layer-boundary enforcement preventing `src/domain/` or UI components from reaching storage/browser internals)
- `pnpm test` (unit, integration, security regression, and multi-industry evaluation tests)
- `pnpm audit:bundle` (automated MV3 manifest, CSP, no-remote-code, no-bundled-secrets, and bundle-size verification)
- `pnpm audit --prod --audit-level=moderate` (production dependency vulnerability check)
- `pnpm test:e2e` (Playwright tests against unpacked `.output/chrome-mv3` covering prompt injection, prohibited-field blocking, submit confirmation guard, stale plan rejection, and cryptographic data wipe)
