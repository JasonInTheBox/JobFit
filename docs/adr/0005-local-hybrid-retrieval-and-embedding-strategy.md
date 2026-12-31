# ADR-0005: Local Hybrid Retrieval & Embedding Strategy (MV3 CSP & Bundle Hygiene)

**Status:** Accepted (Phase 6)  
**Date:** 2026-12-29

## Context

JobFit's Level 2 matching needs local semantic evidence retrieval to connect narrative job responsibilities (e.g., _"Partner cross-functionally in agile sprints"_, _"Own annual financial forecasting and variance analysis"_) with candidate resume/profile evidence without requiring an external AI API.

We evaluated bundling `@huggingface/transformers` (Transformers.js v3 + ONNX Runtime Web WASM + quantized `Xenova/all-MiniLM-L6-v2`) directly inside the Chrome MV3 extension bundle against MV3 constraints and Chrome Web Store review guidelines:

1. **CSP Weakening:** ONNX Runtime Web WASM requires adding `'wasm-unsafe-eval'` to `manifest.json` `content_security_policy.extension_pages`.
2. **Bundle & Model Footprint:** Local bundling of `ort-wasm-simd-threaded*.wasm` adds **11–24 MB** of executable WASM binaries, plus **20–30 MB** of quantized model weights (or requires granting optional host permissions to download weights from Hugging Face at runtime).
3. **Ephemeral Service Workers & Hardware Diversity:** MV3 service workers terminate after ~30 seconds of inactivity, and not all job seekers have high-memory laptops or WebGPU-capable GPUs.

## Decision

1. **Keep the extension's strict MV3 CSP (`script-src 'self'; object-src 'self'`) and compact bundle (~2.6 MB)** with zero remotely fetched models or mandatory WASM downloads.
2. **Introduce an interchangeable `EmbeddingProvider` interface** (`src/ai/embeddings/provider-interface.ts`) with model version tracking (`modelId`, `modelVersion`, `dimensions`) and **encrypted IndexedDB embedding caching** (`STORE_EMBEDDINGS`, keyed by `sourceId:evidenceId`, invalidated automatically on `contentHash` or `modelVersion` change, and cleaned up atomically when resumes are deleted).
3. **Ship a zero-dependency, 100%-offline Level 2 Hybrid Engine as the default:**
   - **Pure-domain Okapi BM25 + TF-IDF** (`src/domain/matching/bm25.ts`) with domain-preserving tokenization (`c++`, `node.js`, `ci/cd`).
   - **Local Subword-Concept Embedding Provider (`local-subword-concept-v1`, 384-dim L2-normalized Float32Array)** combining lexical tokens, token bigrams, character 3/4-grams, and curated cross-industry functional responsibility clusters (software engineering, healthcare, finance, operations, marketing, customer success) while strictly avoiding merging distinct technical skills or licenses (`React` ≠ `Angular`, `CPA` ≠ `CFA`, `RN` ≠ `CRNA`).
   - **Strict Rubric Enforcement:** Level 2 hybrid similarity NEVER overrides deterministic matches or strict skill/education/eligibility misses; it only upgrades `unknown` narrative requirements to at most `partially_supported` with traceable `supportingEvidenceIds`, and ranks top-$k$ candidate excerpts before Level 3 LLM calls.
4. **Preserve Future Extensibility:** Users or future phases can plug in a local neural embedding engine (e.g., localhost Ollama `/api/embed` or an opt-in offscreen-document Transformers.js build) behind the exact same `EmbeddingProvider` interface without modifying retrieval, caching, or scoring code.

## Consequences

- **Positive:** Sub-5 ms offline hybrid retrieval on every device, zero model download wait, strict MV3 CSP preserved, 0 KB WASM bloat, and 100% deterministic reproducibility.
- **Trade-off:** Pure lexical + subword-concept embeddings have lower open-domain paraphrase coverage than a 23 MB neural Transformer for completely novel phrasing outside the curated concept clusters; users who want deeper paraphrase reasoning can click **Enhance with AI** (Level 3) using hybrid-retrieved evidence.
