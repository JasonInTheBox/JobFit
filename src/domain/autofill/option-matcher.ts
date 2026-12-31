import type { CanonicalProfileField, SelectOption } from './types';

const COUNTRY_SYNONYMS: readonly (readonly string[])[] = [
  ['us', 'usa', 'u.s.', 'u.s.a.', 'united states', 'united states of america'],
  ['uk', 'gb', 'gbr', 'u.k.', 'united kingdom', 'great britain', 'england'],
  ['ca', 'can', 'canada'],
  ['au', 'aus', 'australia'],
  ['de', 'deu', 'germany', 'deutschland'],
  ['fr', 'fra', 'france'],
  ['in', 'ind', 'india'],
  ['sg', 'sgp', 'singapore'],
  ['nl', 'nld', 'netherlands', 'the netherlands'],
  ['ie', 'irl', 'ireland'],
  ['jp', 'jpn', 'japan'],
  ['nz', 'nzl', 'new zealand'],
  ['ch', 'che', 'switzerland'],
  ['se', 'swe', 'sweden'],
  ['es', 'esp', 'spain'],
  ['it', 'ita', 'italy'],
  ['br', 'bra', 'brazil'],
  ['mx', 'mex', 'mexico'],
  ['kr', 'kor', 'south korea', 'republic of korea'],
  ['il', 'isr', 'israel'],
  ['pl', 'pol', 'poland'],
];

const REGION_ABBREV_MAP: Record<string, string> = {
  al: 'alabama',
  ak: 'alaska',
  az: 'arizona',
  ar: 'arkansas',
  ca: 'california',
  co: 'colorado',
  ct: 'connecticut',
  de: 'delaware',
  dc: 'district of columbia',
  fl: 'florida',
  ga: 'georgia',
  hi: 'hawaii',
  id: 'idaho',
  il: 'illinois',
  in: 'indiana',
  ia: 'iowa',
  ks: 'kansas',
  ky: 'kentucky',
  la: 'louisiana',
  me: 'maine',
  md: 'maryland',
  ma: 'massachusetts',
  mi: 'michigan',
  mn: 'minnesota',
  ms: 'mississippi',
  mo: 'missouri',
  mt: 'montana',
  ne: 'nebraska',
  nv: 'nevada',
  nh: 'new hampshire',
  nj: 'new jersey',
  nm: 'new mexico',
  ny: 'new york',
  nc: 'north carolina',
  nd: 'north dakota',
  oh: 'ohio',
  ok: 'oklahoma',
  or: 'oregon',
  pa: 'pennsylvania',
  ri: 'rhode island',
  sc: 'south carolina',
  sd: 'south dakota',
  tn: 'tennessee',
  tx: 'texas',
  ut: 'utah',
  vt: 'vermont',
  va: 'virginia',
  wa: 'washington',
  wv: 'west virginia',
  wi: 'wisconsin',
  wy: 'wyoming',
  // Canadian provinces
  ab: 'alberta',
  bc: 'british columbia',
  mb: 'manitoba',
  nb: 'new brunswick',
  nl: 'newfoundland and labrador',
  ns: 'nova scotia',
  on: 'ontario',
  pe: 'prince edward island',
  qc: 'quebec',
  sk: 'saskatchewan',
};

const DEGREE_SYNONYM_GROUPS: Array<{ canonical: string; patterns: RegExp }> = [
  {
    canonical: 'doctorate',
    patterns:
      /(?:^|[\s(/])(ph\.?d\.?|doctorate|doctoral|d\.?phil\.?|m\.d\.|j\.d\.|ed\.?d\.?)(?=$|[\s),/])/i,
  },
  {
    canonical: 'master',
    patterns:
      /(?:^|[\s(/])(master'?s?|m\.s\.|m\.sc\.?|m\.a\.|m\.?b\.?a\.?|m\.?eng\.?|m\.?f\.?a\.?)(?=$|[\s),/])/i,
  },
  {
    canonical: 'bachelor',
    patterns:
      /(?:^|[\s(/])(bachelor'?s?|b\.s\.|b\.sc\.?|b\.a\.|b\.?eng\.?|b\.?tech\.?|undergraduate)(?=$|[\s),/])/i,
  },
  {
    canonical: 'associate',
    patterns: /(?:^|[\s(/])(associate'?s?|a\.s\.|a\.a\.s?\.?)(?=$|[\s),/])/i,
  },
  {
    canonical: 'high_school',
    patterns: /\b(high school|ged|secondary school)\b/i,
  },
];

// Also recognize bare uppercase acronyms (BS, BA, MS, MA, MD, JD, AS) case-sensitively
// so lowercase English words like "as" never collide with Associate of Science (Review M4).
const UPPERCASE_DEGREE_ACRONYMS: Array<{ canonical: string; pattern: RegExp }> = [
  { canonical: 'doctorate', pattern: /(?:^|[\s(/])(?:PhD|MD|JD)(?:$|[\s/),])/ },
  { canonical: 'master', pattern: /(?:^|[\s(/])(?:MS|MA|MBA|MEng)(?:$|[\s/),])/ },
  { canonical: 'bachelor', pattern: /(?:^|[\s(/])(?:BS|BA|BSc|BEng)(?:$|[\s/),])/ },
  { canonical: 'associate', pattern: /(?:^|[\s(/])(?:AS|AA|AAS)(?:$|[\s/),])/ },
];

const MONTHS: ReadonlyArray<{ num: string; short: string; full: string }> = [
  { num: '01', short: 'jan', full: 'january' },
  { num: '02', short: 'feb', full: 'february' },
  { num: '03', short: 'mar', full: 'march' },
  { num: '04', short: 'apr', full: 'april' },
  { num: '05', short: 'may', full: 'may' },
  { num: '06', short: 'jun', full: 'june' },
  { num: '07', short: 'jul', full: 'july' },
  { num: '08', short: 'aug', full: 'august' },
  { num: '09', short: 'sep', full: 'september' },
  { num: '10', short: 'oct', full: 'october' },
  { num: '11', short: 'nov', full: 'november' },
  { num: '12', short: 'dec', full: 'december' },
];

function stripParenSuffix(text: string): string {
  // e.g. "United States (+1)" -> "united states"
  return text
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function findCountryGroup(raw: string): readonly string[] | null {
  const cleaned = stripParenSuffix(raw);
  if (!cleaned) return null;
  for (const group of COUNTRY_SYNONYMS) {
    if (group.includes(cleaned)) return group;
  }
  return null;
}

function normalizeRegion(raw: string): { abbr?: string; full?: string } | null {
  const cleaned = stripParenSuffix(raw);
  if (!cleaned) return null;
  if (cleaned in REGION_ABBREV_MAP) {
    return { abbr: cleaned, full: REGION_ABBREV_MAP[cleaned] };
  }
  for (const [abbr, full] of Object.entries(REGION_ABBREV_MAP)) {
    if (full === cleaned) return { abbr, full };
  }
  return null;
}

function resolveDegreeBucket(raw: string): string | null {
  for (const g of DEGREE_SYNONYM_GROUPS) {
    if (g.patterns.test(raw)) return g.canonical;
  }
  for (const g of UPPERCASE_DEGREE_ACRONYMS) {
    if (g.pattern.test(raw)) return g.canonical;
  }
  return null;
}

function resolveMonthIndex(raw: string): number | null {
  const norm = raw.trim().toLowerCase().replace(/\.$/, '');
  if (!norm) return null;
  const asNum = Number(norm);
  if (Number.isInteger(asNum) && asNum >= 1 && asNum <= 12) return asNum - 1;
  const idx = MONTHS.findIndex(
    (m) => m.full === norm || m.short === norm || norm.startsWith(`${m.short} `),
  );
  return idx >= 0 ? idx : null;
}

function matchNumericRangeOption(
  numericVal: number,
  options: readonly SelectOption[],
): string | null {
  let bestPlus: { lo: number; value: string } | null = null;

  for (const opt of options) {
    const text = opt.label.trim().toLowerCase();
    // "3-5 years", "3 to 5", "3 – 5+"
    const rangeMatch = /\b(\d+)\s*(?:-|–|—|to)\s*(\d+)\b/.exec(text);
    if (rangeMatch) {
      const lo = Number(rangeMatch[1]);
      const hi = Number(rangeMatch[2]);
      if (numericVal >= lo && numericVal <= hi) return opt.value;
      continue;
    }
    // "5+ years", "5 or more", "at least 5" — pick highest matching lower bound (Review M4)
    const plusMatch = /\b(\d+)\s*\+|(\d+)\s+or\s+more|at\s+least\s+(\d+)/.exec(text);
    if (plusMatch) {
      const lo = Number(plusMatch[1] ?? plusMatch[2] ?? plusMatch[3]);
      if (numericVal >= lo && (!bestPlus || lo > bestPlus.lo)) {
        bestPlus = { lo, value: opt.value };
      }
      continue;
    }
    // "Less than 1 year", "< 1"
    const underMatch = /(?:less than|under|<)\s*(\d+)/.exec(text);
    if (underMatch) {
      const hi = Number(underMatch[1]);
      if (numericVal < hi) return opt.value;
      continue;
    }
    // Exact integer option like "4" or "4 years"
    const exactMatch = /^(\d+)(?:\s*years?)?$/.exec(text);
    if (exactMatch && Number(exactMatch[1]) === Math.round(numericVal)) {
      return opt.value;
    }
  }
  return bestPlus ? bestPlus.value : null;
}

/**
 * Deterministically maps a verified candidate value to an available option in a
 * `<select>`, radio group, or combobox without inventing values.
 */
const CLEARANCE_LEVEL_PATTERNS: Record<string, RegExp> = {
  none: /\bnone\b/i,
  'public trust': /\bpublic\s+trust\b/i,
  // Explicitly reject "Top Secret" when matching "Secret" (Review H1).
  secret: /(?<!\btop\s+)\bsecret\b/i,
  'top secret': /\btop\s+secret\b(?!\s*\/?\s*sci)/i,
  'ts/sci': /\bts\s*\/\s*sci\b(?!.*\bpoly)/i,
  'ts/sci w/ ci polygraph': /\bts\s*\/\s*sci\b.*\b(?:ci|counterintelligence)\s*poly/i,
  'ts/sci w/ full-scope polygraph': /\bts\s*\/\s*sci\b.*\b(?:full[- ]?scope|fsp|lifestyle)\s*poly/i,
  'doe l': /\bdoe\s+l\b/i,
  'doe q': /\bdoe\s+q\b/i,
};

export function matchOptionValue(
  proposed: string,
  options: readonly SelectOption[],
  fieldKey?: CanonicalProfileField | null,
  context?: { countryHint?: string },
): string | null {
  const norm = proposed.trim().toLowerCase();
  if (!norm || options.length === 0) return null;

  // 1. Exact value or label match
  const exact = options.find(
    (o) => o.value.trim().toLowerCase() === norm || o.label.trim().toLowerCase() === norm,
  );
  if (exact) return exact.value;

  // 2. Boolean / Yes-No option matching ("Yes" -> "Yes, I am authorized...")
  if (norm === 'yes' || norm === 'no' || norm === 'true' || norm === 'false') {
    const target = norm === 'true' ? 'yes' : norm === 'false' ? 'no' : norm;
    const boolWordRe = new RegExp(`^${target}\\b`, 'i');
    const boolOpt = options.find(
      (o) =>
        boolWordRe.test(o.label.trim()) ||
        boolWordRe.test(o.value.trim()) ||
        (target === 'yes' && o.value.trim().toLowerCase() === 'true') ||
        (target === 'no' && o.value.trim().toLowerCase() === 'false'),
    );
    if (boolOpt) return boolOpt.value;
  }

  // 3. Split Month dropdown matching ("05" / "May" <-> "May" / "5" / "05")
  if (
    fieldKey === 'experience.startMonth' ||
    fieldKey === 'experience.endMonth' ||
    fieldKey === 'education.startMonth' ||
    fieldKey === 'education.endMonth'
  ) {
    const targetMonth = resolveMonthIndex(proposed);
    if (targetMonth !== null) {
      const mOpt = options.find(
        (o) =>
          resolveMonthIndex(o.label) === targetMonth || resolveMonthIndex(o.value) === targetMonth,
      );
      if (mOpt) return mOpt.value;
    }
  }

  // 4. Country synonym matching ("United States" <-> "US" / "United States of America (+1)")
  // Guarded to prevent US state / province abbreviations (CA, IN, DE, IL, NL) from colliding (Review M4).
  if (!fieldKey || fieldKey === 'contact.country') {
    const countryGroup = findCountryGroup(proposed);
    if (countryGroup) {
      const cOpt = options.find((o) => {
        const lv = stripParenSuffix(o.label);
        const vv = stripParenSuffix(o.value);
        return countryGroup.includes(lv) || countryGroup.includes(vv);
      });
      if (cOpt) return cOpt.value;
    }
  }

  // 5. US State / Canadian Province 2-letter <-> Full Name matching
  if (!fieldKey || fieldKey === 'contact.stateOrProvince') {
    const region = normalizeRegion(proposed);
    if (region) {
      const rOpt = options.find((o) => {
        const lv = stripParenSuffix(o.label);
        const vv = stripParenSuffix(o.value);
        return lv === region.abbr || lv === region.full || vv === region.abbr || vv === region.full;
      });
      if (rOpt) return rOpt.value;
    }
  }

  // 6. Degree bucket matching ("B.S." / "Bachelor of Science" <-> "Bachelor's Degree")
  // Scoped strictly to education.degree so Custom Answer selects never collide (Review M4).
  if (fieldKey === 'education.degree') {
    const bucket = resolveDegreeBucket(proposed);
    if (bucket) {
      const dOpt = options.find(
        (o) => resolveDegreeBucket(o.label) === bucket || resolveDegreeBucket(o.value) === bucket,
      );
      if (dOpt) return dOpt.value;
    }
  }

  // 7. Years-of-experience range matching ("4" -> "3-5 years")
  if (fieldKey === 'experience.yearsTotal') {
    const parsedNum = Number(proposed);
    if (Number.isFinite(parsedNum) && parsedNum >= 0) {
      const matchedRange = matchNumericRangeOption(parsedNum, options);
      if (matchedRange) return matchedRange;
    }
  }

  // 8. Phone country dialing code matching ("+1" -> "United States (+1)")
  // Never match bare sequential numeric option values (e.g. value="1" for Afghanistan) (Review H2).
  if (fieldKey === 'contact.phoneCountryCode') {
    const digits = proposed.replace(/[^\d]/g, '');
    if (digits.length >= 1 && digits.length <= 4) {
      const explicitPlusRe = new RegExp(`(?:^|[\\s(])\\+${digits}(?:$|[\\s)])`);
      const pureDigitsRe = new RegExp(`^\\+?${digits}$`);
      const matches = options.filter((o) => {
        const lbl = o.label.trim();
        const val = o.value.trim();
        if (!val && !lbl) return false;
        return (
          explicitPlusRe.test(lbl) ||
          pureDigitsRe.test(lbl) ||
          val === `+${digits}` ||
          explicitPlusRe.test(val)
        );
      });
      if (matches.length === 1) {
        return matches[0]!.value;
      }
      if (matches.length > 1 && context?.countryHint) {
        const group = findCountryGroup(context.countryHint);
        if (group) {
          const disambiguated = matches.find((o) => {
            const lv = stripParenSuffix(o.label);
            const vv = stripParenSuffix(o.value);
            return group.includes(lv) || group.includes(vv);
          });
          if (disambiguated) return disambiguated.value;
        }
      }
    }
    return null;
  }

  // 9. Security clearance level or Yes/No dropdown matching (Review H1)
  if (fieldKey === 'preferences.securityClearance') {
    const baseLevel = stripParenSuffix(proposed);
    if (baseLevel) {
      // Pass 1: exact normalized match across all options first.
      const exactLevelOpt = options.find(
        (o) =>
          o.value.trim().length > 0 &&
          (stripParenSuffix(o.label) === baseLevel || stripParenSuffix(o.value) === baseLevel),
      );
      if (exactLevelOpt) return exactLevelOpt.value;

      // Pass 2: boundary-safe per-level regex (prevents "Secret" from matching "Top Secret").
      const levelRe = CLEARANCE_LEVEL_PATTERNS[baseLevel];
      if (levelRe) {
        const regexOpt = options.find(
          (o) => o.value.trim().length > 0 && levelRe.test(o.label.trim()),
        );
        if (regexOpt) return regexOpt.value;
      }
    }

    // Yes/No fallback: never guess when status is "Eligible / Willing to Obtain" since
    // "Do you hold an active clearance?" and "Are you eligible to obtain?" have opposite answers.
    if (/eligible\s*\/\s*willing/i.test(proposed)) {
      return null;
    }
    const hasYes = options.some((o) => /^yes\b/i.test(o.label.trim()));
    const hasNo = options.some((o) => /^no\b/i.test(o.label.trim()));
    if (hasYes && hasNo && options.length <= 4) {
      const isActiveHeld = !baseLevel.startsWith('none') && /\(active\)/i.test(proposed);
      const target = isActiveHeld ? /^yes\b/i : /^no\b/i;
      const ynOpt = options.find((o) => target.test(o.label.trim()));
      if (ynOpt) return ynOpt.value;
    }
    return null;
  }

  // 10. Notice period synonym matching with word boundaries and placeholder skip (Review L8)
  if (fieldKey === 'preferences.noticePeriod') {
    const NOTICE_SYNONYMS: readonly (readonly string[])[] = [
      ['immediate', 'immediately', 'available immediately', '0 weeks'],
      ['1 week', 'one week', '7 days'],
      ['2 weeks', 'two weeks', '14 days'],
      ['30 days', '1 month', 'one month', '4 weeks'],
      ['60 days', '2 months', 'two months'],
      ['90 days', '3 months', 'three months'],
    ];
    const group = NOTICE_SYNONYMS.find((g) => g.includes(norm));
    if (group) {
      const nonEmptyOpts = options.filter((o) => o.value.trim().length > 0);
      const matchWordTerm = (text: string, term: string): boolean => {
        const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`, 'i').test(text);
      };
      const npOpt = nonEmptyOpts.find((o) => {
        const lv = o.label.trim();
        const vv = o.value.trim();
        return group.some((term) => matchWordTerm(lv, term) || matchWordTerm(vv, term));
      });
      if (npOpt) return npOpt.value;

      // Exact "None" fallback for immediate availability only after explicit immediate terms
      if (norm === 'immediate') {
        const noneOpt = nonEmptyOpts.find((o) => /^none$/i.test(o.label.trim()));
        if (noneOpt) return noneOpt.value;
      }
    }
  }

  return null;
}
