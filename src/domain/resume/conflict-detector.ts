import type {
  CredentialItem,
  EducationItem,
  ExperienceItem,
  MasterProfile,
  SkillRecord,
} from '../profile/schemas';
import { extractContactHintsFromText, type DetectedContactHints } from './heuristic-extractor';
import type { ResumeRecord } from './schemas';

export type ProfileConflictField =
  'contact.email' | 'contact.phone' | 'links.linkedin' | 'links.github';

export interface ProfileFieldConflict {
  field: ProfileConflictField;
  label: string;
  masterValue: string | null;
  resumeValue: string;
  kind: 'conflict' | 'new_value';
}

export interface ProfileMergePreview {
  contactChanges: ProfileFieldConflict[];
  newSkills: SkillRecord[];
}

export interface ExperienceBulletMerge {
  masterExperienceId: string;
  company: string;
  title: string;
  newHighlights: string[];
}

export interface FullResumeMergePreview {
  resumeId: string;
  resumeName: string;
  contactChanges: ProfileFieldConflict[];
  summaryChange: {
    masterValue: string | null;
    resumeValue: string;
    kind: 'new_value' | 'conflict';
  } | null;
  newSkills: SkillRecord[];
  newExperience: ExperienceItem[];
  experienceBulletMerges: ExperienceBulletMerge[];
  newEducation: EducationItem[];
  newCredentials: CredentialItem[];
}

export interface FullResumeMergeSelection {
  contactFields: ReadonlySet<ProfileConflictField>;
  includeSummary: boolean;
  skillKeys: ReadonlySet<string>;
  experienceIds: ReadonlySet<string>;
  bulletMergeMasterIds: ReadonlySet<string>;
  educationIds: ReadonlySet<string>;
  credentialIds: ReadonlySet<string>;
}

function normalizeComparable(value: string | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function experienceMatchKey(exp: Pick<ExperienceItem, 'company' | 'title'>): string {
  return `${normalizeComparable(exp.company)}|${normalizeComparable(exp.title)}`;
}

function educationMatchKey(ed: Pick<EducationItem, 'institution' | 'degree'>): string {
  return `${normalizeComparable(ed.institution)}|${normalizeComparable(ed.degree)}`;
}

function credentialMatchKey(c: Pick<CredentialItem, 'name'>): string {
  return normalizeComparable(c.name);
}

/**
 * Compares facts detected in a newly imported resume against the verified
 * Master Profile so the user explicitly decides whether to update the Master
 * Profile. Never mutates Master Profile automatically.
 */
export function detectMasterProfileConflicts(
  master: MasterProfile,
  detectedContact: DetectedContactHints,
  resumeSkills: readonly SkillRecord[],
): ProfileMergePreview {
  const contactChanges: ProfileFieldConflict[] = [];

  const checks: Array<{
    field: ProfileConflictField;
    label: string;
    masterVal: string | undefined;
    resumeVal: string | undefined;
  }> = [
    {
      field: 'contact.email',
      label: 'Email',
      masterVal: master.contact.email || undefined,
      resumeVal: detectedContact.email,
    },
    {
      field: 'contact.phone',
      label: 'Phone',
      masterVal: master.contact.phone,
      resumeVal: detectedContact.phone,
    },
    {
      field: 'links.linkedin',
      label: 'LinkedIn URL',
      masterVal: master.links.linkedin || undefined,
      resumeVal: detectedContact.linkedin,
    },
    {
      field: 'links.github',
      label: 'GitHub URL',
      masterVal: master.links.github || undefined,
      resumeVal: detectedContact.github,
    },
  ];

  for (const check of checks) {
    if (!check.resumeVal) continue;
    const normMaster = normalizeComparable(check.masterVal);
    const normResume = normalizeComparable(check.resumeVal);
    if (normMaster === normResume) continue;

    contactChanges.push({
      field: check.field,
      label: check.label,
      masterValue: check.masterVal ?? null,
      resumeValue: check.resumeVal,
      kind: normMaster ? 'conflict' : 'new_value',
    });
  }

  const existingSkillKeys = new Set(master.skills.map((s) => s.normalizedKey.toLowerCase()));
  const newSkills = resumeSkills.filter(
    (s) => s.normalizedKey && !existingSkillKeys.has(s.normalizedKey.toLowerCase()),
  );

  return { contactChanges, newSkills };
}

export function applySelectedProfileMerges(
  master: MasterProfile,
  preview: ProfileMergePreview,
  selectedContactFields: ReadonlySet<ProfileConflictField>,
  includeNewSkills: boolean,
  now = new Date().toISOString(),
): MasterProfile {
  const next: MasterProfile = {
    ...master,
    contact: { ...master.contact },
    links: { ...master.links, other: [...master.links.other] },
    skills: [...master.skills],
    updatedAt: now,
  };

  for (const change of preview.contactChanges) {
    if (!selectedContactFields.has(change.field)) continue;
    switch (change.field) {
      case 'contact.email':
        next.contact.email = change.resumeValue;
        break;
      case 'contact.phone':
        next.contact.phone = change.resumeValue;
        break;
      case 'links.linkedin':
        next.links.linkedin = change.resumeValue;
        break;
      case 'links.github':
        next.links.github = change.resumeValue;
        break;
    }
  }

  if (includeNewSkills && preview.newSkills.length > 0) {
    const existingKeys = new Set(next.skills.map((s) => s.normalizedKey.toLowerCase()));
    for (const skill of preview.newSkills) {
      if (existingKeys.has(skill.normalizedKey.toLowerCase())) continue;
      existingKeys.add(skill.normalizedKey.toLowerCase());
      next.skills.push({
        ...skill,
        id: `sk_master_${crypto.randomUUID().slice(0, 8)}`,
        provenance: 'user_confirmed',
        // Never copy resume-scoped ev_res_* IDs into MasterProfile to preserve isolation.
        evidenceIds: [],
      });
    }
  }

  return next;
}

/**
 * Builds a complete, selective diff between a saved ResumeRecord and the
 * Master Profile covering Contact, Summary, Skills, Experience (with smart
 * dedupe + opt-in bullet append on matching roles), Education, and Credentials.
 */
export function buildFullResumeToMasterMergePreview(
  master: MasterProfile,
  resume: ResumeRecord,
): FullResumeMergePreview {
  const contactHints = extractContactHintsFromText(resume.extractedText);
  const basePreview = detectMasterProfileConflicts(master, contactHints, resume.structured.skills);

  // Summary diff
  const resumeSummary = resume.structured.summary?.trim();
  const masterSummary = master.summary?.trim();
  const summaryChange =
    resumeSummary && normalizeComparable(resumeSummary) !== normalizeComparable(masterSummary)
      ? {
          masterValue: masterSummary || null,
          resumeValue: resumeSummary,
          kind: (masterSummary ? 'conflict' : 'new_value') as 'conflict' | 'new_value',
        }
      : null;

  // Experience dedupe + smart bullet append for matching Company + Title
  const masterExpByKey = new Map<string, ExperienceItem>();
  for (const exp of master.experience) {
    masterExpByKey.set(experienceMatchKey(exp), exp);
  }
  const newExperience: ExperienceItem[] = [];
  const experienceBulletMerges: ExperienceBulletMerge[] = [];
  const seenNewExpKeys = new Set<string>();

  for (const resExp of resume.structured.experience) {
    if (!resExp.company.trim() && !resExp.title.trim()) continue;
    const key = experienceMatchKey(resExp);
    const matchedMaster = masterExpByKey.get(key);
    if (!matchedMaster) {
      if (!seenNewExpKeys.has(key)) {
        seenNewExpKeys.add(key);
        newExperience.push(resExp);
      }
      continue;
    }

    const existingBullets = new Set(matchedMaster.highlights.map((h) => normalizeComparable(h)));
    const novelBullets = resExp.highlights.filter((h) => {
      const norm = normalizeComparable(h);
      return norm.length > 0 && !existingBullets.has(norm);
    });
    if (novelBullets.length > 0) {
      const existingMerge = experienceBulletMerges.find(
        (m) => m.masterExperienceId === matchedMaster.id,
      );
      if (existingMerge) {
        const mergedSeen = new Set(existingMerge.newHighlights.map((h) => normalizeComparable(h)));
        for (const b of novelBullets) {
          if (!mergedSeen.has(normalizeComparable(b))) {
            mergedSeen.add(normalizeComparable(b));
            existingMerge.newHighlights.push(b);
          }
        }
      } else {
        experienceBulletMerges.push({
          masterExperienceId: matchedMaster.id,
          company: matchedMaster.company,
          title: matchedMaster.title,
          newHighlights: [...novelBullets],
        });
      }
    }
  }

  // Education dedupe by Institution + Degree
  const masterEduKeys = new Set(master.education.map((e) => educationMatchKey(e)));
  const seenNewEdu = new Set<string>();
  const newEducation: EducationItem[] = [];
  for (const ed of resume.structured.education) {
    if (!ed.institution.trim()) continue;
    const key = educationMatchKey(ed);
    if (masterEduKeys.has(key) || seenNewEdu.has(key)) continue;
    seenNewEdu.add(key);
    newEducation.push(ed);
  }

  // Credentials dedupe by normalized name
  const masterCredKeys = new Set(master.credentials.map((c) => credentialMatchKey(c)));
  const seenNewCred = new Set<string>();
  const newCredentials: CredentialItem[] = [];
  for (const c of resume.structured.credentials) {
    if (!c.name.trim()) continue;
    const key = credentialMatchKey(c);
    if (masterCredKeys.has(key) || seenNewCred.has(key)) continue;
    seenNewCred.add(key);
    newCredentials.push(c);
  }

  return {
    resumeId: resume.id,
    resumeName: resume.name,
    contactChanges: basePreview.contactChanges,
    summaryChange,
    newSkills: basePreview.newSkills,
    newExperience,
    experienceBulletMerges,
    newEducation,
    newCredentials,
  };
}

/**
 * Applies ONLY user-approved sections from a FullResumeMergePreview to the
 * Master Profile, generating fresh Master Profile IDs and preserving strict
 * isolation from resume-scoped evidence IDs.
 */
export function applyFullResumeToMasterMerge(
  master: MasterProfile,
  preview: FullResumeMergePreview,
  selection: FullResumeMergeSelection,
  now = new Date().toISOString(),
): MasterProfile {
  const next: MasterProfile = {
    ...master,
    contact: { ...master.contact },
    links: { ...master.links, other: [...master.links.other] },
    skills: [...master.skills],
    experience: master.experience.map((e) => ({
      ...e,
      highlights: [...e.highlights],
      skillsUsed: [...e.skillsUsed],
      evidenceIds: [...e.evidenceIds],
    })),
    education: [...master.education],
    credentials: [...master.credentials],
    updatedAt: now,
  };

  for (const change of preview.contactChanges) {
    if (!selection.contactFields.has(change.field)) continue;
    switch (change.field) {
      case 'contact.email':
        next.contact.email = change.resumeValue;
        break;
      case 'contact.phone':
        next.contact.phone = change.resumeValue;
        break;
      case 'links.linkedin':
        next.links.linkedin = change.resumeValue;
        break;
      case 'links.github':
        next.links.github = change.resumeValue;
        break;
    }
  }

  if (selection.includeSummary && preview.summaryChange) {
    next.summary = preview.summaryChange.resumeValue;
  }

  // Merge selected skills
  const existingSkillKeys = new Set(next.skills.map((s) => s.normalizedKey.toLowerCase()));
  for (const skill of preview.newSkills) {
    if (!selection.skillKeys.has(skill.normalizedKey)) continue;
    if (existingSkillKeys.has(skill.normalizedKey.toLowerCase())) continue;
    existingSkillKeys.add(skill.normalizedKey.toLowerCase());
    next.skills.push({
      ...skill,
      id: `sk_master_${crypto.randomUUID().slice(0, 8)}`,
      provenance: 'user_confirmed',
      evidenceIds: [],
    });
  }

  // Append selected new experience entries
  for (const exp of preview.newExperience) {
    if (!selection.experienceIds.has(exp.id)) continue;
    next.experience.push({
      ...exp,
      id: `exp_master_${crypto.randomUUID().slice(0, 8)}`,
      evidenceIds: [],
    });
  }

  // Append selected novel bullets onto matching existing Master Profile roles (never deletes existing bullets)
  for (const merge of preview.experienceBulletMerges) {
    if (!selection.bulletMergeMasterIds.has(merge.masterExperienceId)) continue;
    const target = next.experience.find((e) => e.id === merge.masterExperienceId);
    if (!target) continue;
    const existing = new Set(target.highlights.map((h) => normalizeComparable(h)));
    for (const bullet of merge.newHighlights) {
      if (!existing.has(normalizeComparable(bullet))) {
        existing.add(normalizeComparable(bullet));
        target.highlights.push(bullet);
      }
    }
  }

  // Append selected new education entries
  for (const ed of preview.newEducation) {
    if (!selection.educationIds.has(ed.id)) continue;
    next.education.push({
      ...ed,
      id: `edu_master_${crypto.randomUUID().slice(0, 8)}`,
      evidenceIds: [],
    });
  }

  // Append selected new credentials
  for (const cred of preview.newCredentials) {
    if (!selection.credentialIds.has(cred.id)) continue;
    next.credentials.push({
      ...cred,
      id: `cred_master_${crypto.randomUUID().slice(0, 8)}`,
      evidenceIds: [],
    });
  }

  return next;
}
