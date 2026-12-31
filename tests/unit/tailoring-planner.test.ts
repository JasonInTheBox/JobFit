import { describe, expect, it } from 'vitest';
import { extractAtomicRequirements } from '../../src/domain/job/requirement-extractor';
import type { JobSnapshot } from '../../src/domain/job/schemas';
import { createEmptyMasterProfile, type MasterProfile } from '../../src/domain/profile/schemas';
import type { ResumeRecord } from '../../src/domain/resume/schemas';
import { analyzeJobFit } from '../../src/domain/scoring/fit-scorer';
import {
  buildGroundedTailoringPlan,
  buildOfflineCoverLetterOutline,
} from '../../src/domain/tailoring/tailoring-planner';

function makeMasterProfile(): MasterProfile {
  const base = createEmptyMasterProfile('2026-12-30T00:00:00.000Z');
  return {
    ...base,
    skills: [
      {
        id: 'mp_sk_1',
        name: 'TypeScript',
        normalizedKey: 'typescript',
        provenance: 'user_confirmed',
        evidenceIds: ['mp_ev_1'],
      },
      {
        id: 'mp_sk_2',
        name: 'GitHub Actions',
        normalizedKey: 'github actions',
        provenance: 'user_confirmed',
        evidenceIds: ['mp_ev_2'],
      },
      {
        id: 'mp_sk_3',
        name: 'PostgreSQL',
        normalizedKey: 'postgresql',
        provenance: 'user_confirmed',
        evidenceIds: ['mp_ev_3'],
      },
      {
        id: 'mp_sk_4',
        name: 'Docker',
        normalizedKey: 'docker',
        provenance: 'user_confirmed',
        evidenceIds: ['mp_ev_4'],
      },
    ],
    experience: [
      {
        id: 'mp_exp_1',
        company: 'Northwind Systems',
        title: 'Software Engineer',
        startDate: '2022-01',
        isCurrent: true,
        highlights: [
          'Built PostgreSQL schemas and Docker deployment containers for production APIs.',
          'Automated CI/CD pipelines using GitHub Actions.',
        ],
        skillsUsed: ['PostgreSQL', 'Docker', 'GitHub Actions'],
        evidenceIds: ['mp_ev_3', 'mp_ev_4'],
      },
    ],
  };
}

function makeSparseResume(): ResumeRecord {
  return {
    schemaVersion: 1,
    id: 'res_frontend_short',
    name: 'Short Frontend Resume',
    sourceFormat: 'plain_text',
    extractedText:
      'Skills: TypeScript, GitHub Actions\nExperience: Built UI workflows with TypeScript and GitHub Actions.',
    extractionWarnings: [],
    structured: {
      education: [],
      experience: [
        {
          id: 'res_exp_1',
          company: 'Northwind Systems',
          title: 'Software Engineer',
          startDate: '2022-01',
          isCurrent: true,
          highlights: [
            'Built web applications in TypeScript and automated builds in GitHub Actions.',
          ],
          skillsUsed: ['TypeScript', 'GitHub Actions'],
          evidenceIds: ['res_ev_1'],
        },
      ],
      projects: [],
      skills: [
        {
          id: 'res_sk_1',
          name: 'TypeScript',
          normalizedKey: 'typescript',
          provenance: 'user_confirmed',
          evidenceIds: ['res_ev_1'],
        },
        {
          id: 'res_sk_2',
          name: 'GitHub Actions',
          normalizedKey: 'github actions',
          provenance: 'user_confirmed',
          evidenceIds: ['res_ev_2'],
        },
      ],
      credentials: [],
      languages: [],
      achievements: [],
    },
    evidence: [
      {
        id: 'res_ev_1',
        sourceKind: 'resume',
        sourceId: 'res_frontend_short',
        section: 'experience',
        excerpt: 'Built web applications in TypeScript and automated builds in GitHub Actions.',
        provenance: 'user_confirmed',
        verifiedByUser: true,
        updatedAt: '2026-12-30T00:00:00.000Z',
      },
      {
        id: 'res_ev_2',
        sourceKind: 'resume',
        sourceId: 'res_frontend_short',
        section: 'skills',
        excerpt: 'TypeScript, GitHub Actions',
        provenance: 'user_confirmed',
        verifiedByUser: true,
        updatedAt: '2026-12-30T00:00:00.000Z',
      },
    ],
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z',
  };
}

function makeJob(): JobSnapshot {
  const rawDescription = [
    'Required Qualifications:',
    '- Proficiency in TypeScript and PostgreSQL',
    '- Experience with CI/CD pipelines',
    '- Experience with Docker and Kubernetes',
  ].join('\n');

  return {
    schemaVersion: 1,
    id: 'job_tailor_1',
    platform: 'generic',
    extractionMethod: 'manual_paste',
    title: 'Full-Stack Software Engineer',
    company: 'Acme Cloud',
    workArrangement: 'remote',
    employmentType: 'full_time',
    rawDescription,
    requirements: extractAtomicRequirements(rawDescription),
    extractionWarnings: [],
    extractedAt: '2026-12-30T00:00:00.000Z',
  };
}

describe('buildGroundedTailoringPlan', () => {
  it('separates verified Master Profile additions, terminology alignments, and honest gaps without fabrication', () => {
    const master = makeMasterProfile();
    const resume = makeSparseResume();
    const job = makeJob();

    const report = analyzeJobFit({
      job,
      masterProfile: master,
      activeResume: resume,
      preferences: null,
    });

    const plan = buildGroundedTailoringPlan(report, job);
    expect(plan).not.toBeNull();
    if (!plan) return;

    // PostgreSQL & Docker are verified in Master Profile but omitted from Short Frontend Resume.
    const addedTexts = plan.verifiedProfileAdditions.map((a) => a.requirementText.toLowerCase());
    expect(addedTexts.some((t) => t.includes('postgresql'))).toBe(true);
    expect(addedTexts.some((t) => t.includes('docker'))).toBe(true);
    for (const add of plan.verifiedProfileAdditions) {
      expect(add.masterProfileEvidence.length).toBeGreaterThan(0);
    }

    // CI/CD is already proven via GitHub Actions on the active resume → terminology alignment!
    const alignedTexts = plan.terminologyAlignments.map((t) => t.requirementText.toLowerCase());
    expect(alignedTexts.some((t) => t.includes('ci/cd'))).toBe(true);

    // Kubernetes is in NEITHER resume nor Master Profile → honest gap (never fabricated!).
    const gapTexts = plan.honestGaps.map((g) => g.requirementText.toLowerCase());
    expect(gapTexts.some((t) => t.includes('kubernetes'))).toBe(true);
    expect(addedTexts.some((t) => t.includes('kubernetes'))).toBe(false);

    // Potential score lift should be positive since Master Profile covers PostgreSQL + Docker.
    expect(plan.potentialScoreLift).not.toBeNull();
    expect(plan.potentialScoreLift!).toBeGreaterThan(0);

    // Checklist markdown includes all three sections cleanly.
    expect(plan.checklistMarkdown).toContain(
      'Add Verified Qualifications from Your Master Profile',
    );
    expect(plan.checklistMarkdown).toContain('Align Terminology for Already-Proven Qualifications');
    expect(plan.checklistMarkdown).toContain('Unaddressed Gaps (Do NOT Fabricate)');
  });

  it('returns null when no active resume is present in the fit report', () => {
    const master = makeMasterProfile();
    const job = makeJob();

    const report = analyzeJobFit({
      job,
      masterProfile: master,
      activeResume: null,
      preferences: null,
    });

    expect(buildGroundedTailoringPlan(report, job)).toBeNull();
  });

  it('excludes soft-skill clichés and weak local-semantic narrative hits from Clarify Phrasing while deduplicating AI narrative snippets (Q5)', () => {
    const job = makeJob();
    const sharedSnippet = {
      evidenceId: 'ev_shared',
      section: 'experience',
      excerpt: 'Rebuilt public story platform on a 5-person agile team.',
    };
    const report = analyzeJobFit({
      job,
      masterProfile: makeMasterProfile(),
      activeResume: makeSparseResume(),
      preferences: null,
    });
    // Inject synthetic evaluations mimicking soft skills, weak semantic narrative hits,
    // and repeated AI-verified partial narrative hits
    report.resumeFit = {
      ...report.resumeFit!,
      evaluations: [
        {
          requirementId: 'soft_1',
          category: 'other_required',
          priority: 'required',
          description: 'Exceptional verbal and written communication skills.',
          sourceText: 'Exceptional verbal and written communication skills.',
          status: 'partially_supported',
          supportingEvidenceIds: ['ev_shared'],
          supportingExcerpts: [sharedSnippet],
          explanation: 'Partially matched via semantic similarity.',
          method: 'semantic_hybrid',
          isNarrativeResponsibility: true,
        },
        {
          requirementId: 'sem_weak',
          category: 'experience_responsibilities',
          priority: 'unspecified',
          description: 'Participate in client-facing technical discovery workshops.',
          sourceText: 'Participate in client-facing technical discovery workshops.',
          status: 'partially_supported',
          supportingEvidenceIds: ['ev_shared'],
          supportingExcerpts: [sharedSnippet],
          explanation: 'Partially matched via semantic similarity.',
          method: 'semantic_hybrid',
          isNarrativeResponsibility: true,
        },
        {
          requirementId: 'transfer_1',
          category: 'required_skills',
          priority: 'required',
          description: 'TensorFlow',
          sourceText: 'TensorFlow experience',
          status: 'partially_supported',
          supportingEvidenceIds: ['ev_pyt'],
          supportingExcerpts: [
            { evidenceId: 'ev_pyt', section: 'skills', excerpt: 'PyTorch, Python' },
          ],
          explanation:
            'Transferable partial match: No direct TensorFlow evidence, but you have PyTorch (Deep Learning & ML Frameworks).',
          method: 'deterministic',
          isNarrativeResponsibility: false,
        },
        // 3 AI-verified narrative partials citing the same bullet -> capped at 2
        ...['ai_n1', 'ai_n2', 'ai_n3'].map((id, idx) => ({
          requirementId: id,
          category: 'experience_responsibilities' as const,
          priority: 'required' as const,
          description: `Transition AI prototype #${idx + 1} from proof-of-concept to production.`,
          sourceText: `Transition AI prototype #${idx + 1} from proof-of-concept to production.`,
          status: 'partially_supported' as const,
          supportingEvidenceIds: ['ev_shared'],
          supportingExcerpts: [sharedSnippet],
          explanation: `Built production platform; clarify prototype #${idx + 1} rollout scope.`,
          method: 'llm_verified' as const,
          isNarrativeResponsibility: true,
        })),
      ],
    };

    const plan = buildGroundedTailoringPlan(report, job);
    expect(plan).not.toBeNull();
    if (!plan) return;

    const ids = plan.terminologyAlignments.map((t) => t.requirementId);
    // Soft-skill cliché and low-signal semantic-only narrative hit MUST be excluded
    expect(ids).not.toContain('soft_1');
    expect(ids).not.toContain('sem_weak');
    // Transferable sibling skill IS included with tailored non-robotic copy
    expect(ids).toContain('transfer_1');
    expect(
      plan.terminologyAlignments.find((t) => t.requirementId === 'transfer_1')?.suggestion,
    ).toContain('Emphasize the transferable fundamentals');
    // Recycled AI narrative snippet capped at 2
    expect(ids.filter((id) => id.startsWith('ai_n'))).toHaveLength(2);
  });

  it('builds a 100% offline grounded cover letter outline using only verified highlights and honest motivation placeholders', () => {
    const job = makeJob();
    const report = analyzeJobFit({
      job,
      masterProfile: makeMasterProfile(),
      activeResume: makeSparseResume(),
      preferences: null,
    });

    const outline = buildOfflineCoverLetterOutline(report, job);
    expect(outline.jobTitle).toBe('Full-Stack Software Engineer');
    expect(outline.company).toBe('Acme Cloud');
    expect(outline.verifiedHighlights.some((h) => /typescript/i.test(h.requirementText))).toBe(
      true,
    );
    // Unverified gap Kubernetes MUST NOT appear in verified highlights
    expect(outline.verifiedHighlights.some((h) => /kubernetes/i.test(h.requirementText))).toBe(
      false,
    );
    expect(outline.outlineMarkdown).toContain('[Add 1–2 sentences on why Acme Cloud');
  });
});
