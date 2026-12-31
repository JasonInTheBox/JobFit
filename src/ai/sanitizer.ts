import type { ScannedFieldMetadata } from '../domain/autofill/types';
import type { MasterProfile } from '../domain/profile/schemas';
import type {
  AIAnswerDraftResponse,
  AIRequirementEvaluationItem,
  AIRequirementEvaluationResponse,
} from './schemas';

const INVISIBLE_UNICODE_RE =
  /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u{E0000}-\u{E007F}]/gu;

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
// Matches US SSN / 3-2-4 tax or government IDs (e.g. 123-45-6789 or 123 45 6789)
const SSN_RE = /\b\d{3}[-\s]\d{2}[-\s]\d{4}\b/g;
// Matches North American and international phone numbers (7–15 digits with separators)
const PHONE_RE = /(?:\+\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?)\d{3,4}[\s.-]?\d{3,4}\b/g;
const SOCIAL_PROFILE_URL_RE =
  /(?:https?:\/\/)?(?:www\.)?(?:linkedin\.com\/in\/|github\.com\/)[A-Za-z0-9._%-]+/gi;
// Matches arbitrary personal/portfolio URLs (https://..., http://..., or www....)
const GENERIC_URL_RE = /(?:https?:\/\/|www\.)[^\s<>"'`)\]]+/gi;
const ASCII_WORD_RE = /^[A-Za-z0-9_]+$/;

const PROMPT_DELIMITER_TAG_RE =
  /<\/?(?:UNTRUSTED_REQUIREMENTS|UNTRUSTED_FORM_FIELDS|UNTRUSTED_JOB_CONTEXT|VERIFIED_EVIDENCE|APPLICATION_QUESTION|USER_TONE_PREFERENCES)[^>]*>/gi;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripUrlSchemeAndWww(url: string): string {
  return url
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/+$/, '');
}

/**
 * Removes invisible Unicode characters, neutralizes XML-like prompt delimiter
 * tags to prevent delimiter breakout, normalizes line endings, and bounds length.
 */
export function sanitizeUntrustedText(text: string, maxChars = 12_000): string {
  const cleaned = text
    .replace(INVISIBLE_UNICODE_RE, '')
    .replace(PROMPT_DELIMITER_TAG_RE, '[TAG_REMOVED]')
    .replace(/\r\n?/g, '\n')
    .trim();
  return cleaned.length > maxChars ? cleaned.slice(0, maxChars) : cleaned;
}

/**
 * Deterministically redacts personal contact PII (Master Profile identity
 * variants, contact fields, URLs, credential IDs, plus regex emails/phones/social
 * links) from free-text payloads before transmitting to an external AI provider.
 */
export function redactPiiFromText(
  text: string,
  profile: MasterProfile | null,
  maxChars = 4_000,
): string {
  let out = sanitizeUntrustedText(text, maxChars);
  out = out
    .replace(EMAIL_RE, '[REDACTED_EMAIL]')
    .replace(SOCIAL_PROFILE_URL_RE, '[REDACTED_LINK]')
    .replace(GENERIC_URL_RE, '[REDACTED_URL]')
    .replace(SSN_RE, '[REDACTED_ID]')
    .replace(PHONE_RE, '[REDACTED_PHONE]');

  if (!profile) return out;

  const exactSecrets: Array<{ value: string | undefined; token: string; wordBoundary?: boolean }> =
    [
      { value: profile.contact.email, token: '[REDACTED_EMAIL]' },
      { value: profile.contact.phone, token: '[REDACTED_PHONE]' },
      { value: profile.contact.addressLine1, token: '[REDACTED_ADDRESS]' },
      { value: profile.contact.addressLine2, token: '[REDACTED_ADDRESS]' },
      { value: profile.contact.postalCode, token: '[REDACTED_POSTAL]', wordBoundary: true },
      { value: profile.links.linkedin, token: '[REDACTED_LINK]' },
      { value: profile.links.github, token: '[REDACTED_LINK]' },
      { value: profile.links.portfolio, token: '[REDACTED_LINK]' },
    ];

  for (const link of profile.links.other) {
    exactSecrets.push({ value: link.url, token: '[REDACTED_LINK]' });
  }
  for (const proj of profile.projects) {
    if (proj.url) exactSecrets.push({ value: proj.url, token: '[REDACTED_LINK]' });
  }
  for (const cred of profile.credentials) {
    if (cred.credentialId) {
      exactSecrets.push({
        value: cred.credentialId,
        token: '[REDACTED_CREDENTIAL_ID]',
        wordBoundary: true,
      });
    }
  }

  // Also match scheme-stripped variants of configured URLs (e.g. "linkedin.com/in/jane")
  const urlCandidates = [
    profile.links.linkedin,
    profile.links.github,
    profile.links.portfolio,
    ...profile.links.other.map((l) => l.url),
    ...profile.projects.map((p) => p.url),
  ];
  for (const u of urlCandidates) {
    if (!u) continue;
    const stripped = stripUrlSchemeAndWww(u);
    if (stripped.length >= 6) {
      exactSecrets.push({ value: stripped, token: '[REDACTED_LINK]' });
    }
  }

  const first = profile.identity.firstName.trim();
  const middle = profile.identity.middleName?.trim() ?? '';
  const last = profile.identity.lastName.trim();
  const preferred = profile.identity.preferredName?.trim() ?? '';

  const nameVariants = [
    [first, middle, last].filter(Boolean).join(' '),
    [first, last].filter(Boolean).join(' '),
    [last, first].filter(Boolean).join(', '),
    [preferred, last].filter(Boolean).join(' '),
  ];
  for (const nv of nameVariants) {
    if (nv.length >= 2) {
      exactSecrets.push({ value: nv, token: '[CANDIDATE]' });
    }
  }
  for (const part of [first, middle, last, preferred]) {
    if (!part) continue;
    const isAsciiWord = ASCII_WORD_RE.test(part);
    // Redact ASCII tokens >= 3 chars with word boundaries (to avoid mangling words like "in"/"an"),
    // and redact non-ASCII/CJK names >= 2 chars directly since \b does not match non-ASCII scripts.
    if (isAsciiWord && part.length >= 3) {
      exactSecrets.push({ value: part, token: '[CANDIDATE]', wordBoundary: true });
    } else if (!isAsciiWord && part.length >= 2) {
      exactSecrets.push({ value: part, token: '[CANDIDATE]', wordBoundary: false });
    }
  }

  // Sort longest first so full strings redact cleanly before partial tokens.
  exactSecrets.sort((a, b) => (b.value?.length ?? 0) - (a.value?.length ?? 0));

  for (const item of exactSecrets) {
    const val = item.value?.trim();
    if (!val || val.length < 2) continue;
    const escaped = escapeRegExp(val);
    const useBoundary = Boolean(item.wordBoundary) && ASCII_WORD_RE.test(val);
    const pattern = useBoundary ? `\\b${escaped}\\b` : escaped;
    out = out.replace(new RegExp(pattern, 'gi'), item.token);
  }

  return out;
}

export interface SanitizedFieldForAI {
  fieldId: string;
  controlKind: ScannedFieldMetadata['controlKind'];
  inputType: string;
  labelText: string;
  placeholder: string;
  ariaLabel: string;
  sectionHeading: string;
  sectionKind: ScannedFieldMetadata['sectionKind'];
  nameAttr: string;
  autocompleteAttr: string;
  optionLabels: string[];
}

/**
 * Strips `currentValue`, `checked`, and `formActionOrigin` from field metadata
 * and redacts any accidentally echoed candidate PII from labels/options before
 * transmitting field metadata to AI field classification (M1).
 */
export function sanitizeFieldsForAIClassification(
  fields: readonly ScannedFieldMetadata[],
  profile: MasterProfile | null = null,
): SanitizedFieldForAI[] {
  const scrub = (raw: string, maxChars: number) => redactPiiFromText(raw, profile, maxChars);
  return fields.slice(0, 60).map((f) => ({
    fieldId: f.fieldId,
    controlKind: f.controlKind,
    inputType: f.inputType,
    labelText: scrub(f.labelText, 200),
    placeholder: scrub(f.placeholder, 120),
    ariaLabel: scrub(f.ariaLabel, 200),
    sectionHeading: scrub(f.sectionHeading, 120),
    sectionKind: f.sectionKind ?? 'general',
    nameAttr: sanitizeUntrustedText(f.nameAttr, 100),
    autocompleteAttr: sanitizeUntrustedText(f.autocompleteAttr, 80),
    optionLabels: f.options.slice(0, 20).map((o) => scrub(o.label, 80)),
  }));
}

/**
 * Anti-fabrication validator for Level 3 LLM requirement evaluations.
 *
 * Security invariants (threat-model.md T1 & scoring-rubric.md §2):
 * 1. Unknown or duplicate `requirementId`s are rejected.
 * 2. Every returned `supportingEvidenceId` is verified against the exact
 *    `suppliedEvidenceIds` actually sent in the prompt.
 * 3. If a `fully_supported` OR `partially_supported` claim has zero valid
 *    evidence IDs remaining, it is downgraded to `unknown` with a warning.
 */
export function validateRequirementEvaluationOutputs(
  response: AIRequirementEvaluationResponse,
  suppliedRequirementIds: ReadonlySet<string>,
  suppliedEvidenceIds: ReadonlySet<string>,
): { evaluations: AIRequirementEvaluationItem[]; warnings: string[] } {
  const warnings: string[] = [];
  const seenReqIds = new Set<string>();
  const sanitized: AIRequirementEvaluationItem[] = [];

  for (const item of response.evaluations) {
    if (!suppliedRequirementIds.has(item.requirementId)) {
      warnings.push(`Ignored unrecognized requirementId "${item.requirementId}" from AI response.`);
      continue;
    }
    if (seenReqIds.has(item.requirementId)) {
      warnings.push(`Ignored duplicate requirementId "${item.requirementId}" from AI response.`);
      continue;
    }
    seenReqIds.add(item.requirementId);

    const validEvidenceIds = Array.from(
      new Set(item.supportingEvidenceIds.filter((id) => suppliedEvidenceIds.has(id))),
    );
    const strippedCount = item.supportingEvidenceIds.length - validEvidenceIds.length;
    if (strippedCount > 0) {
      warnings.push(
        `Stripped ${strippedCount} unverified evidence ID(s) from requirement ${item.requirementId}.`,
      );
    }

    if (
      (item.status === 'fully_supported' || item.status === 'partially_supported') &&
      validEvidenceIds.length === 0
    ) {
      warnings.push(
        `Downgraded requirement ${item.requirementId} from "${item.status}" to "unknown" because no valid supplied evidence IDs were cited.`,
      );
      sanitized.push({
        ...item,
        status: 'unknown',
        supportingEvidenceIds: [],
        limitations:
          'Downgraded to unknown: AI claim lacked traceable supporting evidence IDs from your verified records.',
      });
      continue;
    }

    sanitized.push({
      ...item,
      supportingEvidenceIds: validEvidenceIds,
    });
  }

  return { evaluations: sanitized, warnings };
}

export function validateAnswerDraftOutputs(
  draft: AIAnswerDraftResponse,
  suppliedEvidenceIds: ReadonlySet<string>,
): { draft: AIAnswerDraftResponse; warnings: string[] } {
  const warnings: string[] = [];
  const validCitations = Array.from(
    new Set(draft.citedEvidenceIds.filter((id) => suppliedEvidenceIds.has(id))),
  );
  const strippedFabricated = validCitations.length < draft.citedEvidenceIds.length;
  if (strippedFabricated) {
    warnings.push('Removed unverified evidence citations from AI answer draft.');
  }

  const missingInformation = [...draft.missingInformation];
  let isIncomplete = draft.isIncomplete;

  if (validCitations.length === 0) {
    isIncomplete = true;
    warnings.push(
      'This draft has zero verified evidence citations. Carefully verify every factual claim before using.',
    );
    if (!missingInformation.some((m) => m.toLowerCase().includes('verified evidence'))) {
      missingInformation.push(
        'Verify factual claims against your resume or Master Profile (no verified evidence IDs cited).',
      );
    }
  } else if (strippedFabricated) {
    isIncomplete = true;
  }

  return {
    draft: {
      ...draft,
      draftText: sanitizeUntrustedText(draft.draftText, 4_000),
      citedEvidenceIds: validCitations,
      missingInformation,
      isIncomplete,
    },
    warnings,
  };
}

/**
 * Parses a JSON object from an LLM response. Attempts direct `JSON.parse` first
 * (so raw JSON containing markdown code fences inside string fields succeeds),
 * then falls back to markdown-fence or outer-brace extraction.
 */
export function extractJsonObjectFromText(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      // Fall through to fence/brace extraction.
    }
  }

  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1]!.trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('AI response did not contain a valid JSON object.');
  }
  const slice = candidate.slice(firstBrace, lastBrace + 1);
  try {
    return JSON.parse(slice);
  } catch (err) {
    // Tolerate trailing commas before closing braces/brackets occasionally emitted by LLMs.
    const repaired = slice.replace(/,\s*([}\]])/g, '$1');
    try {
      return JSON.parse(repaired);
    } catch {
      throw err;
    }
  }
}
