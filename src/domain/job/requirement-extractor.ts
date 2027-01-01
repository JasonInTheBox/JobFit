import {
  SECURITY_CLEARANCE_LEVEL_LABELS,
  type DegreeLevel,
  type SecurityClearanceLevel,
  type SeniorityLevel,
} from '../profile/schemas';
import { extractKnownSkillKeysFromText, getSkillDisplayName } from '../matching/skill-aliases';
import type {
  AtomicRequirement,
  JobCompensation,
  JobSnapshot,
  RequirementCategory,
  RequirementPriority,
  UnscoredContextKind,
  UnscoredJobContextItem,
} from './schemas';

export interface SeniorityGuideItem {
  value: SeniorityLevel;
  label: string;
  yearsHint: string;
  description: string;
}

/**
 * Shared seniority-to-experience reference used for both job seniority fallback
 * inference and user-facing explanations in Job Preferences & Job Fit results.
 */
export const SENIORITY_EXPERIENCE_GUIDE: readonly SeniorityGuideItem[] = [
  {
    value: 'intern',
    label: 'Intern',
    yearsHint: '0 yrs',
    description: 'Student internship or co-op role',
  },
  {
    value: 'entry',
    label: 'Entry',
    yearsHint: '0–2 yrs',
    description: 'New grad, junior, or 0–2 years of experience',
  },
  {
    value: 'mid',
    label: 'Mid',
    yearsHint: '2–5 yrs',
    description: 'Independent contributor with ~2–5 years of experience',
  },
  {
    value: 'senior',
    label: 'Senior',
    yearsHint: '5–8 yrs',
    description: 'Senior specialist with ~5–8 years of experience',
  },
  {
    value: 'lead',
    label: 'Lead / Staff',
    yearsHint: '8+ yrs',
    description: 'Principal, staff, or technical/functional lead (8+ years)',
  },
  {
    value: 'manager',
    label: 'Manager',
    yearsHint: '5+ yrs',
    description: 'Direct people or team management',
  },
  {
    value: 'director',
    label: 'Director',
    yearsHint: '10+ yrs',
    description: 'Multi-team or department leadership',
  },
  {
    value: 'executive',
    label: 'Executive',
    yearsHint: '12+ yrs',
    description: 'VP, SVP, or C-suite leadership',
  },
];

const IGNORED_SECTION_RE =
  /^(?:about us|about the company|about\s+the\s+team|who we are|our mission|our values|culture|benefits|perks|benefits\s*(?:&|and)\s*perks|perks\s*(?:&|and)\s*benefits|what we offer|why join(?:\s+us)?|equal opportunity|eeo|diversity|inclusion|accommodations?|compensation(?:\s*(?:&|and)\s*benefits)?|hiring process|interview process|application process|recruiting process|how to apply|next steps|(?:\d+[- ]?(?:month|day|year)\s+)?success criteria|(?:30\s*[/-]\s*60\s*[/-]\s*90|first\s+\d+\s+(?:days?|months?))\s*(?:plan|goals|milestones|expectations)?|what you(?:'ll| will) accomplish)$/i;

const METADATA_SECTION_RE =
  /^(?:key details|job details|role details|position details|overview|about the role(?:\s*[-–—:].*)?)$/i;

const REQUIRED_SECTION_RE =
  /^(?:requirements|basic requirements|required qualifications|qualifications|qualifications\s*(?:&|and)\s*experience|experience\s*(?:&|and)\s*qualifications|minimum qualifications|core qualifications|what you bring|what you'll need|must have|skills\s*(?:&|and)\s*qualifications|skills\s*(?:&|and)\s*experience|basic qualifications|technical skills|educational background|education\s*(?:&|and)\s*experience|problem-solving\s*(?:&|and)\s*collaboration|what we(?:'re| are) looking for)$/i;

const COMPENSATION_BOILERPLATE_RE =
  /\b(annual salary range|salary range for|incentive compensation|on target earnings|\(ote\)|benefits programs include|paid vacation|paid holidays|401\(k\)|employee stock purchase|medical,\s*dental,?\s*(?:&|and)\s*vision|in-office lunches|flexible time off|relocation assistance|equal opportunity employer|equal employment opportunity|without regard to protected characteristics|without regard to age,?\s*race|eeo\s+employer|reasonable accommodation|raised a (?:seed|series [a-f]) round)\b|^to apply,\s+please\s+submit\b|\bplease submit your resume\b/i;

const HIRING_PIPELINE_RE = /(?:>|→|->)[^>\n]{2,60}(?:>|→|->)/;

const OPEN_VOCAB_NON_TECHNICAL_RE =
  /\b(ignore previous instructions|fast-paced|self-starter|self-motivated|team player|detail-oriented|passion for|excellent communication|strong communication|exceptional\s+(?:verbal\s+and\s+written\s+)?communication|verbal\s+and\s+written\s+communication|spoken\s+and\s+written\s+communication|strong\s+ability\s+to\s+provide\s+and\s+receive\s+feedback|strong\s+analytical\s+thinking|problem-solving\s+skills|highly\s+curious|rapid\s+learner|learn\s+new\s+(?:skills|technologies)\s+quickly|learning\s+velocity|solution-?oriented(?:\s+mindset)?|comfort\s+with\s+ambiguity|thrive\s+in\s+ambiguity|fuzzy\s+problem|iteration\s+speed|tenacity\s+to\s+(?:develop|iterate|ship)|high\s+speed\s+of\s+execution|bias\s+for\s+action|autonomy\s+over\s+consensus|show\s+initiative|growth\s+mindset|startup\s+mindset|high\s+satisfaction\s+scores|demonstrate\s+autonomy|within\s+the\s+first\s+\d+\s+days|learning\s+curve|meaningful\s+ownership|talent-dense\s+team|pass\s+hard\s+problems\s+to\s+others|admit\s+defeat)\b/i;

const TRAIT_LABEL_PREFIX_RE =
  /^(?:learning\s+velocity|ownership|intensity|solution-?oriented(?:\s+mindset)?|comfort\s+with\s+ambiguity|ambiguity|iteration\s+speed|bias\s+for\s+action|growth\s+mindset|startup\s+mindset|communication|team\s+collaboration|collaboration|curiosity|adaptability|accountability|resilience|humility|empathy|grit|hustle|passion|autonomy|initiative|strong\s+engineering\s+fundamentals)\s*:/i;

const ROUTINE_PRACTICE_RE =
  /\b(perform\s+code\s+(?:and\s+architecture\s+)?reviews|code\s+(?:and\s+architecture\s+)?reviews|architecture\s+reviews\s+for\s+other|pull\s+request\s+reviews|pr\s+reviews|development\s+sprints|git\s+workflows?|agile\s+ceremonies|daily\s+stand-?ups?|establish(?:ing)?\s+(?:engineering\s+)?best\s+practices|provide\s+guidance\s+to\s+others|mentor(?:ing)?\s+(?:junior|other|team)\s+(?:engineers|members)|collaborat(?:e|ing)\s+closely\s+with\s+(?:the\s+|our\s+)?(?:research|product|design|engineering|sales|marketing|operations|cross-functional|internal)\s+teams?|work(?:ing)?\s+closely\s+with\s+(?:the\s+|our\s+)?(?:research|product|design|engineering|cross-functional)\s+teams?|relocation\s+or\s+transportation|we\s+will\s+support\s+your\s+relocation)\b|^location\s*:/i;

const COMPANY_FUTURE_DUTY_RE =
  /\b(we\s+maintain|our\s+public\s+[\w\s-]{0,30}librar(?:y|ies)|our\s+(?:internal|external)\s+(?:tools?|libraries|repos(?:itories)?|systems?)|ensure\s+our\s+[\w\s-]{0,30}meets?\s+(?:their|our|customer|client|business)\s+needs|across\s+the\s+organization|join\s+our\s+team|for\s+other\s+members\s+of\s+the\s+team|for\s+our\s+(?:platform|product|team)\s+to\s+ensure)\b/i;

const PREFERRED_SECTION_RE =
  /^(?:preferred(?:\s+(?:qualifications|skills|experience))?|nice\s+to\s+haves?|good\s+to\s+haves?|bonus(?:es|\s+points)?|plus(?:es)?|desired(?:\s+(?:qualifications|skills))?|what(?:'s|\s+is)\s+a\s+plus|would\s+be\s+great|helpful\s+to\s+have|ideal\s+candidate|certifications\s*\(preferred\))$/i;

const TECHNICAL_SUBHEADING_RE =
  /^(?:technical|technical\s+skills|hard\s+skills|core\s+technical|engineering|technologies|tools|tech\s+stack|stack|languages|infrastructure|frontend|backend)$/i;

const SOFT_SIGNALS_SUBHEADING_RE =
  /^(?:non-?technical(?:\s+(?:skills|qualifications))?|soft\s+skills|interpersonal(?:\s+skills)?|behavioral(?:\s+(?:traits|competencies))?|cultural(?:\s+(?:fit|values))?|traits\s+we\s+value|qualities\s+we\s+value|how\s+we\s+work)$/i;

const RESPONSIBILITIES_SECTION_RE =
  /^(?:responsibilities|what\s+you(?:'ll|\s+will)\s+do|key\s+responsibilities|role\s+overview|duties|in\s+this\s+role)$/i;

const LOCATION_LOGISTICS_RE = /^location\s*:/i;

export type SectionMode =
  | 'neutral'
  | 'metadata'
  | 'ignored'
  | 'required'
  | 'preferred'
  | 'responsibilities'
  | 'soft_signals';

/**
 * Classifies unverifiable soft traits, mindsets, and cultural values across
 * any industry (pure, deterministic, zero AI).
 */
export function isSoftTraitOrValueLine(cleanLine: string): boolean {
  return TRAIT_LABEL_PREFIX_RE.test(cleanLine) || OPEN_VOCAB_NON_TECHNICAL_RE.test(cleanLine);
}

/**
 * Classifies universal implied workplace practices (e.g., code reviews,
 * sprints/Git workflows, establishing best practices, generic team
 * collaboration) that are rarely listed verbatim on resumes.
 */
export function isRoutineWorkplacePracticeLine(cleanLine: string): boolean {
  return ROUTINE_PRACTICE_RE.test(cleanLine);
}

/**
 * Classifies employer-specific future duties inside Responsibilities sections
 * that reference internal teams, repositories, or org-wide initiatives.
 */
export function isCompanySpecificFutureDutyLine(
  cleanLine: string,
  sectionMode: SectionMode,
): boolean {
  return sectionMode === 'responsibilities' && COMPANY_FUTURE_DUTY_RE.test(cleanLine);
}

/**
 * Detects sensitive eligibility lines (work auth, sponsorship, clearance,
 * ITAR/export control, minimum age, driver's license) so AI extraction can
 * never smuggle them into scored categories.
 */
export function isEligibilityLine(cleanLine: string): boolean {
  return (
    NO_SPONSORSHIP_RE.test(cleanLine) ||
    WORK_AUTH_US_RE.test(cleanLine) ||
    (CLEARANCE_RE.test(cleanLine) && !CLEARANCE_NEGATED_RE.test(cleanLine)) ||
    EXPORT_CONTROL_RE.test(cleanLine) ||
    MIN_AGE_RE.test(cleanLine) ||
    (DRIVERS_LICENSE_RE.test(cleanLine) && !DRIVERS_LICENSE_NEGATED_RE.test(cleanLine))
  );
}

/**
 * Detects employer compensation, benefits, EEO, or hiring-pipeline boilerplate.
 */
export function isCompensationOrBoilerplateLine(cleanLine: string): boolean {
  return COMPENSATION_BOILERPLATE_RE.test(cleanLine) || HIRING_PIPELINE_RE.test(cleanLine);
}

/**
 * Extracts the lowest qualifying degree level explicitly stated in text
 * (e.g. "BS/MS/PhD" -> "bachelor").
 */
export function extractDegreeLevelFromText(text: string): DegreeLevel | undefined {
  for (const deg of DEGREE_PATTERNS) {
    if (deg.patterns.some((pat) => pat.test(text))) {
      return deg.level;
    }
  }
  return undefined;
}

function extractShortContextLabel(cleanLine: string): string {
  const colonIdx = cleanLine.indexOf(':');
  if (colonIdx > 1 && colonIdx <= 48) {
    return cleanLine.slice(0, colonIdx).trim();
  }
  const trimmed = cleanLine.trim();
  return trimmed.length > 90 ? `${trimmed.slice(0, 87).trimEnd()}...` : trimmed;
}

export function stableContextId(kind: UnscoredContextKind, normalizedKey: string): string {
  let hash = 2166136261;
  const input = `ctx|${kind}|${normalizedKey}`;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `ctx_${(hash >>> 0).toString(36)}`;
}

/**
 * Detects short standalone heading lines that don't match any known section
 * regex so `sectionMode` resets to `neutral` instead of leaking into unrelated
 * sections (e.g. a custom employer heading like "Our Engineering Culture").
 */
function isLikelyStandaloneHeading(rawLine: string): boolean {
  if (/^[•\-*▪▸●]/.test(rawLine)) return false;
  const trimmed = rawLine.trim();
  if (trimmed.length < 3 || trimmed.length > 56) return false;
  // Sentence-ending punctuation or `Key: Value` detail rows are not headings
  if (/[.?!]$/.test(trimmed)) return false;
  if (/:\s+\S/.test(trimmed)) return false;
  if (HIRING_PIPELINE_RE.test(trimmed)) return false;
  const words = trimmed
    .replace(/[:\-–—_]+$/g, '')
    .trim()
    .split(/\s+/);
  if (words.length === 0 || words.length > 7) return false;
  // Most content words in a heading are capitalized (Title Case or ALL CAPS)
  const minor = new Set([
    'a',
    'an',
    'the',
    'and',
    'or',
    'of',
    'to',
    'in',
    'for',
    'on',
    'with',
    '&',
    '/',
  ]);
  let capitalized = 0;
  let significant = 0;
  for (const w of words) {
    const clean = w.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
    if (!clean || minor.has(clean.toLowerCase())) continue;
    significant += 1;
    if (/^[A-Z0-9]/.test(clean)) capitalized += 1;
  }
  return significant > 0 && capitalized / significant >= 0.75;
}

const YEARS_EXPERIENCE_RE =
  /\b(?:(?:at\s+least|minimum(?:\s+of)?|min\.?)\s+)?(\d{1,2})\+?\s*(?:(?:-|–|—|to)\s*(\d{1,2})\s*)?(?:years?|yrs?)['’]?(?:\s+of)?\s+(?:(?:[\w/&-]+\s+){0,5}experience|(?:working|building|developing|leading|managing|designing|in\s+(?:a\s+)?[\w/&-]+))\b/i;

const YEARS_NON_QUALIFICATION_RE =
  /\b(years?\s+old|years?\s+in\s+business|years?\s+ago|founded\s+\d+\s+years?|over\s+\d+\s+years?\s+of\s+serving)\b/i;

export function extractYearsExperienceConstraint(
  text: string,
): { minYears: number; maxYears?: number } | null {
  if (YEARS_NON_QUALIFICATION_RE.test(text)) return null;
  const match = YEARS_EXPERIENCE_RE.exec(text);
  if (!match) return null;
  const minYears = Number(match[1]);
  const maxYears = match[2] !== undefined ? Number(match[2]) : undefined;
  if (!Number.isFinite(minYears) || minYears < 0 || minYears > 30) return null;
  if (
    maxYears !== undefined &&
    (!Number.isFinite(maxYears) || maxYears < minYears || maxYears > 35)
  ) {
    return { minYears };
  }
  return { minYears, maxYears };
}

export function inferSeniorityFromMinYears(minYears: number): SeniorityLevel {
  if (minYears <= 2) return 'entry';
  if (minYears <= 4) return 'mid';
  if (minYears <= 7) return 'senior';
  return 'lead';
}

// Ordered from LOWEST to HIGHEST acceptable degree level so ranges like
// "BS/MS/PhD in Computer Science" or "Bachelor's or Master's degree" require
// the minimum qualifying tier (bachelor) rather than falsely demanding a PhD.
const DEGREE_PATTERNS: Array<{ level: DegreeLevel; patterns: RegExp[] }> = [
  { level: 'high_school', patterns: [/\b(high school diploma|GED)\b/i] },
  {
    level: 'associate',
    patterns: [/\b(associate['’]?s(?:\s+degree)?|ADN)\b/i, /\b(A\.S\.|A\.A\.)\b/],
  },
  {
    level: 'bachelor',
    patterns: [
      /\b(bachelor['’]?s(?:\s+degree)?|undergraduate degree|4-year degree|BSN)\b/i,
      /\b(B\.S\.|B\.A\.)\b/,
      /\b(?:BS|BA)\b(?=\s*(?:\/|\s+(?:in|degree|or)\b))/,
    ],
  },
  {
    level: 'master',
    patterns: [
      /\b(master['’]?s(?:\s+degree)?|MBA|MSN)\b/i,
      /\b(M\.S\.|M\.A\.)\b/,
      /\b(?:MS|MA)\b(?=\s*(?:\/|\s+(?:in|degree|or)\b))/,
    ],
  },
  {
    level: 'doctorate',
    patterns: [/\b(doctorate|doctoral degree|ph\.?d\.?)\b/i, /\b(M\.D\.|J\.D\.)\b/],
  },
];

const CREDENTIAL_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
  {
    name: 'Registered Nurse (RN)',
    pattern: /\b(registered nurse|active rn license|rn license)\b/i,
  },
  {
    name: 'CPA',
    pattern: /\b(cpa (?:license|certification)|active cpa|certified public accountant)\b/i,
  },
  { name: 'PMP', pattern: /\b(pmp certification|project management professional)\b/i },
  { name: 'ACLS', pattern: /\b(acls certification|active acls)\b/i },
  { name: 'BLS', pattern: /\b(bls certification|active bls)\b/i },
  { name: 'PE License', pattern: /\b(professional engineer|pe license)\b/i },
  { name: 'Series 7', pattern: /\bseries 7\b/i },
];

const NO_SPONSORSHIP_RE =
  /\b(unable to sponsor|cannot sponsor|no visa sponsorship|not offer(?:ing)? (?:visa )?sponsorship|without (?:the need for )?(?:current or future )?(?:visa )?sponsorship)\b/i;

const WORK_AUTH_US_RE =
  /\b(authorized to work in the (?:united states|u\.s\.|us)|us work authorization)\b/i;
const CLEARANCE_RE =
  /\b(security clearance|secret clearance|top secret|ts\/sci|public trust(?:\s+clearance)?|doe\s+[lq]\s+clearance|polygraph clearance)\b/i;
const CLEARANCE_NEGATED_RE =
  /\b(?:(?:no|not|without)\s+(?:active\s+)?(?:security\s+|secret\s+|top\s+secret\s+)?clearance|clearance\s+(?:is\s+)?not\s+required)\b/i;
const CLEARANCE_OBTAINABLE_RE =
  /\b(ability to obtain|able to obtain|eligible to obtain|eligibility to obtain|willing to obtain|obtain and maintain)\b/i;
const CLEARANCE_ACTIVE_RE =
  /\b(active|current|existing|possess(?:es|ing)?|must hold|currently hold)\b/i;
const EXPORT_CONTROL_RE =
  /\b(itar|export control(?:led)?|ear\s+controlled|u\.?s\.?\s+person\s+(?:as defined|under|status|required)|lawful permanent resident\s+or\s+u\.?s\.?\s+citizen)\b/i;
const MIN_AGE_RE =
  /\b(?:at least|minimum(?:\s+age\s+of)?|must be)\s*(18|21)\s*(?:years?(?:\s+of\s+age|\s+old)\b|\+(?!\w))/i;
const DRIVERS_LICENSE_RE =
  /\b(valid\s+(?:state\s+|u\.?s\.?\s+)?driver'?s?\s+license|clean\s+driving\s+record)\b/i;
const DRIVERS_LICENSE_NEGATED_RE =
  /\b(?:no\s+(?:valid\s+)?driver'?s?\s+license|driver'?s?\s+license\s+(?:is\s+)?not\s+required)\b/i;
const TRAVEL_RE = /\b(?:up to\s+)?(\d{1,3})%\s+travel\b/i;
const TRAVEL_AFTER_RE =
  /\btravel(?:\s+requirement|\s+required)?\s*(?::\s*)?(?:of\s+)?(?:up\s+to\s+|approx\.?\s+)?(\d{1,3})%/i;

const MONTH_NAME_TO_NUM: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function toValidIsoDate(year: number, month: number, day: number): string | undefined {
  if (!Number.isInteger(year) || year < 2020 || year > 2100) return undefined;
  if (!Number.isInteger(month) || month < 1 || month > 12) return undefined;
  if (!Number.isInteger(day) || day < 1 || day > 31) return undefined;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return undefined;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const DEADLINE_PREFIX =
  '(?:apply\\s+(?:by|before)|application\\s+deadline|closing\\s+date|applications?\\s+(?:close|due|accepted\\s+(?:until|through))|posted\\s+until|open\\s+until|posting\\s+(?:closes|ends|expires)(?:\\s+on)?|deadline\\s+to\\s+apply)';

const APPLY_BY_ISO_RE = new RegExp(
  `\\b${DEADLINE_PREFIX}[^\\n\\r]{0,28}?\\b(20\\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])\\b`,
  'i',
);
const APPLY_BY_SLASH_RE = new RegExp(
  `\\b${DEADLINE_PREFIX}[^\\n\\r]{0,28}?\\b(0?[1-9]|1[0-2])\\/(0?[1-9]|[12]\\d|3[01])\\/(20\\d{2})\\b`,
  'i',
);
const APPLY_BY_MDY_RE = new RegExp(
  `\\b${DEADLINE_PREFIX}[^\\n\\r]{0,28}?\\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?\\s+(0?[1-9]|[12]\\d|3[01])(?:st|nd|rd|th)?(?:,?\\s+(20\\d{2}))\\b`,
  'i',
);
const APPLY_BY_DMY_RE = new RegExp(
  `\\b${DEADLINE_PREFIX}[^\\n\\r]{0,28}?\\b(0?[1-9]|[12]\\d|3[01])(?:st|nd|rd|th)?\\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?\\s*,?\\s*(20\\d{2})\\b`,
  'i',
);

export function extractApplyByDate(rawText: string): string | undefined {
  const iso = APPLY_BY_ISO_RE.exec(rawText);
  if (iso) {
    return toValidIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  const slash = APPLY_BY_SLASH_RE.exec(rawText);
  if (slash) {
    return toValidIsoDate(Number(slash[3]), Number(slash[1]), Number(slash[2]));
  }
  const mdy = APPLY_BY_MDY_RE.exec(rawText);
  if (mdy) {
    const month = MONTH_NAME_TO_NUM[mdy[1]!.toLowerCase()];
    if (month) return toValidIsoDate(Number(mdy[3]), month, Number(mdy[2]));
  }
  const dmy = APPLY_BY_DMY_RE.exec(rawText);
  if (dmy) {
    const month = MONTH_NAME_TO_NUM[dmy[2]!.toLowerCase()];
    if (month) return toValidIsoDate(Number(dmy[3]), month, Number(dmy[1]));
  }
  return undefined;
}

function detectClearanceLevel(text: string): SecurityClearanceLevel {
  if (/\bts\s*\/\s*sci\b/i.test(text) && /\b(full[- ]?scope|fsp|lifestyle)\s*poly/i.test(text)) {
    return 'ts_sci_full_poly';
  }
  if (/\bts\s*\/\s*sci\b/i.test(text) && /\b(ci|counterintelligence)\s*poly/i.test(text)) {
    return 'ts_sci_ci_poly';
  }
  if (/\bts\s*\/\s*sci\b/i.test(text)) return 'ts_sci';
  if (/\btop\s+secret\b/i.test(text)) return 'top_secret';
  if (/\bdoe\s+q\b/i.test(text)) return 'doe_q';
  if (/\bdoe\s+l\b/i.test(text)) return 'doe_l';
  if (/\bpublic\s+trust\b/i.test(text)) return 'public_trust';
  if (/\bsecret\s+clearance\b|\bsecret\b/i.test(text)) return 'secret';
  return 'other';
}

export function parseClearanceRequirement(line: string): {
  level: SecurityClearanceLevel;
  mustBeActive: boolean;
} {
  const obtainableMatch = CLEARANCE_OBTAINABLE_RE.exec(line);
  const explicitlyActive = CLEARANCE_ACTIVE_RE.test(line);

  // Mixed phrasing like "Must hold an active Secret clearance with ability to obtain TS/SCI":
  // preserve the mandatory active requirement from the clause preceding "ability to obtain" (Review M7).
  if (explicitlyActive && obtainableMatch && obtainableMatch.index > 0) {
    const beforeObtainable = line.slice(0, obtainableMatch.index);
    if (CLEARANCE_ACTIVE_RE.test(beforeObtainable) && CLEARANCE_RE.test(beforeObtainable)) {
      return {
        level: detectClearanceLevel(beforeObtainable),
        mustBeActive: true,
      };
    }
  }

  const level = detectClearanceLevel(line);
  const mustBeActive = explicitlyActive && !obtainableMatch;
  return { level, mustBeActive };
}

const CURRENCY_TOKEN_PATTERN =
  '(?:US\\$|C\\$|CA\\$|A\\$|AU\\$|S\\$|SG\\$|USD|EUR|GBP|CAD|AUD|CHF|SGD|INR|[$€£₹])';

const ANNUAL_COMP_RE = new RegExp(
  `(${CURRENCY_TOKEN_PATTERN})\\s*(\\d{2,3}(?:,\\d{3})+|\\d{2,3}k)\\s*(?:-|–|—|to)\\s*(?:${CURRENCY_TOKEN_PATTERN}\\s*)?(\\d{2,3}(?:,\\d{3})+|\\d{2,3}k)(?:\\s*(?:per year|\\/yr|annually|a year))?`,
  'i',
);
const HOURLY_COMP_RE = new RegExp(
  `(${CURRENCY_TOKEN_PATTERN})\\s*(\\d{2,3}(?:\\.\\d{1,2})?)\\s*(?:-|–|—|to)\\s*(?:${CURRENCY_TOKEN_PATTERN}\\s*)?(\\d{2,3}(?:\\.\\d{1,2})?)\\s*(?:per hour|\\/hr|hourly|an hour)`,
  'i',
);

function mapCurrencyTokenToIso(token: string): string {
  const upper = token.trim().toUpperCase();
  if (upper === '€' || upper === 'EUR') return 'EUR';
  if (upper === '£' || upper === 'GBP') return 'GBP';
  if (upper === 'C$' || upper === 'CA$' || upper === 'CAD') return 'CAD';
  if (upper === 'A$' || upper === 'AU$' || upper === 'AUD') return 'AUD';
  if (upper === 'S$' || upper === 'SG$' || upper === 'SGD') return 'SGD';
  if (upper === '₹' || upper === 'INR') return 'INR';
  if (upper === 'CHF') return 'CHF';
  return 'USD';
}

function parseMoneyToken(token: string): number {
  const lower = token.toLowerCase().replace(/,/g, '');
  if (lower.endsWith('k')) {
    return Number(lower.slice(0, -1)) * 1000;
  }
  return Number(lower);
}

export function extractJobMetadataHints(
  rawText: string,
  title?: string,
): {
  workArrangement: JobSnapshot['workArrangement'];
  employmentType: JobSnapshot['employmentType'];
  seniority?: string;
  travelPercent?: number;
  applyByDate?: string;
  compensation?: JobCompensation;
} {
  const combined = `${title ?? ''}\n${rawText}`;

  let workArrangement: JobSnapshot['workArrangement'] = 'unknown';
  if (/\bhybrid\b/i.test(combined)) workArrangement = 'hybrid';
  else if (/\b(remote|work from home|telecommute|100% remote)\b/i.test(combined)) {
    workArrangement = 'remote';
  } else if (/\b(on-?site|in-?office|in-?person)\b/i.test(combined)) {
    workArrangement = 'onsite';
  }

  let employmentType: JobSnapshot['employmentType'] = 'unknown';
  if (/\b(intern|internship)\b/i.test(title ?? '') || /\binternship\b/i.test(rawText)) {
    employmentType = 'internship';
  } else if (/\b(contract|contractor|temporary|fixed-term)\b/i.test(combined)) {
    employmentType = 'contract';
  } else if (/\bpart-?time\b/i.test(combined)) {
    employmentType = 'part_time';
  } else if (/\bfull-?time\b/i.test(combined)) {
    employmentType = 'full_time';
  }

  let seniority: string | undefined;
  const senioritySource = title ?? rawText.slice(0, 400);
  if (/\b(vp|vice president|chief|cxo|executive)\b/i.test(senioritySource)) seniority = 'executive';
  else if (/\bdirector\b/i.test(senioritySource)) seniority = 'director';
  else if (/\bmanager\b/i.test(senioritySource)) seniority = 'manager';
  else if (/\b(principal|staff|lead)\b/i.test(senioritySource)) seniority = 'lead';
  else if (/\b(senior|sr\.?)\b/i.test(senioritySource)) seniority = 'senior';
  else if (/\b(mid-?level|intermediate)\b/i.test(senioritySource)) seniority = 'mid';
  else if (/\b(junior|jr\.?|entry-?level|associate|new grad)\b/i.test(senioritySource)) {
    seniority = 'entry';
  } else if (/\bintern\b/i.test(senioritySource)) seniority = 'intern';

  // Fallback: if the job title didn't name a seniority tier, infer it from the
  // minimum required years of experience stated in the posting.
  if (!seniority) {
    const yearsHint = extractYearsExperienceConstraint(rawText);
    if (yearsHint) {
      seniority = inferSeniorityFromMinYears(yearsHint.minYears);
    }
  }

  const travelMatch = TRAVEL_RE.exec(rawText) ?? TRAVEL_AFTER_RE.exec(rawText);
  const travelPercent = travelMatch ? Math.min(100, Number(travelMatch[1])) : undefined;

  let compensation: JobCompensation | undefined;
  const hourlyMatch = HOURLY_COMP_RE.exec(rawText);
  if (hourlyMatch) {
    compensation = {
      currency: mapCurrencyTokenToIso(hourlyMatch[1]!),
      period: 'hourly',
      minAmount: Number(hourlyMatch[2]),
      maxAmount: Number(hourlyMatch[3]),
      rawText: hourlyMatch[0],
    };
  } else {
    const annualMatch = ANNUAL_COMP_RE.exec(rawText);
    if (annualMatch) {
      const minVal = parseMoneyToken(annualMatch[2]!);
      const maxVal = parseMoneyToken(annualMatch[3]!);
      if (minVal >= 15_000 && maxVal >= minVal) {
        compensation = {
          currency: mapCurrencyTokenToIso(annualMatch[1]!),
          period: 'annual',
          minAmount: minVal,
          maxAmount: maxVal,
          rawText: annualMatch[0],
        };
      }
    }
  }

  const applyByDate = extractApplyByDate(rawText);

  return { workArrangement, employmentType, seniority, travelPercent, applyByDate, compensation };
}

function stableRequirementId(category: RequirementCategory, normalizedKey: string): string {
  // Deterministic FNV-1a 32-bit hash ensures identical JDs yield identical requirement IDs.
  let hash = 2166136261;
  const input = `${category}|${normalizedKey}`;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `req_${(hash >>> 0).toString(36)}`;
}

/**
 * Extracts deduplicated atomic requirements AND separated unscored context
 * (soft traits, routine workplace practices, and company-specific future
 * duties) from a job description while ignoring marketing blurbs and benefits.
 *
 * Cross-category deduplication precedence: if the same canonical skill appears
 * in both `required_skills` and `preferred_qualifications`, `required_skills`
 * takes precedence and the duplicate is removed from `preferred_qualifications`.
 */
export function extractJobRequirementsWithContext(rawDescription: string): {
  requirements: AtomicRequirement[];
  unscoredContext: UnscoredJobContextItem[];
} {
  let sectionMode: SectionMode = 'neutral';
  let sectionLabel = 'General';

  const candidates: AtomicRequirement[] = [];
  const contextCandidates: UnscoredJobContextItem[] = [];
  const lines = rawDescription.split('\n');

  const pushContext = (kind: UnscoredContextKind, sourceText: string, reason: string): void => {
    const label = extractShortContextLabel(sourceText);
    const id = stableContextId(kind, label.toLowerCase().slice(0, 80));
    contextCandidates.push({ id, kind, label, sourceText, reason });
  };

  // Pre-scan to detect whether the posting contains explicit requirement /
  // qualification / responsibility / soft-signal section headings (Q2). When it
  // does, opening company-intro blurbs and partner-logo lists in `neutral`/
  // `metadata` sections do NOT emit skills, while Eligibility checks still run everywhere.
  const hasStructuredSections = lines.some((raw) => {
    const trimmed = raw.trim();
    if (!trimmed || /^[•\-*▪▸●]/.test(trimmed)) return false;
    const h = trimmed.replace(/[:\-–—_]+$/g, '').trim();
    return (
      h.length <= 64 &&
      (REQUIRED_SECTION_RE.test(h) ||
        PREFERRED_SECTION_RE.test(h) ||
        RESPONSIBILITIES_SECTION_RE.test(h) ||
        SOFT_SIGNALS_SUBHEADING_RE.test(h))
    );
  });

  for (let idx = 0; idx < lines.length; idx++) {
    const rawLine = lines[idx]!.trim();
    if (!rawLine) continue;

    const headingCandidate = rawLine.replace(/[:\-–—_]+$/g, '').trim();
    if (headingCandidate.length <= 80 && !/^[•\-*▪▸●]/.test(rawLine)) {
      if (IGNORED_SECTION_RE.test(headingCandidate)) {
        sectionMode = 'ignored';
        sectionLabel = headingCandidate;
        continue;
      }
      if (METADATA_SECTION_RE.test(headingCandidate)) {
        sectionMode = 'metadata';
        sectionLabel = headingCandidate;
        continue;
      }
      if (REQUIRED_SECTION_RE.test(headingCandidate)) {
        sectionMode = 'required';
        sectionLabel = headingCandidate;
        continue;
      }
      if (PREFERRED_SECTION_RE.test(headingCandidate)) {
        sectionMode = 'preferred';
        sectionLabel = headingCandidate;
        continue;
      }
      if (RESPONSIBILITIES_SECTION_RE.test(headingCandidate)) {
        sectionMode = 'responsibilities';
        sectionLabel = headingCandidate;
        continue;
      }
      if (SOFT_SIGNALS_SUBHEADING_RE.test(headingCandidate)) {
        sectionMode = 'soft_signals';
        sectionLabel = headingCandidate;
        continue;
      }
      if (TECHNICAL_SUBHEADING_RE.test(headingCandidate)) {
        // Sub-heading like "Technical:" under "Preferred Qualifications" preserves
        // the enclosing section mode instead of resetting to neutral and dropping lines.
        if (
          sectionMode === 'neutral' ||
          sectionMode === 'metadata' ||
          sectionMode === 'soft_signals'
        ) {
          sectionMode = 'required';
        }
        sectionLabel = headingCandidate;
        continue;
      }
      if (isLikelyStandaloneHeading(rawLine)) {
        // Unknown short heading resets sectionMode to neutral so prior sections
        // never leak into unrelated employer sections (Q1-A).
        sectionMode = 'neutral';
        sectionLabel = headingCandidate;
        continue;
      }
    }

    if (sectionMode === 'ignored') continue;

    const cleanLine = rawLine.replace(/^[•\-*▪▸●]\s*/, '').trim();
    if (cleanLine.length < 8) continue;
    if (COMPENSATION_BOILERPLATE_RE.test(cleanLine)) continue;
    if (HIRING_PIPELINE_RE.test(cleanLine)) continue;

    const location = `${sectionLabel} (line ${idx + 1})`;
    const isExplicitPreferred =
      sectionMode === 'preferred' || /\b(preferred|nice to have|bonus|plus)\b/i.test(cleanLine);
    const priority: RequirementPriority = isExplicitPreferred
      ? 'preferred'
      : sectionMode === 'required' || /\b(required|must have|minimum)\b/i.test(cleanLine)
        ? 'required'
        : 'unspecified';

    // 1. Eligibility checks (evaluated separately from numerical qualification score)
    if (NO_SPONSORSHIP_RE.test(cleanLine)) {
      candidates.push({
        id: stableRequirementId('eligibility', 'no_visa_sponsorship'),
        sourceText: cleanLine,
        normalizedDescription: 'Work authorization without visa sponsorship required',
        category: 'eligibility',
        priority: 'required',
        constraints: {
          workAuthCountry: WORK_AUTH_US_RE.test(cleanLine) ? 'US' : undefined,
          sponsorshipProhibited: true,
          requiredSkillKeys: [],
          requiredCredentialNames: [],
        },
        sourceLocation: location,
      });
    } else if (WORK_AUTH_US_RE.test(cleanLine)) {
      candidates.push({
        id: stableRequirementId('eligibility', 'work_auth_us'),
        sourceText: cleanLine,
        normalizedDescription: 'US work authorization required',
        category: 'eligibility',
        priority: 'required',
        constraints: {
          workAuthCountry: 'US',
          requiredSkillKeys: [],
          requiredCredentialNames: [],
        },
        sourceLocation: location,
      });
    }

    if (CLEARANCE_RE.test(cleanLine) && !CLEARANCE_NEGATED_RE.test(cleanLine)) {
      const parsed = parseClearanceRequirement(cleanLine);
      const levelLabel =
        parsed.level === 'other'
          ? 'Security clearance'
          : `${SECURITY_CLEARANCE_LEVEL_LABELS[parsed.level]} clearance`;
      candidates.push({
        id: stableRequirementId('eligibility', `security_clearance_${parsed.level}`),
        sourceText: cleanLine,
        normalizedDescription: parsed.mustBeActive
          ? `Active ${levelLabel} ${isExplicitPreferred ? 'preferred' : 'required'}`
          : `${levelLabel} (or eligibility to obtain) ${isExplicitPreferred ? 'preferred' : 'required'}`,
        category: 'eligibility',
        priority: isExplicitPreferred ? 'preferred' : 'required',
        constraints: {
          requiredClearanceLevel: parsed.level,
          clearanceMustBeActive: parsed.mustBeActive,
          requiredSkillKeys: [],
          requiredCredentialNames: [],
        },
        sourceLocation: location,
      });
    }

    if (EXPORT_CONTROL_RE.test(cleanLine)) {
      candidates.push({
        id: stableRequirementId('eligibility', 'export_control_itar'),
        sourceText: cleanLine,
        normalizedDescription: 'U.S. Person / Export Control (ITAR/EAR) eligibility required',
        category: 'eligibility',
        priority: isExplicitPreferred ? 'preferred' : 'required',
        constraints: {
          exportControlRequired: true,
          requiredSkillKeys: [],
          requiredCredentialNames: [],
        },
        sourceLocation: location,
      });
    }

    const minAgeMatch = MIN_AGE_RE.exec(cleanLine);
    if (minAgeMatch) {
      const minAge = Number(minAgeMatch[1]);
      candidates.push({
        id: stableRequirementId('eligibility', `min_age_${minAge}`),
        sourceText: cleanLine,
        normalizedDescription: `Minimum legal age (${minAge}+) required`,
        category: 'eligibility',
        priority: 'required',
        constraints: {
          minimumAgeRequired: minAge,
          requiredSkillKeys: [],
          requiredCredentialNames: [],
        },
        sourceLocation: location,
      });
    }

    if (DRIVERS_LICENSE_RE.test(cleanLine) && !DRIVERS_LICENSE_NEGATED_RE.test(cleanLine)) {
      candidates.push({
        id: stableRequirementId('eligibility', 'drivers_license'),
        sourceText: cleanLine,
        normalizedDescription: isExplicitPreferred
          ? "Valid driver's license preferred"
          : "Valid driver's license required",
        category: 'eligibility',
        priority: isExplicitPreferred ? 'preferred' : 'required',
        constraints: {
          driversLicenseRequired: true,
          requiredSkillKeys: [],
          requiredCredentialNames: [],
        },
        sourceLocation: location,
      });
    }

    // When the posting has structured requirement/qualification/responsibility
    // headings, do not emit skills/degrees/years from opening company intros
    // (`neutral`) or `Key Details` (`metadata`) sections (Q2). Eligibility checks
    // above still ran so Work Authorization / Sponsorship / Clearance in Key Details
    // are always caught.
    if (hasStructuredSections && (sectionMode === 'neutral' || sectionMode === 'metadata')) {
      continue;
    }

    // Location/relocation logistics rows are metadata, not scorable qualifications.
    if (LOCATION_LOGISTICS_RE.test(cleanLine)) {
      continue;
    }

    // Soft-signals sub-sections (e.g. "Non-technical:", "Soft Skills") never emit
    // scored requirements; capture substantive traits for interview/cover-letter prep.
    if (sectionMode === 'soft_signals') {
      if (cleanLine.length >= 16) {
        pushContext(
          'soft_signal',
          cleanLine,
          'Soft trait or interpersonal quality — cannot be objectively scored from a resume.',
        );
      }
      continue;
    }

    // Check trait-labeled values (e.g. "Intensity: The LLM landscape...", "Learning velocity: ...")
    // BEFORE skill extraction so prose inside culture bullets never leaks stray required skills.
    if (TRAIT_LABEL_PREFIX_RE.test(cleanLine)) {
      if (isRoutineWorkplacePracticeLine(cleanLine)) {
        pushContext(
          'routine_practice',
          cleanLine,
          'Routine workplace practice — commonly implied and not penalized if omitted.',
        );
      } else {
        pushContext(
          'soft_signal',
          cleanLine,
          'Unverifiable trait, mindset, or culture value — excluded from numerical fit scoring.',
        );
      }
      continue;
    }

    // 2. Education & Certifications / Licenses
    let matchedDegreeOrCred = false;
    for (const deg of DEGREE_PATTERNS) {
      if (deg.patterns.some((pat) => pat.test(cleanLine))) {
        matchedDegreeOrCred = true;
        candidates.push({
          id: stableRequirementId('education_certifications', `degree_${deg.level}`),
          sourceText: cleanLine,
          normalizedDescription: `${deg.level.replace('_', ' ')} degree`,
          category: isExplicitPreferred ? 'preferred_qualifications' : 'education_certifications',
          priority,
          constraints: {
            requiredDegreeLevel: deg.level,
            requiredSkillKeys: [],
            requiredCredentialNames: [],
          },
          sourceLocation: location,
        });
        break;
      }
    }

    for (const cred of CREDENTIAL_PATTERNS) {
      if (cred.pattern.test(cleanLine)) {
        matchedDegreeOrCred = true;
        candidates.push({
          id: stableRequirementId('education_certifications', `cred_${cred.name.toLowerCase()}`),
          sourceText: cleanLine,
          normalizedDescription: `Active credential: ${cred.name}`,
          category: isExplicitPreferred ? 'preferred_qualifications' : 'education_certifications',
          priority,
          constraints: {
            requiredCredentialNames: [cred.name],
            requiredSkillKeys: [],
          },
          sourceLocation: location,
        });
      }
    }

    // 3. Experience duration requirements
    const yearsMatch = extractYearsExperienceConstraint(cleanLine);
    if (yearsMatch && yearsMatch.minYears >= 0) {
      const years = yearsMatch.minYears;
      const rangeLabel =
        yearsMatch.maxYears && yearsMatch.maxYears > years
          ? `${years}–${yearsMatch.maxYears} years`
          : `${years}+ years`;
      const skillsInLine = extractKnownSkillKeysFromText(cleanLine);
      candidates.push({
        id: stableRequirementId(
          'experience_responsibilities',
          `years_${years}_${skillsInLine.sort().join(',')}`,
        ),
        sourceText: cleanLine,
        normalizedDescription: `${rangeLabel} of relevant experience${
          skillsInLine.length > 0 ? ` (${skillsInLine.map(getSkillDisplayName).join(', ')})` : ''
        }`,
        category: isExplicitPreferred ? 'preferred_qualifications' : 'experience_responsibilities',
        priority,
        constraints: {
          minYearsExperience: years,
          requiredSkillKeys: skillsInLine,
          requiredCredentialNames: [],
        },
        sourceLocation: location,
      });
    }

    // 4. Atomic known skills extracted from requirement / responsibility / neutral lines
    const detectedSkills = extractKnownSkillKeysFromText(cleanLine);
    for (const skillKey of detectedSkills) {
      const cat: RequirementCategory = isExplicitPreferred
        ? 'preferred_qualifications'
        : 'required_skills';
      candidates.push({
        id: stableRequirementId(cat, `skill_${skillKey}`),
        sourceText: cleanLine,
        normalizedDescription: getSkillDisplayName(skillKey),
        category: cat,
        priority: cat === 'preferred_qualifications' ? 'preferred' : priority,
        constraints: {
          requiredSkillKeys: [skillKey],
          requiredCredentialNames: [],
        },
        sourceLocation: location,
      });
    }

    // 5. Open-vocabulary requirement & responsibility capture: when a substantial
    // bullet in a requirements, preferred, or responsibilities section wasn't
    // covered by the curated skill/year/degree/credential dictionaries, keep it
    // as an atomic requirement so Level 2 hybrid retrieval and Level 3 AI can
    // evaluate domain-specific tools and qualifications across any industry.
    const matchedEligibility =
      NO_SPONSORSHIP_RE.test(cleanLine) ||
      WORK_AUTH_US_RE.test(cleanLine) ||
      (CLEARANCE_RE.test(cleanLine) && !CLEARANCE_NEGATED_RE.test(cleanLine)) ||
      EXPORT_CONTROL_RE.test(cleanLine) ||
      Boolean(minAgeMatch) ||
      (DRIVERS_LICENSE_RE.test(cleanLine) && !DRIVERS_LICENSE_NEGATED_RE.test(cleanLine));

    if (
      detectedSkills.length === 0 &&
      !yearsMatch &&
      !matchedDegreeOrCred &&
      !matchedEligibility &&
      cleanLine.length >= 25 &&
      (sectionMode === 'responsibilities' ||
        sectionMode === 'required' ||
        sectionMode === 'preferred')
    ) {
      if (OPEN_VOCAB_NON_TECHNICAL_RE.test(cleanLine)) {
        pushContext(
          'soft_signal',
          cleanLine,
          'Unverifiable soft trait or cultural value — excluded from numerical fit scoring.',
        );
        continue;
      }
      if (isRoutineWorkplacePracticeLine(cleanLine)) {
        pushContext(
          'routine_practice',
          cleanLine,
          'Routine workplace practice — commonly implied and not penalized if omitted.',
        );
        continue;
      }
      if (isCompanySpecificFutureDutyLine(cleanLine, sectionMode)) {
        pushContext(
          'role_duty',
          cleanLine,
          'Company-specific future duty — excluded from fit scoring so it does not penalize absent internal context.',
        );
        continue;
      }

      const norm = cleanLine.toLowerCase().slice(0, 80);
      const cat: RequirementCategory =
        sectionMode === 'responsibilities'
          ? 'experience_responsibilities'
          : isExplicitPreferred
            ? 'preferred_qualifications'
            : 'other_required';
      candidates.push({
        id: stableRequirementId(cat, norm),
        sourceText: cleanLine,
        normalizedDescription: cleanLine,
        category: cat,
        priority:
          cat === 'preferred_qualifications'
            ? 'preferred'
            : sectionMode === 'required'
              ? 'required'
              : 'unspecified',
        constraints: { requiredSkillKeys: [], requiredCredentialNames: [] },
        sourceLocation: location,
      });
    }
  }

  // Deduplicate within categories AND enforce cross-category precedence:
  // required_skills beats preferred_qualifications for the same canonical skill.
  const requiredSkillKeys = new Set<string>();
  for (const req of candidates) {
    if (req.category === 'required_skills') {
      for (const k of req.constraints.requiredSkillKeys) requiredSkillKeys.add(k);
    }
  }

  const deduped = new Map<string, AtomicRequirement>();
  for (const req of candidates) {
    if (
      req.category === 'preferred_qualifications' &&
      req.constraints.requiredSkillKeys.length === 1 &&
      req.constraints.minYearsExperience === undefined &&
      req.constraints.requiredDegreeLevel === undefined &&
      requiredSkillKeys.has(req.constraints.requiredSkillKeys[0]!)
    ) {
      continue;
    }
    const existing = deduped.get(req.id);
    if (!existing) {
      deduped.set(req.id, req);
    } else if (
      existing.category === 'preferred_qualifications' &&
      req.category !== 'preferred_qualifications'
    ) {
      // Required categories always take precedence over preferred duplicates regardless of order.
      deduped.set(req.id, req);
    }
  }

  const dedupedContext = new Map<string, UnscoredJobContextItem>();
  for (const ctx of contextCandidates) {
    if (!dedupedContext.has(ctx.id)) {
      dedupedContext.set(ctx.id, ctx);
    }
  }

  return {
    requirements: Array.from(deduped.values()),
    unscoredContext: Array.from(dedupedContext.values()),
  };
}

export function extractAtomicRequirements(rawDescription: string): AtomicRequirement[] {
  return extractJobRequirementsWithContext(rawDescription).requirements;
}
