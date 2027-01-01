# JobFit — Data Model & Storage Architecture

**Status:** Draft (Phase 0 — Architecture & Planning)

---

## 1. Core Domain Modeling Principles

1. **Master Candidate Profile vs. Individual Resumes:**
   - There is exactly **one Master Candidate Profile** per local vault. It is the canonical, user-verified source of truth for **Autofill** and **Candidate Fit**.
   - A user may store **multiple Resumes**. Each resume keeps its own original file blob (optional), extracted text, structured resume snapshot, and **Resume Evidence Records**.
   - **Resume Fit** uses ONLY the active resume's evidence. Information in the Master Profile that is absent from the active resume is NOT credited toward Resume Fit (it surfaces instead as a gap between Resume Fit and Candidate Fit).
2. **Evidence-First Provenance:**
   - Every qualification claim carries a stable `evidenceId` (`ev_<uuid>`), source type (`master_profile` | `resume`), source section/page reference, verbatim excerpt, and verification state (`explicit_skill` | `demonstrated_in_experience` | `currently_learning` | `user_confirmed` | `ai_unverified`).
3. **Schema Versioning & Strict Validation:**
   - All persisted records and JSON import/export payloads include `schemaVersion` and are validated with **Zod v4** at storage and import boundaries. Invalid imports are rejected with actionable field-level errors.

---

## 2. Principal TypeScript & Zod Schemas

The schemas below define the Phase 2–4 domain contracts (implemented under `src/domain/`).

### 2.1 Shared Primitives & Provenance

```typescript
import { z } from 'zod';

export const IsoDateSchema = z
  .string()
  .regex(
    /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/,
    'Expected valid YYYY, YYYY-MM, or YYYY-MM-DD',
  );
export const IsoTimestampSchema = z.iso.datetime();
export const NonEmptyStringSchema = z.string().trim().min(1);
export const SafeHttpUrlSchema = z.url().refine((u) => {
  const protocol = new URL(u).protocol;
  return protocol === 'https:' || protocol === 'http:';
}, 'Only http:// and https:// URLs are permitted');

export const EvidenceProvenanceSchema = z.enum([
  'explicit_skill',
  'demonstrated_in_experience',
  'currently_learning',
  'user_confirmed',
  'ai_unverified',
]);

export const EvidenceRecordSchema = z.object({
  id: z.string().min(1), // Stable ID, e.g. "ev_01..."
  sourceKind: z.enum(['resume', 'master_profile']),
  sourceId: z.string().min(1), // resumeId or 'master'
  section: z.enum([
    'summary',
    'experience',
    'education',
    'skills',
    'projects',
    'certifications',
    'licenses',
    'languages',
    'achievements',
    'other',
  ]),
  entryId: z.string().optional(), // Links to specific Experience/Education/Project item
  pageNumber: z.number().int().positive().optional(), // Preserved from PDF.js
  excerpt: NonEmptyStringSchema, // Verbatim or user-verified text snippet
  provenance: EvidenceProvenanceSchema,
  verifiedByUser: z.boolean(),
  updatedAt: IsoTimestampSchema,
});
```

### 2.2 Master Candidate Profile

```typescript
export const LinkSchema = z.object({
  id: z.string().min(1),
  label: NonEmptyStringSchema, // e.g. "Portfolio", "Google Scholar"
  url: SafeHttpUrlSchema,
});

export const SkillRecordSchema = z.object({
  id: z.string().min(1),
  name: NonEmptyStringSchema,
  normalizedKey: NonEmptyStringSchema, // Canonical alias key, e.g. "typescript"
  category: z.string().trim().optional(),
  provenance: EvidenceProvenanceSchema,
  yearsOfExperience: z.number().min(0).max(70).optional(),
  evidenceIds: z.array(z.string()).default([]),
});

export const ExperienceItemSchema = z.object({
  id: z.string().min(1),
  company: NonEmptyStringSchema,
  title: NonEmptyStringSchema,
  location: z.string().trim().optional(),
  employmentType: z
    .enum(['full_time', 'part_time', 'contract', 'internship', 'freelance', 'other'])
    .optional(),
  startDate: IsoDateSchema,
  endDate: IsoDateSchema.optional(),
  isCurrent: z.boolean().default(false),
  summary: z.string().trim().optional(),
  highlights: z.array(NonEmptyStringSchema).default([]),
  skillsUsed: z.array(z.string()).default([]),
  evidenceIds: z.array(z.string()).default([]),
});

export const EducationItemSchema = z.object({
  id: z.string().min(1),
  institution: NonEmptyStringSchema,
  degree: z.string().trim().optional(), // e.g. "Bachelor of Science"
  degreeLevel: z
    .enum(['high_school', 'associate', 'bachelor', 'master', 'doctorate', 'bootcamp', 'other'])
    .optional(),
  fieldOfStudy: z.string().trim().optional(),
  startDate: IsoDateSchema.optional(),
  endDate: IsoDateSchema.optional(),
  gpa: z.string().trim().optional(),
  honors: z.array(NonEmptyStringSchema).default([]),
  evidenceIds: z.array(z.string()).default([]),
});

export const ProjectItemSchema = z.object({
  id: z.string().min(1),
  name: NonEmptyStringSchema,
  role: z.string().trim().optional(),
  url: z.string().url().optional(),
  startDate: IsoDateSchema.optional(),
  endDate: IsoDateSchema.optional(),
  description: z.string().trim().optional(),
  highlights: z.array(NonEmptyStringSchema).default([]),
  skillsUsed: z.array(z.string()).default([]),
  evidenceIds: z.array(z.string()).default([]),
});

export const CredentialItemSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['certification', 'license']),
  name: NonEmptyStringSchema,
  issuer: z.string().trim().optional(),
  credentialId: z.string().trim().optional(),
  issuedDate: IsoDateSchema.optional(),
  expirationDate: IsoDateSchema.optional(),
  jurisdiction: z.string().trim().optional(), // Important for professional licenses (RN, CPA, PE, Bar)
  evidenceIds: z.array(z.string()).default([]),
});

export const LanguageItemSchema = z.object({
  id: z.string().min(1),
  language: NonEmptyStringSchema,
  proficiency: z.enum(['basic', 'conversational', 'professional', 'fluent', 'native']),
});

export const MasterProfileSchema = z.object({
  schemaVersion: z.literal(1),
  identity: z.object({
    firstName: z.string().trim().default(''),
    middleName: z.string().trim().optional(),
    lastName: z.string().trim().default(''),
    preferredName: z.string().trim().optional(),
    pronouns: z.string().trim().max(60).optional(),
  }),
  contact: z.object({
    email: z.email().optional().or(z.literal('')),
    phoneCountryCode: z.string().trim().max(10).optional(),
    phone: z.string().trim().optional(),
    phoneDeviceType: z.enum(['mobile', 'home', 'work']).optional(),
    addressLine1: z.string().trim().optional(),
    addressLine2: z.string().trim().optional(),
    city: z.string().trim().optional(),
    stateOrProvince: z.string().trim().optional(),
    postalCode: z.string().trim().optional(),
    country: z.string().trim().optional(),
  }),
  links: z.object({
    linkedin: SafeHttpUrlSchema.optional().or(z.literal('')),
    github: SafeHttpUrlSchema.optional().or(z.literal('')),
    portfolio: SafeHttpUrlSchema.optional().or(z.literal('')),
    other: z.array(LinkSchema).default([]),
  }),
  summary: z.string().trim().optional(),
  education: z.array(EducationItemSchema).default([]),
  experience: z.array(ExperienceItemSchema).default([]),
  projects: z.array(ProjectItemSchema).default([]),
  skills: z.array(SkillRecordSchema).default([]),
  credentials: z.array(CredentialItemSchema).default([]),
  languages: z.array(LanguageItemSchema).default([]),
  achievements: z.array(NonEmptyStringSchema).default([]),
  customFields: z.record(z.string(), z.string()).default({}),
  evidence: z.array(EvidenceRecordSchema).default([]),
  updatedAt: IsoTimestampSchema,
});
```

### 2.3 Job Preferences (Explicit User Configuration Only)

```typescript
export const JobPreferencesSchema = z.object({
  schemaVersion: z.literal(1),
  targetTitles: z.array(NonEmptyStringSchema).default([]),
  targetIndustries: z.array(NonEmptyStringSchema).default([]),
  seniorityLevels: z
    .array(z.enum(['intern', 'entry', 'mid', 'senior', 'lead', 'manager', 'director', 'executive']))
    .default([]),
  employmentTypes: z
    .array(z.enum(['full_time', 'part_time', 'contract', 'internship']))
    .default([]),
  compensation: z
    .object({
      currency: z.string().length(3).default('USD'),
      period: z.enum(['annual', 'monthly', 'hourly']).default('annual'),
      minimum: z.number().nonnegative().optional(),
      preferred: z.number().nonnegative().optional(),
    })
    .optional(),
  preferredLocations: z.array(NonEmptyStringSchema).default([]),
  workArrangements: z.array(z.enum(['remote', 'hybrid', 'onsite'])).default([]),
  willingToRelocate: z.enum(['yes', 'no', 'conditional', 'unspecified']).default('unspecified'),
  // Sensitive eligibility fields — NEVER inferred automatically from a resume
  workAuthorization: z
    .array(
      z.object({
        countryCode: z.string().length(2),
        authorized: z.boolean(),
        requiresSponsorship: z.boolean().optional(),
        visaOrStatusType: z.string().trim().max(80).optional(),
        exportControlEligible: z.enum(['yes', 'no', 'unspecified']).optional(),
      }),
    )
    .default([]),
  securityClearance: z
    .object({
      level: z.enum([
        'none',
        'public_trust',
        'secret',
        'top_secret',
        'ts_sci',
        'ts_sci_ci_poly',
        'ts_sci_full_poly',
        'doe_l',
        'doe_q',
        'other',
      ]),
      status: z.enum([
        'active',
        'inactive_reinstatable',
        'expired',
        'eligible_willing',
        'not_eligible',
      ]),
    })
    .optional(),
  meetsMinimumAge: z.enum(['yes', 'no', 'unspecified']).default('unspecified'),
  hasValidDriversLicense: z.enum(['yes', 'no', 'unspecified']).default('unspecified'),
  shiftAvailability: z
    .array(z.enum(['day', 'evening', 'night', 'weekends', 'flexible']))
    .default([]),
  maxTravelPercent: z.number().min(0).max(100).optional(),
  availabilityDate: IsoDateSchema.optional(),
  noticePeriod: z
    .enum([
      'immediate',
      '1_week',
      '2_weeks',
      '30_days',
      '60_days',
      '90_days',
      'flexible',
      'unspecified',
    ])
    .default('unspecified'),
  defaultReferralSource: z.string().trim().max(120).optional(),
  defaultReferrerName: z.string().trim().max(120).optional(),
  previouslyEmployedDefault: z.enum(['no', 'yes', 'unspecified']).default('unspecified'),
  updatedAt: IsoTimestampSchema,
});
```

### 2.4 Resume Record

```typescript
export const ResumeRecordSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  name: NonEmptyStringSchema, // e.g. "Backend Engineer - 2026"
  sourceFormat: z.enum(['pdf', 'plain_text', 'manual', 'json_import']),
  originalFileRef: z
    .object({
      blobId: z.string().min(1),
      fileName: z.string().min(1),
      mimeType: z.string().min(1),
      byteLength: z.number().int().nonnegative(),
    })
    .optional(),
  extractedText: z.string(),
  pageCount: z.number().int().positive().optional(),
  extractionWarnings: z.array(z.string()).default([]),
  // Resume-scoped structured data (distinct from Master Profile)
  structured: z.object({
    summary: z.string().optional(),
    education: z.array(EducationItemSchema).default([]),
    experience: z.array(ExperienceItemSchema).default([]),
    projects: z.array(ProjectItemSchema).default([]),
    skills: z.array(SkillRecordSchema).default([]),
    credentials: z.array(CredentialItemSchema).default([]),
    languages: z.array(LanguageItemSchema).default([]),
    achievements: z.array(NonEmptyStringSchema).default([]),
  }),
  evidence: z.array(EvidenceRecordSchema).default([]),
  createdAt: IsoTimestampSchema,
  updatedAt: IsoTimestampSchema,
});
```

### 2.5 Job Snapshot & Atomic Requirements

```typescript
export const RequirementCategorySchema = z.enum([
  'required_skills',
  'experience_responsibilities',
  'preferred_qualifications',
  'education_certifications',
  'other_required',
  'eligibility',
]);

export const AtomicRequirementSchema = z.object({
  id: z.string().min(1), // Stable deterministic hash/ID within snapshot
  sourceText: NonEmptyStringSchema,
  normalizedDescription: NonEmptyStringSchema,
  category: RequirementCategorySchema,
  priority: z.enum(['required', 'preferred', 'unspecified']),
  constraints: z
    .object({
      minYearsExperience: z.number().min(0).optional(),
      requiredDegreeLevel: z
        .enum(['high_school', 'associate', 'bachelor', 'master', 'doctorate'])
        .optional(),
      requiredSkillKeys: z.array(z.string()).default([]),
      locationConstraint: z.string().optional(),
      workAuthCountry: z.string().length(2).optional(),
      sponsorshipProhibited: z.boolean().optional(),
      requiredClearanceLevel: SecurityClearanceLevelSchema.optional(),
      clearanceMustBeActive: z.boolean().optional(),
      exportControlRequired: z.boolean().optional(),
      minimumAgeRequired: z.number().int().min(16).max(25).optional(),
      driversLicenseRequired: z.boolean().optional(),
    })
    .default({}),
  sourceLocation: z.string().optional(), // e.g. "Requirements bullet #3"
});

export const UnscoredJobContextItemSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['soft_signal', 'role_duty', 'routine_practice']),
  label: z.string().min(1),
  sourceText: z.string().min(1),
  reason: z.string().min(1),
});

export const JobSnapshotSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  sourceUrl: SafeHttpUrlSchema.optional(),
  platform: z.enum(['generic', 'greenhouse', 'lever', 'ashby', 'workday', 'manual']),
  extractionMethod: z.enum([
    'json_ld',
    'platform_adapter',
    'semantic_dom',
    'visible_text',
    'selection',
    'manual_paste',
  ]),
  title: z.string().trim().optional(),
  company: z.string().trim().optional(),
  location: z.string().trim().optional(),
  applyByDate: IsoDateSchema.optional(),
  workArrangement: z.enum(['remote', 'hybrid', 'onsite', 'unknown']).default('unknown'),
  employmentType: z
    .enum(['full_time', 'part_time', 'contract', 'internship', 'unknown'])
    .default('unknown'),
  seniority: z.string().trim().optional(),
  compensation: z
    .object({
      currency: z.string().length(3).optional(),
      period: z.enum(['annual', 'monthly', 'hourly']).default('annual'),
      minAmount: z.number().nonnegative().optional(),
      maxAmount: z.number().nonnegative().optional(),
      rawText: z.string().optional(),
    })
    .optional(),
  rawDescription: z.string(),
  requirements: z.array(AtomicRequirementSchema).default([]),
  unscoredContext: z.array(UnscoredJobContextItemSchema).optional(),
  extractionWarnings: z.array(z.string()).default([]),
  extractedAt: IsoTimestampSchema,
});
```

### 2.6 Custom Answers, Learned Field Mappings & Autofill Plan

```typescript
export const CustomAnswerSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  canonicalQuestion: NonEmptyStringSchema,
  questionAliases: z.array(NonEmptyStringSchema).default([]),
  category: z.enum([
    'relocation',
    'work_authorization',
    'salary',
    'availability',
    'experience',
    'motivation',
    'other',
  ]),
  answerText: NonEmptyStringSchema,
  requiresConfirmation: z.boolean().default(true),
  updatedAt: IsoTimestampSchema,
});

export const LearnedFieldMappingSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: z.string().min(1),
    scope: z.enum(['site', 'global']),
    origin: SafeHttpUrlSchema.optional(), // Required & normalized to scheme+host+port when scope === 'site'
    fieldSignature: z.object({
      normalizedLabel: z.string().optional(),
      nameAttr: z.string().optional(), // Normalized to strip dynamic UUID/numeric suffixes
      autocompleteAttr: z.string().optional(),
      inputType: z.string().optional(),
      sectionHeading: z.string().optional(),
    }),
    targetKind: z.enum(['profile_field', 'custom_answer']),
    targetKey: NonEmptyStringSchema, // e.g. "contact.phone" or customAnswerId
    confirmedCount: z.number().int().positive().default(1),
    updatedAt: IsoTimestampSchema,
  })
  .refine((m) => m.scope !== 'site' || Boolean(m.origin), {
    message: 'origin is required when scope is "site"',
    path: ['origin'],
  });
```

---

## 3. Storage Boundaries

JobFit strictly partitions data across three browser storage mechanisms based on sensitivity, size, and lifecycle:

| Storage Area                 | Access Control                                                                                        | What Lives Here                                                                                                                                                                                                                                                                                     | Never Stored Here                                                                       |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| **`chrome.storage.local`**   | Restricted to `TRUSTED_CONTEXTS` via a top-level init promise awaited before any `executeScript` call | Non-sensitive settings (theme, activeResumeId, scoring weights, AI mode/provider selection, schema version), **Vault Metadata** (KDF algorithm, iterations, salt, and KEK-wrapped DEK — never the plaintext key or passphrase).                                                                     | Plaintext personal data, plaintext API keys, companion bearer tokens, raw resume files. |
| **`chrome.storage.session`** | Default `TRUSTED_CONTEXTS` (RAM-only, cleared on Lock, `chrome.alarms` timeout, or browser close)     | Ephemeral UI state, latest `JobSnapshot` / fit report per tab, active autofill plan token, and unlocked session DEK + `unlockedUntil` deadline (all wiped together on lock).                                                                                                                        | Long-term persisted records.                                                            |
| **IndexedDB (`jobfit_db`)**  | Extension origin only (`chrome-extension://<id>`)                                                     | **Encrypted vault records** (Master Profile, Job Preferences, Resumes, Custom Answers, Learned Mappings, optional encrypted BYOK/companion credentials in a separate non-exported store), encrypted binary PDF blobs (`ArrayBuffer`/`Uint8Array`), and encrypted cached local embeddings (Phase 6). | Unencrypted sensitive PII or unencrypted embeddings once vault is initialized.          |
| **`chrome.storage.sync`**    | **Not used**                                                                                          | Nothing. Avoided to prevent sensitive data syncing through Google accounts without explicit user design.                                                                                                                                                                                            | Everything.                                                                             |

---

## 4. Encrypted Local Vault & Migrations

### 4.1 Envelope Encryption (KEK / DEK) & Record Format

JobFit uses **KEK/DEK envelope encryption**:

- On vault creation, generate a random 256-bit **Data Encryption Key (DEK)**.
- Derive a 256-bit **Key-Encrypting Key (KEK)** from the user's passphrase (minimum 12 characters with strength feedback) using Web Crypto `PBKDF2` (`SHA-256`, 16-byte random salt, `>= 600,000` iterations).
- Wrap the DEK with the KEK using `AES-GCM` (`aad = "vault:dek:v1"`) and store `{ salt, iterations, wrappedDek, wrappedDekIv }` in `chrome.storage.local`. Unwrapping the DEK with AES-GCM _is_ the passphrase verification (no separate verification tag or key reuse), and passphrase rotation / KDF iteration upgrades re-wrap only the 32-byte DEK atomically without rewriting IndexedDB records.

Every sensitive JSON record in IndexedDB is encrypted with the DEK:

```typescript
export interface EncryptedEnvelope {
  vaultVersion: 1;
  algorithm: 'AES-GCM';
  iv: string; // Base64 96-bit (12-byte) random IV, freshly generated on EVERY write
  ciphertext: string; // Base64 AES-GCM ciphertext + 128-bit auth tag
}
```

Binary assets (PDF blobs and Phase 6 cached embeddings) are stored in dedicated lazy-loaded IndexedDB object stores as binary `Uint8Array` / `ArrayBuffer` ciphertexts with a 12-byte IV rather than Base64 strings.

- **Recomputed AAD Binding (Never Stored):** The AAD is **never** read from the stored envelope. Both encrypt and decrypt deterministically compute `aad = canonicalEncode(['jobfit', storeName, recordId, vaultVersion, 'AES-GCM'])` from the caller's expected slot, and decrypt verifies `envelope.algorithm === 'AES-GCM'` before calling `crypto.subtle.decrypt`. This prevents cross-record ciphertext substitution.
- **Auto-Lock:** Enforced by both `chrome.alarms` (survives MV3 service worker suspension) and a lazy `unlockedUntil` timestamp check on every vault read. Locking or timing out wipes **all** sensitive `chrome.storage.session` keys (session DEK, cached fit reports, active autofill plans) and broadcasts `VAULT_LOCKED` to open UI pages.
- **Migrations:** IndexedDB `onupgradeneeded` handles object store structural upgrades; domain-level `schemaVersion` migrators run after decryption and validate the migrated object with Zod before saving back.
- **Export & Delete:** Credential records (BYOK API keys, companion bearer tokens) live in a dedicated store excluded from **both** encrypted backups and plaintext exports by default. Plaintext JSON export requires explicit user confirmation and a warning dialog. "Delete All Data" wipes IndexedDB, `chrome.storage.local`, and `chrome.storage.session`.
