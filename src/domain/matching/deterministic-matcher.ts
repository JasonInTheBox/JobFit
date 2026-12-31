import type { AtomicRequirement, JobSnapshot, RequirementCategory } from '../job/schemas';
import {
  SECURITY_CLEARANCE_LEVEL_LABELS,
  SECURITY_CLEARANCE_STATUS_LABELS,
  type CredentialItem,
  type DegreeLevel,
  type EducationItem,
  type ExperienceItem,
  type JobPreferences,
  type MasterProfile,
  type SecurityClearanceLevel,
  type SkillRecord,
} from '../profile/schemas';
import type { ResumeRecord } from '../resume/schemas';
import type { EvidenceRecord } from '../shared/primitives';
import {
  canonicalizeSkillName,
  extractKnownSkillKeysFromText,
  getCapabilityImplicationRule,
  getSkillDisplayName,
  getTransferableSkillFamily,
  textContainsSkillTerm,
} from './skill-aliases';

export type MatchStatus =
  'fully_supported' | 'partially_supported' | 'not_evidenced' | 'contradicted' | 'unknown';

export interface SupportingEvidenceSnippet {
  evidenceId: string;
  section: string;
  excerpt: string;
  pageNumber?: number;
}

export interface RequirementEvaluation {
  requirementId: string;
  category: RequirementCategory;
  priority: AtomicRequirement['priority'];
  description: string;
  sourceText: string;
  status: MatchStatus;
  supportingEvidenceIds: string[];
  supportingExcerpts: SupportingEvidenceSnippet[];
  explanation: string;
  limitations?: string;
  method: 'deterministic' | 'semantic_hybrid' | 'llm_verified';
  isNarrativeResponsibility?: boolean;
}

export interface CandidateEvidencePool {
  sourceKind: 'resume' | 'master_profile';
  skills: readonly SkillRecord[];
  experience: readonly ExperienceItem[];
  education: readonly EducationItem[];
  credentials: readonly CredentialItem[];
  evidence: readonly EvidenceRecord[];
  fallbackText: string;
}

export type EligibilityStatus =
  'no_known_conflicts' | 'potential_conflict_review' | 'confirmed_conflict';

export interface EligibilityFinding {
  requirementId: string;
  status: EligibilityStatus;
  summary: string;
  sourceText: string;
  reason: string;
}

export interface EligibilityEvaluation {
  status: EligibilityStatus;
  findings: EligibilityFinding[];
}

const DEGREE_RANK: Record<DegreeLevel, number> = {
  high_school: 1,
  bootcamp: 1,
  other: 1,
  associate: 2,
  bachelor: 3,
  master: 4,
  doctorate: 5,
};

function parseYearMonthIndex(isoPartial: string, isEnd: boolean): number | null {
  const parts = isoPartial.split('-').map(Number);
  const year = parts[0];
  if (!year || Number.isNaN(year)) return null;
  const month = parts[1] && !Number.isNaN(parts[1]) ? parts[1] : isEnd ? 12 : 1;
  return year * 12 + (month - 1);
}

/**
 * Computes non-overlapping experience duration in years using an explicit
 * `referenceDate` (YYYY-MM-DD or ISO timestamp) so calculations remain 100%
 * deterministic for `isCurrent: true` roles.
 */
export function calculateNonOverlappingExperienceYears(
  experience: readonly ExperienceItem[],
  referenceDate: string,
): { years: number; approximate: boolean } {
  const refMonth = parseYearMonthIndex(referenceDate.slice(0, 10), false);
  if (refMonth === null || experience.length === 0) {
    return { years: 0, approximate: false };
  }

  const intervals: Array<[number, number]> = [];
  let approximate = false;

  for (const item of experience) {
    if (item.startDate.length === 4 || (item.endDate && item.endDate.length === 4)) {
      approximate = true;
    }
    const start = parseYearMonthIndex(item.startDate, false);
    const rawEnd = item.isCurrent
      ? refMonth
      : item.endDate
        ? parseYearMonthIndex(item.endDate, true)
        : null;
    if (start === null || rawEnd === null) continue;
    const clampedEnd = Math.min(rawEnd, refMonth);
    if (clampedEnd < start) continue;
    intervals.push([start, clampedEnd]);
  }

  if (intervals.length === 0) return { years: 0, approximate };

  intervals.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [intervals[0]!];
  for (let i = 1; i < intervals.length; i++) {
    const [start, end] = intervals[i]!;
    const last = merged[merged.length - 1]!;
    if (start <= last[1] + 1) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }

  const totalMonths = merged.reduce((sum, [s, e]) => sum + Math.max(1, e - s + 1), 0);
  return { years: Math.round((totalMonths / 12) * 10) / 10, approximate };
}

function buildEvidenceLookup(pool: CandidateEvidencePool): Map<string, EvidenceRecord> {
  return new Map(pool.evidence.map((ev) => [ev.id, ev]));
}

function resolveSnippets(
  ids: readonly string[],
  lookup: Map<string, EvidenceRecord>,
  fallback?: SupportingEvidenceSnippet,
): SupportingEvidenceSnippet[] {
  const snippets: SupportingEvidenceSnippet[] = [];
  for (const id of ids) {
    const ev = lookup.get(id);
    if (ev) {
      snippets.push({
        evidenceId: ev.id,
        section: ev.section,
        excerpt: ev.excerpt,
        pageNumber: ev.pageNumber,
      });
    }
  }
  if (snippets.length === 0 && fallback) {
    snippets.push(fallback);
  }
  return snippets;
}

export function buildEvidencePoolFromResume(resume: ResumeRecord): CandidateEvidencePool {
  return {
    sourceKind: 'resume',
    skills: resume.structured.skills,
    experience: resume.structured.experience,
    education: resume.structured.education,
    credentials: resume.structured.credentials,
    evidence: resume.evidence,
    fallbackText: resume.extractedText,
  };
}

export function buildEvidencePoolFromMasterProfile(profile: MasterProfile): CandidateEvidencePool {
  const fallbackParts: string[] = [];
  if (profile.summary) fallbackParts.push(profile.summary);
  for (const exp of profile.experience) {
    fallbackParts.push(`${exp.title} at ${exp.company}`, ...exp.highlights);
  }
  for (const edu of profile.education) {
    fallbackParts.push([edu.degree, edu.fieldOfStudy, edu.institution].filter(Boolean).join(' '));
  }
  for (const cred of profile.credentials) {
    fallbackParts.push([cred.name, cred.issuer, cred.jurisdiction].filter(Boolean).join(' '));
  }
  return {
    sourceKind: 'master_profile',
    skills: profile.skills,
    experience: profile.experience,
    education: profile.education,
    credentials: profile.credentials,
    evidence: profile.evidence,
    fallbackText: fallbackParts.join('\n'),
  };
}

function findDirectSkillEvidence(
  skillKey: string,
  pool: CandidateEvidencePool,
  lookup: Map<string, EvidenceRecord>,
): { status: MatchStatus; snippets: SupportingEvidenceSnippet[]; explanation: string } {
  const displayName = getSkillDisplayName(skillKey);

  // 1. Check structured skills list (canonicalized)
  for (const skill of pool.skills) {
    const canon = canonicalizeSkillName(skill.normalizedKey || skill.name);
    if (canon === skillKey) {
      const snippets = resolveSnippets(skill.evidenceIds, lookup, {
        evidenceId: skill.id,
        section: 'skills',
        excerpt: `Skill: ${skill.name} (${skill.provenance.replace(/_/g, ' ')})`,
      });
      if (skill.provenance === 'currently_learning') {
        return {
          status: 'partially_supported',
          snippets,
          explanation: `${displayName} is listed as currently learning.`,
        };
      }
      return {
        status: 'fully_supported',
        snippets,
        explanation: `${displayName} is confirmed in ${pool.sourceKind === 'resume' ? 'the active resume' : 'your Master Profile'}.`,
      };
    }
  }

  // 2. Check evidence records via canonical skill extraction
  const matchedEv = pool.evidence.filter((ev) =>
    extractKnownSkillKeysFromText(ev.excerpt).includes(skillKey),
  );
  if (matchedEv.length > 0) {
    const snippets = matchedEv.slice(0, 3).map((ev) => ({
      evidenceId: ev.id,
      section: ev.section,
      excerpt: ev.excerpt,
      pageNumber: ev.pageNumber,
    }));
    return {
      status: 'fully_supported',
      snippets,
      explanation: `${displayName} is evidenced in ${matchedEv[0]!.section}.`,
    };
  }

  // 3. Check experience highlights & credentials text
  for (const exp of pool.experience) {
    const text = [exp.title, exp.summary ?? '', ...exp.highlights, ...exp.skillsUsed].join(' ');
    if (extractKnownSkillKeysFromText(text).includes(skillKey)) {
      return {
        status: 'fully_supported',
        snippets: [
          {
            evidenceId: exp.id,
            section: 'experience',
            excerpt: `${exp.title} at ${exp.company}`,
          },
        ],
        explanation: `${displayName} is demonstrated in experience (${exp.title} at ${exp.company}).`,
      };
    }
  }

  for (const cred of pool.credentials) {
    const text = `${cred.name} ${cred.issuer ?? ''}`;
    if (extractKnownSkillKeysFromText(text).includes(skillKey)) {
      return {
        status: 'fully_supported',
        snippets: [
          {
            evidenceId: cred.id,
            section: cred.kind === 'license' ? 'licenses' : 'certifications',
            excerpt: cred.name,
          },
        ],
        explanation: `${displayName} is supported by credential: ${cred.name}.`,
      };
    }
  }

  return {
    status: 'not_evidenced',
    snippets: [],
    explanation: `No direct evidence found for ${displayName}.`,
  };
}

function dedupeSnippets(
  snippets: readonly SupportingEvidenceSnippet[],
  limit = 3,
): SupportingEvidenceSnippet[] {
  const seen = new Set<string>();
  const out: SupportingEvidenceSnippet[] = [];
  for (const s of snippets) {
    if (seen.has(s.evidenceId)) continue;
    seen.add(s.evidenceId);
    out.push(s);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Resolves skill evidence directly first; when a broad capability (e.g. CI/CD,
 * Frontend Development, Backend Development, Full-Stack, Cloud Computing, EHR,
 * CRM, ERP) is not named verbatim, checks strictly one-way specialization rules
 * (`specific tool -> broader capability`) without ever equating sibling tools.
 */
function findSkillEvidence(
  skillKey: string,
  pool: CandidateEvidencePool,
  lookup: Map<string, EvidenceRecord>,
  allowTransferableSkills = false,
): { status: MatchStatus; snippets: SupportingEvidenceSnippet[]; explanation: string } {
  const direct = findDirectSkillEvidence(skillKey, pool, lookup);
  if (direct.status === 'fully_supported' || direct.status === 'partially_supported') {
    return direct;
  }

  const rule = getCapabilityImplicationRule(skillKey);
  const displayName = getSkillDisplayName(skillKey);

  // 1. Direct specialization implication (e.g. GitHub Actions -> CI/CD, React -> Frontend)
  if (rule?.directSkills && rule.directSkills.length > 0) {
    const matchedFull: Array<{ name: string; snippets: SupportingEvidenceSnippet[] }> = [];
    const matchedPartial: Array<{ name: string; snippets: SupportingEvidenceSnippet[] }> = [];

    for (const childKey of rule.directSkills) {
      const child = findDirectSkillEvidence(childKey, pool, lookup);
      if (child.status === 'fully_supported') {
        matchedFull.push({ name: getSkillDisplayName(childKey), snippets: child.snippets });
      } else if (child.status === 'partially_supported') {
        matchedPartial.push({ name: getSkillDisplayName(childKey), snippets: child.snippets });
      }
    }

    if (matchedFull.length > 0) {
      const names = matchedFull.slice(0, 3).map((m) => m.name);
      return {
        status: 'fully_supported',
        snippets: dedupeSnippets(matchedFull.flatMap((m) => m.snippets)),
        explanation: `${displayName} is evidenced via ${names.join(', ')} (specific specialization).`,
      };
    }
    if (matchedPartial.length > 0) {
      const names = matchedPartial.slice(0, 3).map((m) => m.name);
      return {
        status: 'partially_supported',
        snippets: dedupeSnippets(matchedPartial.flatMap((m) => m.snippets)),
        explanation: `${displayName} is partially evidenced via ${names.join(', ')} (currently learning).`,
      };
    }
  }

  // 2. Multi-group capability (e.g. Full-Stack = Frontend + Backend)
  if (rule?.multiToolGroups && rule.multiToolGroups.length > 0) {
    const satisfiedGroups: Array<{
      label: string;
      names: string[];
      snippets: SupportingEvidenceSnippet[];
      fully: boolean;
    }> = [];
    const missingLabels: string[] = [];

    for (const group of rule.multiToolGroups) {
      let groupFully = false;
      const groupNames: string[] = [];
      const groupSnippets: SupportingEvidenceSnippet[] = [];

      for (const childKey of group.skills) {
        const child = findDirectSkillEvidence(childKey, pool, lookup);
        if (child.status === 'fully_supported' || child.status === 'partially_supported') {
          if (child.status === 'fully_supported') groupFully = true;
          groupNames.push(getSkillDisplayName(childKey));
          groupSnippets.push(...child.snippets);
        }
      }

      if (groupNames.length > 0) {
        satisfiedGroups.push({
          label: group.label,
          names: groupNames.slice(0, 2),
          snippets: groupSnippets,
          fully: groupFully,
        });
      } else {
        missingLabels.push(group.label);
      }
    }

    if (satisfiedGroups.length === rule.multiToolGroups.length) {
      const allFully = satisfiedGroups.every((g) => g.fully);
      const summary = satisfiedGroups
        .map((g) => `${g.label} (${g.names.join(', ')})`)
        .join(' and ');
      return {
        status: allFully ? 'fully_supported' : 'partially_supported',
        snippets: dedupeSnippets(satisfiedGroups.flatMap((g) => g.snippets)),
        explanation: `${displayName} is evidenced across ${summary}.`,
      };
    }

    if (satisfiedGroups.length > 0) {
      const summary = satisfiedGroups.map((g) => `${g.label} (${g.names.join(', ')})`).join(', ');
      return {
        status: 'partially_supported',
        snippets: dedupeSnippets(satisfiedGroups.flatMap((g) => g.snippets)),
        explanation: `Partial ${displayName} evidence via ${summary}; ${missingLabels.join(', ')} evidence was not found.`,
      };
    }
  }

  // 3. Broad umbrella capability (e.g. DevOps: 1 tool -> partial, 2+ distinct tools -> full)
  if (rule?.umbrellaSkills && rule.umbrellaSkills.length > 0) {
    const matchedFull: Array<{ name: string; snippets: SupportingEvidenceSnippet[] }> = [];
    const matchedPartial: Array<{ name: string; snippets: SupportingEvidenceSnippet[] }> = [];

    for (const childKey of rule.umbrellaSkills) {
      const child = findDirectSkillEvidence(childKey, pool, lookup);
      if (child.status === 'fully_supported') {
        matchedFull.push({ name: getSkillDisplayName(childKey), snippets: child.snippets });
      } else if (child.status === 'partially_supported') {
        matchedPartial.push({ name: getSkillDisplayName(childKey), snippets: child.snippets });
      }
    }

    if (matchedFull.length >= 2) {
      const names = matchedFull.slice(0, 3).map((m) => m.name);
      return {
        status: 'fully_supported',
        snippets: dedupeSnippets(matchedFull.flatMap((m) => m.snippets)),
        explanation: `${displayName} is evidenced across multiple tools (${names.join(', ')}).`,
      };
    }
    const combined = [...matchedFull, ...matchedPartial];
    if (combined.length > 0) {
      const names = combined.slice(0, 2).map((m) => m.name);
      return {
        status: 'partially_supported',
        snippets: dedupeSnippets(combined.flatMap((m) => m.snippets)),
        explanation: `${displayName} is partially evidenced via ${names.join(', ')}.`,
      };
    }
  }

  // 4. Optional transparent transferable sibling partial credit (e.g. React -> Angular,
  // PyTorch -> TensorFlow, AWS -> GCP). Strictly capped at `partially_supported` (0.5x),
  // requires verified `fully_supported` evidence on a same-family sibling, and NEVER
  // applies to regulated licenses or distinct programming languages.
  if (allowTransferableSkills) {
    const family = getTransferableSkillFamily(skillKey);
    if (family) {
      const matchedSiblings: Array<{ name: string; snippets: SupportingEvidenceSnippet[] }> = [];
      for (const siblingKey of family.skills) {
        if (siblingKey === skillKey) continue;
        const sibling = findDirectSkillEvidence(siblingKey, pool, lookup);
        if (sibling.status === 'fully_supported') {
          matchedSiblings.push({
            name: getSkillDisplayName(siblingKey),
            snippets: sibling.snippets,
          });
        }
      }
      if (matchedSiblings.length > 0) {
        const names = matchedSiblings.slice(0, 2).map((m) => m.name);
        return {
          status: 'partially_supported',
          snippets: dedupeSnippets(matchedSiblings.flatMap((m) => m.snippets)),
          explanation: `Transferable partial match: No direct ${displayName} evidence, but you have ${names.join(', ')} (${family.label}).`,
        };
      }
    }
  }

  return direct;
}

function evaluateEducationRequirement(
  req: AtomicRequirement,
  pool: CandidateEvidencePool,
  lookup: Map<string, EvidenceRecord>,
): { status: MatchStatus; snippets: SupportingEvidenceSnippet[]; explanation: string } {
  const requiredLevel = req.constraints.requiredDegreeLevel!;
  const requiredRank = DEGREE_RANK[requiredLevel];

  let bestRank = 0;
  let bestEdu: EducationItem | null = null;

  for (const edu of pool.education) {
    let rank = edu.degreeLevel ? DEGREE_RANK[edu.degreeLevel] : 0;
    if (rank === 0) {
      const text = `${edu.degree ?? ''} ${edu.institution} ${edu.fieldOfStudy ?? ''}`;
      if (/\b(doctorate|doctoral)\b/i.test(text) || /\bPh\.?D\.?\b/.test(text)) rank = 5;
      else if (/\b(master|MBA|MSN)\b/i.test(text) || /\b(M\.S\.|M\.A\.)\b/.test(text)) rank = 4;
      else if (/\b(bachelor|BSN)\b/i.test(text) || /\b(B\.S\.|B\.A\.)\b/.test(text)) rank = 3;
      else if (/\b(associate|ADN)\b/i.test(text) || /\b(A\.S\.|A\.A\.)\b/.test(text)) rank = 2;
    }
    if (rank > bestRank) {
      bestRank = rank;
      bestEdu = edu;
    }
  }

  if (bestEdu && bestRank >= requiredRank) {
    const snippets = resolveSnippets(bestEdu.evidenceIds, lookup, {
      evidenceId: bestEdu.id,
      section: 'education',
      excerpt: [bestEdu.degree, bestEdu.fieldOfStudy, bestEdu.institution]
        .filter(Boolean)
        .join(' — '),
    });
    return {
      status: 'fully_supported',
      snippets,
      explanation: `Education record satisfies ${requiredLevel} degree requirement.`,
    };
  }

  if (bestEdu && bestRank > 0 && bestRank === requiredRank - 1) {
    const snippets = resolveSnippets(bestEdu.evidenceIds, lookup, {
      evidenceId: bestEdu.id,
      section: 'education',
      excerpt: [bestEdu.degree, bestEdu.institution].filter(Boolean).join(' — '),
    });
    return {
      status: 'partially_supported',
      snippets,
      explanation: `Recorded education is one level below ${requiredLevel}.`,
    };
  }

  return {
    status: 'not_evidenced',
    snippets: [],
    explanation: `No ${requiredLevel} degree or higher found.`,
  };
}

function evaluateCredentialRequirement(
  req: AtomicRequirement,
  pool: CandidateEvidencePool,
  lookup: Map<string, EvidenceRecord>,
  referenceDate: string,
): { status: MatchStatus; snippets: SupportingEvidenceSnippet[]; explanation: string } {
  const targetName = req.constraints.requiredCredentialNames[0]!;
  const targetCanon = canonicalizeSkillName(targetName);

  for (const cred of pool.credentials) {
    const credCanon = canonicalizeSkillName(cred.name);
    const matched =
      credCanon === targetCanon ||
      textContainsSkillTerm(cred.name, targetName) ||
      textContainsSkillTerm(targetName, cred.name);

    if (!matched) continue;

    const snippets = resolveSnippets(cred.evidenceIds, lookup, {
      evidenceId: cred.id,
      section: cred.kind === 'license' ? 'licenses' : 'certifications',
      excerpt: [cred.name, cred.jurisdiction].filter(Boolean).join(' — '),
    });

    const normalizedExpiry =
      cred.expirationDate && cred.expirationDate.length === 4
        ? `${cred.expirationDate}-12`
        : cred.expirationDate?.slice(0, 7);

    if (normalizedExpiry && normalizedExpiry < referenceDate.slice(0, 7)) {
      return {
        status: 'partially_supported',
        snippets,
        explanation: `${cred.name} is listed but expired (${cred.expirationDate}).`,
      };
    }

    return {
      status: 'fully_supported',
      snippets,
      explanation: `Active credential matched: ${cred.name}.`,
    };
  }

  return {
    status: 'not_evidenced',
    snippets: [],
    explanation: `No matching credential found for ${targetName}.`,
  };
}

export interface DeterministicMatcherOptions {
  allowTransferableSkills?: boolean;
}

export function evaluateRequirementsDeterministically(
  requirements: readonly AtomicRequirement[],
  pool: CandidateEvidencePool,
  referenceDate: string,
  options: DeterministicMatcherOptions = {},
): RequirementEvaluation[] {
  const allowTransferableSkills = Boolean(options.allowTransferableSkills);
  const lookup = buildEvidenceLookup(pool);
  const expSummary = calculateNonOverlappingExperienceYears(pool.experience, referenceDate);

  const results: RequirementEvaluation[] = [];

  for (const req of requirements) {
    // Eligibility requirements are evaluated separately, not in the numerical fit score.
    if (req.category === 'eligibility') continue;

    // 1. Degree requirement
    if (req.constraints.requiredDegreeLevel) {
      const edu = evaluateEducationRequirement(req, pool, lookup);
      results.push({
        requirementId: req.id,
        category: req.category,
        priority: req.priority,
        description: req.normalizedDescription,
        sourceText: req.sourceText,
        status: edu.status,
        supportingEvidenceIds: edu.snippets.map((s) => s.evidenceId),
        supportingExcerpts: edu.snippets,
        explanation: edu.explanation,
        method: 'deterministic',
        isNarrativeResponsibility: false,
      });
      continue;
    }

    // 2. Credential / License requirement
    if (req.constraints.requiredCredentialNames.length > 0) {
      const cred = evaluateCredentialRequirement(req, pool, lookup, referenceDate);
      results.push({
        requirementId: req.id,
        category: req.category,
        priority: req.priority,
        description: req.normalizedDescription,
        sourceText: req.sourceText,
        status: cred.status,
        supportingEvidenceIds: cred.snippets.map((s) => s.evidenceId),
        supportingExcerpts: cred.snippets,
        explanation: cred.explanation,
        method: 'deterministic',
        isNarrativeResponsibility: false,
      });
      continue;
    }

    // 3. Years-of-experience requirement
    if (req.constraints.minYearsExperience !== undefined) {
      const needed = req.constraints.minYearsExperience;
      const expSnippets: SupportingEvidenceSnippet[] = pool.experience.slice(0, 3).map((e) => ({
        evidenceId: e.evidenceIds[0] ?? e.id,
        section: 'experience',
        excerpt: `${e.title} at ${e.company} (${e.startDate}–${e.isCurrent ? 'Present' : (e.endDate ?? '?')})`,
      }));

      let status: MatchStatus = 'not_evidenced';
      let explanation = `Requires ${needed}+ years; ${expSummary.years} non-overlapping years recorded.`;
      if (pool.experience.length === 0) {
        status = 'unknown';
        explanation = `Requires ${needed}+ years, but no dated employment history is recorded.`;
      } else if (expSummary.years >= needed) {
        status = 'fully_supported';
        explanation = `${expSummary.years} non-overlapping years of experience meets ${needed}+ year requirement.`;
      } else if (expSummary.years >= needed * 0.6) {
        status = 'partially_supported';
        explanation = `${expSummary.years} non-overlapping years recorded (below ${needed}+ year target).`;
      }

      results.push({
        requirementId: req.id,
        category: req.category,
        priority: req.priority,
        description: req.normalizedDescription,
        sourceText: req.sourceText,
        status,
        supportingEvidenceIds:
          status === 'not_evidenced' || status === 'unknown'
            ? []
            : expSnippets.map((s) => s.evidenceId),
        supportingExcerpts: status === 'not_evidenced' || status === 'unknown' ? [] : expSnippets,
        explanation,
        limitations: expSummary.approximate
          ? 'Some experience entries specify year-only dates; duration is approximate.'
          : undefined,
        method: 'deterministic',
        isNarrativeResponsibility: false,
      });
      continue;
    }

    // 4. Atomic skill requirement
    if (req.constraints.requiredSkillKeys.length > 0) {
      const skillKey = req.constraints.requiredSkillKeys[0]!;
      const skillRes = findSkillEvidence(skillKey, pool, lookup, allowTransferableSkills);
      results.push({
        requirementId: req.id,
        category: req.category,
        priority: req.priority,
        description: req.normalizedDescription,
        sourceText: req.sourceText,
        status: skillRes.status,
        supportingEvidenceIds: skillRes.snippets.map((s) => s.evidenceId),
        supportingExcerpts: skillRes.snippets,
        explanation: skillRes.explanation,
        method: 'deterministic',
        isNarrativeResponsibility: false,
      });
      continue;
    }

    // 5. General responsibility bullet without structured skill/year/degree constraint
    results.push({
      requirementId: req.id,
      category: req.category,
      priority: req.priority,
      description: req.normalizedDescription,
      sourceText: req.sourceText,
      status: 'unknown',
      supportingEvidenceIds: [],
      supportingExcerpts: [],
      explanation:
        'Open-ended responsibility cannot be verified deterministically without semantic or AI review.',
      limitations: 'Reported as unknown rather than penalized.',
      method: 'deterministic',
      isNarrativeResponsibility: true,
    });
  }

  return results;
}

const DOD_CLEARANCE_RANK: Partial<Record<SecurityClearanceLevel, number>> = {
  none: 0,
  public_trust: 1,
  secret: 2,
  top_secret: 3,
  ts_sci: 4,
  ts_sci_ci_poly: 5,
  ts_sci_full_poly: 6,
};

const DOE_CLEARANCE_RANK: Partial<Record<SecurityClearanceLevel, number>> = {
  none: 0,
  doe_l: 1,
  doe_q: 2,
};

function satisfiesClearanceLevel(
  held: SecurityClearanceLevel,
  required: SecurityClearanceLevel,
): 'yes' | 'no' | 'review' {
  if (required === 'none') return 'yes';
  if (held === 'none') return 'no';
  if (required === 'other') {
    return 'review';
  }
  if (held === required) return 'yes';
  if (held === 'other') return 'review';

  const heldDod = DOD_CLEARANCE_RANK[held];
  const reqDod = DOD_CLEARANCE_RANK[required];
  if (heldDod !== undefined && reqDod !== undefined) {
    return heldDod >= reqDod ? 'yes' : 'no';
  }

  const heldDoe = DOE_CLEARANCE_RANK[held];
  const reqDoe = DOE_CLEARANCE_RANK[required];
  if (heldDoe !== undefined && reqDoe !== undefined) {
    return heldDoe >= reqDoe ? 'yes' : 'no';
  }

  // Cross-agency (DOE vs DoD) clearances may be reciprocal depending on agency — flag for review.
  return 'review';
}

/**
 * Evaluates eligibility separately from the numerical fit score.
 * Product invariant: Sensitive work authorization, clearance, age, and export-control
 * eligibility are NEVER inferred from a resume.
 */
export function evaluateEligibility(
  job: JobSnapshot,
  preferences: JobPreferences | null,
): EligibilityEvaluation {
  const findings: EligibilityFinding[] = [];
  const eligibilityReqs = job.requirements.filter((r) => r.category === 'eligibility');

  for (const req of eligibilityReqs) {
    if (req.constraints.sponsorshipProhibited) {
      const country = req.constraints.workAuthCountry ?? 'US';
      const userAuth = preferences?.workAuthorization.find((w) => w.countryCode === country);
      if (!userAuth) {
        findings.push({
          requirementId: req.id,
          status: 'potential_conflict_review',
          summary: 'Visa sponsorship restriction',
          sourceText: req.sourceText,
          reason: `Job states no visa sponsorship is available, and your ${country} work authorization is not configured in Job Preferences.`,
        });
      } else if (userAuth.requiresSponsorship) {
        findings.push({
          requirementId: req.id,
          status: 'confirmed_conflict',
          summary: 'Visa sponsorship conflict',
          sourceText: req.sourceText,
          reason: `Job states no visa sponsorship is available, while your preferences indicate sponsorship is required for ${country}.`,
        });
      } else if (!userAuth.authorized) {
        findings.push({
          requirementId: req.id,
          status: 'confirmed_conflict',
          summary: 'Work authorization conflict',
          sourceText: req.sourceText,
          reason: `Your preferences indicate you are not authorized to work in ${country}.`,
        });
      }
      continue;
    }

    if (req.constraints.workAuthCountry) {
      const country = req.constraints.workAuthCountry;
      const userAuth = preferences?.workAuthorization.find((w) => w.countryCode === country);
      if (!userAuth) {
        findings.push({
          requirementId: req.id,
          status: 'potential_conflict_review',
          summary: `${country} work authorization required`,
          sourceText: req.sourceText,
          reason: `Configure ${country} work authorization in Job Preferences to verify automatically.`,
        });
      } else if (!userAuth.authorized) {
        findings.push({
          requirementId: req.id,
          status: 'confirmed_conflict',
          summary: `${country} work authorization conflict`,
          sourceText: req.sourceText,
          reason: `Your preferences indicate you are not authorized to work in ${country}.`,
        });
      }
      continue;
    }

    if (req.constraints.requiredClearanceLevel) {
      const reqLevel = req.constraints.requiredClearanceLevel;
      const reqLabel =
        reqLevel === 'other'
          ? 'Security clearance'
          : `${SECURITY_CLEARANCE_LEVEL_LABELS[reqLevel]} clearance`;
      const mustBeActive = Boolean(req.constraints.clearanceMustBeActive);
      const userClearance = preferences?.securityClearance;

      if (!userClearance) {
        findings.push({
          requirementId: req.id,
          status: 'potential_conflict_review',
          summary: req.normalizedDescription,
          sourceText: req.sourceText,
          reason: `Configure Security Clearance in Job Preferences to check this ${reqLabel} requirement automatically.`,
        });
        continue;
      }

      const conflictStatus =
        req.priority === 'preferred' ? 'potential_conflict_review' : 'confirmed_conflict';

      if (userClearance.status === 'not_eligible') {
        findings.push({
          requirementId: req.id,
          status: conflictStatus,
          summary: `${reqLabel} ${req.priority === 'preferred' ? 'preferred' : 'conflict'}`,
          sourceText: req.sourceText,
          reason: `Posting ${req.priority === 'preferred' ? 'prefers' : 'requires'} ${reqLabel}, while your preferences indicate you are not eligible for a security clearance.`,
        });
        continue;
      }

      const levelCheck = satisfiesClearanceLevel(userClearance.level, reqLevel);
      const heldLabel = SECURITY_CLEARANCE_LEVEL_LABELS[userClearance.level];
      const statusLabel = SECURITY_CLEARANCE_STATUS_LABELS[userClearance.status];

      if (mustBeActive) {
        if (userClearance.status === 'active' && levelCheck === 'yes') {
          continue;
        }
        if (userClearance.status === 'active' && levelCheck === 'review') {
          findings.push({
            requirementId: req.id,
            status: 'potential_conflict_review',
            summary: `Verify ${reqLabel} reciprocity`,
            sourceText: req.sourceText,
            reason: `You hold an active ${heldLabel} clearance; verify whether the employer accepts it for ${reqLabel}.`,
          });
          continue;
        }
        if (userClearance.status === 'inactive_reinstatable' && levelCheck !== 'no') {
          findings.push({
            requirementId: req.id,
            status: 'potential_conflict_review',
            summary: `Active ${reqLabel} requested`,
            sourceText: req.sourceText,
            reason: `Your ${heldLabel} clearance is marked ${statusLabel}; verify whether reinstatement timing meets this posting's requirement.`,
          });
          continue;
        }
        findings.push({
          requirementId: req.id,
          status: conflictStatus,
          summary: `Active ${reqLabel} ${req.priority === 'preferred' ? 'preferred' : 'required'}`,
          sourceText: req.sourceText,
          reason: `Posting asks for an active ${reqLabel}, while your preferences list ${heldLabel} (${statusLabel}).`,
        });
        continue;
      }

      // Obtainable / eligibility-based clearance requirement
      if (userClearance.status === 'active' && levelCheck === 'yes') {
        continue;
      }
      if (userClearance.status === 'eligible_willing') {
        continue;
      }
      findings.push({
        requirementId: req.id,
        status: 'potential_conflict_review',
        summary: `Verify ${reqLabel} eligibility`,
        sourceText: req.sourceText,
        reason: `Your preferences list ${heldLabel} (${statusLabel}); verify that you can obtain or reactivate ${reqLabel}.`,
      });
      continue;
    }

    if (req.constraints.exportControlRequired) {
      const workAuths = preferences?.workAuthorization ?? [];
      const usExport = workAuths.find(
        (w) =>
          w.countryCode === 'US' &&
          w.exportControlEligible &&
          w.exportControlEligible !== 'unspecified',
      )?.exportControlEligible;
      const exportPref =
        usExport ??
        workAuths.find((w) => w.exportControlEligible && w.exportControlEligible !== 'unspecified')
          ?.exportControlEligible;
      if (!exportPref) {
        findings.push({
          requirementId: req.id,
          status: 'potential_conflict_review',
          summary: 'Export Control (ITAR/EAR) eligibility required',
          sourceText: req.sourceText,
          reason:
            'Configure U.S. Person / Export-Control (ITAR/EAR) status under Work Authorization in Job Preferences to check automatically.',
        });
      } else if (exportPref === 'no') {
        findings.push({
          requirementId: req.id,
          status: req.priority === 'preferred' ? 'potential_conflict_review' : 'confirmed_conflict',
          summary: 'Export Control (ITAR/EAR) conflict',
          sourceText: req.sourceText,
          reason:
            'Posting requires U.S. Person / ITAR/EAR export-control eligibility, while your preferences indicate No.',
        });
      }
      continue;
    }

    if (req.constraints.minimumAgeRequired !== undefined) {
      const minAge = req.constraints.minimumAgeRequired;
      const agePref = preferences?.meetsMinimumAge ?? 'unspecified';
      if (minAge <= 18 && agePref === 'yes') {
        continue;
      }
      if (agePref === 'no') {
        findings.push({
          requirementId: req.id,
          status: 'confirmed_conflict',
          summary: `Minimum age (${minAge}+) conflict`,
          sourceText: req.sourceText,
          reason: `Posting requires applicants to be at least ${minAge} years old, while your preferences indicate under 18.`,
        });
      } else {
        findings.push({
          requirementId: req.id,
          status: 'potential_conflict_review',
          summary: `Minimum age (${minAge}+) required`,
          sourceText: req.sourceText,
          reason:
            minAge > 18
              ? `Posting requires applicants to be at least ${minAge} years old; confirm before applying.`
              : 'Configure minimum legal age confirmation (18+) in Job Preferences to verify automatically.',
        });
      }
      continue;
    }

    if (req.constraints.driversLicenseRequired) {
      const dlPref = preferences?.hasValidDriversLicense ?? 'unspecified';
      if (dlPref === 'yes') {
        continue;
      }
      if (dlPref === 'no') {
        findings.push({
          requirementId: req.id,
          status: req.priority === 'preferred' ? 'potential_conflict_review' : 'confirmed_conflict',
          summary:
            req.priority === 'preferred'
              ? "Valid driver's license preferred"
              : "Valid driver's license conflict",
          sourceText: req.sourceText,
          reason:
            req.priority === 'preferred'
              ? "Posting prefers a valid driver's license, while your preferences indicate No."
              : "Posting requires a valid driver's license, while your preferences indicate No.",
        });
      } else {
        findings.push({
          requirementId: req.id,
          status: 'potential_conflict_review',
          summary: "Valid driver's license required",
          sourceText: req.sourceText,
          reason: "Configure Driver's License status in Job Preferences to verify automatically.",
        });
      }
      continue;
    }

    // Any other explicit eligibility constraint prompts manual review.
    findings.push({
      requirementId: req.id,
      status: 'potential_conflict_review',
      summary: req.normalizedDescription,
      sourceText: req.sourceText,
      reason: 'Verify that you meet this mandatory eligibility requirement before applying.',
    });
  }

  let overall: EligibilityStatus = 'no_known_conflicts';
  if (findings.some((f) => f.status === 'confirmed_conflict')) {
    overall = 'confirmed_conflict';
  } else if (findings.some((f) => f.status === 'potential_conflict_review')) {
    overall = 'potential_conflict_review';
  }

  return { status: overall, findings };
}
