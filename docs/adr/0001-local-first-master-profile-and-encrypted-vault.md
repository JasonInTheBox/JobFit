# ADR-0001: Master Candidate Profile, Isolated Resumes, and Web Crypto Local Vault

- **Status:** Accepted (2026-12-24)
- **Date:** 2026-12-24

## Context

Job seekers frequently maintain multiple tailored resumes while applying with one consistent factual background. Simultaneously, resumes and application preferences contain sensitive personal data (contact info, employment history, salary targets, work authorization) that must remain local-first without requiring user accounts or a cloud backend.

## Decision

1. **Master Candidate Profile + Multi-Resume Model:** Store one user-verified `MasterProfile` (source of truth for Autofill and Candidate Fit) alongside `0..N` `ResumeRecord` entries, each maintaining its own extracted text, structured snapshot, and `EvidenceRecord[]` (source of truth for Resume Fit).
2. **Local-Only Persistence:** Store non-sensitive settings and vault KDF metadata in `chrome.storage.local` (restricted to `TRUSTED_CONTEXTS`), ephemeral tab/session state in `chrome.storage.session` (`TRUSTED_CONTEXTS`), and encrypted sensitive records + PDF blobs + future embeddings in IndexedDB (`chrome-extension://` origin). Do not use `chrome.storage.sync`.
3. **Encrypted Local Vault (KEK/DEK Envelope Encryption):** Derive a 256-bit KEK via Web Crypto `PBKDF2-SHA256` (16-byte random salt, ≥ 600,000 iterations, min 12-char passphrase) to wrap a random 256-bit DEK (`AES-GCM`, `aad: "vault:dek:v1"`). Encrypt all sensitive IndexedDB JSON records and binary blobs/embeddings with the DEK using fresh 96-bit IVs and deterministically recomputed AAD (never stored in the envelope). Enforce auto-lock via `chrome.alarms` + lazy `unlockedUntil` deadline checks, wiping all sensitive `chrome.storage.session` keys on lock.

## Consequences

- **Positive:** Prevents autofill from pulling stale/partial resume data; clearly surfaces gaps between what a user _has_ (Candidate Fit) and what their active resume _shows_ (Resume Fit); protects at-rest IndexedDB data when locked.
- **Negative / Tradeoffs:** Passphrases cannot be recovered if forgotten; MV3 service worker suspension requires balancing convenience (ephemeral session key in `chrome.storage.session` with auto-lock timeout) against strict lock-on-idle. Documented transparently in `docs/threat-model.md`.
