import type { ScannedFieldMetadata } from './types';

/**
 * Unconditional hard-coded autofill safety denylist (AGENTS.md §1 & threat-model.md T4).
 *
 * Security invariant: This gate MUST run BEFORE learned mappings, custom answers,
 * or any classifier. No user mapping or AI suggestion can override these blocks.
 */

const PROHIBITED_INPUT_TYPES = new Set([
  'password',
  'hidden',
  'submit',
  'button',
  'reset',
  'image',
]);

const RESUME_FILE_FIELD_RE = /\b(resume|cv|curriculum vitae)\b/i;
const NON_RESUME_FILE_FIELD_RE =
  /\b(cover letter|transcript|photo|headshot|avatar|id card|passport|license|portfolio|writing sample|work sample|certificate|diploma|other document)\b/i;

const PROHIBITED_AUTOCOMPLETE_RE =
  /\b(current-password|new-password|one-time-code|cc-name|cc-number|cc-exp|cc-csc|cc-type|bday|bday-day|bday-month|bday-year)\b/i;

const PROHIBITED_FIELD_PATTERNS: Array<{ reason: string; pattern: RegExp }> = [
  {
    reason: 'Password or authentication credential field is prohibited.',
    pattern: /\b(password|passcode|pin code|security question|secret answer)\b/i,
  },
  {
    reason: 'CAPTCHA or one-time verification code field is prohibited.',
    pattern: /\b(captcha|verification code|one-time code|otp|2fa|mfa code)\b/i,
  },
  {
    reason: 'Payment, banking, or tax withholding field is prohibited.',
    pattern:
      /\b(credit card|card number|cvv|cvc|routing number|bank account|iban|swift|direct deposit|w-?4|tax withholding)\b/i,
  },
  {
    reason: 'Government identification or date-of-birth field is prohibited.',
    pattern:
      /\b(social security|ssn|sin number|national id|passport number|driver'?s? license|date of birth|birth ?date|dob|taxpayer id|ein)\b/i,
  },
  {
    reason: 'Demographic, EEO, disability, or veteran disclosure field is prohibited.',
    pattern:
      /\b(eeo|equal employment|race|ethnicity|hispanic|latino|gender identity|sexual orientation|veteran status|protected veteran|disability|voluntary self-?identification)\b/i,
  },
  {
    reason: 'Criminal history, medical, or background check disclosure is prohibited.',
    pattern:
      /\b(felony|criminal history|conviction|background check|drug test|medical condition)\b/i,
  },
  {
    reason: 'Electronic signature or legal attestation field is prohibited.',
    pattern:
      /\b(electronic signature|e-?signature|type (?:your )?(?:full )?name to sign|i agree|i certify|i acknowledge|terms of service|privacy policy|arbitration|consent to)\b/i,
  },
];

export interface SafetyCheckResult {
  blocked: boolean;
  reason?: string;
}

export function checkAutofillFieldSafety(field: ScannedFieldMetadata): SafetyCheckResult {
  const inputType = field.inputType.toLowerCase();
  if (PROHIBITED_INPUT_TYPES.has(inputType)) {
    return {
      blocked: true,
      reason: `Input type "${inputType}" is never autofilled by JobFit.`,
    };
  }

  if (PROHIBITED_AUTOCOMPLETE_RE.test(field.autocompleteAttr)) {
    return {
      blocked: true,
      reason: `Autocomplete attribute "${field.autocompleteAttr}" is prohibited for autofill.`,
    };
  }

  const rawCombined = [
    field.labelText,
    field.ariaLabel,
    field.placeholder,
    field.nameAttr,
    field.idAttr,
    field.automationId,
    field.surroundingText,
    field.sectionHeading,
  ]
    .filter(Boolean)
    .join(' ');

  // Normalize camelCase and underscore/hyphen identifiers (e.g. "user_password",
  // "applicant_ssn", "creditCardNumber", "consent_terms") so word-boundary regexes catch them.
  const combinedText = rawCombined.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');

  // File inputs are strictly blocked UNLESS they are unambiguously a Resume/CV PDF upload
  // (matching the input's own label/aria/name/id/automationId, never solely a shared section
  // heading, never matching non-resume text including surroundingText, and accepting PDF).
  if (inputType === 'file' || field.controlKind === 'file_upload') {
    const ownFileSurface = [
      field.labelText,
      field.ariaLabel,
      field.nameAttr,
      field.idAttr,
      field.automationId,
    ]
      .filter(Boolean)
      .join(' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ');

    const isExplicitResumeUpload =
      RESUME_FILE_FIELD_RE.test(ownFileSurface) && !NON_RESUME_FILE_FIELD_RE.test(combinedText);
    if (!isExplicitResumeUpload) {
      return {
        blocked: true,
        reason: 'Non-resume file upload inputs are never autofilled by JobFit.',
      };
    }

    const accept = (field.acceptAttr ?? '').trim().toLowerCase();
    if (accept) {
      const tokens = accept
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const allowsPdf = tokens.some(
        (t) => t === '.pdf' || t === 'application/pdf' || t === 'application/*' || t === '*/*',
      );
      if (!allowsPdf) {
        return {
          blocked: true,
          reason: `File input accept="${accept}" does not permit PDF resume uploads.`,
        };
      }
    }
  }

  for (const rule of PROHIBITED_FIELD_PATTERNS) {
    if (rule.pattern.test(combinedText)) {
      return { blocked: true, reason: rule.reason };
    }
  }

  // Never check consent/agreement checkboxes even if phrased unusually.
  if (
    field.controlKind === 'checkbox' &&
    /\b(agree|consent|acknowledge|certify|confirm|terms|policy|authorize|subscribe|opt in|accept|privacy|gdpr|declaration|attest|marketing|newsletter|understand)\b/i.test(
      combinedText,
    )
  ) {
    return {
      blocked: true,
      reason: 'Consent, agreement, and opt-in checkboxes are never clicked automatically.',
    };
  }

  return { blocked: false };
}
