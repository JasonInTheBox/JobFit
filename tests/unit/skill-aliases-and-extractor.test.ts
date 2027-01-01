import { describe, expect, it } from 'vitest';
import {
  extractApplyByDate,
  extractAtomicRequirements,
  extractJobMetadataHints,
  extractJobRequirementsWithContext,
  extractYearsExperienceConstraint,
  inferSeniorityFromMinYears,
  parseClearanceRequirement,
} from '../../src/domain/job/requirement-extractor';
import {
  buildEvidencePoolFromMasterProfile,
  evaluateRequirementsDeterministically,
} from '../../src/domain/matching/deterministic-matcher';
import {
  canonicalizeSkillName,
  extractKnownSkillKeysFromText,
  textContainsSkillTerm,
} from '../../src/domain/matching/skill-aliases';
import { createEmptyMasterProfile } from '../../src/domain/profile/schemas';

describe('skill aliases & boundary matching', () => {
  it('canonicalizes industry-agnostic aliases without equating distinct skills', () => {
    expect(canonicalizeSkillName('JS')).toBe('javascript');
    expect(canonicalizeSkillName('Registered Nurse')).toBe('registered_nurse');
    expect(canonicalizeSkillName('Certified Public Accountant')).toBe('cpa');

    expect(canonicalizeSkillName('React')).not.toBe(canonicalizeSkillName('Angular'));
    expect(canonicalizeSkillName('AWS')).not.toBe(canonicalizeSkillName('GCP'));
  });

  it('matches boundary-safe terms including C++ and prevents Java from matching JavaScript', () => {
    expect(textContainsSkillTerm('Strong JavaScript and React skills', 'java')).toBe(false);
    expect(textContainsSkillTerm('Strong Java and Spring skills', 'java')).toBe(true);
    expect(textContainsSkillTerm('Experience with C++ and C#', 'c++')).toBe(true);
    expect(extractKnownSkillKeysFromText('TypeScript, PostgreSQL, and Epic EHR')).toEqual(
      expect.arrayContaining(['typescript', 'postgresql', 'epic_ehr']),
    );
  });
});

describe('requirement extractor', () => {
  it('ignores company/benefits blurbs, deduplicates across categories, and extracts eligibility & metadata', () => {
    const jd = `
About Us
We are a fast-growing company using Python and AWS in our internal perks portal.

Benefits
401k matching, medical insurance, and unlimited PTO.

Requirements
- 5+ years of experience with TypeScript and PostgreSQL
- Strong React experience required
- Bachelor's degree in Computer Science or related field
- Must be authorized to work in the United States without visa sponsorship
- $140,000 - $175,000 per year (Hybrid, Full-time)

Preferred Qualifications
- React experience is a plus
- Kubernetes experience preferred
`;

    const reqs = extractAtomicRequirements(jd);
    const reqsSecondRun = extractAtomicRequirements(jd);

    // 100% deterministic IDs & ordering
    expect(reqs).toEqual(reqsSecondRun);

    // About Us skills must be ignored
    expect(reqs.some((r) => r.constraints.requiredSkillKeys.includes('python'))).toBe(false);

    // Cross-category precedence: React appears in required_skills and NOT duplicated in preferred_qualifications
    const reactReqs = reqs.filter((r) => r.constraints.requiredSkillKeys.includes('react'));
    expect(reactReqs).toHaveLength(1);
    expect(reactReqs[0]?.category).toBe('required_skills');

    // Preferred-only skill stays preferred
    const k8sReq = reqs.find((r) => r.constraints.requiredSkillKeys.includes('kubernetes'));
    expect(k8sReq?.category).toBe('preferred_qualifications');

    // Eligibility captured separately
    const elig = reqs.find((r) => r.category === 'eligibility');
    expect(elig?.constraints.sponsorshipProhibited).toBe(true);

    // Metadata hints
    const hints = extractJobMetadataHints(jd, 'Senior Software Engineer');
    expect(hints.workArrangement).toBe('hybrid');
    expect(hints.employmentType).toBe('full_time');
    expect(hints.seniority).toBe('senior');
    expect(hints.compensation?.minAmount).toBe(140000);
    expect(hints.compensation?.maxAmount).toBe(175000);
  });

  it('scans required years of experience across phrasings and infers seniority when omitted from title', () => {
    expect(extractYearsExperienceConstraint('At least 3–5 years of experience in finance')).toEqual(
      { minYears: 3, maxYears: 5 },
    );
    expect(extractYearsExperienceConstraint('Minimum of 2 yrs working with React')).toEqual({
      minYears: 2,
      maxYears: undefined,
    });
    expect(extractYearsExperienceConstraint('Must be at least 18 years old')).toBeNull();
    expect(
      extractYearsExperienceConstraint('Over 20 years in business serving customers'),
    ).toBeNull();

    expect(inferSeniorityFromMinYears(1)).toBe('entry');
    expect(inferSeniorityFromMinYears(3)).toBe('mid');
    expect(inferSeniorityFromMinYears(6)).toBe('senior');
    expect(inferSeniorityFromMinYears(9)).toBe('lead');

    const entryHints = extractJobMetadataHints(
      'Requirements:\n- 0-2 years of experience building web applications',
      'Software Engineer',
    );
    expect(entryHints.seniority).toBe('entry');

    const seniorHints = extractJobMetadataHints(
      'Requirements:\n- Minimum of 6 years of experience in product analytics',
      'Data Analyst',
    );
    expect(seniorHints.seniority).toBe('senior');
  });

  it('resolves strictly one-way capability implications without equating siblings or reversing direction', () => {
    const profile = createEmptyMasterProfile('2026-12-30T00:00:00.000Z');
    profile.skills = [
      {
        id: 'sk_1',
        name: 'GitHub Actions',
        normalizedKey: 'github_actions',
        provenance: 'explicit_skill',
        evidenceIds: [],
      },
      {
        id: 'sk_2',
        name: 'React',
        normalizedKey: 'react',
        provenance: 'explicit_skill',
        evidenceIds: [],
      },
      {
        id: 'sk_3',
        name: 'Docker',
        normalizedKey: 'docker',
        provenance: 'explicit_skill',
        evidenceIds: [],
      },
      {
        id: 'sk_4',
        name: 'Epic EHR',
        normalizedKey: 'epic_ehr',
        provenance: 'explicit_skill',
        evidenceIds: [],
      },
    ];

    const jd = `
Requirements:
- CI/CD pipeline experience required
- Frontend development experience required
- Full-stack development experience required
- DevOps experience required
- Electronic Health Records (EHR) experience required
- Jenkins experience required
- Angular experience required
`;
    const reqs = extractAtomicRequirements(jd);
    const pool = buildEvidencePoolFromMasterProfile(profile);
    const evals = evaluateRequirementsDeterministically(reqs, pool, '2026-12-30');
    const byDesc = (needle: string) =>
      evals.find((e) => e.description.toLowerCase().includes(needle.toLowerCase()));

    // One-way specializations succeed with transparent explanations
    expect(byDesc('CI/CD')?.status).toBe('fully_supported');
    expect(byDesc('CI/CD')?.explanation).toContain('GitHub Actions');
    expect(byDesc('Frontend Development')?.status).toBe('fully_supported');
    expect(byDesc('Frontend Development')?.explanation).toContain('React');
    expect(byDesc('Electronic Health Records')?.status).toBe('fully_supported');
    expect(byDesc('Electronic Health Records')?.explanation).toContain('Epic EHR');

    // DevOps with 2 tools (Docker + GitHub Actions) -> fully_supported
    expect(byDesc('DevOps')?.status).toBe('fully_supported');

    // Full-Stack with frontend only (React, no backend) -> partially_supported
    expect(byDesc('Full-Stack Development')?.status).toBe('partially_supported');

    // Sibling tools NEVER equate
    expect(byDesc('Jenkins')?.status).toBe('not_evidenced');
    expect(byDesc('Angular')?.status).toBe('not_evidenced');

    // Adding Django completes Full-Stack and supports Backend Development (but NOT Spring Boot)
    profile.skills.push({
      id: 'sk_5',
      name: 'Django',
      normalizedKey: 'django',
      provenance: 'explicit_skill',
      evidenceIds: [],
    });
    const jd2 = `
Requirements:
- Backend development required
- Full-stack development required
- Spring Boot required
`;
    const evals2 = evaluateRequirementsDeterministically(
      extractAtomicRequirements(jd2),
      buildEvidencePoolFromMasterProfile(profile),
      '2026-12-30',
    );
    expect(evals2.find((e) => e.description === 'Backend Development')?.status).toBe(
      'fully_supported',
    );
    expect(evals2.find((e) => e.description === 'Full-Stack Development')?.status).toBe(
      'fully_supported',
    );
    expect(evals2.find((e) => e.description === 'Spring Boot')?.status).toBe('not_evidenced');

    // Reverse direction NEVER holds: generic "CI/CD" on resume does NOT prove GitHub Actions
    const genericProfile = createEmptyMasterProfile('2026-12-30T00:00:00.000Z');
    genericProfile.skills = [
      {
        id: 'sk_g1',
        name: 'CI/CD',
        normalizedKey: 'ci_cd',
        provenance: 'explicit_skill',
        evidenceIds: [],
      },
    ];
    const reverseEvals = evaluateRequirementsDeterministically(
      extractAtomicRequirements('Requirements:\n- GitHub Actions required'),
      buildEvidencePoolFromMasterProfile(genericProfile),
      '2026-12-30',
    );
    expect(reverseEvals.find((e) => e.description === 'GitHub Actions')?.status).toBe(
      'not_evidenced',
    );
  });

  it('extracts diverse years-of-experience phrasings while ignoring company age boilerplate', () => {
    expect(extractYearsExperienceConstraint("At least 3+ years' experience in Python")).toEqual({
      minYears: 3,
      maxYears: undefined,
    });
    expect(
      extractYearsExperienceConstraint('Minimum of 2-4 yrs of clinical care experience'),
    ).toEqual({
      minYears: 2,
      maxYears: 4,
    });
    expect(extractYearsExperienceConstraint('5 to 8 years building distributed systems')).toEqual({
      minYears: 5,
      maxYears: 8,
    });
    expect(
      extractYearsExperienceConstraint('Founded 15 years ago with global customers'),
    ).toBeNull();
    expect(
      extractYearsExperienceConstraint('Over 20 years of serving healthcare clients'),
    ).toBeNull();
  });

  it('extracts valid Apply-By deadlines across ISO, slash, and month-name formats while rejecting invalid dates', () => {
    expect(
      extractApplyByDate('We anticipate this job posting will be posted until 12/31/2026.'),
    ).toBe('2026-12-31');
    expect(extractApplyByDate('Application deadline: March 15, 2027')).toBe('2027-03-15');
    expect(extractApplyByDate('Applications close on 2027-04-30.')).toBe('2027-04-30');
    expect(extractApplyByDate('Closing date: 5 Jul 2027')).toBe('2027-07-05');
    expect(extractApplyByDate('Apply by 02/31/2027')).toBeUndefined();
    expect(
      extractJobMetadataHints('We anticipate this posting will be posted until 12/31/2026.')
        .applyByDate,
    ).toBe('2026-12-31');
  });

  it('parses Security Clearance levels (active vs obtainable), ITAR, minimum age, and driver license requirements', () => {
    expect(parseClearanceRequirement('Must hold an active Top Secret clearance.')).toEqual({
      level: 'top_secret',
      mustBeActive: true,
    });
    expect(parseClearanceRequirement('Active TS/SCI with Full-Scope Polygraph required.')).toEqual({
      level: 'ts_sci_full_poly',
      mustBeActive: true,
    });
    expect(
      parseClearanceRequirement('Ability to obtain and maintain a Secret security clearance.'),
    ).toEqual({
      level: 'secret',
      mustBeActive: false,
    });
    // Mixed phrasing: mandatory active Secret + ability to obtain TS/SCI (Review M7)
    expect(
      parseClearanceRequirement(
        'Must hold an active Secret clearance with ability to obtain TS/SCI.',
      ),
    ).toEqual({
      level: 'secret',
      mustBeActive: true,
    });

    const reqs = extractAtomicRequirements(
      [
        'Requirements:',
        '- Must possess an active Secret clearance.',
        '- Must be a U.S. Person as defined under ITAR export control regulations.',
        '- Must be 18+ to apply.',
        "- Valid state driver's license required for field visits.",
        '- No security clearance required for this secondary track.',
      ].join('\n'),
    );
    const elig = reqs.filter((r) => r.category === 'eligibility');
    expect(elig.some((r) => r.constraints.requiredClearanceLevel === 'secret')).toBe(true);
    expect(elig.some((r) => r.constraints.exportControlRequired === true)).toBe(true);
    expect(elig.some((r) => r.constraints.minimumAgeRequired === 18)).toBe(true);
    expect(elig.some((r) => r.constraints.driversLicenseRequired === true)).toBe(true);

    // Negated clearance line alone must NOT emit an eligibility requirement (Review M7)
    const negatedReqs = extractAtomicRequirements(
      'Requirements:\n- No security clearance required.\n- Security clearance is not required.',
    );
    expect(negatedReqs.filter((r) => r.category === 'eligibility')).toHaveLength(0);
  });

  it('captures all AI/ML, RAG, vector DB, LLM API, EDA/VLSI skills and BS/MS/Phd degree from real-world R&D JD while ignoring benefits boilerplate', () => {
    const cadenceJd = `
The Cadence Virtuoso platform powers all of the latest design innovations in consumer, mobile and enterprise electronics worldwide. We are looking for a passionate software developer to join Virtuoso place and route infrastructure team and improve our place route foundation. We use advanced math, computer science, graph theory and machine learning to solve the routing problem.

Basic Requirements:

Educational Background
BS/MS/Phd in Computer Science, Applied Mathematics, Data Science, or a related field.
Strong foundation in machine learning, deep learning, and natural language processing (NLP) and LLM.

Technical Skills
Proficiency in Python and experience with frameworks like PyTorch, TensorFlow, SciKit, etc.
Basic understanding of Retrieval-Augmented Generation (RAG) and vector databases.
Comfortable working with LLM APIs and integrating them into applications.
A solid understanding of machine learning concepts (e.g., supervised/unsupervised learning, NLP, computer vision) and algorithms is crucial.
Proficiency in Python is essential. C++ also valuable.
Domain knowledge in analog circuits design and layout, and VLSI design flow is preferred

Problem-Solving & Collaboration
Ability to work in a fast-paced research and development environment.
Strong analytical thinking and debugging skills.
Experience with rapid prototyping in open-source AI/ML projects.
The annual salary range for California is $105,000 to $195,000. Our benefits programs include: paid vacation and paid holidays, 401(k) plan with employer match.
`;
    const reqs = extractAtomicRequirements(cadenceJd);
    const skillKeys = new Set(reqs.flatMap((r) => r.constraints.requiredSkillKeys));

    for (const expectedKey of [
      'python',
      'cpp',
      'pytorch',
      'tensorflow',
      'scikit_learn',
      'machine_learning',
      'deep_learning',
      'nlp',
      'llm',
      'rag',
      'vector_databases',
      'llm_apis',
      'computer_vision',
      'analog_circuit_design',
      'vlsi',
    ]) {
      expect(skillKeys.has(expectedKey), `Expected skill "${expectedKey}" to be extracted`).toBe(
        true,
      );
    }

    // BS/MS/Phd should require the minimum acceptable degree level (bachelor), not doctorate
    const degReq = reqs.find((r) => r.constraints.requiredDegreeLevel);
    expect(degReq?.constraints.requiredDegreeLevel).toBe('bachelor');

    // Analog circuits & VLSI line says "is preferred" -> preferred_qualifications
    expect(
      reqs.find((r) => r.constraints.requiredSkillKeys.includes('analog_circuit_design'))?.category,
    ).toBe('preferred_qualifications');

    // Salary/benefits boilerplate must NOT become a requirement
    expect(reqs.some((r) => /401\(k\)|paid vacation|salary range/i.test(r.sourceText))).toBe(false);

    // Compensation hint still extracted cleanly
    expect(extractJobMetadataHints(cadenceJd).compensation).toMatchObject({
      currency: 'USD',
      period: 'annual',
      minAmount: 105_000,
      maxAmount: 195_000,
    });

    // Open-vocabulary bullet without dictionary skills is still captured under other_required
    expect(
      reqs.some(
        (r) =>
          r.category === 'other_required' && /rapid prototyping/i.test(r.normalizedDescription),
      ),
    ).toBe(true);
  });

  it('awards transparent transferable sibling partial credit (0.5x) when enabled, without ever fabricating full support or crossing languages/licenses', () => {
    const profile = createEmptyMasterProfile('2026-12-30T00:00:00.000Z');
    profile.skills = [
      {
        id: 'sk_react',
        name: 'React',
        normalizedKey: 'react',
        provenance: 'explicit_skill',
        evidenceIds: [],
      },
      {
        id: 'sk_pytorch',
        name: 'PyTorch',
        normalizedKey: 'pytorch',
        provenance: 'explicit_skill',
        evidenceIds: [],
      },
      {
        id: 'sk_pinecone',
        name: 'Pinecone',
        normalizedKey: 'pinecone',
        provenance: 'explicit_skill',
        evidenceIds: [],
      },
      {
        id: 'sk_python',
        name: 'Python',
        normalizedKey: 'python',
        provenance: 'explicit_skill',
        evidenceIds: [],
      },
    ];

    const jd = `
Requirements:
- Angular required
- TensorFlow required
- Vector databases required
- Rust required
`;
    const reqs = extractAtomicRequirements(jd);
    const pool = buildEvidencePoolFromMasterProfile(profile);

    // Strict mode (default in low-level matcher): sibling tools remain not_evidenced
    const strictEvals = evaluateRequirementsDeterministically(reqs, pool, '2026-12-30', {
      allowTransferableSkills: false,
    });
    expect(strictEvals.find((e) => e.description === 'Angular')?.status).toBe('not_evidenced');
    expect(strictEvals.find((e) => e.description === 'TensorFlow')?.status).toBe('not_evidenced');

    // Transferable mode: sibling tools get honest partial (0.5x) credit with clear attribution
    const transEvals = evaluateRequirementsDeterministically(reqs, pool, '2026-12-30', {
      allowTransferableSkills: true,
    });
    const angularEv = transEvals.find((e) => e.description === 'Angular');
    const tfEv = transEvals.find((e) => e.description === 'TensorFlow');
    const vdbEv = transEvals.find((e) => e.description === 'Vector Databases');
    const rustEv = transEvals.find((e) => e.description === 'Rust');

    expect(angularEv?.status).toBe('partially_supported');
    expect(angularEv?.explanation).toContain('Transferable partial match');
    expect(angularEv?.explanation).toContain('React');

    expect(tfEv?.status).toBe('partially_supported');
    expect(tfEv?.explanation).toContain('PyTorch');

    // One-way capability implication: Pinecone -> Vector Databases is still fully_supported
    expect(vdbEv?.status).toBe('fully_supported');

    // Distinct programming language (Python != Rust) NEVER gets transferable credit
    expect(rustEv?.status).toBe('not_evidenced');
  });

  it('isolates Zetta2 requirements from company-intro partner lists, 12-Month Success Criteria, Benefits & Perks, Hiring Process, How to Apply, and EEO while preserving Key Details eligibility', () => {
    const zettaJd = `
At Zetta², we help enterprises realize the value of AI. As a pure-play, agnostic AI-native firm, we deliver AI infrastructure, software products, solutions, agentic workflows, and services to move AI from idea to production efficiently.

Our vendor-neutral approach integrates leading AI models, hyperscale platforms, and technologies (Google, AWS, Oracle, IBM, OpenAI, Anthropic, Nvidia, Cursor, Databricks, Snowflake, Microsoft, Salesforce) to deliver secure, production-ready solutions.

Zetta² raised a seed round in August 2026, led by Smith/Newberg Road Partners, L.P./Bekman 514, Ltd., affiliated with Smith ($12B+ global electronic-component distributor).

About the Role - Forward Deployed Engineer (Entry-Level / Recent or Spring 27 Graduate)

We are looking for high-potential, ambitious entry-level Forward Deployed Engineers to bridge technical execution with client-facing solutions.

Key Details

Role Level: Entry-Level / Recent Graduate (Hiring Graduates from Fall 2026 & Spring 2027 classes)
Type: Full-Time
Compensation: $80k–$100k Base | $90k–$140k Total OTE (includes quarterly performance bonuses) + Equity
Location: Houston, TX (Onsite)
Travel Requirement: Possible client travel up to 25%
Work Authorization: U.S. work authorization required (no visa sponsorship provided)

Key Responsibilities

● Rapidly adapt to new technology stacks, AI tools, and enterprise workflows with a tech stack agnostic mindset to build robust client solutions.
● Pair with senior solutions architects and collaborate closely with cross-functional teams and clients using clear, effective technical communication.
● Participate in regular technical discovery sessions, client-facing technical workshops, and scoping requirements to transition prototypes from proof-of-concept to production.

Qualifications & Experience

● Bachelor’s or Master’s degree in computer science, Engineering, Mathematics, Management Information Systems, Economics, or related fields.
● Solid foundation in computer science fundamentals and programming. Experience with technologies such as Python, TypeScript, C++, algorithms, or similar.
● Hands-on experience with AI coding tools (e.g., Claude Code, OpenAI Codex) and an active GitHub/GitLab portfolio that you’re willing to share.
● Hands on exposure to, understanding of and/or any classroom or lab experience with LLMs, building autonomous agents, and working with data lakes.
● Exceptional verbal and written communication skills.
● Highly curious, rapid learner with a self-motivated startup mindset.
● Certifications (Preferred): Certifications in LLMs, AI-driven coding, agentic workflows, or data lakes are a plus.

12-Month Success Criteria

● As a team member, participate in co-delivering at least 2 enterprise client AI/agentic deployments from proof-of-concept to production.
● Demonstrate autonomy in mastering new technology stacks and internal tooling within the first 90 days.
● Maintain high satisfaction scores and effective technical communication with client stakeholders and cross-functional engineering teams.

Benefits & Perks

● 100% medical, dental, and vision coverage for employees and dependents.
● Ongoing AI training, state-of-the-art model access, and high-impact projects.
● In-office lunches/snacks, flexible time off, and relocation assistance.

Hiring Process

Initial screening > Technical & coding evaluation > Problem-solving / architectural review > Final interview

How to Apply

To apply, please submit your resume, academic background/transcripts, and a link to your active GitHub or GitLab portfolio.

Zetta² is an equal opportunity employer evaluating all applicants without regard to protected characteristics.
`;

    const reqs = extractAtomicRequirements(zettaJd);
    const allTexts = reqs.map((r) => `${r.normalizedDescription} ${r.sourceText}`);
    const skillKeys = new Set(reqs.flatMap((r) => r.constraints.requiredSkillKeys));

    // Must NOT leak company-intro partner logos (Salesforce, AWS) as required skills
    expect(skillKeys.has('salesforce')).toBe(false);
    expect(skillKeys.has('aws')).toBe(false);

    // Must NOT emit Benefits, 12-Month Success Criteria, Hiring Process, How to Apply, or EEO
    for (const forbidden of [
      /100% medical/i,
      /in-office lunches/i,
      /ongoing ai training/i,
      /12-month success criteria/i,
      /co-delivering at least 2/i,
      /first 90 days/i,
      /high satisfaction scores/i,
      /initial screening/i,
      /please submit your resume/i,
      /equal opportunity employer/i,
      /verbal and written communication/i,
      /startup mindset/i,
    ]) {
      expect(
        allTexts.some((t) => forbidden.test(t)),
        `Forbidden non-requirement matched ${forbidden}`,
      ).toBe(false);
    }

    // Must STILL capture Work Authorization / No Visa Sponsorship from Key Details
    expect(
      reqs.some((r) => r.category === 'eligibility' && r.constraints.sponsorshipProhibited),
    ).toBe(true);

    // Must capture real Qualifications & Experience skills + Bachelor's degree
    for (const expectedKey of [
      'python',
      'typescript',
      'cpp',
      'ai_coding_tools',
      'llm',
      'agentic_ai',
      'data_lakes',
    ]) {
      expect(skillKeys.has(expectedKey), `Expected skill "${expectedKey}"`).toBe(true);
    }
    expect(reqs.some((r) => r.constraints.requiredDegreeLevel === 'bachelor')).toBe(true);
  });

  it('parses the Vals AI posting cleanly: preserves Preferred -> Technical and Nice to Haves while excluding soft traits, routine practices, and company-specific future duties', () => {
    const valsJd = `
About the Role
We are looking for exceptional engineers to join our team.
You, alongside our team, will own the platform that runs our benchmarks.
What You'll Do
Build distributed systems to run evaluations across multiple models, benchmarks, and machines at scale
Deploy cloud infrastructure using IAC, including deployment pipelines, servers, logging, monitoring, etc.
Contribute to the internal and external libraries we maintain, including our public model library
Develop full-stack features for our platform using React/TypeScript on the frontend and Python/Django on the backend
Perform code and architecture reviews for other members of the team
Help establish engineering best practices across the organization
Collaborate closely with the research team to ensure our infrastructure meets their needs
Preferred Qualifications
Technical
Strong engineering fundamentals: You can build and ship quickly with high quality. You should have a track record of building things of significant scope (within jobs, internships, side projects, open source, etc.)
Python expertise: Significant experience in Python.
System Design Experience: You should be familiar with common concepts like VMs, containerization, load balancers, databases, etc. and when to use them appropriately.
Familiarity with LLMs: You should have experience working with LLM APIs, and understand concepts like temperature, tokenization, reasoning, etc.
Non-technical:
Team collaboration: Experience working with development sprints, Git workflows, and pull request reviews.
Communication: Strong ability to provide and receive feedback effectively. This includes both spoken and written communication (e.g. design docs).
Comfort with Ambiguity: You will often be the one taking a fuzzy problem and breaking it down into clear and actionable steps.
Iteration speed: A tenacity to develop and iterate quickly. If you are coming from a large organization, the speed at which we ship might have a learning curve.
Location: We are an in-person team based in San Francisco. We will support your relocation or transportation as needed.
Nice to Haves
Experience with frontend development, ideally React.
Experience with Django, FastAPI, or other Python-based HTTP servers
Experience working with AWS infrastructure, including IaC
Experience at early-stage startups or your own company
Interest in AI/ML systems and evaluation
What We Offer
Highly competitive salary and meaningful ownership. Excellence is well rewarded.
Relocation and transportation support
Health/dental insurance coverage
401K plan
Unlimited PTO
About Us
Founding team: The core methodology behind this platform comes from NLP evaluation research we conducted at Stanford.
Tech stack: We use Python for most things at Vals AI. Our platform is built on Django, with a React frontend. All of the infra is on AWS using CDK for IaC.
What We're Looking For
Learning velocity: The role encompasses a wide variety of tasks. Rather than expecting you to be an expert on Day 1, we are looking for someone who can learn new skills and technologies quickly.
Ownership: Working in a small, talent-dense team, we expect everyone to show initiative to build where it's needed, not where it's asked. We strive for autonomy over consensus.
Intensity: The LLM landscape is constantly changing. Foundation model labs are continuously pushing the frontier.
Solution-oriented mindset: We're looking for people who see opportunities to craft solutions at each juncture, not those who pass hard problems to others or admit defeat.
`;

    const { requirements, unscoredContext } = extractJobRequirementsWithContext(valsJd);
    const reqSkillKeys = new Set(requirements.flatMap((r) => r.constraints.requiredSkillKeys));
    const reqTexts = requirements.map((r) => `${r.normalizedDescription} ${r.sourceText}`);
    const contextLabels = unscoredContext.map((c) => c.label.toLowerCase());
    const contextTexts = unscoredContext.map((c) => `${c.label} ${c.sourceText}`.toLowerCase());

    // Real skills & domain competencies extracted from What You'll Do, Preferred -> Technical, and Nice to Haves
    for (const expectedKey of [
      'distributed_systems',
      'infrastructure_as_code',
      'fullstack_development',
      'react',
      'typescript',
      'python',
      'django',
      'system_design',
      'llm',
      'llm_apis',
      'fastapi',
      'aws',
    ]) {
      expect(reqSkillKeys.has(expectedKey), `Expected skill "${expectedKey}"`).toBe(true);
    }

    // LLM was mentioned in Preferred -> Technical AND in Intensity prose;
    // Intensity MUST be filtered before skill extraction so LLM stays preferred (not promoted to required_skills).
    expect(
      requirements.find((r) => r.constraints.requiredSkillKeys.includes('llm'))?.category,
    ).toBe('preferred_qualifications');

    // Unverifiable soft traits, routine practices, and company-specific future duties MUST NOT be scored
    for (const forbidden of [
      /learning velocity/i,
      /solution-oriented mindset/i,
      /comfort with ambiguity/i,
      /iteration speed/i,
      /collaborate closely with the research team/i,
      /contribute to the internal and external libraries/i,
      /perform code and architecture reviews/i,
      /help establish engineering best practices/i,
      /spoken and written communication/i,
      /in-person team based in san francisco/i,
      /intensity:/i,
    ]) {
      expect(
        reqTexts.some((t) => forbidden.test(t)),
        `Forbidden requirement matched ${forbidden}`,
      ).toBe(false);
    }

    // Unscored context captures them transparently
    for (const expectedCtx of [
      'learning velocity',
      'ownership',
      'intensity',
      'solution-oriented mindset',
      'comfort with ambiguity',
      'iteration speed',
    ]) {
      expect(
        contextLabels.some((l) => l.includes(expectedCtx)),
        `Expected unscored context label containing "${expectedCtx}"`,
      ).toBe(true);
    }
    expect(contextTexts.some((t) => t.includes('code and architecture reviews'))).toBe(true);
    expect(contextTexts.some((t) => t.includes('engineering best practices'))).toBe(true);
    expect(contextTexts.some((t) => t.includes('research team'))).toBe(true);

    // Metadata hints detect "in-person" as onsite
    expect(extractJobMetadataHints(valsJd, 'Software Engineer').workArrangement).toBe('onsite');
  });

  it('separates Infrastructure as Code from Terraform with strictly one-way implication', () => {
    const profile = createEmptyMasterProfile('2026-12-30T00:00:00.000Z');
    profile.skills = [
      {
        id: 'sk_cdk',
        name: 'AWS CDK',
        normalizedKey: 'aws_cdk',
        provenance: 'explicit_skill',
        evidenceIds: [],
      },
    ];

    const jd = `
Requirements:
- Infrastructure as Code (IaC) experience required
- Terraform experience required
`;
    const reqs = extractAtomicRequirements(jd);
    const pool = buildEvidencePoolFromMasterProfile(profile);
    const evals = evaluateRequirementsDeterministically(reqs, pool, '2026-12-30');

    expect(evals.find((e) => e.description === 'Infrastructure as Code (IaC)')?.status).toBe(
      'fully_supported',
    );
    // Distinct sibling tool: AWS CDK does NOT falsely prove Terraform in strict mode
    expect(evals.find((e) => e.description === 'Terraform')?.status).toBe('not_evidenced');
  });

  it('handles non-tech postings (healthcare) cleanly: keeps real credentials and moves soft traits to unscoredContext', () => {
    const nursingJd = `
What We're Looking For
- Active RN license required
- Epic EHR experience required
- Growth mindset: Thrives when learning new clinical protocols quickly.
- Strong communication: Able to provide and receive feedback effectively.
Nice to Haves
- ACLS certification preferred
`;
    const { requirements, unscoredContext } = extractJobRequirementsWithContext(nursingJd);
    expect(
      requirements.some((r) =>
        r.constraints.requiredCredentialNames.includes('Registered Nurse (RN)'),
      ),
    ).toBe(true);
    expect(requirements.some((r) => r.constraints.requiredSkillKeys.includes('epic_ehr'))).toBe(
      true,
    );
    expect(requirements.some((r) => r.constraints.requiredCredentialNames.includes('ACLS'))).toBe(
      true,
    );
    expect(
      requirements.some((r) =>
        /growth mindset|strong communication/i.test(r.normalizedDescription),
      ),
    ).toBe(false);
    expect(unscoredContext.some((c) => /growth mindset/i.test(c.label))).toBe(true);
    expect(unscoredContext.some((c) => /strong communication/i.test(c.label))).toBe(true);
  });

  it('preserves real skills on mixed soft-trait bullets instead of dropping them', () => {
    const jd = `
Requirements:
- Self-starter with strong Python and AWS experience
- Deliver critical patient care in a fast-paced 24-bed ICU unit
`;
    const { requirements } = extractJobRequirementsWithContext(jd);
    const keys = new Set(requirements.flatMap((r) => r.constraints.requiredSkillKeys));
    expect(keys.has('python')).toBe(true);
    expect(keys.has('aws')).toBe(true);
    expect(keys.has('icu_care')).toBe(true);
  });
});
