import { describe, expect, it } from 'vitest';
import { extractAtomicRequirements } from '../../src/domain/job/requirement-extractor';
import type { JobSnapshot } from '../../src/domain/job/schemas';
import {
  calculateNonOverlappingExperienceYears,
  evaluateEligibility,
  type RequirementEvaluation,
} from '../../src/domain/matching/deterministic-matcher';
import {
  createEmptyJobPreferences,
  createEmptyMasterProfile,
} from '../../src/domain/profile/schemas';
import type { ResumeRecord } from '../../src/domain/resume/schemas';
import {
  analyzeJobFit,
  DEFAULT_SCORING_WEIGHTS,
  scorePreferenceFit,
  scoreQualificationFit,
} from '../../src/domain/scoring/fit-scorer';

describe('deterministic experience duration math', () => {
  it('merges overlapping employment intervals without double-counting months', () => {
    const res = calculateNonOverlappingExperienceYears(
      [
        {
          id: 'e1',
          company: 'A',
          title: 'Analyst',
          startDate: '2020-01',
          endDate: '2022-12',
          isCurrent: false,
          highlights: [],
          skillsUsed: [],
          evidenceIds: [],
        },
        {
          id: 'e2',
          company: 'B',
          title: 'Consultant (overlap)',
          startDate: '2021-01',
          endDate: '2021-12',
          isCurrent: false,
          highlights: [],
          skillsUsed: [],
          evidenceIds: [],
        },
      ],
      '2026-01-01',
    );
    expect(res.years).toBe(3);
  });
});

describe('qualification scoring rubric', () => {
  it('redistributes absent category weights and handles unknown coverage + degenerate states', () => {
    // Empty evaluations -> insufficient_data, no division by zero
    const empty = scoreQualificationFit([], DEFAULT_SCORING_WEIGHTS);
    expect(empty.status).toBe('insufficient_data');
    expect(empty.pointScore).toBeNull();
    expect(empty.scoreRange).toBeNull();

    // Mixed known + unknown -> low_coverage range
    const evals: RequirementEvaluation[] = [
      {
        requirementId: 'r1',
        category: 'required_skills',
        priority: 'required',
        description: 'SQL',
        sourceText: 'SQL required',
        status: 'fully_supported',
        supportingEvidenceIds: ['ev_1'],
        supportingExcerpts: [],
        explanation: 'Matched',
        method: 'deterministic',
      },
      {
        requirementId: 'r2',
        category: 'experience_responsibilities',
        priority: 'unspecified',
        description: 'Lead stakeholders',
        sourceText: 'Lead stakeholders',
        status: 'unknown',
        supportingEvidenceIds: [],
        supportingExcerpts: [],
        explanation: 'Unknown',
        method: 'deterministic',
      },
    ];

    const scored = scoreQualificationFit(evals, DEFAULT_SCORING_WEIGHTS);
    expect(scored.status).toBe('low_coverage');
    expect(scored.pointScore).toBe(100);
    expect(scored.scoreRange).not.toBeNull();
    expect(scored.scoreRange![0]).toBeLessThan(scored.scoreRange![1]);
  });
});

describe('preference fit, eligibility & full analyzeJobFit', () => {
  it('never penalizes unconfigured preferences or missing job info and separates eligibility conflicts', () => {
    const jd = `
Requirements
- TypeScript and SQL required
- Kubernetes preferred
- No visa sponsorship available for US roles
`;
    const job: JobSnapshot = {
      schemaVersion: 1,
      id: 'job_1',
      platform: 'generic',
      extractionMethod: 'manual_paste',
      title: 'Senior Backend Engineer',
      workArrangement: 'remote',
      employmentType: 'full_time',
      compensation: { currency: 'EUR', period: 'annual', minAmount: 90000, maxAmount: 110000 },
      rawDescription: jd,
      requirements: extractAtomicRequirements(jd),
      extractionWarnings: [],
      extractedAt: '2026-12-25T00:00:00.000Z',
    };

    // Unconfigured preferences -> score is null, zero penalty
    const emptyPrefs = createEmptyJobPreferences('2026-12-25T00:00:00.000Z');
    const prefEmpty = scorePreferenceFit(job, emptyPrefs);
    expect(prefEmpty.score).toBeNull();
    expect(prefEmpty.evaluatedCount).toBe(0);

    // Configured preferences with currency mismatch (USD vs EUR -> unknown, not mismatch)
    const prefs = createEmptyJobPreferences('2026-12-25T00:00:00.000Z');
    prefs.workArrangements = ['remote'];
    prefs.compensation = { currency: 'USD', period: 'annual', minimum: 100000 };
    prefs.workAuthorization = [{ countryCode: 'US', authorized: true, requiresSponsorship: true }];

    const prefScored = scorePreferenceFit(job, prefs);
    expect(prefScored.score).toBe(100);
    expect(prefScored.unknownCount).toBe(1);

    // Eligibility flags confirmed sponsorship conflict
    const elig = evaluateEligibility(job, prefs);
    expect(elig.status).toBe('confirmed_conflict');

    // Full analyzeJobFit: Master Profile has TypeScript + SQL + Kubernetes;
    // Active Resume only has TypeScript -> Candidate Fit > Resume Fit + suggests adding SQL/Kubernetes!
    const master = createEmptyMasterProfile('2026-12-25T00:00:00.000Z');
    master.skills = [
      {
        id: 'm1',
        name: 'TypeScript',
        normalizedKey: 'typescript',
        provenance: 'user_confirmed',
        evidenceIds: [],
      },
      {
        id: 'm2',
        name: 'SQL',
        normalizedKey: 'sql',
        provenance: 'user_confirmed',
        evidenceIds: [],
      },
      {
        id: 'm3',
        name: 'Kubernetes',
        normalizedKey: 'kubernetes',
        provenance: 'user_confirmed',
        evidenceIds: [],
      },
    ];

    const resume: ResumeRecord = {
      schemaVersion: 1,
      id: 'res_1',
      name: 'Frontend Resume',
      sourceFormat: 'plain_text',
      extractedText: 'TypeScript developer',
      extractionWarnings: [],
      structured: {
        education: [],
        experience: [],
        projects: [],
        skills: [
          {
            id: 'r1',
            name: 'TypeScript',
            normalizedKey: 'typescript',
            provenance: 'explicit_skill',
            evidenceIds: ['ev_1'],
          },
        ],
        credentials: [],
        languages: [],
        achievements: [],
      },
      evidence: [
        {
          id: 'ev_1',
          sourceKind: 'resume',
          sourceId: 'res_1',
          section: 'skills',
          excerpt: 'TypeScript',
          provenance: 'explicit_skill',
          verifiedByUser: true,
          updatedAt: '2026-12-25T00:00:00.000Z',
        },
      ],
      createdAt: '2026-12-25T00:00:00.000Z',
      updatedAt: '2026-12-25T00:00:00.000Z',
    };

    const report1 = analyzeJobFit({
      job,
      activeResume: resume,
      masterProfile: master,
      preferences: prefs,
      referenceDate: '2026-12-25T00:00:00.000Z',
    });
    const report2 = analyzeJobFit({
      job,
      activeResume: resume,
      masterProfile: master,
      preferences: prefs,
      referenceDate: '2026-12-25T00:00:00.000Z',
    });

    expect(report1).toEqual(report2);
    expect(report1.candidateFit.pointScore).toBe(100);
    expect(report1.resumeFit?.pointScore).toBeLessThan(100);
    expect(report1.resumeImprovementSuggestions.length).toBeGreaterThanOrEqual(2);
  });

  it('does not list a skill in skillsToLearn when it is supported on the Active Resume', () => {
    const jd = `
Requirements
- Agile / Scrum experience required
- Rust required
`;
    const job: JobSnapshot = {
      schemaVersion: 1,
      id: 'job_agile',
      platform: 'generic',
      extractionMethod: 'manual_paste',
      workArrangement: 'unknown',
      employmentType: 'unknown',
      rawDescription: jd,
      requirements: extractAtomicRequirements(jd),
      extractionWarnings: [],
      extractedAt: '2026-12-25T00:00:00.000Z',
    };

    const master = createEmptyMasterProfile('2026-12-25T00:00:00.000Z');
    const resume: ResumeRecord = {
      schemaVersion: 1,
      id: 'res_agile',
      name: 'Agile Resume',
      sourceFormat: 'plain_text',
      extractedText: 'Worked on a 5-person agile team delivering stories.',
      extractionWarnings: [],
      structured: {
        education: [],
        experience: [
          {
            id: 'exp_1',
            company: 'Planet Labs',
            title: 'Engineer',
            startDate: '2023-01',
            isCurrent: true,
            highlights: ['Rebuilt story platform on a 5-person agile team.'],
            skillsUsed: [],
            evidenceIds: ['ev_agile'],
          },
        ],
        projects: [],
        skills: [],
        credentials: [],
        languages: [],
        achievements: [],
      },
      evidence: [
        {
          id: 'ev_agile',
          sourceKind: 'resume',
          sourceId: 'res_agile',
          section: 'experience',
          excerpt: 'Rebuilt story platform on a 5-person agile team.',
          provenance: 'demonstrated_in_experience',
          verifiedByUser: true,
          updatedAt: '2026-12-25T00:00:00.000Z',
        },
      ],
      createdAt: '2026-12-25T00:00:00.000Z',
      updatedAt: '2026-12-25T00:00:00.000Z',
    };

    const report = analyzeJobFit({
      job,
      activeResume: resume,
      masterProfile: master,
      preferences: null,
      referenceDate: '2026-12-25T00:00:00.000Z',
    });

    expect(report.skillsToLearn.some((s) => /agile/i.test(s))).toBe(false);
    expect(report.skillsToLearn.some((s) => /rust/i.test(s))).toBe(true);
  });

  it('scores targetExperienceYears range with exact match, ±1 yr partial buffer, mismatch, and open-ended max', () => {
    const makeJobWithYears = (years: number): JobSnapshot => ({
      schemaVersion: 1,
      id: `job_yrs_${years}`,
      platform: 'generic',
      extractionMethod: 'manual_paste',
      workArrangement: 'unknown',
      employmentType: 'unknown',
      rawDescription: `Requirements:\n- ${years}+ years of experience`,
      requirements: extractAtomicRequirements(`Requirements:\n- ${years}+ years of experience`),
      extractionWarnings: [],
      extractedAt: '2026-12-30T00:00:00.000Z',
    });

    const prefs = createEmptyJobPreferences('2026-12-30T00:00:00.000Z');
    prefs.targetExperienceYears = { min: 1, max: 3 };

    const getExpDim = (years: number) =>
      scorePreferenceFit(makeJobWithYears(years), prefs).breakdown.find(
        (b) => b.dimension === 'experienceYears',
      );

    expect(getExpDim(2)?.status).toBe('match');
    expect(getExpDim(4)?.status).toBe('partial'); // within +1 yr
    expect(getExpDim(0)?.status).toBe('partial'); // within -1 yr
    expect(getExpDim(6)?.status).toBe('mismatch');

    // Open-ended upper bound (15+ represented as max: null)
    prefs.targetExperienceYears = { min: 5, max: null };
    expect(getExpDim(12)?.status).toBe('match');
    expect(getExpDim(4)?.status).toBe('partial');
    expect(getExpDim(2)?.status).toBe('mismatch');
  });

  it('evaluates Security Clearance hierarchy, ITAR export control, minimum age, and driver license eligibility', () => {
    const makeJob = (desc: string): JobSnapshot => ({
      schemaVersion: 1,
      id: 'job_elig',
      platform: 'generic',
      extractionMethod: 'manual_paste',
      workArrangement: 'unknown',
      employmentType: 'unknown',
      rawDescription: desc,
      requirements: extractAtomicRequirements(desc),
      extractionWarnings: [],
      extractedAt: '2026-12-30T00:00:00.000Z',
    });

    const activeSecretJob = makeJob('Requirements:\n- Must hold an active Secret clearance.');
    const obtainableSecretJob = makeJob(
      'Requirements:\n- Ability to obtain a Secret security clearance.',
    );

    // Unconfigured -> review
    const unconfigured = createEmptyJobPreferences('2026-12-30T00:00:00.000Z');
    expect(evaluateEligibility(activeSecretJob, unconfigured).status).toBe(
      'potential_conflict_review',
    );

    // Active TS/SCI satisfies Active Secret (hierarchy)
    const tsSciPrefs = createEmptyJobPreferences('2026-12-30T00:00:00.000Z');
    tsSciPrefs.securityClearance = { level: 'ts_sci', status: 'active' };
    expect(evaluateEligibility(activeSecretJob, tsSciPrefs).status).toBe('no_known_conflicts');

    // None + eligible_willing conflicts with Active Secret, but satisfies Obtainable Secret
    const eligiblePrefs = createEmptyJobPreferences('2026-12-30T00:00:00.000Z');
    eligiblePrefs.securityClearance = { level: 'none', status: 'eligible_willing' };
    expect(evaluateEligibility(activeSecretJob, eligiblePrefs).status).toBe('confirmed_conflict');
    expect(evaluateEligibility(obtainableSecretJob, eligiblePrefs).status).toBe(
      'no_known_conflicts',
    );

    // ITAR + Minimum age 18+ + Driver's License
    const combinedJob = makeJob(
      [
        'Requirements:',
        '- Must be a U.S. Person under ITAR export control rules.',
        '- Must be at least 18 years of age.',
        "- Valid driver's license required.",
      ].join('\n'),
    );
    const fullPrefs = createEmptyJobPreferences('2026-12-30T00:00:00.000Z');
    fullPrefs.workAuthorization = [
      { countryCode: 'US', authorized: true, exportControlEligible: 'yes' },
    ];
    fullPrefs.meetsMinimumAge = 'yes';
    fullPrefs.hasValidDriversLicense = 'yes';
    expect(evaluateEligibility(combinedJob, fullPrefs).status).toBe('no_known_conflicts');

    fullPrefs.workAuthorization = [
      { countryCode: 'US', authorized: true, exportControlEligible: 'no' },
    ];
    expect(evaluateEligibility(combinedJob, fullPrefs).status).toBe('confirmed_conflict');
  });
});
