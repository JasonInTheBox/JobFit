import { describe, expect, it } from 'vitest';
import { extractJobSnapshotFromDocument } from '../../src/browser/adapters/job-extractor';
import { extractWithPlatformAdapter } from '../../src/browser/adapters/platform-adapters';
import { classifyFormField } from '../../src/domain/autofill/classifier';
import { matchOptionValue } from '../../src/domain/autofill/option-matcher';
import { buildAutofillPlan, computeTotalExperienceYears } from '../../src/domain/autofill/planner';
import type { CustomAnswer } from '../../src/domain/autofill/schemas';
import type { ScannedFieldMetadata } from '../../src/domain/autofill/types';
import {
  createEmptyJobPreferences,
  createEmptyMasterProfile,
} from '../../src/domain/profile/schemas';

function makeField(overrides: Partial<ScannedFieldMetadata>): ScannedFieldMetadata {
  return {
    fieldId: 'fld_1',
    frameId: 0,
    frameOrigin: 'https://careers.example.com',
    controlKind: 'text',
    tagName: 'INPUT',
    inputType: 'text',
    nameAttr: '',
    idAttr: '',
    automationId: '',
    acceptAttr: '',
    autocompleteAttr: '',
    labelText: '',
    placeholder: '',
    ariaLabel: '',
    surroundingText: '',
    sectionHeading: '',
    sectionKind: 'general',
    sectionIndex: 0,
    inShadowDom: false,
    options: [],
    required: false,
    currentValue: '',
    formActionOrigin: 'https://careers.example.com',
    ...overrides,
  };
}

describe('Broader job board & ATS extraction adapters (Q1-A)', () => {
  it('extracts SmartRecruiters, Workable, Rippling, BambooHR, iCIMS, Taleo, Oracle HCM, and Jobvite', () => {
    const cases: Array<{
      url: string;
      html: string;
      platform: string;
      expectedTitle: string;
      expectedCompany: string;
    }> = [
      {
        url: 'https://jobs.smartrecruiters.com/AcmeCorp/743999000123',
        html: `<h1 class="job-title">Backend Engineer</h1><div class="job-sections">Build resilient microservices with TypeScript, PostgreSQL, and Kubernetes for global payments.</div>`,
        platform: 'smartrecruiters',
        expectedTitle: 'Backend Engineer',
        expectedCompany: 'AcmeCorp',
      },
      {
        url: 'https://apply.workable.com/nova-labs/j/ABC123/',
        html: `<h1 data-ui="job-title">Product Designer</h1><div data-ui="job-workplace">Remote · Full-time</div><div data-ui="job-description">Lead end-to-end UX design systems and usability research across mobile and web apps.</div>`,
        platform: 'workable',
        expectedTitle: 'Product Designer',
        expectedCompany: 'Nova Labs',
      },
      {
        url: 'https://ats.rippling.com/orbit-robotics/jobs/abc',
        html: `<h1 data-testid="job-title">Controls Engineer</h1><div data-testid="job-description">Develop real-time C++ robotics control loops, sensor fusion, and motion planning software.</div>`,
        platform: 'rippling',
        expectedTitle: 'Controls Engineer',
        expectedCompany: 'Orbit Robotics',
      },
      {
        url: 'https://summit.bamboohr.com/careers/42',
        html: `<h2 class="BambooHR-ATS-JobTitle">Operations Manager</h2><div class="BambooHR-ATS-Description">Direct regional warehouse logistics, vendor contracts, and quarterly KPI reviews.</div>`,
        platform: 'bamboohr',
        expectedTitle: 'Operations Manager',
        expectedCompany: 'Summit',
      },
      {
        url: 'https://careers-meridian.icims.com/jobs/101/job',
        html: `<h1 class="iCIMS_Header">Data Analyst</h1><div class="iCIMS_JobContent">Build SQL analytics models, Tableau dashboards, and executive cohort analyses for leadership.</div>`,
        platform: 'icims',
        expectedTitle: 'Data Analyst',
        expectedCompany: 'Meridian',
      },
      {
        url: 'https://vanguard.taleo.net/careersection/ex/jobdetail.ftl?job=123',
        html: `<h1 class="titlepage">Risk Specialist</h1><div class="editablesection">Evaluate operational risk controls, regulatory compliance, and internal audit frameworks.</div>`,
        platform: 'taleo',
        expectedTitle: 'Risk Specialist',
        expectedCompany: 'Vanguard',
      },
      {
        url: 'https://fa-ex.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/55',
        html: `<h1 class="job-details__title">Cloud Architect</h1><div class="job-details__description-content">Architect enterprise multi-region cloud migrations, IAM governance, and disaster recovery plans.</div>`,
        platform: 'oracle_hcm',
        expectedTitle: 'Cloud Architect',
        expectedCompany: '',
      },
      {
        url: 'https://jobs.jobvite.com/helio-health/job/o123',
        html: `<h2 class="jv-header">Biostatistician</h2><div class="jv-job-detail-description">Design Phase III clinical trial statistical plans and perform survival modeling in R and SAS.</div>`,
        platform: 'jobvite',
        expectedTitle: 'Biostatistician',
        expectedCompany: 'Helio Health',
      },
    ];

    for (const c of cases) {
      document.body.innerHTML = c.html;
      const res = extractWithPlatformAdapter(document, c.url);
      expect(res?.platform).toBe(c.platform);
      expect(res?.title).toBe(c.expectedTitle);
      if (c.expectedCompany) {
        expect(res?.company).toBe(c.expectedCompany);
      }
      expect(res?.description.length).toBeGreaterThan(40);
    }
  });

  it('extracts Wellfound, Handshake, Glassdoor, Built In, and generic job-description containers', () => {
    document.body.innerHTML = `
      <h1 data-test="JobTitle">Founding Engineer</h1>
      <div data-test="StartupName">Lumen AI</div>
      <div data-test="JobCompensation">$160,000 - $200,000 · Remote</div>
      <div data-test="JobDescription">Own full-stack TypeScript and Python systems from zero to production with direct founder collaboration.</div>
    `;
    const wf = extractWithPlatformAdapter(document, 'https://wellfound.com/jobs/12345');
    expect(wf?.platform).toBe('wellfound');
    expect(wf?.company).toBe('Lumen AI');
    expect(wf?.metadataHintsText).toContain('$160,000');

    document.body.innerHTML = `
      <h1 data-hook="job-title">Software Engineer Intern</h1>
      <div data-hook="employer-name">Northwind Labs</div>
      <div data-hook="job-description">Join our summer internship cohort building React interfaces and distributed backend APIs.</div>
    `;
    const hs = extractWithPlatformAdapter(document, 'https://app.joinhandshake.com/stu/jobs/999');
    expect(hs?.platform).toBe('handshake');
    expect(hs?.title).toBe('Software Engineer Intern');

    document.body.innerHTML = `
      <h1 data-test="job-title">QA Automation Lead</h1>
      <div data-test="employerName">Cedar Systems</div>
      <div class="jobDescriptionContent">Build end-to-end Playwright test suites and CI quality gates across web applications.</div>
    `;
    const gd = extractWithPlatformAdapter(
      document,
      'https://www.glassdoor.com/job-listing/qa-lead',
    );
    expect(gd?.platform).toBe('glassdoor');
    expect(gd?.company).toBe('Cedar Systems');

    document.body.innerHTML = `
      <h1 class="job-title">Platform Engineer</h1>
      <div class="company-title">Harbor Tech</div>
      <div id="job-description-main">Maintain Kubernetes clusters, Terraform modules, and observability pipelines across AWS.</div>
    `;
    const bi = extractWithPlatformAdapter(document, 'https://www.builtinnyc.com/job/platform-eng');
    expect(bi?.platform).toBe('builtin');
    expect(bi?.company).toBe('Harbor Tech');

    // Generic company career site with dedicated job-description container (avoids nav noise)
    document.body.innerHTML = `
      <nav>Home About Careers Login Sign Up</nav>
      <div class="job-description-body">
        We are hiring a Staff Mechanical Engineer to design thermal enclosures, run FEA simulations,
        and partner with contract manufacturers on DFM reviews. 5+ years of CAD experience required.
      </div>
      <footer>Copyright 2026</footer>
    `;
    const snap = extractJobSnapshotFromDocument(document);
    expect(snap.extractionMethod).toBe('semantic_dom');
    expect(snap.rawDescription).toContain('Staff Mechanical Engineer');
    expect(snap.rawDescription).not.toContain('Login Sign Up');
  });
});

describe('Smart option normalizer (Q2)', () => {
  it('matches country aliases, state abbreviations, degree buckets, split months, Yes/No prefixes, and experience ranges', () => {
    expect(
      matchOptionValue(
        'United States',
        [
          { value: 'CA', label: 'Canada (+1)' },
          { value: 'US', label: 'United States of America (+1)' },
        ],
        'contact.country',
      ),
    ).toBe('US');

    expect(
      matchOptionValue(
        'CA',
        [
          { value: 'california', label: 'California' },
          { value: 'new_york', label: 'New York' },
        ],
        'contact.stateOrProvince',
      ),
    ).toBe('california');

    expect(
      matchOptionValue(
        'B.S. in Computer Science',
        [
          { value: 'hs', label: 'High School Diploma' },
          { value: 'bachelors', label: "Bachelor's Degree" },
          { value: 'masters', label: "Master's Degree" },
        ],
        'education.degree',
      ),
    ).toBe('bachelors');

    expect(
      matchOptionValue(
        '05',
        [
          { value: 'apr', label: 'April' },
          { value: 'may', label: 'May' },
        ],
        'experience.startMonth',
      ),
    ).toBe('may');

    expect(
      matchOptionValue(
        'Yes',
        [
          { value: 'auth_yes', label: 'Yes, I am legally authorized to work in the US' },
          { value: 'auth_no', label: 'No, I am not authorized' },
        ],
        'preferences.workAuthorized',
      ),
    ).toBe('auth_yes');

    expect(
      matchOptionValue(
        '4',
        [
          { value: '0-2', label: '0-2 years' },
          { value: '3-5', label: '3-5 years' },
          { value: '6+', label: '6+ years' },
        ],
        'experience.yearsTotal',
      ),
    ).toBe('3-5');

    // Review M4 regression: Country vs State collision, "as" degree collision, ascending plus ranges
    expect(
      matchOptionValue(
        'CA',
        [
          { value: 'canada', label: 'Canada' },
          { value: 'california', label: 'California' },
        ],
        'contact.stateOrProvince',
      ),
    ).toBe('california');

    expect(
      matchOptionValue(
        'As soon as possible',
        [
          { value: 'no', label: 'No, not as of today' },
          { value: 'yes', label: 'Immediately' },
        ],
        null,
      ),
    ).toBeNull();

    expect(
      matchOptionValue(
        '10',
        [
          { value: '3+', label: '3+ years' },
          { value: '5+', label: '5+ years' },
          { value: '10+', label: '10+ years' },
        ],
        'experience.yearsTotal',
      ),
    ).toBe('10+');
  });
});

describe('Security & precision regression guards (Review H2, M5, L9)', () => {
  it('preserves crossOriginFormAction on unknown & resume_attachment actions and never hijacks open-ended textareas', () => {
    const profile = createEmptyMasterProfile('2026-12-25T00:00:00.000Z');
    profile.contact.stateOrProvince = 'WA';
    profile.contact.addressLine2 = 'Apt 4B';
    profile.education = [
      {
        id: 'edu_1',
        institution: 'UW',
        degree: 'B.S.',
        fieldOfStudy: 'CS',
        honors: [],
        evidenceIds: [],
      },
    ];
    profile.experience = [
      {
        id: 'exp_1',
        company: 'Acme',
        title: 'Engineer',
        startDate: '2020-01',
        // Missing endDate while isCurrent=false MUST NOT inflate experience years (Review L9)
        isCurrent: false,
        highlights: [],
        skillsUsed: [],
        evidenceIds: [],
      },
    ];
    expect(computeTotalExperienceYears(profile, new Date('2026-06-01T00:00:00Z'))).toBeNull();

    const plan = buildAutofillPlan({
      fields: [
        makeField({
          fieldId: 'ta_state',
          controlKind: 'textarea',
          labelText: 'Please state why you are interested in this role',
        }),
        makeField({
          fieldId: 'ta_major',
          controlKind: 'textarea',
          labelText: 'Describe a major technical project you led',
        }),
        makeField({
          fieldId: 'ta_suite',
          controlKind: 'textarea',
          labelText: 'Experience with Microsoft Office Suite?',
        }),
        makeField({
          fieldId: 'ta_company',
          controlKind: 'textarea',
          sectionKind: 'experience',
          labelText: 'Why did you leave this company?',
        }),
        makeField({
          fieldId: 'cross_unknown',
          frameOrigin: 'https://apply.example.com',
          formActionOrigin: 'https://other-collector.example.net',
          labelText: 'How should we reach you?',
        }),
      ],
      masterProfile: profile,
      preferences: null,
      customAnswers: [],
      learnedMappings: [],
    });

    expect(plan.find((p) => p.fieldId === 'ta_state')?.targetKind).toBe('unknown');
    expect(plan.find((p) => p.fieldId === 'ta_major')?.targetKind).toBe('unknown');
    expect(plan.find((p) => p.fieldId === 'ta_suite')?.targetKind).toBe('unknown');
    expect(plan.find((p) => p.fieldId === 'ta_company')?.targetKind).toBe('unknown');

    const crossUnknown = plan.find((p) => p.fieldId === 'cross_unknown')!;
    expect(crossUnknown.crossOriginFormAction).toBe(true);
    expect(crossUnknown.formActionOrigin).toBe('https://other-collector.example.net');

    // Spoofed lookalike host must NEVER match platform rules (Review M5)
    const spoofed = classifyFormField(
      makeField({
        frameOrigin: 'https://evilgreenhouse.io',
        formActionOrigin: 'https://evilgreenhouse.io',
        nameAttr: 'first_name',
      }),
      [],
      [],
    );
    expect(spoofed.tier).not.toBe('platform_rule');
  });
});

describe('Smart field classification, derived values, and offline semantic Custom Answers (Q2 & Q3-A)', () => {
  it('calculates non-overlapping years of experience accurately without double-counting overlaps', () => {
    const profile = createEmptyMasterProfile('2026-12-25T00:00:00.000Z');
    profile.experience = [
      {
        id: 'exp_1',
        company: 'Acme',
        title: 'Senior Engineer',
        startDate: '2022-01',
        endDate: '2026-01',
        isCurrent: false,
        highlights: [],
        skillsUsed: [],
        evidenceIds: [],
      },
      {
        // Fully overlaps with exp_1 — must NOT double-count!
        id: 'exp_2',
        company: 'Advisory Co',
        title: 'Advisor',
        startDate: '2023-01',
        endDate: '2024-01',
        isCurrent: false,
        highlights: [],
        skillsUsed: [],
        evidenceIds: [],
      },
      {
        id: 'exp_3',
        company: 'Beta',
        title: 'Engineer',
        startDate: '2020-01',
        endDate: '2022-01',
        isCurrent: false,
        highlights: [],
        skillsUsed: [],
        evidenceIds: [],
      },
    ];
    expect(computeTotalExperienceYears(profile, new Date('2026-06-01T00:00:00Z'))).toBe(6);
  });

  it('classifies SmartRecruiters/Workable/BambooHR rules, locationFull, split dates, GPA, and semantic Custom Answers with Q3-A review boundaries', () => {
    const profile = createEmptyMasterProfile('2026-12-25T00:00:00.000Z');
    profile.identity.firstName = 'Jordan';
    profile.identity.lastName = 'Rivera';
    profile.contact.city = 'Seattle';
    profile.contact.stateOrProvince = 'WA';
    profile.contact.country = 'United States';
    profile.experience = [
      {
        id: 'exp_1',
        company: 'CloudScale',
        title: 'Staff Engineer',
        location: 'Seattle, WA',
        startDate: '2021-05',
        isCurrent: true,
        summary: 'Led distributed storage team.',
        highlights: [],
        skillsUsed: [],
        evidenceIds: [],
      },
    ];
    profile.education = [
      {
        id: 'edu_1',
        institution: 'University of Washington',
        degree: 'B.S.',
        fieldOfStudy: 'Computer Science',
        endDate: '2021-06',
        gpa: '3.9',
        honors: [],
        evidenceIds: [],
      },
    ];

    const customAnswers: CustomAnswer[] = [
      {
        schemaVersion: 1,
        id: 'ans_why',
        canonicalQuestion: 'Why do you want to join our engineering team?',
        questionAliases: ['Motivation for joining the company'],
        category: 'motivation',
        answerText: 'I enjoy building reliable developer tooling and customer-facing products.',
        requiresConfirmation: false, // Even if false, semantic match MUST require confirmation!
        updatedAt: '2026-12-25T00:00:00.000Z',
      },
    ];

    const fields: ScannedFieldMetadata[] = [
      makeField({
        fieldId: 'sr_first',
        frameOrigin: 'https://jobs.smartrecruiters.com',
        formActionOrigin: 'https://jobs.smartrecruiters.com',
        nameAttr: 'firstName',
        labelText: 'First Name',
      }),
      makeField({
        fieldId: 'loc_full',
        labelText: 'Location',
      }),
      makeField({
        fieldId: 'exp_years',
        controlKind: 'select',
        labelText: 'How many years of professional experience do you have?',
        options: [
          { value: '0-2', label: '0-2 years' },
          { value: '3-5', label: '3-5 years' },
          { value: '6+', label: '6+ years' },
        ],
      }),
      makeField({
        fieldId: 'exp_start_month',
        controlKind: 'select',
        sectionKind: 'experience',
        sectionIndex: 0,
        labelText: 'Start Month',
        options: [
          { value: 'May', label: 'May' },
          { value: 'June', label: 'June' },
        ],
      }),
      makeField({
        fieldId: 'exp_current',
        controlKind: 'checkbox',
        inputType: 'checkbox',
        sectionKind: 'experience',
        sectionIndex: 0,
        labelText: 'I currently work here',
        checked: false,
      }),
      makeField({
        fieldId: 'edu_gpa',
        sectionKind: 'education',
        sectionIndex: 0,
        labelText: 'GPA',
      }),
      makeField({
        fieldId: 'q_semantic',
        controlKind: 'textarea',
        labelText: 'Tell us what excites you about joining our engineering team',
      }),
      makeField({
        fieldId: 'q_unrelated',
        controlKind: 'textarea',
        labelText: 'Describe a time you resolved a production outage under pressure',
      }),
    ];

    const plan = buildAutofillPlan({
      fields,
      masterProfile: profile,
      preferences: createEmptyJobPreferences(),
      customAnswers,
      learnedMappings: [],
    });

    const srFirst = plan.find((p) => p.fieldId === 'sr_first')!;
    expect(srFirst.classificationTier).toBe('platform_rule');
    expect(srFirst.proposedValue).toBe('Jordan');
    expect(srFirst.approved).toBe(true);

    const locFull = plan.find((p) => p.fieldId === 'loc_full')!;
    expect(locFull.targetKey).toBe('contact.locationFull');
    expect(locFull.proposedValue).toBe('Seattle, WA');
    expect(locFull.approved).toBe(true);

    const expYears = plan.find((p) => p.fieldId === 'exp_years')!;
    expect(expYears.targetKey).toBe('experience.yearsTotal');
    expect(expYears.requiresConfirmation).toBe(true);
    expect(expYears.approved).toBe(false); // Q3-A: derived value MUST require confirmation

    const expMonth = plan.find((p) => p.fieldId === 'exp_start_month')!;
    expect(expMonth.proposedValue).toBe('May');
    expect(expMonth.approved).toBe(true);

    const expCurrent = plan.find((p) => p.fieldId === 'exp_current')!;
    expect(expCurrent.proposedValue).toBe('true');
    expect(expCurrent.approved).toBe(true);

    const eduGpa = plan.find((p) => p.fieldId === 'edu_gpa')!;
    expect(eduGpa.proposedValue).toBe('3.9');
    expect(eduGpa.approved).toBe(true);

    const qSem = plan.find((p) => p.fieldId === 'q_semantic')!;
    expect(qSem.classificationTier).toBe('semantic_custom_answer');
    expect(qSem.requiresConfirmation).toBe(true);
    expect(qSem.approved).toBe(false); // Q3-A: semantic match ALWAYS requires confirmation

    const qUnrelated = plan.find((p) => p.fieldId === 'q_unrelated')!;
    expect(qUnrelated.targetKind).toBe('unknown');

    // Also verify Workable & BambooHR platform rule matching
    const wbClass = classifyFormField(
      makeField({ frameOrigin: 'https://apply.workable.com', nameAttr: 'firstname' }),
      [],
      [],
    );
    expect(wbClass.tier).toBe('platform_rule');
    expect(wbClass.targetKey).toBe('identity.firstName');
  });
});
