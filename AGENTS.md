# AGENTS.md — JobFit Repository Guidelines

This document defines engineering rules and conventions for AI coding agents and human contributors working on **JobFit**.

## 1. Non-Negotiable Product Invariants

- **Local-first, zero mandatory backend, no user accounts.**
- **Core features work without any external AI API.**
- **Never auto-submit applications, click consent/legal checkboxes, or fabricate qualifications/answers.**
- **Never request permanent `<all_urls>` host permissions by default.**
- **Never bundle developer API keys or remotely hosted executable code (MV3 CSP).**
- **Never send the full candidate profile or API keys to injected content scripts.**

## 2. Layer Boundaries (Enforced)

- `src/domain/` — Pure TypeScript business logic and Zod schemas. **Zero imports** from `chrome`, `wxt`, `react`, `src/browser/`, `src/storage/`, `src/ai/`, `src/parsers/`, `src/components/`, `src/features/`, or `src/hooks/`.
- `src/application/` — Orchestration services coordinating domain, browser, storage, parsers, and AI interfaces.
- `src/browser/` — Chrome API wrappers, typed runtime messaging, permission guards, DOM utilities, and site adapters.
- `src/storage/` — IndexedDB repositories, `chrome.storage` wrappers (`TRUSTED_CONTEXTS`), Web Crypto KEK/DEK vault, and schema migrations.
- `src/parsers/` — Document parsers (bundled PDF.js + local worker, plain-text normalization).
- `src/ai/` — Provider-independent AI interfaces, Zod output schemas, prompt builders, and provider adapters.
- `src/components/`, `src/features/`, `src/hooks/` — Presentation layer React UI and hooks (communicate via application services / typed messaging, never directly touching IndexedDB or raw Chrome storage).
- `src/utils/` — Pure shared utilities (zero Chrome/React dependencies).
- `entrypoints/` — Thin WXT entrypoints (`background.ts`, `page-agent.ts`, `popup/`, `sidepanel/`, `options/`).

## 3. Development & Quality Standards

- TypeScript strict mode (`strict: true`, `noUncheckedIndexedAccess: true`).
- Validate all external boundaries (storage reads, JSON imports, runtime messages, DOM extractions, LLM responses) with Zod.
- Write concise comments only for non-obvious invariants, MV3 constraints, security boundaries, and scoring/matching logic.
- Do not create empty placeholder modules for future phases.
- Never claim a test passed unless it was actually executed and passed.
- Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build` before closing any milestone chunk.

## 4. Multi-Agent Review Workflow

- **Architecture Review:** Independent architecture/maintainability reviewer + independent security/privacy/MV3 reviewer examine planning docs without modifying them directly; primary agent consolidates findings and documents resolutions.
- **Implementation Review:** After each milestone passes tests, an independent reviewer inspects the diff for bugs, edge cases, security issues, and unnecessary complexity, classifying findings by severity before merge.
- Never claim an independent review occurred unless it actually ran.
