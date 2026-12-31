import { createBM25Index, tokenizeForIR } from '../matching/bm25';
import type { CustomAnswer, LearnedFieldMapping } from './schemas';
import type { CanonicalProfileField, ScannedFieldMetadata } from './types';

export interface FieldClassification {
  targetKind: 'profile_field' | 'custom_answer' | 'resume_attachment' | 'unknown';
  targetKey: string | null;
  confidence: 'high' | 'medium' | 'low';
  tier:
    | 'platform_rule'
    | 'autocomplete'
    | 'site_learned'
    | 'global_learned'
    | 'alias_dictionary'
    | 'custom_answer'
    | 'semantic_custom_answer'
    | 'unclassified';
  reason: string;
}

const MULTI_TENANT_ATS_HOSTS = new Set([
  'boards.greenhouse.io',
  'boards.eu.greenhouse.io',
  'job-boards.greenhouse.io',
  'job-boards.eu.greenhouse.io',
  'jobs.lever.co',
  'jobs.eu.lever.co',
  'jobs.ashbyhq.com',
  'jobs.smartrecruiters.com',
  'careers.smartrecruiters.com',
  'apply.workable.com',
  'jobs.workable.com',
  'ats.rippling.com',
  'jobs.jobvite.com',
  'www.linkedin.com',
  'www.indeed.com',
  'wellfound.com',
  'app.joinhandshake.com',
]);

const GENERIC_UNSAFE_GLOBAL_LABELS = new Set([
  'unnamed field',
  'field',
  'input',
  'text',
  'answer',
  'question',
  'value',
  'other',
  'custom',
]);

export function canPromoteMappingToGlobal(mapping: LearnedFieldMapping): {
  allowed: boolean;
  reason?: string;
} {
  const label = normalizeFieldLabel(mapping.fieldSignature.normalizedLabel ?? '');
  if (label.length < 3 || GENERIC_UNSAFE_GLOBAL_LABELS.has(label)) {
    return {
      allowed: false,
      reason:
        'Only mappings with a specific field label (at least 3 characters) can be promoted to global scope.',
    };
  }
  return { allowed: true };
}

export function normalizeFieldLabel(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[*():?]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strips dynamic UUID / long numeric suffixes from form `name` attributes so
 * learned mappings survive dynamic React/ATS field IDs.
 */
export function normalizeFieldNameAttr(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '')
    .replace(/[-_]\d{4,}\b/g, '')
    .replace(/\s+/g, '')
    .trim();
}

// Tier 1: Platform-specific rules (Greenhouse, Lever, Ashby, Workday, SmartRecruiters,
// Workable, Rippling, BambooHR, iCIMS, Jobvite, LinkedIn Easy Apply, Indeed Apply)
const PLATFORM_FIELD_RULES: Array<{
  hostPattern: RegExp;
  attrPattern: RegExp;
  matchOn?: 'name' | 'automationId' | 'either';
  field: CanonicalProfileField;
}> = [
  // Greenhouse (classic + job-boards.greenhouse.io React)
  {
    hostPattern: /(?:^|\.)greenhouse\.io$/i,
    attrPattern: /^job_application\[first_name\]$|^first_name$/i,
    matchOn: 'either',
    field: 'identity.firstName',
  },
  {
    hostPattern: /(?:^|\.)greenhouse\.io$/i,
    attrPattern: /^job_application\[last_name\]$|^last_name$/i,
    matchOn: 'either',
    field: 'identity.lastName',
  },
  {
    hostPattern: /(?:^|\.)greenhouse\.io$/i,
    attrPattern: /^job_application\[email\]$|^email$/i,
    matchOn: 'either',
    field: 'contact.email',
  },
  {
    hostPattern: /(?:^|\.)greenhouse\.io$/i,
    attrPattern: /^job_application\[phone\]$|^phone$/i,
    matchOn: 'either',
    field: 'contact.phone',
  },
  {
    hostPattern: /(?:^|\.)greenhouse\.io$/i,
    attrPattern: /^job_application\[location\]$|^candidate-location$/i,
    matchOn: 'either',
    field: 'contact.locationFull',
  },
  // Lever
  { hostPattern: /(?:^|\.)lever\.co$/i, attrPattern: /^name$/i, field: 'identity.fullName' },
  { hostPattern: /(?:^|\.)lever\.co$/i, attrPattern: /^email$/i, field: 'contact.email' },
  { hostPattern: /(?:^|\.)lever\.co$/i, attrPattern: /^phone$/i, field: 'contact.phone' },
  { hostPattern: /(?:^|\.)lever\.co$/i, attrPattern: /^location$/i, field: 'contact.locationFull' },
  { hostPattern: /(?:^|\.)lever\.co$/i, attrPattern: /^org$/i, field: 'experience.company' },
  {
    hostPattern: /(?:^|\.)lever\.co$/i,
    attrPattern: /^urls\[linkedin\]$/i,
    field: 'links.linkedin',
  },
  { hostPattern: /(?:^|\.)lever\.co$/i, attrPattern: /^urls\[github\]$/i, field: 'links.github' },
  {
    hostPattern: /(?:^|\.)lever\.co$/i,
    attrPattern: /^urls\[portfolio\]$/i,
    field: 'links.portfolio',
  },
  { hostPattern: /(?:^|\.)lever\.co$/i, attrPattern: /^urls\[other\]$/i, field: 'links.other' },
  // Ashby
  {
    hostPattern: /(?:^|\.)ashbyhq\.com$/i,
    attrPattern: /^_systemfield_name$/i,
    field: 'identity.fullName',
  },
  {
    hostPattern: /(?:^|\.)ashbyhq\.com$/i,
    attrPattern: /^_systemfield_email$/i,
    field: 'contact.email',
  },
  {
    hostPattern: /(?:^|\.)ashbyhq\.com$/i,
    attrPattern: /^_systemfield_phone$/i,
    field: 'contact.phone',
  },
  {
    hostPattern: /(?:^|\.)ashbyhq\.com$/i,
    attrPattern: /^_systemfield_location$/i,
    field: 'contact.locationFull',
  },
  {
    hostPattern: /(?:^|\.)ashbyhq\.com$/i,
    attrPattern: /^_systemfield_linkedin$/i,
    field: 'links.linkedin',
  },
  {
    hostPattern: /(?:^|\.)ashbyhq\.com$/i,
    attrPattern: /^_systemfield_github$/i,
    field: 'links.github',
  },
  // Workday (data-automation-id or name)
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /legalNameSection_firstName/i,
    matchOn: 'either',
    field: 'identity.firstName',
  },
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /legalNameSection_lastName/i,
    matchOn: 'either',
    field: 'identity.lastName',
  },
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /addressSection_addressLine1/i,
    matchOn: 'either',
    field: 'contact.addressLine1',
  },
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /addressSection_city/i,
    matchOn: 'either',
    field: 'contact.city',
  },
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /addressSection_postalCode/i,
    matchOn: 'either',
    field: 'contact.postalCode',
  },
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /addressSection_countryRegion/i,
    matchOn: 'either',
    field: 'contact.stateOrProvince',
  },
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /countryPhoneCode|phoneCode/i,
    matchOn: 'either',
    field: 'contact.phoneCountryCode',
  },
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /phone-device-type|phoneType|phoneDeviceType/i,
    matchOn: 'either',
    field: 'contact.phoneDeviceType',
  },
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /^phone-number$|phoneNumber/i,
    matchOn: 'either',
    field: 'contact.phone',
  },
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /previousWorker|candidateIsPreviousWorker/i,
    matchOn: 'either',
    field: 'preferences.previouslyEmployed',
  },
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /sourceDropdown|howDidYouHear/i,
    matchOn: 'either',
    field: 'preferences.referralSource',
  },
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /^email$|emailAddress/i,
    matchOn: 'either',
    field: 'contact.email',
  },
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /linkedinQuestion/i,
    matchOn: 'either',
    field: 'links.linkedin',
  },
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /^jobTitle$/i,
    matchOn: 'either',
    field: 'experience.title',
  },
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /^companyName$/i,
    matchOn: 'either',
    field: 'experience.company',
  },
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /^currentlyWorkHere$/i,
    matchOn: 'either',
    field: 'experience.isCurrent',
  },
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /^roleDescription$/i,
    matchOn: 'either',
    field: 'experience.description',
  },
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /^school$/i,
    matchOn: 'either',
    field: 'education.institution',
  },
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /^degree$/i,
    matchOn: 'either',
    field: 'education.degree',
  },
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /^fieldOfStudy$/i,
    matchOn: 'either',
    field: 'education.fieldOfStudy',
  },
  {
    hostPattern: /(?:^|\.)myworkday(?:jobs|site)\.com$/i,
    attrPattern: /^gpa$/i,
    matchOn: 'either',
    field: 'education.gpa',
  },
  // SmartRecruiters
  {
    hostPattern: /(?:^|\.)smartrecruiters\.com$/i,
    attrPattern: /^firstName$|^first-name$/i,
    matchOn: 'either',
    field: 'identity.firstName',
  },
  {
    hostPattern: /(?:^|\.)smartrecruiters\.com$/i,
    attrPattern: /^lastName$|^last-name$/i,
    matchOn: 'either',
    field: 'identity.lastName',
  },
  {
    hostPattern: /(?:^|\.)smartrecruiters\.com$/i,
    attrPattern: /^email$/i,
    matchOn: 'either',
    field: 'contact.email',
  },
  {
    hostPattern: /(?:^|\.)smartrecruiters\.com$/i,
    attrPattern: /^phoneNumber$|^phone$/i,
    matchOn: 'either',
    field: 'contact.phone',
  },
  {
    hostPattern: /(?:^|\.)smartrecruiters\.com$/i,
    attrPattern: /^location$/i,
    matchOn: 'either',
    field: 'contact.locationFull',
  },
  {
    hostPattern: /(?:^|\.)smartrecruiters\.com$/i,
    attrPattern: /^linkedin$/i,
    matchOn: 'either',
    field: 'links.linkedin',
  },
  {
    hostPattern: /(?:^|\.)smartrecruiters\.com$/i,
    attrPattern: /^website$/i,
    matchOn: 'either',
    field: 'links.portfolio',
  },
  // Workable
  {
    hostPattern: /(?:^|\.)workable\.com$/i,
    attrPattern: /^firstname$/i,
    matchOn: 'either',
    field: 'identity.firstName',
  },
  {
    hostPattern: /(?:^|\.)workable\.com$/i,
    attrPattern: /^lastname$/i,
    matchOn: 'either',
    field: 'identity.lastName',
  },
  {
    hostPattern: /(?:^|\.)workable\.com$/i,
    attrPattern: /^email$/i,
    matchOn: 'either',
    field: 'contact.email',
  },
  {
    hostPattern: /(?:^|\.)workable\.com$/i,
    attrPattern: /^phone$/i,
    matchOn: 'either',
    field: 'contact.phone',
  },
  {
    hostPattern: /(?:^|\.)workable\.com$/i,
    attrPattern: /^address$/i,
    matchOn: 'either',
    field: 'contact.locationFull',
  },
  // Rippling ATS
  {
    hostPattern: /(?:^|\.)rippling\.com$/i,
    attrPattern: /^first_?name$/i,
    matchOn: 'either',
    field: 'identity.firstName',
  },
  {
    hostPattern: /(?:^|\.)rippling\.com$/i,
    attrPattern: /^last_?name$/i,
    matchOn: 'either',
    field: 'identity.lastName',
  },
  {
    hostPattern: /(?:^|\.)rippling\.com$/i,
    attrPattern: /^email$/i,
    matchOn: 'either',
    field: 'contact.email',
  },
  {
    hostPattern: /(?:^|\.)rippling\.com$/i,
    attrPattern: /^phone$/i,
    matchOn: 'either',
    field: 'contact.phone',
  },
  {
    hostPattern: /(?:^|\.)rippling\.com$/i,
    attrPattern: /^linkedin_?url$/i,
    matchOn: 'either',
    field: 'links.linkedin',
  },
  // BambooHR
  {
    hostPattern: /(?:^|\.)bamboohr\.com$/i,
    attrPattern: /^firstName$/i,
    matchOn: 'either',
    field: 'identity.firstName',
  },
  {
    hostPattern: /(?:^|\.)bamboohr\.com$/i,
    attrPattern: /^lastName$/i,
    matchOn: 'either',
    field: 'identity.lastName',
  },
  {
    hostPattern: /(?:^|\.)bamboohr\.com$/i,
    attrPattern: /^email$/i,
    matchOn: 'either',
    field: 'contact.email',
  },
  {
    hostPattern: /(?:^|\.)bamboohr\.com$/i,
    attrPattern: /^phone$/i,
    matchOn: 'either',
    field: 'contact.phone',
  },
  {
    hostPattern: /(?:^|\.)bamboohr\.com$/i,
    attrPattern: /^address$/i,
    matchOn: 'either',
    field: 'contact.addressLine1',
  },
  {
    hostPattern: /(?:^|\.)bamboohr\.com$/i,
    attrPattern: /^city$/i,
    matchOn: 'either',
    field: 'contact.city',
  },
  {
    hostPattern: /(?:^|\.)bamboohr\.com$/i,
    attrPattern: /^state$/i,
    matchOn: 'either',
    field: 'contact.stateOrProvince',
  },
  {
    hostPattern: /(?:^|\.)bamboohr\.com$/i,
    attrPattern: /^zip$/i,
    matchOn: 'either',
    field: 'contact.postalCode',
  },
  // iCIMS
  {
    hostPattern: /(?:^|\.)icims\.com$/i,
    attrPattern: /PersonProfileFields\.FirstName/i,
    matchOn: 'either',
    field: 'identity.firstName',
  },
  {
    hostPattern: /(?:^|\.)icims\.com$/i,
    attrPattern: /PersonProfileFields\.LastName/i,
    matchOn: 'either',
    field: 'identity.lastName',
  },
  {
    hostPattern: /(?:^|\.)icims\.com$/i,
    attrPattern: /PersonProfileFields\.Email/i,
    matchOn: 'either',
    field: 'contact.email',
  },
  {
    hostPattern: /(?:^|\.)icims\.com$/i,
    attrPattern: /PersonProfileFields\.Phone/i,
    matchOn: 'either',
    field: 'contact.phone',
  },
  // Jobvite
  {
    hostPattern: /(?:^|\.)jobvite\.com$/i,
    attrPattern: /^jv-field-first-name$/i,
    matchOn: 'either',
    field: 'identity.firstName',
  },
  {
    hostPattern: /(?:^|\.)jobvite\.com$/i,
    attrPattern: /^jv-field-last-name$/i,
    matchOn: 'either',
    field: 'identity.lastName',
  },
  {
    hostPattern: /(?:^|\.)jobvite\.com$/i,
    attrPattern: /^jv-field-email$/i,
    matchOn: 'either',
    field: 'contact.email',
  },
  {
    hostPattern: /(?:^|\.)jobvite\.com$/i,
    attrPattern: /^jv-field-phone$/i,
    matchOn: 'either',
    field: 'contact.phone',
  },
  // Indeed Apply
  {
    hostPattern: /(?:^|\.)indeed\.com$/i,
    attrPattern: /^applicant\.name$/i,
    matchOn: 'either',
    field: 'identity.fullName',
  },
  {
    hostPattern: /(?:^|\.)indeed\.com$/i,
    attrPattern: /^applicant\.email$/i,
    matchOn: 'either',
    field: 'contact.email',
  },
  {
    hostPattern: /(?:^|\.)indeed\.com$/i,
    attrPattern: /^applicant\.phoneNumber$/i,
    matchOn: 'either',
    field: 'contact.phone',
  },
  {
    hostPattern: /(?:^|\.)indeed\.com$/i,
    attrPattern: /^applicant\.location\.city$/i,
    matchOn: 'either',
    field: 'contact.city',
  },
];

// Tier 2: Standard HTML autocomplete attribute tokens
const AUTOCOMPLETE_MAP: Record<string, CanonicalProfileField> = {
  'given-name': 'identity.firstName',
  'additional-name': 'identity.middleName',
  'family-name': 'identity.lastName',
  nickname: 'identity.preferredName',
  name: 'identity.fullName',
  email: 'contact.email',
  tel: 'contact.phone',
  'tel-national': 'contact.phone',
  'street-address': 'contact.addressLine1',
  'address-line1': 'contact.addressLine1',
  'address-line2': 'contact.addressLine2',
  'address-level2': 'contact.city',
  'address-level1': 'contact.stateOrProvince',
  'postal-code': 'contact.postalCode',
  country: 'contact.country',
  'country-name': 'contact.country',
  url: 'links.portfolio',
};

// Section-scoped repeatable rules (Work Experience / Education)
const EXPERIENCE_SECTION_RULES: Array<{
  field: CanonicalProfileField;
  pattern: RegExp;
  labelOnly?: boolean;
  controlKinds?: readonly ScannedFieldMetadata['controlKind'][];
  confidence: 'high' | 'medium';
}> = [
  {
    field: 'experience.title',
    pattern: /\b(job title|role title|position title)\b|^title$|^role$/i,
    confidence: 'high',
  },
  {
    field: 'experience.company',
    pattern: /\b(company|employer|organization|firm)\b/i,
    confidence: 'high',
  },
  {
    field: 'experience.location',
    pattern: /\b(location|city|work location)\b/i,
    labelOnly: true,
    confidence: 'medium',
  },
  {
    field: 'experience.isCurrent',
    pattern: /\b(currently work here|current role|present role|i currently work)\b/i,
    controlKinds: ['checkbox'],
    confidence: 'high',
  },
  {
    field: 'experience.description',
    pattern:
      /\b(role description|job description|responsibilities|summary of duties|description)\b/i,
    controlKinds: ['textarea'],
    confidence: 'medium',
  },
  {
    field: 'experience.startMonth',
    pattern: /\b(start month|from month)\b/i,
    labelOnly: true,
    confidence: 'medium',
  },
  {
    field: 'experience.startYear',
    pattern: /\b(start year|from year)\b/i,
    labelOnly: true,
    confidence: 'medium',
  },
  {
    field: 'experience.endMonth',
    pattern: /\b(end month|to month)\b/i,
    labelOnly: true,
    confidence: 'medium',
  },
  {
    field: 'experience.endYear',
    pattern: /\b(end year|to year)\b/i,
    labelOnly: true,
    confidence: 'medium',
  },
  {
    field: 'experience.startDate',
    pattern: /\b(start date|from date|date from|began)\b|^from(?:\s*\(.*\))?$/i,
    labelOnly: true,
    confidence: 'medium',
  },
  {
    field: 'experience.endDate',
    pattern: /\b(end date|to date|date to|until)\b|^to(?:\s*\(.*\))?$/i,
    labelOnly: true,
    confidence: 'medium',
  },
];

const EDUCATION_SECTION_RULES: Array<{
  field: CanonicalProfileField;
  pattern: RegExp;
  labelOnly?: boolean;
  confidence: 'high' | 'medium';
}> = [
  {
    field: 'education.institution',
    pattern: /\b(school|university|college|institution)\b/i,
    confidence: 'high',
  },
  {
    field: 'education.degree',
    pattern: /\b(degree|diploma|qualification)\b/i,
    confidence: 'high',
  },
  {
    field: 'education.fieldOfStudy',
    pattern: /\b(field of study|major|discipline|concentration|area of study)\b/i,
    confidence: 'high',
  },
  {
    field: 'education.gpa',
    pattern: /\b(gpa|grade point average)\b/i,
    confidence: 'medium',
  },
  {
    field: 'education.startMonth',
    pattern: /\b(start month|from month)\b/i,
    labelOnly: true,
    confidence: 'medium',
  },
  {
    field: 'education.startYear',
    pattern: /\b(start year|from year)\b/i,
    labelOnly: true,
    confidence: 'medium',
  },
  {
    field: 'education.endMonth',
    pattern: /\b(end month|graduation month|to month)\b/i,
    labelOnly: true,
    confidence: 'medium',
  },
  {
    field: 'education.endYear',
    pattern: /\b(end year|graduation year|expected graduation year|to year)\b/i,
    labelOnly: true,
    confidence: 'medium',
  },
  {
    field: 'education.startDate',
    pattern: /\b(start date|from date|date from)\b|^from(?:\s*\(.*\))?$/i,
    labelOnly: true,
    confidence: 'medium',
  },
  {
    field: 'education.endDate',
    pattern:
      /\b(end date|graduation date|expected graduation|to date|date to)\b|^to(?:\s*\(.*\))?$/i,
    labelOnly: true,
    confidence: 'medium',
  },
];

// Tier 4: Global alias dictionary (normalized labels/placeholders/names)
// Order invariant (Review H3): specific question/preference rules MUST run BEFORE
// generic `identity.*`, `contact.stateOrProvince`, and `contact.country` rules so
// labels like "Referrer's Full Name", "State your salary expectations", or
// "Are you authorized to work in this country?" never auto-approve wrong identity/address fills.
const ALIAS_RULES: Array<{
  field: CanonicalProfileField;
  pattern: RegExp;
  labelOnly?: boolean;
  confidence: 'high' | 'medium';
}> = [
  {
    field: 'preferences.salaryExpectation',
    pattern:
      /\b(salary expectations?|desired salary|expected compensation|desired pay|compensation expectations?|target salary)\b/i,
    confidence: 'medium',
  },
  {
    field: 'preferences.requiresSponsorship',
    pattern: /\b(require.*sponsorship|visa sponsorship|need.*sponsorship|sponsorship.*future)\b/i,
    confidence: 'medium',
  },
  {
    field: 'preferences.workAuthStatus',
    pattern:
      /\b(visa status|visa type|immigration status|work authorization status|citizenship status)\b/i,
    confidence: 'medium',
  },
  {
    field: 'preferences.workAuthorized',
    pattern: /\b(authorized to work|legally authorized|work authorization|eligible to work)\b/i,
    confidence: 'medium',
  },
  {
    field: 'preferences.exportControlEligible',
    pattern: /\b(itar|export control|u\.?s\.?\s*person\s+(?:status|as\s+defined|under))\b/i,
    confidence: 'medium',
  },
  {
    field: 'preferences.securityClearance',
    pattern: /\b(security clearance|clearance level|active clearance|clearance status)\b/i,
    confidence: 'medium',
  },
  {
    field: 'preferences.willingToRelocate',
    pattern: /\b(willing to relocate|open to relocation|relocation)\b/i,
    confidence: 'medium',
  },
  {
    field: 'preferences.noticePeriod',
    pattern: /\b(notice period|required notice|current notice)\b/i,
    confidence: 'medium',
  },
  {
    field: 'preferences.availabilityDate',
    pattern: /\b(available start date|earliest start date|when can you start|availability date)\b/i,
    confidence: 'medium',
  },
  {
    field: 'preferences.referrerName',
    pattern:
      /\b(referrer'?s?\s*(?:full\s+)?name|referred by|employee who referred|referral name)\b/i,
    confidence: 'medium',
  },
  {
    field: 'preferences.referralSource',
    pattern:
      /\b(how did you hear about|where did you hear about|application source|referral source|how you heard)\b/i,
    confidence: 'medium',
  },
  {
    field: 'preferences.previouslyEmployed',
    pattern:
      /\b(previously worked|previously employed|former employee|worked for .* before|ever been employed by)\b/i,
    confidence: 'medium',
  },
  {
    field: 'preferences.meetsMinimumAge',
    pattern: /\b(at least 18|18 years of age|18 years or older|minimum legal age|legally 18)\b/i,
    confidence: 'medium',
  },
  {
    field: 'experience.yearsTotal',
    pattern:
      /\b(years of (?:total |professional |relevant |work )?experience|how many years.*experience|total years.*experience)\b/i,
    confidence: 'medium',
  },
  {
    field: 'identity.firstName',
    pattern: /\b(first name|given name|fname)\b/i,
    confidence: 'high',
  },
  {
    field: 'identity.lastName',
    pattern: /\b(last name|family name|surname|lname)\b/i,
    confidence: 'high',
  },
  {
    field: 'identity.middleName',
    pattern: /\b(middle name|middle initial)\b/i,
    confidence: 'high',
  },
  {
    field: 'identity.preferredName',
    pattern: /\b(preferred name|nickname|preferred first name)\b/i,
    confidence: 'high',
  },
  {
    field: 'identity.fullName',
    pattern: /\b(full name|your name|applicant name|candidate name)\b/i,
    confidence: 'high',
  },
  {
    field: 'identity.pronouns',
    pattern: /\b(pronouns?|preferred pronouns?)\b/i,
    labelOnly: true,
    confidence: 'medium',
  },
  { field: 'contact.email', pattern: /\b(e-?mail|email address)\b/i, confidence: 'high' },
  {
    field: 'contact.phoneCountryCode',
    pattern: /\b(country phone code|phone country code|country code|dialing code|calling code)\b/i,
    confidence: 'high',
  },
  {
    field: 'contact.phoneDeviceType',
    pattern: /\b(phone device type|phone type|device type)\b/i,
    confidence: 'high',
  },
  {
    field: 'contact.phone',
    pattern: /\b(phone|mobile|telephone|cell number)\b/i,
    confidence: 'high',
  },
  { field: 'links.linkedin', pattern: /\blinkedin\b/i, confidence: 'high' },
  { field: 'links.github', pattern: /\bgithub\b/i, confidence: 'high' },
  {
    field: 'links.portfolio',
    pattern: /\b(portfolio|personal website|website url|homepage|personal site)\b/i,
    confidence: 'medium',
  },
  {
    field: 'links.other',
    pattern: /\b(other website|other url|additional link|other link)\b/i,
    confidence: 'medium',
  },
  {
    field: 'contact.addressLine1',
    pattern: /\b(street address|address line 1|mailing address)\b/i,
    confidence: 'high',
  },
  {
    field: 'contact.addressLine2',
    pattern: /\b(address line 2|apt|apartment|suite)\b/i,
    confidence: 'high',
  },
  {
    field: 'contact.locationFull',
    pattern: /\b(current location|your location|location city|city,?\s*state)\b|^location$/i,
    labelOnly: true,
    confidence: 'medium',
  },
  { field: 'contact.city', pattern: /\b(city|town)\b/i, confidence: 'medium' },
  {
    field: 'contact.stateOrProvince',
    pattern:
      /^(?!.*\bstate\s+(?:your|the|any|whether|if)\b).*\b(state|province|state \/ province)\b/i,
    labelOnly: true,
    confidence: 'medium',
  },
  {
    field: 'contact.postalCode',
    pattern: /\b(zip|zip code|postal code|postcode)\b/i,
    confidence: 'high',
  },
  {
    field: 'contact.country',
    pattern:
      /^(?!.*\b(?:authorized|eligible|citizen|visa|sponsor)\b).*\b(country|country of residence)\b/i,
    labelOnly: true,
    confidence: 'medium',
  },
  {
    field: 'experience.company',
    pattern: /\b(current company|current employer|company name|employer name)\b/i,
    confidence: 'medium',
  },
  {
    field: 'experience.title',
    pattern: /\b(current job title|current title|job title|position title)\b/i,
    confidence: 'medium',
  },
  {
    field: 'education.institution',
    pattern: /\b(school name|university|college name|alma mater)\b/i,
    confidence: 'medium',
  },
  {
    field: 'education.degree',
    pattern: /\b(highest degree|degree earned|degree)\b/i,
    confidence: 'medium',
  },
  {
    field: 'education.fieldOfStudy',
    pattern: /\b(field of study|major|area of study)\b/i,
    confidence: 'medium',
  },
  {
    field: 'education.gpa',
    pattern: /\b(gpa|grade point average)\b/i,
    confidence: 'medium',
  },
  {
    field: 'education.endYear',
    pattern: /\b(graduation year|expected graduation year|year of graduation)\b/i,
    confidence: 'medium',
  },
];

function matchesLearnedMapping(
  field: ScannedFieldMetadata,
  mapping: LearnedFieldMapping,
  isMultiTenantHost: boolean,
): boolean {
  const sig = mapping.fieldSignature;
  const normLabel = normalizeFieldLabel(field.labelText || field.ariaLabel || field.placeholder);
  const normName = normalizeFieldNameAttr(field.nameAttr);
  const sigLabel = normalizeFieldLabel(sig.normalizedLabel ?? '');

  // Security invariant (H4): Global mappings and multi-tenant ATS hosts MUST
  // require a specific normalizedLabel match — never matching solely on generic
  // nameAttr (like "question") or non-identifying autocomplete="off".
  if (mapping.scope === 'global' || isMultiTenantHost) {
    if (!sigLabel || sigLabel.length < 3 || GENERIC_UNSAFE_GLOBAL_LABELS.has(sigLabel)) {
      return false;
    }
    if (normLabel !== sigLabel) {
      return false;
    }
  }

  let matchedSignal = false;
  if (sigLabel && normLabel === sigLabel) matchedSignal = true;
  if (
    mapping.scope === 'site' &&
    !isMultiTenantHost &&
    sig.nameAttr &&
    normName &&
    normName === normalizeFieldNameAttr(sig.nameAttr)
  ) {
    matchedSignal = true;
  }
  // Only match semantic autocomplete tokens (NEVER "off", "on", "nope", etc.)
  const sigAuto = (sig.autocompleteAttr ?? '').toLowerCase().trim();
  const fieldAuto = field.autocompleteAttr.toLowerCase().trim();
  if (sigAuto && sigAuto in AUTOCOMPLETE_MAP && fieldAuto === sigAuto) {
    matchedSignal = true;
  }

  if (!matchedSignal) return false;
  if (
    sig.sectionHeading &&
    normalizeFieldLabel(field.sectionHeading) !== normalizeFieldLabel(sig.sectionHeading)
  ) {
    return false;
  }
  return true;
}

const QUESTION_STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'is',
  'are',
  'to',
  'of',
  'in',
  'for',
  'on',
  'at',
  'you',
  'your',
  'do',
  'does',
  'did',
  'will',
  'would',
  'can',
  'could',
  'please',
  'tell',
  'us',
  'about',
  'what',
  'how',
  'this',
  'that',
  'with',
  'and',
  'or',
  'be',
  'have',
  // Generic application nouns that cause false positives across distinct questions (Review M5)
  'role',
  'company',
  'position',
  'job',
  'current',
  'previous',
  'last',
  'describe',
  'explain',
  'share',
  'want',
  'work',
  'working',
  'experience',
]);

function extractContentTokens(text: string): string[] {
  return tokenizeForIR(text).filter((t) => t.length >= 3 && !QUESTION_STOP_WORDS.has(t));
}

function matchCustomAnswer(
  field: ScannedFieldMetadata,
  customAnswers: readonly CustomAnswer[],
): { answer: CustomAnswer; method: 'exact' | 'semantic' } | null {
  if (customAnswers.length === 0) return null;
  const fieldQuestion = normalizeFieldLabel(
    field.labelText || field.surroundingText || field.ariaLabel || field.placeholder,
  );
  if (fieldQuestion.length < 6) return null;

  // 1. Exact or strong substring match (require >= 8 chars on BOTH sides for reverse inclusion — Review M5)
  for (const answer of customAnswers) {
    const candidates = [answer.canonicalQuestion, ...answer.questionAliases].map(
      normalizeFieldLabel,
    );
    for (const q of candidates) {
      if (!q) continue;
      if (
        fieldQuestion === q ||
        (q.length >= 8 && fieldQuestion.includes(q)) ||
        (fieldQuestion.length >= 8 && q.includes(fieldQuestion))
      ) {
        return { answer, method: 'exact' };
      }
    }
  }

  // 2. Offline BM25 + Jaccard content-token overlap match (Q2) for differently phrased questions.
  const queryTokens = Array.from(new Set(extractContentTokens(fieldQuestion)));
  if (queryTokens.length < 2) return null;

  const index = createBM25Index(
    customAnswers.map((a) => ({
      id: a.id,
      text: [a.canonicalQuestion, ...a.questionAliases].join(' '),
    })),
  );
  const hits = index.scoreQuery(fieldQuestion, 3);
  const topHit = hits[0];
  if (!topHit || topHit.normalizedScore < 0.35) return null;

  const matched = customAnswers.find((a) => a.id === topHit.id);
  if (!matched) return null;

  // Guard against false positives: require >= 2 shared content tokens AND Jaccard >= 0.35 (Review M5).
  const answerTokens = new Set(
    extractContentTokens([matched.canonicalQuestion, ...matched.questionAliases].join(' ')),
  );
  let shared = 0;
  for (const qt of queryTokens) {
    if (answerTokens.has(qt)) shared += 1;
  }
  const unionSize = Math.max(1, queryTokens.length + answerTokens.size - shared);
  if (shared >= 2 && shared / unionSize >= 0.35) {
    return { answer: matched, method: 'semantic' };
  }

  return null;
}

/**
 * 5-tier deterministic field classifier (AI classification runs as Tier 7 on
 * unmatched fields in `src/application/ai-service.ts`).
 * Caller MUST run checkAutofillFieldSafety() before invoking this classifier.
 */
export function classifyFormField(
  field: ScannedFieldMetadata,
  learnedMappings: readonly LearnedFieldMapping[],
  customAnswers: readonly CustomAnswer[],
): FieldClassification {
  // Resume file upload (only reaches here after safety.ts confirmed it is an explicit Resume/CV upload)
  if (field.controlKind === 'file_upload' || field.inputType.toLowerCase() === 'file') {
    return {
      targetKind: 'resume_attachment',
      targetKey: 'resume.attachment',
      confidence: 'high',
      tier: 'alias_dictionary',
      reason: 'Detected explicit Resume / CV file attachment input.',
    };
  }

  let hostname = '';
  try {
    hostname = new URL(field.frameOrigin).hostname.toLowerCase();
  } catch {
    hostname = '';
  }
  const isMultiTenantHost = MULTI_TENANT_ATS_HOSTS.has(hostname);

  // Tier 1: Platform-specific rules
  for (const rule of PLATFORM_FIELD_RULES) {
    if (!rule.hostPattern.test(hostname)) continue;
    const mode = rule.matchOn ?? 'name';
    const nameMatch = mode !== 'automationId' && rule.attrPattern.test(field.nameAttr);
    const autoIdMatch =
      mode !== 'name' && Boolean(field.automationId) && rule.attrPattern.test(field.automationId);
    if (nameMatch || autoIdMatch) {
      return {
        targetKind: 'profile_field',
        targetKey: rule.field,
        confidence: 'high',
        tier: 'platform_rule',
        reason: `Matched ${hostname} platform rule for "${field.automationId || field.nameAttr}".`,
      };
    }
  }

  // Tier 2: Standard HTML autocomplete attribute
  const autoTokens = field.autocompleteAttr.toLowerCase().split(/\s+/).filter(Boolean);
  for (const token of autoTokens) {
    const mapped = AUTOCOMPLETE_MAP[token];
    if (mapped) {
      return {
        targetKind: 'profile_field',
        targetKey: mapped,
        confidence: 'high',
        tier: 'autocomplete',
        reason: `Matched standard HTML autocomplete="${token}".`,
      };
    }
  }

  // Tier 3: Site-specific user-confirmed learned mappings
  const siteMatch = learnedMappings.find(
    (m) =>
      m.scope === 'site' &&
      m.origin === field.frameOrigin &&
      matchesLearnedMapping(field, m, isMultiTenantHost),
  );
  if (siteMatch) {
    return {
      targetKind: siteMatch.targetKind,
      targetKey: siteMatch.targetKey,
      confidence: 'high',
      tier: 'site_learned',
      reason: `Matched your saved site mapping for ${field.frameOrigin}.`,
    };
  }

  // Tier 4a: Global learned mappings
  const globalMatch = learnedMappings.find(
    (m) => m.scope === 'global' && matchesLearnedMapping(field, m, false),
  );
  if (globalMatch) {
    return {
      targetKind: globalMatch.targetKind,
      targetKey: globalMatch.targetKey,
      confidence: 'medium',
      tier: 'global_learned',
      reason: 'Matched your saved global field mapping.',
    };
  }

  // Tier 4b: Section-scoped Experience / Education rules (distinguishes identical
  // labels like "Start Date" / "End Date" in Experience vs. Education sections).
  // For <textarea>, ONLY allow rules explicitly scoped to textarea (e.g. experience.description)
  // so open-ended prompts ("Why did you leave this company?") never match short fields (Review M5).
  const labelSurface = [field.labelText, field.ariaLabel, field.placeholder, field.nameAttr]
    .filter(Boolean)
    .join(' ');
  const primaryLabel = normalizeFieldLabel(field.labelText || field.ariaLabel || field.placeholder);
  const isTextarea = field.controlKind === 'textarea';

  if (field.sectionKind === 'experience') {
    for (const rule of EXPERIENCE_SECTION_RULES) {
      if (isTextarea && (!rule.controlKinds || !rule.controlKinds.includes('textarea'))) continue;
      if (rule.controlKinds && !rule.controlKinds.includes(field.controlKind)) continue;
      const targetText = rule.labelOnly ? primaryLabel : labelSurface;
      if (targetText && rule.pattern.test(targetText)) {
        return {
          targetKind: 'profile_field',
          targetKey: rule.field,
          confidence: rule.confidence,
          tier: 'alias_dictionary',
          reason: `Matched Experience #${(field.sectionIndex ?? 0) + 1} field (${rule.field}).`,
        };
      }
    }
  } else if (field.sectionKind === 'education' && !isTextarea) {
    for (const rule of EDUCATION_SECTION_RULES) {
      const targetText = rule.labelOnly ? primaryLabel : labelSurface;
      if (targetText && rule.pattern.test(targetText)) {
        return {
          targetKind: 'profile_field',
          targetKey: rule.field,
          confidence: rule.confidence,
          tier: 'alias_dictionary',
          reason: `Matched Education #${(field.sectionIndex ?? 0) + 1} field (${rule.field}).`,
        };
      }
    }
  }

  // Tier 4c: Global alias dictionary on label / aria / placeholder / name.
  // Skip short-field profile aliases on <textarea> controls (open-ended questions) and
  // guard long question-sentence labels (> 50 chars) to preference/experience-years rules only (Review M5).
  if (!isTextarea) {
    const isLongQuestionLabel = primaryLabel.length > 50;
    const exactCustomAnswer =
      primaryLabel.length >= 6
        ? customAnswers.find((a) =>
            [a.canonicalQuestion, ...a.questionAliases]
              .map(normalizeFieldLabel)
              .includes(primaryLabel),
          )
        : undefined;
    for (const rule of ALIAS_RULES) {
      const isQuestionStyleRule =
        rule.field.startsWith('preferences.') || rule.field === 'experience.yearsTotal';
      if (isLongQuestionLabel && !isQuestionStyleRule) continue;
      const targetText = rule.labelOnly ? primaryLabel : labelSurface;
      if (targetText && rule.pattern.test(targetText)) {
        // Explicit user-saved exact Custom Answer takes precedence over generic preference aliases.
        if (exactCustomAnswer && rule.field.startsWith('preferences.')) {
          return {
            targetKind: 'custom_answer',
            targetKey: exactCustomAnswer.id,
            confidence: 'medium',
            tier: 'custom_answer',
            reason: `Matched saved custom answer "${exactCustomAnswer.canonicalQuestion}".`,
          };
        }
        return {
          targetKind: 'profile_field',
          targetKey: rule.field,
          confidence: rule.confidence,
          tier: 'alias_dictionary',
          reason: `Matched field label/metadata pattern for ${rule.field}.`,
        };
      }
    }
  }

  // Also check inputType === 'email' or 'tel' when no other label matched
  if (field.inputType.toLowerCase() === 'email') {
    return {
      targetKind: 'profile_field',
      targetKey: 'contact.email',
      confidence: 'high',
      tier: 'alias_dictionary',
      reason: 'Matched HTML input type="email".',
    };
  }
  if (field.inputType.toLowerCase() === 'tel') {
    return {
      targetKind: 'profile_field',
      targetKey: 'contact.phone',
      confidence: 'medium',
      tier: 'alias_dictionary',
      reason: 'Matched HTML input type="tel".',
    };
  }

  // Tier 5: Saved reusable Custom Answers (exact/substring + offline BM25 similarity)
  const matchedAnswer = matchCustomAnswer(field, customAnswers);
  if (matchedAnswer) {
    return {
      targetKind: 'custom_answer',
      targetKey: matchedAnswer.answer.id,
      confidence: 'medium',
      tier: matchedAnswer.method === 'semantic' ? 'semantic_custom_answer' : 'custom_answer',
      reason:
        matchedAnswer.method === 'semantic'
          ? `Matched saved custom answer "${matchedAnswer.answer.canonicalQuestion}" via local similarity (review recommended).`
          : `Matched saved custom answer "${matchedAnswer.answer.canonicalQuestion}".`,
    };
  }

  return {
    targetKind: 'unknown',
    targetKey: null,
    confidence: 'low',
    tier: 'unclassified',
    reason: 'Field could not be classified with sufficient confidence; left unfilled.',
  };
}
