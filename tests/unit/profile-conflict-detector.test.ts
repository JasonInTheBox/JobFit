import { describe, expect, it } from 'vitest';
import { createEmptyMasterProfile } from '../../src/domain/profile/schemas';
import {
  applyFullResumeToMasterMerge,
  applySelectedProfileMerges,
  buildFullResumeToMasterMergePreview,
  detectMasterProfileConflicts,
} from '../../src/domain/resume/conflict-detector';
import type { ResumeRecord } from '../../src/domain/resume/schemas';

describe('profile conflict detector', () => {
  it('distinguishes conflicts from new values and only applies user-approved updates', () => {
    const master = createEmptyMasterProfile('2026-12-25T00:00:00.000Z');
    master.contact.email = 'old@example.com';
    master.skills = [
      {
        id: 'sk_1',
        name: 'SQL',
        normalizedKey: 'sql',
        provenance: 'user_confirmed',
        evidenceIds: [],
      },
    ];

    const preview = detectMasterProfileConflicts(
      master,
      {
        email: 'new@example.com',
        phone: '555-010-9999',
        linkedin: 'https://linkedin.com/in/candidate',
      },
      [
        {
          id: 'rsk_1',
          name: 'SQL',
          normalizedKey: 'sql',
          provenance: 'explicit_skill',
          evidenceIds: [],
        },
        {
          id: 'rsk_2',
          name: 'Tableau',
          normalizedKey: 'tableau',
          provenance: 'explicit_skill',
          evidenceIds: [],
        },
      ],
    );

    expect(preview.contactChanges).toHaveLength(3);
    expect(preview.contactChanges.find((c) => c.field === 'contact.email')?.kind).toBe('conflict');
    expect(preview.contactChanges.find((c) => c.field === 'contact.phone')?.kind).toBe('new_value');
    expect(preview.newSkills.map((s) => s.name)).toEqual(['Tableau']);

    // User approves only phone + new skills, keeping existing email unchanged.
    const merged = applySelectedProfileMerges(
      master,
      preview,
      new Set(['contact.phone']),
      true,
      '2026-12-25T01:00:00.000Z',
    );

    expect(merged.contact.email).toBe('old@example.com');
    expect(merged.contact.phone).toBe('555-010-9999');
    expect(merged.links.linkedin).toBeUndefined();
    expect(merged.skills.map((s) => s.normalizedKey)).toEqual(['sql', 'tableau']);
  });

  it('builds a full selective merge preview with experience deduplication and smart bullet append', () => {
    const master = createEmptyMasterProfile('2026-12-30T00:00:00.000Z');
    master.experience = [
      {
        id: 'exp_m1',
        company: 'Acme Corp',
        title: 'Software Engineer',
        startDate: '2022-01',
        isCurrent: true,
        highlights: ['Built REST APIs in TypeScript.'],
        skillsUsed: ['TypeScript'],
        evidenceIds: [],
      },
    ];

    const resume: ResumeRecord = {
      schemaVersion: 1,
      id: 'res_sync_1',
      name: 'Backend Resume',
      sourceFormat: 'docx',
      extractedText: 'alex@example.com\nBackend Engineer',
      extractionWarnings: [],
      structured: {
        summary: 'Backend engineer specializing in distributed APIs.',
        experience: [
          {
            id: 'exp_r1',
            company: 'Acme Corp',
            title: 'Software Engineer',
            startDate: '2022-01',
            isCurrent: true,
            highlights: ['Built REST APIs in TypeScript.', 'Reduced database p95 latency by 40%.'],
            skillsUsed: [],
            evidenceIds: ['ev_res_1'],
          },
          {
            id: 'exp_r2',
            company: 'Startup Labs',
            title: 'Junior Developer',
            startDate: '2020-01',
            endDate: '2021-12',
            isCurrent: false,
            highlights: ['Shipped customer onboarding flows.'],
            skillsUsed: [],
            evidenceIds: ['ev_res_2'],
          },
        ],
        education: [
          {
            id: 'edu_r1',
            institution: 'State University',
            degree: 'B.S. Computer Science',
            degreeLevel: 'bachelor',
            honors: [],
            evidenceIds: ['ev_res_3'],
          },
        ],
        projects: [],
        skills: [
          {
            id: 'sk_r1',
            name: 'PostgreSQL',
            normalizedKey: 'postgresql',
            provenance: 'explicit_skill',
            evidenceIds: ['ev_res_4'],
          },
        ],
        credentials: [
          {
            id: 'cred_r1',
            kind: 'certification',
            name: 'AWS Solutions Architect',
            evidenceIds: [],
          },
        ],
        languages: [],
        achievements: [],
      },
      evidence: [],
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z',
    };

    const preview = buildFullResumeToMasterMergePreview(master, resume);
    expect(preview.contactChanges.map((c) => c.field)).toContain('contact.email');
    expect(preview.summaryChange?.kind).toBe('new_value');
    expect(preview.newSkills.map((s) => s.normalizedKey)).toEqual(['postgresql']);
    // Existing Acme role is deduplicated; only the novel bullet is queued for opt-in append.
    expect(preview.newExperience.map((e) => e.company)).toEqual(['Startup Labs']);
    expect(preview.experienceBulletMerges).toHaveLength(1);
    expect(preview.experienceBulletMerges[0]?.newHighlights).toEqual([
      'Reduced database p95 latency by 40%.',
    ]);
    expect(preview.newEducation).toHaveLength(1);
    expect(preview.newCredentials).toHaveLength(1);

    const merged = applyFullResumeToMasterMerge(master, preview, {
      contactFields: new Set(['contact.email']),
      includeSummary: true,
      skillKeys: new Set(['postgresql']),
      experienceIds: new Set(['exp_r2']),
      bulletMergeMasterIds: new Set(['exp_m1']),
      educationIds: new Set(['edu_r1']),
      credentialIds: new Set(['cred_r1']),
    });

    expect(merged.contact.email).toBe('alex@example.com');
    expect(merged.summary).toContain('distributed APIs');
    expect(merged.experience).toHaveLength(2);
    expect(merged.experience[0]?.highlights).toEqual([
      'Built REST APIs in TypeScript.',
      'Reduced database p95 latency by 40%.',
    ]);
    expect(merged.education).toHaveLength(1);
    expect(merged.credentials).toHaveLength(1);
    // Resume-scoped evidenceIds must never leak into Master Profile
    expect(merged.experience[1]?.evidenceIds).toEqual([]);
    expect(merged.skills[0]?.evidenceIds).toEqual([]);
  });
});
