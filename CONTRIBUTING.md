# Contributing to JobFit

Thank you for your interest in contributing to **JobFit**! We welcome bug reports, accessibility improvements, job platform adapters, skill alias expansions across non-tech industries, documentation improvements, and tests.

---

## Non-Negotiable Product Invariants

Before proposing or implementing changes, please ensure your contribution upholds every invariant in [AGENTS.md](AGENTS.md):

1. **Local-first, zero mandatory backend, no user accounts.**
2. **Core features work 100% offline without any external AI API.**
3. **Never auto-submit applications, click legal/consent checkboxes, or fabricate qualifications/answers.**
4. **Never request permanent `<all_urls>` host permissions by default.**
5. **Never bundle developer API keys or remotely hosted executable code (strict MV3 CSP).**
6. **Never send the full candidate profile or AI API keys to injected content scripts.**
7. **Keep JobFit industry-agnostic** — serve candidates across healthcare, finance, operations, education, engineering, legal, trades, and more.

---

## Architecture & Layer Boundaries

ESLint automatically enforces these layer boundaries (`pnpm lint`):

- `src/domain/` — Pure TypeScript business logic and Zod schemas. **Zero imports** from `chrome`, `wxt`, `react`, `src/browser/`, `src/storage/`, `src/ai/`, `src/parsers/`, or presentation components.
- `src/application/` — Orchestration services coordinating domain, storage, browser messaging, parsers, and AI interfaces.
- `src/browser/` — Chrome API wrappers, typed runtime messaging, permission guards, DOM scanner/writer/submit-guard, and job platform adapters.
- `src/storage/` — IndexedDB repositories, `chrome.storage` wrappers (`TRUSTED_CONTEXTS`), Web Crypto KEK/DEK vault, and cross-view sync signals.
- `src/parsers/` — Local document parsers (bundled PDF.js + local worker, plain-text normalization).
- `src/ai/` — Provider-independent AI interfaces, PII sanitizer, Zod output schemas, prompt builders, provider adapters, and local embeddings.
- `src/components/`, `src/features/`, `src/hooks/` — React UI and hooks (must go through application services, never raw storage repositories or crypto internals).
- `entrypoints/` — Thin WXT entrypoints (`background.ts`, `page-agent.ts`, `popup/`, `sidepanel/`, `options/`).

---

## Local Development Setup

### Prerequisites

- **Node.js `>= 22`**
- **pnpm** enabled via Corepack (`corepack enable`)

### Install & Run

```bash
pnpm install
pnpm dev            # Run WXT development build with hot reload
pnpm build          # Build production MV3 extension (.output/chrome-mv3)
pnpm zip            # Package Chrome Web Store zip (.output/jobfit-*-chrome.zip)
```

### Quality & Test Suite

Run all checks before opening a pull request:

```bash
pnpm typecheck      # Strict TypeScript check
pnpm lint           # ESLint + architectural boundary rules
pnpm format:check   # Prettier formatting check (run `pnpm format` to auto-fix)
pnpm test           # Vitest unit, integration, and multi-industry evaluation tests
pnpm build          # Production MV3 build
pnpm audit:bundle   # MV3 manifest, strict CSP, no-remote-code, secret & size audit
pnpm test:e2e       # Playwright Chromium E2E tests against .output/chrome-mv3
```

> First-time E2E setup: run `pnpm exec playwright install chromium` once to download Chromium for Testing.

---

## Branch & Pull Request Workflow

- Branch off `main` using descriptive branch names (e.g. `feat/ashby-combobox-support`, `fix/workday-date-parsing`, `docs/threat-model-update`).
- Keep pull requests focused, small, and independently testable.
- Never commit personal resumes, `.vault.json` backups, API keys, `.env` files, or generated `.output/` artifacts.
- Include unit/integration tests (and Playwright E2E coverage for UI or DOM-interaction changes) and verify all checks pass locally.
- Use **synthetic test data only** in tests and fixtures — never real personal information.

---

## Security & Privacy Review

Changes touching cryptography (`src/storage/encryption/`), runtime messaging (`src/browser/messaging/`), DOM writing (`src/browser/dom/`), AI sanitization (`src/ai/sanitizer.ts`), `companion/server.mjs`, or `wxt.config.ts` permissions require explicit security review against [docs/threat-model.md](docs/threat-model.md).

---

## License

By contributing to JobFit, you agree that your contributions will be licensed under the [MIT License](LICENSE).
