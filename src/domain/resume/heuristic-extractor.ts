import type {
  CredentialItem,
  DegreeLevel,
  EducationItem,
  ExperienceItem,
  SkillRecord,
} from '../profile/schemas';
import type { ResumeStructured } from './schemas';
import type { EvidenceRecord, EvidenceSection } from '../shared/primitives';

export interface ResumePageText {
  pageNumber: number;
  text: string;
}

export interface DetectedContactHints {
  email?: string;
  phone?: string;
  linkedin?: string;
  github?: string;
}

export interface ResumeDraftExtraction {
  extractedText: string;
  pageCount?: number;
  warnings: string[];
  structured: ResumeStructured;
  evidence: EvidenceRecord[];
  detectedContact: DetectedContactHints;
}

const SECTION_HEADINGS: Array<{ section: EvidenceSection; pattern: RegExp }> = [
  { section: 'summary', pattern: /^(summary|professional summary|profile|objective|about)$/i },
  {
    section: 'experience',
    pattern: /^(experience|work experience|employment|professional experience|work history)$/i,
  },
  { section: 'education', pattern: /^(education|academic background|degrees)$/i },
  {
    section: 'skills',
    pattern: /^(skills|technical skills|core competencies|competencies|technologies|tools)$/i,
  },
  { section: 'projects', pattern: /^(projects|selected projects|key projects)$/i },
  {
    section: 'certifications',
    pattern: /^(certifications|certificates|certifications & licenses|licenses & certifications)$/i,
  },
  { section: 'licenses', pattern: /^(licenses|licensure|professional licenses)$/i },
  { section: 'languages', pattern: /^(languages)$/i },
  { section: 'achievements', pattern: /^(achievements|awards|honors|accomplishments)$/i },
];

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
const PHONE_RE = /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}\b/;
const LINKEDIN_RE = /https?:\/\/(?:www\.)?linkedin\.com\/in\/[A-Za-z0-9_-]+/i;
const GITHUB_RE = /https?:\/\/(?:www\.)?github\.com\/[A-Za-z0-9_-]+/i;

const MONTH_NAME_TO_NUM: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

const DATE_RANGE_RE =
  /\b(?:(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+)?((?:19|20)\d{2})\s*[-–—]\s*(?:(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+)?((?:19|20)\d{2}|present|current)\b/i;

const SINGLE_GRAD_DATE_RE =
  /\b(?:expected|anticipated|graduated|class of)?\s*(?:(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+)?((?:19|20)\d{2})\b/i;

const INSTITUTION_RE =
  /\b(university|college|institute|school|academy|polytechnic|conservatory|seminary|faculty|bootcamp)\b/i;

const DEGREE_LINE_RE =
  /(?:^|[\s,|–—-])(bachelor(?:'s)?(?:\s+of\s+[a-z\s&]+)?|master(?:'s)?(?:\s+of\s+[a-z\s&]+)?|doctor(?:ate)?(?:\s+of\s+[a-z\s&]+)?|associate(?:'s)?(?:\s+of\s+[a-z\s&]+)?|ph\.?d\.?|m\.?b\.?a\.?|m\.s\.|m\.a\.|b\.s\.|b\.a\.|b\.sc\.?|m\.sc\.?|b\.eng\.?|high school diploma|ged)\b/i;

const GPA_RE = /\bgpa\s*[:=]?\s*(\d\.\d{1,2}(?:\s*\/\s*\d(?:\.\d)?)?)/i;
const HONORS_RE =
  /\b(summa cum laude|magna cum laude|cum laude|dean'?s list|valedictorian|salutatorian|honors(?:\s+program)?|phi beta kappa)\b/gi;
const LOCATION_ONLY_RE =
  /^[A-Z][A-Za-z.' -]{1,35},\s*(?:[A-Z]{2}|[A-Z][A-Za-z. -]{2,25})(?:\s*,\s*(?:USA|US|UK|Canada|Remote))?$/;

function toIsoDate(year: string, monthRaw?: string): string {
  if (!monthRaw) return year;
  const num = MONTH_NAME_TO_NUM[monthRaw.toLowerCase().replace(/\.$/, '')];
  return num ? `${year}-${num}` : year;
}

function normalizeForDedupe(text: string): string {
  return text
    .toLowerCase()
    .replace(/^[•\-*]\s*/, '')
    .replace(/[^\w+#./]+/g, ' ')
    .replace(/\.+(?=\s|$)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectDegreeLevel(text: string): DegreeLevel | undefined {
  if (/\b(doctorate|doctoral|ph\.?d\.?)\b/i.test(text)) return 'doctorate';
  if (/\b(master'?s?|m\.s\.|m\.a\.|m\.sc\.?|m\.?b\.?a\.?)\b/i.test(text)) return 'master';
  if (/\b(bachelor'?s?|b\.s\.|b\.a\.|b\.sc\.?|b\.eng\.?)\b/i.test(text)) return 'bachelor';
  if (/\b(associate'?s?|a\.s\.|a\.a\.)\b/i.test(text)) return 'associate';
  if (/\b(high school|ged)\b/i.test(text)) return 'high_school';
  if (/\bbootcamp\b/i.test(text)) return 'bootcamp';
  return undefined;
}

function parseDegreeAndMajor(text: string): {
  degree?: string;
  degreeLevel?: DegreeLevel;
  fieldOfStudy?: string;
} {
  const cleaned = text
    .replace(DATE_RANGE_RE, '')
    .replace(GPA_RE, '')
    .replace(/[|•·]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const match = DEGREE_LINE_RE.exec(cleaned);
  if (!match) return {};

  const matchedDegree = match[1]!.trim();
  const degreeLevel = detectDegreeLevel(matchedDegree);

  // Extract "in <Field of Study>" or ", <Field of Study>" following the degree token
  const afterDegree = cleaned.slice((match.index ?? 0) + match[0].length).trim();
  let degree = matchedDegree;
  let fieldOfStudy: string | undefined;

  const inSplit = /^(?:in|of)\s+([^,;|–—-]{2,70})/i.exec(afterDegree);
  if (inSplit) {
    fieldOfStudy = inSplit[1]!.replace(/\s*\(.*?\)\s*$/, '').trim();
  } else {
    const inInside = /^(.+?)\s+in\s+([^,;|–—-]{2,70})$/i.exec(matchedDegree);
    if (inInside) {
      degree = inInside[1]!.trim();
      fieldOfStudy = inInside[2]!.trim();
    } else {
      const commaMajor = /^,\s*([A-Za-z][A-Za-z\s&/-]{2,60})/.exec(afterDegree);
      if (commaMajor && !LOCATION_ONLY_RE.test(commaMajor[1]!.trim())) {
        fieldOfStudy = commaMajor[1]!.trim();
      }
    }
  }

  return { degree, degreeLevel, fieldOfStudy };
}

export function normalizeSkillKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9+#.-]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function extractContactHintsFromText(text: string): DetectedContactHints {
  return {
    email: EMAIL_RE.exec(text)?.[0],
    phone: PHONE_RE.exec(text)?.[0],
    linkedin: LINKEDIN_RE.exec(text)?.[0],
    github: GITHUB_RE.exec(text)?.[0],
  };
}

function makeEvidenceId(resumeId: string, index: number): string {
  return `ev_${resumeId}_${index + 1}`;
}

function detectSectionHeading(line: string): EvidenceSection | null {
  const cleaned = line.replace(/[:\-–—_]+$/g, '').trim();
  if (cleaned.length === 0 || cleaned.length > 48) return null;
  for (const entry of SECTION_HEADINGS) {
    if (entry.pattern.test(cleaned)) {
      return entry.section;
    }
  }
  return null;
}

function findPageForSnippet(pages: readonly ResumePageText[], snippet: string): number | undefined {
  if (pages.length === 0) return undefined;
  const needle = snippet.slice(0, 60).toLowerCase();
  for (const page of pages) {
    if (page.text.toLowerCase().includes(needle)) {
      return page.pageNumber;
    }
  }
  return undefined;
}

function pushUniqueId(list: string[], id: string): void {
  if (!list.includes(id)) list.push(id);
}

/**
 * Deterministic, zero-AI heuristic parser converting extracted resume text into
 * an editable structured draft + traceable, deduplicated EvidenceRecords.
 *
 * Product invariant: Never silently fabricates missing dates, companies, or
 * sensitive eligibility attributes. Unclear sections remain in `extractedText`
 * and are presented to the user for review and correction before saving.
 */
export function buildResumeDraftFromText(
  resumeId: string,
  extractedText: string,
  options?: { pages?: readonly ResumePageText[]; warnings?: readonly string[]; now?: string },
): ResumeDraftExtraction {
  const now = options?.now ?? new Date().toISOString();
  const pages = options?.pages ?? [];
  const warnings = [...(options?.warnings ?? [])];

  const detectedContact: DetectedContactHints = {};
  const emailMatch = EMAIL_RE.exec(extractedText);
  if (emailMatch) detectedContact.email = emailMatch[0];
  const phoneMatch = PHONE_RE.exec(extractedText);
  if (phoneMatch) detectedContact.phone = phoneMatch[0].trim();
  const linkedinMatch = LINKEDIN_RE.exec(extractedText);
  if (linkedinMatch) detectedContact.linkedin = linkedinMatch[0];
  const githubMatch = GITHUB_RE.exec(extractedText);
  if (githubMatch) detectedContact.github = githubMatch[0];

  const sectionBuckets = new Map<EvidenceSection, string[]>();
  let currentSection: EvidenceSection = 'other';

  for (const rawLine of extractedText.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const heading = detectSectionHeading(line);
    if (heading) {
      currentSection = heading;
      if (!sectionBuckets.has(heading)) {
        sectionBuckets.set(heading, []);
      }
      continue;
    }
    const bucket = sectionBuckets.get(currentSection) ?? [];
    bucket.push(line);
    sectionBuckets.set(currentSection, bucket);
  }

  const evidence: EvidenceRecord[] = [];
  const seenEvidenceByNorm = new Map<
    string,
    { id: string; norm: string; section: EvidenceSection }
  >();
  const pushEvidence = (
    section: EvidenceSection,
    excerpt: string,
    provenance: EvidenceRecord['provenance'],
    entryId?: string,
  ): string => {
    const norm = normalizeForDedupe(excerpt);
    const dedupeKey = `${section}::${norm}`;
    const exact = seenEvidenceByNorm.get(dedupeKey);
    if (exact) {
      return exact.id;
    }

    // Deduplicate overlapping / repeated fragments in the same section
    // (e.g., PDF extraction splitting or repeating a line with slightly different punctuation).
    if (norm.length >= 18) {
      for (const existing of seenEvidenceByNorm.values()) {
        if (existing.section !== section) continue;
        if (existing.norm.includes(norm)) {
          return existing.id;
        }
        if (existing.norm.length >= 18 && norm.includes(existing.norm)) {
          // Upgrade existing record's excerpt to the fuller non-overlapping line
          const rec = evidence.find((e) => e.id === existing.id);
          if (rec) {
            rec.excerpt = excerpt;
            existing.norm = norm;
            return existing.id;
          }
        }
      }
    }

    const id = makeEvidenceId(resumeId, evidence.length);
    seenEvidenceByNorm.set(dedupeKey, { id, norm, section });
    evidence.push({
      id,
      sourceKind: 'resume',
      sourceId: resumeId,
      section,
      entryId,
      pageNumber: findPageForSnippet(pages, excerpt),
      excerpt,
      provenance,
      verifiedByUser: false,
      updatedAt: now,
    });
    return id;
  };

  // Summary
  const summaryLines = sectionBuckets.get('summary') ?? [];
  const summary = summaryLines.length > 0 ? summaryLines.join(' ') : undefined;
  if (summary) {
    pushEvidence('summary', summary, 'explicit_skill');
  }

  // Skills (comma, bullet, pipe, or semicolon separated)
  const skills: SkillRecord[] = [];
  const seenSkillKeys = new Set<string>();
  const skillLines = sectionBuckets.get('skills') ?? [];
  for (const line of skillLines) {
    const cleanedLine = line.replace(/^[•\-*]\s*/, '').replace(/^[^:]{2,30}:\s*/, '');
    const tokens = cleanedLine
      .split(/[,|;•]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 1 && t.length <= 60);
    if (tokens.length === 0) continue;

    const evId = pushEvidence('skills', line, 'explicit_skill');
    for (const token of tokens) {
      const key = normalizeSkillKey(token);
      if (!key || seenSkillKeys.has(key)) continue;
      seenSkillKeys.add(key);
      skills.push({
        id: `sk_${resumeId}_${skills.length + 1}`,
        name: token,
        normalizedKey: key,
        provenance: 'explicit_skill',
        evidenceIds: [evId],
      });
    }
  }

  // Experience (capture lines with year or Month-Year ranges as entries, bullets as highlights)
  const experience: ExperienceItem[] = [];
  const expLines = sectionBuckets.get('experience') ?? [];
  for (const line of expLines) {
    const rangeMatch = DATE_RANGE_RE.exec(line);
    const isBullet = /^[•\-*]\s+/.test(line);

    if (rangeMatch && !isBullet) {
      const startMonth = rangeMatch[1];
      const startYear = rangeMatch[2]!;
      const endMonth = rangeMatch[3];
      const endToken = rangeMatch[4]!;
      const isCurrent = /present|current/i.test(endToken);
      const headerText = line
        .replace(DATE_RANGE_RE, '')
        .replace(/[|–—-]+$/g, '')
        .trim();
      const parts = headerText.split(/\s+at\s+|\s*[|@]\s*|\s+-\s+/i).map((p) => p.trim());
      const title = parts[0] || headerText || 'Role (review required)';
      const company = parts[1] || 'Employer (review required)';
      const entryId = `exp_${resumeId}_${experience.length + 1}`;
      const evId = pushEvidence('experience', line, 'demonstrated_in_experience', entryId);
      experience.push({
        id: entryId,
        company,
        title,
        startDate: toIsoDate(startYear, startMonth),
        endDate: isCurrent ? undefined : toIsoDate(endToken, endMonth),
        isCurrent,
        highlights: [],
        skillsUsed: [],
        evidenceIds: [evId],
      });
    } else {
      const cleanHighlight = line.replace(/^[•\-*]\s*/, '').trim();
      if (!cleanHighlight) continue;
      const currentExp = experience[experience.length - 1];
      // If a standalone location line appears right after an experience header with no highlights yet,
      // attach it to `location` rather than creating a noisy highlight bullet.
      if (
        currentExp &&
        currentExp.highlights.length === 0 &&
        !currentExp.location &&
        LOCATION_ONLY_RE.test(cleanHighlight)
      ) {
        currentExp.location = cleanHighlight;
        continue;
      }
      const evId = pushEvidence(
        'experience',
        cleanHighlight,
        'demonstrated_in_experience',
        currentExp?.id,
      );
      if (currentExp) {
        if (
          !currentExp.highlights.some(
            (h) => normalizeForDedupe(h) === normalizeForDedupe(cleanHighlight),
          )
        ) {
          currentExp.highlights.push(cleanHighlight);
        }
        pushUniqueId(currentExp.evidenceIds, evId);
      }
    }
  }

  // Education (group institution, degree, fieldOfStudy, dates, GPA, honors, and location
  // onto a single EducationItem instead of splitting every line into separate entries).
  const education: EducationItem[] = [];
  const eduRawBlocks: Array<{ item: EducationItem; lines: string[] }> = [];
  const eduLines = sectionBuckets.get('education') ?? [];

  for (const rawLine of eduLines) {
    const clean = rawLine.replace(/^[•\-*]\s*/, '').trim();
    if (!clean) continue;

    const currentBlock = eduRawBlocks[eduRawBlocks.length - 1];
    const hasInstitutionCue = INSTITUTION_RE.test(clean);
    const hasDegreeCue = DEGREE_LINE_RE.test(clean);
    const isLocationOnly = LOCATION_ONLY_RE.test(clean);
    const gpaMatch = GPA_RE.exec(clean);
    const isMetaDetailLine =
      isLocationOnly ||
      Boolean(gpaMatch) ||
      /^(coursework|relevant coursework|honors|awards|activities|minor|concentration)\b/i.test(
        clean,
      );

    // Decide whether this line starts a NEW EducationItem or continues the current one.
    const shouldStartNew =
      !currentBlock ||
      (hasInstitutionCue &&
        // Don't split if current block was created from a degree-only line waiting for its school
        !(currentBlock.item.degree && !INSTITUTION_RE.test(currentBlock.item.institution))) ||
      (!hasInstitutionCue &&
        !isMetaDetailLine &&
        hasDegreeCue &&
        Boolean(currentBlock.item.degree));

    let block = currentBlock;
    if (shouldStartNew) {
      const entryId = `edu_${resumeId}_${eduRawBlocks.length + 1}`;
      // Strip trailing date range or location suffix from institution display cleanly
      const instClean = clean
        .replace(DATE_RANGE_RE, '')
        .replace(GPA_RE, '')
        .replace(/[|–—-]+$/g, '')
        .trim();
      const item: EducationItem = {
        id: entryId,
        institution: instClean || clean,
        honors: [],
        evidenceIds: [],
      };
      block = { item, lines: [clean] };
      eduRawBlocks.push(block);
    } else if (block) {
      block.lines.push(clean);
      // If the block started with a degree-first line and this line is the school name, swap cleanly.
      if (hasInstitutionCue && !INSTITUTION_RE.test(block.item.institution)) {
        block.item.institution = clean
          .replace(DATE_RANGE_RE, '')
          .replace(/[|–—-]+$/g, '')
          .trim();
      } else if (
        isLocationOnly &&
        !block.item.institution.toLowerCase().includes(clean.toLowerCase())
      ) {
        // Keep location grouped on the institution rather than spawning an orphaned EducationItem.
        block.item.institution = `${block.item.institution} (${clean})`;
      }
    }

    if (!block) continue;

    // Extract degree + fieldOfStudy if present on this line
    if (hasDegreeCue && !block.item.degree) {
      const degParsed = parseDegreeAndMajor(clean);
      if (degParsed.degree) block.item.degree = degParsed.degree;
      if (degParsed.degreeLevel) block.item.degreeLevel = degParsed.degreeLevel;
      if (degParsed.fieldOfStudy) block.item.fieldOfStudy = degParsed.fieldOfStudy;
      // If institution line itself contained both school and degree separated by `|`, `—`, or `,`,
      // keep school clean before the degree token.
      if (hasInstitutionCue) {
        const degIdx = DEGREE_LINE_RE.exec(block.item.institution)?.index;
        if (degIdx !== undefined && degIdx > 3) {
          const trimmedSchool = block.item.institution
            .slice(0, degIdx)
            .replace(/[,|–—-]+\s*$/, '')
            .trim();
          if (trimmedSchool.length >= 3) {
            block.item.institution = trimmedSchool;
          }
        }
      }
    }

    // Extract date range or graduation year
    const rangeMatch = DATE_RANGE_RE.exec(clean);
    if (rangeMatch) {
      if (!block.item.startDate) {
        block.item.startDate = toIsoDate(rangeMatch[2]!, rangeMatch[1]);
      }
      if (!block.item.endDate && !/present|current/i.test(rangeMatch[4]!)) {
        block.item.endDate = toIsoDate(rangeMatch[4]!, rangeMatch[3]);
      }
    } else if (!block.item.endDate) {
      const singleDate = SINGLE_GRAD_DATE_RE.exec(clean);
      if (singleDate) {
        block.item.endDate = toIsoDate(singleDate[2]!, singleDate[1]);
      }
    }

    // Extract GPA
    if (gpaMatch && !block.item.gpa) {
      block.item.gpa = gpaMatch[1]!.replace(/\s+/g, '');
    }

    // Extract Honors
    for (const hMatch of clean.matchAll(HONORS_RE)) {
      const honor = hMatch[1]!.trim();
      if (honor && !block.item.honors.some((h) => h.toLowerCase() === honor.toLowerCase())) {
        block.item.honors.push(honor);
      }
    }
  }

  // Emit ONE clean merged EvidenceRecord per grouped EducationItem
  for (const block of eduRawBlocks) {
    const mergedExcerpt = block.lines.join(' · ');
    const evId = pushEvidence('education', mergedExcerpt, 'explicit_skill', block.item.id);
    pushUniqueId(block.item.evidenceIds, evId);
    education.push(block.item);
  }

  // Certifications & Licenses
  const credentials: CredentialItem[] = [];
  for (const kindSection of ['certifications', 'licenses'] as const) {
    const lines = sectionBuckets.get(kindSection) ?? [];
    for (const line of lines) {
      const clean = line.replace(/^[•\-*]\s*/, '').trim();
      if (!clean) continue;
      const entryId = `cred_${resumeId}_${credentials.length + 1}`;
      const evId = pushEvidence(kindSection, clean, 'explicit_skill', entryId);
      credentials.push({
        id: entryId,
        kind: kindSection === 'licenses' ? 'license' : 'certification',
        name: clean,
        evidenceIds: [evId],
      });
    }
  }

  // Achievements
  const achievements: string[] = [];
  for (const line of sectionBuckets.get('achievements') ?? []) {
    const clean = line.replace(/^[•\-*]\s*/, '').trim();
    if (!clean) continue;
    achievements.push(clean);
    pushEvidence('achievements', clean, 'demonstrated_in_experience');
  }

  if (extractedText.trim().length < 80) {
    warnings.push(
      'Extracted text is very short. If this PDF is scanned or image-only, paste your resume text manually.',
    );
  } else if (skills.length === 0 && experience.length === 0 && education.length === 0) {
    warnings.push(
      'Standard section headings (Experience, Skills, Education) were not clearly detected. Review and edit the structured fields before saving.',
    );
  }

  return {
    extractedText,
    pageCount: pages.length > 0 ? pages.length : undefined,
    warnings,
    structured: {
      summary,
      education,
      experience,
      projects: [],
      skills,
      credentials,
      languages: [],
      achievements,
    },
    evidence,
    detectedContact,
  };
}
