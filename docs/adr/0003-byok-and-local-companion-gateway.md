# ADR-0003: Provider-Independent AI Abstraction and Local Companion Gateway for Cloud BYOK

- **Status:** Accepted (2026-12-24)
- **Date:** 2026-12-24

## Context

JobFit must work completely without external AI, while optionally supporting Chrome Built-in AI (`LanguageModel`), local models (Ollama / Transformers.js), and user-owned cloud AI providers (Gemini, OpenAI, Anthropic, custom OpenAI-compatible endpoints) without a developer-operated backend. However, OpenAI, Anthropic, and Google explicitly discourage embedding or exposing long-lived API keys in browser environments.

## Decision

1. Place all AI capabilities behind a provider-independent `AIProvider` interface in `src/ai/` with Zod-validated structured outputs and deterministic fallbacks.
2. Default to **Local-Only (No AI)**, with **Chrome Built-in AI (`LanguageModel`)** as the zero-credential on-device option when hardware and enterprise policies permit.
3. For cloud BYOK providers (Gemini, OpenAI, Anthropic), make a **user-controlled Local Companion Gateway** (`127.0.0.1`-bound, narrowly scoped task API, shared bearer token + `chrome-extension://` origin validation, zero prompt/key logging) the **primary recommended integration pattern**, keeping long-lived API keys outside the browser.
4. Permit direct browser BYOK connections only as an explicit opt-in advanced mode where provider technical constraints allow, storing credentials exclusively inside the encrypted local vault (never in content scripts, URLs, logs, or exports) with clear security disclosure.

## Consequences

- **Positive:** Aligns with provider security guidance; eliminates developer-owned servers and key custody; guarantees graceful offline/deterministic fallback; protects against prompt injection via strict structured schemas.
- **Negative / Tradeoffs:** Running the optional local companion adds a setup step for cloud BYOK users who want maximum key isolation (mitigated by clear setup docs and Chrome Built-in AI / Ollama local alternatives).
