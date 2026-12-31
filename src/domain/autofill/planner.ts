import {
  NOTICE_PERIOD_LABELS,
  SECURITY_CLEARANCE_LEVEL_LABELS,
  SECURITY_CLEARANCE_STATUS_LABELS,
  type JobPreferences,
  type MasterProfile,
} from '../profile/schemas';
import { classifyFormField } from './classifier';
import { matchOptionValue } from './option-matcher';
import { checkAutofillFieldSafety } from './safety';
import type { CustomAnswer, LearnedFieldMapping } from './schemas';
import type { AutofillPlannedAction, CanonicalProfileField, ScannedFieldMetadata } from './types';

export { matchOptionValue };

export const CONSEQUENTIAL_PROFILE_FIELDS = new Set<CanonicalProfileField>([
  'preferences.salaryExpectation',
  'preferences.workAuthorized',
  'preferences.requiresSponsorship',
  'preferences.workAuthStatus',
  'preferences.exportControlEligible',
  'preferences.securityClearance',
  'preferences.willingToRelocate',
  'preferences.availabilityDate',
  'preferences.noticePeriod',
  'preferences.previouslyEmployed',
  'preferences.meetsMinimumAge',
]);

// Derived, optional, or open-form fields that ALWAYS stay unchecked for explicit user review (Q3-A).
export const REVIEW_REQUIRED_PROFILE_FIELDS = new Set<CanonicalProfileField>([
  'identity.pronouns',
  'contact.phoneCountryCode',
  'preferences.referralSource',
  'preferences.referrerName',
  'experience.yearsTotal',
  'experience.description',
  'links.other',
]);

export interface ActiveResumeAttachmentInfo {
  resumeId: string;
  resumeName: string;
  fileName: string;
  blobId: string;
}

/**
 * Formats partial ISO dates (`YYYY`, `YYYY-MM`, `YYYY-MM-DD`) cleanly for HTML
 * `date`, `month`, or conventional text inputs (`MM/YYYY`).
 */
export function formatDateForInput(
  isoPartial: string | undefined,
  inputType: string,
): string | null {
  if (!isoPartial) return null;
  const trimmed = isoPartial.trim();
  if (!trimmed) return null;
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(trimmed);
  if (!match) return trimmed;
  const [, year, month, day] = match;
  const kind = inputType.toLowerCase();
  if (kind === 'date') {
    return `${year}-${month ?? '01'}-${day ?? '01'}`;
  }
  if (kind === 'month') {
    return `${year}-${month ?? '01'}`;
  }
  return month ? `${month}/${year}` : year!;
}

function extractIsoDateParts(
  isoPartial: string | undefined,
): { year: string; month?: string } | null {
  if (!isoPartial) return null;
  const match = /^(\d{4})(?:-(\d{2}))?/.exec(isoPartial.trim());
  if (!match) return null;
  return { year: match[1]!, month: match[2] };
}

function parseIsoToMonthIndex(isoPartial: string | undefined): number | null {
  if (!isoPartial) return null;
  const match = /^(\d{4})(?:-(\d{2}))?/.exec(isoPartial.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = match[2] ? Number(match[2]) : 1;
  if (!Number.isInteger(year) || month < 1 || month > 12) return null;
  return year * 12 + (month - 1);
}

/**
 * Deterministically computes total non-overlapping professional years of
 * experience from verified Master Profile employment dates (returns null if
 * no dated work history exists — never fabricates a number).
 */
export function computeTotalExperienceYears(
  profile: MasterProfile,
  nowDate = new Date(),
): number | null {
  const nowMonth = nowDate.getUTCFullYear() * 12 + nowDate.getUTCMonth();
  const intervals: Array<[number, number]> = [];

  for (const exp of profile.experience) {
    const start = parseIsoToMonthIndex(exp.startDate);
    if (start === null) continue;
    // Skip undated past roles when isCurrent is false to avoid inflating experience years (Review L9).
    const end = exp.isCurrent ? nowMonth : parseIsoToMonthIndex(exp.endDate);
    if (end === null) continue;
    if (end >= start) {
      intervals.push([start, Math.max(start + 1, end)]);
    }
  }

  if (intervals.length === 0) return null;
  intervals.sort((a, b) => a[0] - b[0]);

  let totalMonths = 0;
  let [curStart, curEnd] = intervals[0]!;
  for (let i = 1; i < intervals.length; i++) {
    const [s, e] = intervals[i]!;
    if (s <= curEnd) {
      curEnd = Math.max(curEnd, e);
    } else {
      totalMonths += curEnd - curStart;
      curStart = s;
      curEnd = e;
    }
  }
  totalMonths += curEnd - curStart;

  return Math.max(0, Math.round(totalMonths / 12));
}

function isApproximatePaddedDate(isoPartial: string | undefined, inputType: string): boolean {
  if (!isoPartial) return false;
  const trimmed = isoPartial.trim();
  const kind = inputType.toLowerCase();
  if (kind === 'date') return /^\d{4}(?:-\d{2})?$/.test(trimmed);
  if (kind === 'month') return /^\d{4}$/.test(trimmed);
  return false;
}

export function resolveProfileFieldValue(
  fieldKey: CanonicalProfileField,
  profile: MasterProfile,
  preferences: JobPreferences | null,
  options: { sectionIndex?: number; inputType?: string } = {},
): { value: string | null; source: string; requiresConfirmation?: boolean } {
  const idx = options.sectionIndex ?? 0;
  const inputType = options.inputType ?? 'text';

  switch (fieldKey) {
    case 'identity.firstName':
      return { value: profile.identity.firstName || null, source: 'Master Profile → First Name' };
    case 'identity.middleName':
      return { value: profile.identity.middleName ?? null, source: 'Master Profile → Middle Name' };
    case 'identity.lastName':
      return { value: profile.identity.lastName || null, source: 'Master Profile → Last Name' };
    case 'identity.preferredName':
      return {
        value: (profile.identity.preferredName ?? profile.identity.firstName) || null,
        source: 'Master Profile → Preferred Name',
      };
    case 'identity.fullName': {
      const full = [profile.identity.firstName, profile.identity.lastName]
        .filter(Boolean)
        .join(' ');
      return { value: full || null, source: 'Master Profile → Full Name' };
    }
    case 'identity.pronouns':
      return {
        value: profile.identity.pronouns || null,
        source: 'Master Profile → Pronouns',
        requiresConfirmation: true,
      };
    case 'contact.email':
      return { value: profile.contact.email || null, source: 'Master Profile → Email' };
    case 'contact.phoneCountryCode':
      return {
        value: profile.contact.phoneCountryCode || null,
        source: 'Master Profile → Phone Country Code',
      };
    case 'contact.phone':
      return { value: profile.contact.phone ?? null, source: 'Master Profile → Phone' };
    case 'contact.phoneDeviceType': {
      const dt = profile.contact.phoneDeviceType;
      if (!dt) return { value: null, source: 'Master Profile → Phone Device Type' };
      const label = dt === 'mobile' ? 'Mobile' : dt === 'home' ? 'Home' : 'Work';
      return { value: label, source: 'Master Profile → Phone Device Type' };
    }
    case 'contact.addressLine1':
      return {
        value: profile.contact.addressLine1 ?? null,
        source: 'Master Profile → Street Address',
      };
    case 'contact.addressLine2':
      return {
        value: profile.contact.addressLine2 ?? null,
        source: 'Master Profile → Address Line 2',
      };
    case 'contact.city':
      return { value: profile.contact.city ?? null, source: 'Master Profile → City' };
    case 'contact.stateOrProvince':
      return {
        value: profile.contact.stateOrProvince ?? null,
        source: 'Master Profile → State/Province',
      };
    case 'contact.postalCode':
      return { value: profile.contact.postalCode ?? null, source: 'Master Profile → Postal Code' };
    case 'contact.country':
      return { value: profile.contact.country ?? null, source: 'Master Profile → Country' };
    case 'contact.locationFull': {
      const cityState = [profile.contact.city, profile.contact.stateOrProvince]
        .filter(Boolean)
        .join(', ');
      const fullLoc = cityState || profile.contact.country || null;
      return { value: fullLoc, source: 'Master Profile → Location (City, State)' };
    }
    case 'links.linkedin':
      return { value: profile.links.linkedin || null, source: 'Master Profile → LinkedIn' };
    case 'links.github':
      return { value: profile.links.github || null, source: 'Master Profile → GitHub' };
    case 'links.portfolio':
      return { value: profile.links.portfolio || null, source: 'Master Profile → Portfolio' };
    case 'links.other': {
      const firstOther = profile.links.other[0];
      return {
        value: firstOther?.url ?? null,
        source: firstOther
          ? `Master Profile → Link (${firstOther.label})`
          : 'Master Profile → Other Link',
        requiresConfirmation: true,
      };
    }
    case 'preferences.willingToRelocate': {
      const rel = preferences?.willingToRelocate;
      if (!rel || rel === 'unspecified') return { value: null, source: 'Job Preferences' };
      return {
        value: rel === 'yes' ? 'Yes' : rel === 'no' ? 'No' : 'Conditional',
        source: 'Job Preferences → Willing to Relocate',
      };
    }
    case 'preferences.availabilityDate':
      return {
        value: formatDateForInput(preferences?.availabilityDate, inputType),
        source: 'Job Preferences → Availability Date',
      };
    case 'preferences.noticePeriod': {
      const np = preferences?.noticePeriod;
      if (!np || np === 'unspecified') return { value: null, source: 'Job Preferences' };
      return {
        value: NOTICE_PERIOD_LABELS[np],
        source: 'Job Preferences → Notice Period',
      };
    }
    case 'preferences.salaryExpectation': {
      const comp = preferences?.compensation;
      const amount = comp?.preferred ?? comp?.minimum;
      if (amount === undefined) return { value: null, source: 'Job Preferences' };
      return {
        value: `${amount}`,
        source: `Job Preferences → Compensation (${comp?.currency ?? 'USD'} ${comp?.period ?? 'annual'})`,
      };
    }
    case 'preferences.workAuthorized': {
      const primary = preferences?.workAuthorization[0];
      if (!primary) return { value: null, source: 'Job Preferences' };
      return {
        value: primary.authorized ? 'Yes' : 'No',
        source: `Job Preferences → Work Authorization (${primary.countryCode})`,
      };
    }
    case 'preferences.requiresSponsorship': {
      const primary = preferences?.workAuthorization[0];
      if (!primary || primary.requiresSponsorship === undefined) {
        return { value: null, source: 'Job Preferences' };
      }
      return {
        value: primary.requiresSponsorship ? 'Yes' : 'No',
        source: `Job Preferences → Visa Sponsorship (${primary.countryCode})`,
      };
    }
    case 'preferences.workAuthStatus': {
      const primary = preferences?.workAuthorization.find((w) => w.visaOrStatusType);
      if (!primary?.visaOrStatusType) return { value: null, source: 'Job Preferences' };
      return {
        value: primary.visaOrStatusType,
        source: `Job Preferences → Work Auth Status (${primary.countryCode})`,
      };
    }
    case 'preferences.exportControlEligible': {
      const workAuths = preferences?.workAuthorization ?? [];
      const usEntry = workAuths.find(
        (w) =>
          w.countryCode === 'US' &&
          w.exportControlEligible &&
          w.exportControlEligible !== 'unspecified',
      );
      const primary =
        usEntry ??
        workAuths.find((w) => w.exportControlEligible && w.exportControlEligible !== 'unspecified');
      if (!primary?.exportControlEligible) return { value: null, source: 'Job Preferences' };
      return {
        value: primary.exportControlEligible === 'yes' ? 'Yes' : 'No',
        source: `Job Preferences → Export Control / U.S. Person (${primary.countryCode})`,
      };
    }
    case 'preferences.securityClearance': {
      const sc = preferences?.securityClearance;
      if (!sc) return { value: null, source: 'Job Preferences' };
      const label =
        sc.level === 'none'
          ? `None (${SECURITY_CLEARANCE_STATUS_LABELS[sc.status]})`
          : `${SECURITY_CLEARANCE_LEVEL_LABELS[sc.level]} (${SECURITY_CLEARANCE_STATUS_LABELS[sc.status]})`;
      return {
        value: label,
        source: 'Job Preferences → Security Clearance',
      };
    }
    case 'preferences.referralSource':
      return {
        value: preferences?.defaultReferralSource || null,
        source: 'Job Preferences → Default Application Source',
        requiresConfirmation: true,
      };
    case 'preferences.referrerName':
      return {
        value: preferences?.defaultReferrerName || null,
        source: 'Job Preferences → Default Referrer Name',
        requiresConfirmation: true,
      };
    case 'preferences.previouslyEmployed': {
      const prev = preferences?.previouslyEmployedDefault;
      if (!prev || prev === 'unspecified') return { value: null, source: 'Job Preferences' };
      return {
        value: prev === 'yes' ? 'Yes' : 'No',
        source: 'Job Preferences → Previously Employed Default',
      };
    }
    case 'preferences.meetsMinimumAge': {
      const age = preferences?.meetsMinimumAge;
      if (!age || age === 'unspecified') return { value: null, source: 'Job Preferences' };
      return {
        value: age === 'yes' ? 'Yes' : 'No',
        source: 'Job Preferences → Minimum Legal Age (18+)',
      };
    }
    case 'experience.company': {
      const exp = profile.experience[idx];
      return {
        value: exp?.company || null,
        source: `Master Profile → Experience #${idx + 1} Company`,
      };
    }
    case 'experience.title': {
      const exp = profile.experience[idx];
      return {
        value: exp?.title || null,
        source: `Master Profile → Experience #${idx + 1} Title`,
      };
    }
    case 'experience.location': {
      const exp = profile.experience[idx];
      return {
        value: exp?.location || null,
        source: `Master Profile → Experience #${idx + 1} Location`,
      };
    }
    case 'experience.description': {
      const exp = profile.experience[idx];
      if (!exp) return { value: null, source: `Master Profile → Experience #${idx + 1}` };
      const parts: string[] = [];
      if (exp.summary) parts.push(exp.summary);
      if (exp.highlights.length > 0) {
        parts.push(exp.highlights.map((h) => `• ${h}`).join('\n'));
      }
      return {
        value: parts.length > 0 ? parts.join('\n') : null,
        source: `Master Profile → Experience #${idx + 1} Summary/Highlights`,
        requiresConfirmation: true,
      };
    }
    case 'experience.isCurrent': {
      const exp = profile.experience[idx];
      if (!exp) return { value: null, source: `Master Profile → Experience #${idx + 1}` };
      return {
        value: exp.isCurrent ? 'true' : 'false',
        source: `Master Profile → Experience #${idx + 1} Current Role`,
      };
    }
    case 'experience.startDate': {
      const exp = profile.experience[idx];
      return {
        value: formatDateForInput(exp?.startDate, inputType),
        source: `Master Profile → Experience #${idx + 1} Start Date`,
        requiresConfirmation: isApproximatePaddedDate(exp?.startDate, inputType),
      };
    }
    case 'experience.endDate': {
      const exp = profile.experience[idx];
      const raw = exp && !exp.isCurrent ? exp.endDate : undefined;
      return {
        value: formatDateForInput(raw, inputType),
        source: `Master Profile → Experience #${idx + 1} End Date`,
        requiresConfirmation: isApproximatePaddedDate(raw, inputType),
      };
    }
    case 'experience.startMonth': {
      const exp = profile.experience[idx];
      const parts = extractIsoDateParts(exp?.startDate);
      return {
        value: parts?.month ?? null,
        source: `Master Profile → Experience #${idx + 1} Start Month`,
      };
    }
    case 'experience.startYear': {
      const exp = profile.experience[idx];
      const parts = extractIsoDateParts(exp?.startDate);
      return {
        value: parts?.year ?? null,
        source: `Master Profile → Experience #${idx + 1} Start Year`,
      };
    }
    case 'experience.endMonth': {
      const exp = profile.experience[idx];
      const raw = exp && !exp.isCurrent ? exp.endDate : undefined;
      const parts = extractIsoDateParts(raw);
      return {
        value: parts?.month ?? null,
        source: `Master Profile → Experience #${idx + 1} End Month`,
      };
    }
    case 'experience.endYear': {
      const exp = profile.experience[idx];
      const raw = exp && !exp.isCurrent ? exp.endDate : undefined;
      const parts = extractIsoDateParts(raw);
      return {
        value: parts?.year ?? null,
        source: `Master Profile → Experience #${idx + 1} End Year`,
      };
    }
    case 'experience.yearsTotal': {
      const yrs = computeTotalExperienceYears(profile);
      return {
        value: yrs !== null ? String(yrs) : null,
        source: 'Calculated from Master Profile work history dates',
        requiresConfirmation: true,
      };
    }
    case 'education.institution': {
      const edu = profile.education[idx];
      return {
        value: edu?.institution || null,
        source: `Master Profile → Education #${idx + 1} Institution`,
      };
    }
    case 'education.degree': {
      const edu = profile.education[idx];
      return {
        value: edu?.degree || null,
        source: `Master Profile → Education #${idx + 1} Degree`,
      };
    }
    case 'education.fieldOfStudy': {
      const edu = profile.education[idx];
      return {
        value: edu?.fieldOfStudy || null,
        source: `Master Profile → Education #${idx + 1} Field of Study`,
      };
    }
    case 'education.gpa': {
      const edu = profile.education[idx];
      return {
        value: edu?.gpa || null,
        source: `Master Profile → Education #${idx + 1} GPA`,
      };
    }
    case 'education.startDate': {
      const edu = profile.education[idx];
      return {
        value: formatDateForInput(edu?.startDate, inputType),
        source: `Master Profile → Education #${idx + 1} Start Date`,
        requiresConfirmation: isApproximatePaddedDate(edu?.startDate, inputType),
      };
    }
    case 'education.endDate': {
      const edu = profile.education[idx];
      return {
        value: formatDateForInput(edu?.endDate, inputType),
        source: `Master Profile → Education #${idx + 1} End Date`,
        requiresConfirmation: isApproximatePaddedDate(edu?.endDate, inputType),
      };
    }
    case 'education.startMonth': {
      const edu = profile.education[idx];
      const parts = extractIsoDateParts(edu?.startDate);
      return {
        value: parts?.month ?? null,
        source: `Master Profile → Education #${idx + 1} Start Month`,
      };
    }
    case 'education.startYear': {
      const edu = profile.education[idx];
      const parts = extractIsoDateParts(edu?.startDate);
      return {
        value: parts?.year ?? null,
        source: `Master Profile → Education #${idx + 1} Start Year`,
      };
    }
    case 'education.endMonth': {
      const edu = profile.education[idx];
      const parts = extractIsoDateParts(edu?.endDate);
      return {
        value: parts?.month ?? null,
        source: `Master Profile → Education #${idx + 1} Graduation Month`,
      };
    }
    case 'education.endYear': {
      const edu = profile.education[idx];
      const parts = extractIsoDateParts(edu?.endDate);
      return {
        value: parts?.year ?? null,
        source: `Master Profile → Education #${idx + 1} Graduation Year`,
      };
    }
  }
}

/**
 * Generates a conservative, user-reviewable AutofillPlan for scanned form fields.
 */
export function buildAutofillPlan(params: {
  fields: readonly ScannedFieldMetadata[];
  masterProfile: MasterProfile;
  preferences: JobPreferences | null;
  customAnswers: readonly CustomAnswer[];
  learnedMappings: readonly LearnedFieldMapping[];
  activeResumeAttachment?: ActiveResumeAttachmentInfo | null;
}): AutofillPlannedAction[] {
  const customAnswerById = new Map(params.customAnswers.map((a) => [a.id, a]));
  const plan: AutofillPlannedAction[] = [];

  for (const field of params.fields) {
    const displayLabel =
      field.labelText || field.ariaLabel || field.placeholder || field.nameAttr || 'Unnamed field';
    const sectionKind = field.sectionKind ?? 'general';
    const sectionIndex = field.sectionIndex ?? 0;
    // Compute cross-origin form-action flag up front so EVERY action (including unknown,
    // resume_attachment, and NO_VERIFIED_VALUE) carries it into AI classification & UI (Review H2).
    const crossOriginFormAction =
      Boolean(field.formActionOrigin) && field.formActionOrigin !== field.frameOrigin;

    // 1. Unconditional safety denylist gate
    const safety = checkAutofillFieldSafety(field);
    if (safety.blocked) {
      plan.push({
        fieldId: field.fieldId,
        frameId: field.frameId,
        frameOrigin: field.frameOrigin,
        formActionOrigin: field.formActionOrigin,
        crossOriginFormAction,
        controlKind: field.controlKind,
        label: displayLabel,
        sectionHeading: field.sectionHeading,
        sectionKind,
        sectionIndex,
        nameAttr: field.nameAttr,
        autocompleteAttr: field.autocompleteAttr,
        inputType: field.inputType,
        options: field.options,
        targetKind: 'blocked',
        targetKey: null,
        proposedValue: '',
        currentValue: field.currentValue,
        currentChecked: field.checked,
        valueSource: 'Blocked by safety rules',
        confidence: 'high',
        classificationTier: 'safety_denylist',
        reason: safety.reason ?? 'Prohibited field.',
        requiresConfirmation: true,
        skipByDefault: true,
        skipReason: 'PROHIBITED_FIELD',
        approved: false,
      });
      continue;
    }

    // 2. Prioritized deterministic classification
    const classification = classifyFormField(field, params.learnedMappings, params.customAnswers);
    if (classification.targetKind === 'unknown' || !classification.targetKey) {
      plan.push({
        fieldId: field.fieldId,
        frameId: field.frameId,
        frameOrigin: field.frameOrigin,
        formActionOrigin: field.formActionOrigin,
        crossOriginFormAction,
        controlKind: field.controlKind,
        label: displayLabel,
        sectionHeading: field.sectionHeading,
        sectionKind,
        sectionIndex,
        nameAttr: field.nameAttr,
        autocompleteAttr: field.autocompleteAttr,
        inputType: field.inputType,
        options: field.options,
        targetKind: 'unknown',
        targetKey: null,
        proposedValue: '',
        currentValue: field.currentValue,
        currentChecked: field.checked,
        valueSource: 'None',
        confidence: 'low',
        classificationTier: 'unclassified',
        reason: classification.reason,
        requiresConfirmation: crossOriginFormAction,
        skipByDefault: true,
        skipReason: 'UNCLASSIFIED',
        approved: false,
      });
      continue;
    }

    // 2b. Explicit Resume PDF Attachment (ALWAYS opt-in: requiresConfirmation = true, approved = false)
    if (classification.targetKind === 'resume_attachment') {
      const att = params.activeResumeAttachment;
      if (!att) {
        plan.push({
          fieldId: field.fieldId,
          frameId: field.frameId,
          frameOrigin: field.frameOrigin,
          formActionOrigin: field.formActionOrigin,
          crossOriginFormAction,
          controlKind: field.controlKind,
          label: displayLabel,
          sectionHeading: field.sectionHeading,
          sectionKind,
          sectionIndex,
          nameAttr: field.nameAttr,
          autocompleteAttr: field.autocompleteAttr,
          inputType: field.inputType,
          options: [],
          targetKind: 'resume_attachment',
          targetKey: 'resume.attachment',
          proposedValue: '',
          currentValue: '',
          valueSource: 'No PDF file stored on active resume — attach manually',
          confidence: 'high',
          classificationTier: classification.tier,
          reason: classification.reason,
          requiresConfirmation: true,
          skipByDefault: true,
          skipReason: 'NO_VERIFIED_VALUE',
          approved: false,
        });
      } else {
        plan.push({
          fieldId: field.fieldId,
          frameId: field.frameId,
          frameOrigin: field.frameOrigin,
          formActionOrigin: field.formActionOrigin,
          crossOriginFormAction,
          controlKind: field.controlKind,
          label: displayLabel,
          sectionHeading: field.sectionHeading,
          sectionKind,
          sectionIndex,
          nameAttr: field.nameAttr,
          autocompleteAttr: field.autocompleteAttr,
          inputType: field.inputType,
          options: [],
          targetKind: 'resume_attachment',
          targetKey: att.blobId,
          proposedValue: att.fileName,
          currentValue: '',
          valueSource: `Active Resume PDF → ${att.resumeName} (${att.fileName})`,
          confidence: 'high',
          classificationTier: classification.tier,
          reason: 'Explicit user confirmation required before attaching your resume PDF.',
          requiresConfirmation: true,
          skipByDefault: false,
          approved: false,
        });
      }
      continue;
    }

    // 3. Retrieve verified value exclusively from user data
    let rawValue: string | null = null;
    let valueSource = '';
    let requiresConfirmation = crossOriginFormAction;
    let resolvedProfileKey: CanonicalProfileField | null = null;

    if (classification.targetKind === 'profile_field') {
      const profileKey = classification.targetKey as CanonicalProfileField;
      resolvedProfileKey = profileKey;
      const resolved = resolveProfileFieldValue(
        profileKey,
        params.masterProfile,
        params.preferences,
        { sectionIndex, inputType: field.inputType },
      );
      rawValue = resolved.value;
      valueSource = resolved.source;
      requiresConfirmation =
        crossOriginFormAction ||
        CONSEQUENTIAL_PROFILE_FIELDS.has(profileKey) ||
        REVIEW_REQUIRED_PROFILE_FIELDS.has(profileKey) ||
        Boolean(resolved.requiresConfirmation) ||
        classification.tier === 'global_learned';
    } else if (classification.targetKind === 'custom_answer') {
      const answer = customAnswerById.get(classification.targetKey);
      if (answer) {
        rawValue = answer.answerText;
        valueSource = `Custom Answer → ${answer.canonicalQuestion}`;
        requiresConfirmation =
          crossOriginFormAction ||
          answer.requiresConfirmation ||
          classification.tier === 'semantic_custom_answer' ||
          classification.tier === 'global_learned';
      }
    }

    // For select/radio controls, map proposed text strictly to an available option value.
    // For comboboxes with static rendered options, require an exact/matched option so
    // the preview <select> never displays a misleading blank option while enabled (M7).
    let finalValue = rawValue ?? '';
    const optionContext = { countryHint: params.masterProfile.contact.country };
    if (rawValue && (field.controlKind === 'select' || field.controlKind === 'radio_group')) {
      const matchedOpt = matchOptionValue(
        rawValue,
        field.options,
        resolvedProfileKey,
        optionContext,
      );
      if (!matchedOpt) {
        rawValue = null;
        finalValue = '';
      } else {
        finalValue = matchedOpt;
      }
    } else if (rawValue && field.controlKind === 'combobox') {
      requiresConfirmation = true;
      if (field.options.length > 0) {
        const matchedOpt = matchOptionValue(
          rawValue,
          field.options,
          resolvedProfileKey,
          optionContext,
        );
        if (!matchedOpt) {
          rawValue = null;
          finalValue = '';
        } else {
          finalValue = matchedOpt;
        }
      }
    } else if (rawValue && field.controlKind === 'checkbox') {
      const normBool = rawValue.trim().toLowerCase();
      if (normBool === 'yes' || normBool === 'true') {
        finalValue = 'true';
      } else if (normBool === 'no' || normBool === 'false') {
        finalValue = 'false';
      } else {
        rawValue = null;
        finalValue = '';
      }
    }

    const hasExistingValue =
      field.controlKind === 'checkbox'
        ? Boolean(field.checked)
        : field.currentValue.trim().length > 0;

    if (!rawValue) {
      plan.push({
        fieldId: field.fieldId,
        frameId: field.frameId,
        frameOrigin: field.frameOrigin,
        formActionOrigin: field.formActionOrigin,
        crossOriginFormAction,
        controlKind: field.controlKind,
        label: displayLabel,
        sectionHeading: field.sectionHeading,
        sectionKind,
        sectionIndex,
        nameAttr: field.nameAttr,
        autocompleteAttr: field.autocompleteAttr,
        inputType: field.inputType,
        options: field.options,
        targetKind: classification.targetKind,
        targetKey: classification.targetKey,
        proposedValue: '',
        currentValue: field.currentValue,
        currentChecked: field.checked,
        valueSource: valueSource || 'No verified value configured',
        confidence: classification.confidence,
        classificationTier: classification.tier,
        reason: classification.reason,
        requiresConfirmation,
        skipByDefault: true,
        skipReason: 'NO_VERIFIED_VALUE',
        approved: false,
      });
      continue;
    }

    const skipByDefault = hasExistingValue;
    const approved = !skipByDefault && !requiresConfirmation;

    plan.push({
      fieldId: field.fieldId,
      frameId: field.frameId,
      frameOrigin: field.frameOrigin,
      formActionOrigin: field.formActionOrigin,
      crossOriginFormAction,
      controlKind: field.controlKind,
      label: displayLabel,
      sectionHeading: field.sectionHeading,
      sectionKind,
      sectionIndex,
      nameAttr: field.nameAttr,
      autocompleteAttr: field.autocompleteAttr,
      inputType: field.inputType,
      options: field.options,
      targetKind: classification.targetKind,
      targetKey: classification.targetKey,
      proposedValue: finalValue,
      currentValue: field.currentValue,
      currentChecked: field.checked,
      valueSource,
      confidence: classification.confidence,
      classificationTier: classification.tier,
      reason: classification.reason,
      requiresConfirmation,
      skipByDefault,
      skipReason: hasExistingValue ? 'EXISTING_VALUE' : undefined,
      approved,
    });
  }

  return plan;
}
