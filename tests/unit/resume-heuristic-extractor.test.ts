import { describe, expect, it } from 'vitest';
import { buildResumeDraftFromText } from '../../src/domain/resume/heuristic-extractor';
import { normalizeResumePlainText } from '../../src/parsers/plain-text-parser';

describe('resume heuristic extractor & plain-text normalizer', () => {
  it('extracts structured sections, contact hints, and page-referenced evidence across industries', () => {
    const page1 = `
Alex Rivera
alex.rivera@example.com | (555) 234-5678 | https://linkedin.com/in/alexrivera

Summary
Licensed Registered Nurse with 6 years of ICU and emergency triage experience.

Skills
Patient Triage, ICU Care, Epic EHR, ACLS, BLS

Experience
ICU Registered Nurse at Metro General Hospital 2021 - Present
- Managed critical care telemetry and medication administration for high-acuity patients.
`;
    const page2 = `
Education
Bachelor of Science in Nursing (BSN), State University

Licenses
Registered Nurse (RN) — California Board of Registered Nursing
`;
    const combined = normalizeResumePlainText(`${page1}\n\n${page2}`).text;
    const draft = buildResumeDraftFromText('res_rn', combined, {
      pages: [
        { pageNumber: 1, text: page1 },
        { pageNumber: 2, text: page2 },
      ],
      now: '2026-12-25T00:00:00.000Z',
    });

    expect(draft.pageCount).toBe(2);
    expect(draft.detectedContact.email).toBe('alex.rivera@example.com');
    expect(draft.detectedContact.linkedin).toBe('https://linkedin.com/in/alexrivera');
    expect(draft.structured.skills.map((s) => s.name)).toContain('Epic EHR');
    expect(draft.structured.experience).toHaveLength(1);
    expect(draft.structured.experience[0]?.isCurrent).toBe(true);
    expect(draft.structured.education).toHaveLength(1);
    expect(draft.structured.credentials).toHaveLength(1);
    expect(draft.structured.credentials[0]?.kind).toBe('license');

    const licenseEv = draft.evidence.find((e) => e.section === 'licenses');
    expect(licenseEv?.pageNumber).toBe(2);
    expect(licenseEv?.verifiedByUser).toBe(false);
  });

  it('strips invisible unicode characters and warns on very short/scanned text', () => {
    const cleaned = normalizeResumePlainText('Short\u200B text\u{E0041} only');
    expect(cleaned.text).toBe('Short text only');

    const draft = buildResumeDraftFromText('res_scan', cleaned.text);
    expect(draft.warnings.length).toBeGreaterThan(0);
    expect(draft.warnings[0]).toContain('scanned');
  });

  it('deduplicates repeated evidence excerpts within the same section', () => {
    const repeated = `
Skills
Python, SQL, TypeScript
Python, SQL, TypeScript

Experience
Software Engineer at Acme 2022 - Present
- Built distributed ETL pipelines in Python.
- Built distributed ETL pipelines in Python.
`;
    const draft = buildResumeDraftFromText('res_dedup', repeated);
    const skillEvidence = draft.evidence.filter((e) => e.section === 'skills');
    expect(skillEvidence).toHaveLength(1);
    const expEvidence = draft.evidence.filter(
      (e) => e.section === 'experience' && e.excerpt.includes('ETL pipelines'),
    );
    expect(expEvidence).toHaveLength(1);
    expect(draft.structured.experience[0]?.highlights).toHaveLength(1);
  });

  it('groups multi-line Education entries (school, location, degree, major, dates, GPA, honors), supports Month-Year dates, and collapses overlapping fragments', () => {
    const resume = `
Experience
Senior Engineer at Orbit Systems | Jan 2022 - Present
Seattle, WA
- Built real-time telemetry dashboards in React and TypeScript.
- Built real-time telemetry dashboards in React and TypeScript

Education
University of Washington
Seattle, WA
Bachelor of Science in Computer Science | Sep 2018 - Jun 2022
GPA: 3.92/4.0 · Dean's List
Massachusetts Institute of Technology
Master of Science in Data Science, 2022 - 2024
`;
    const draft = buildResumeDraftFromText('res_edu_group', resume);

    // Experience parsed with YYYY-MM and attached standalone location
    expect(draft.structured.experience).toHaveLength(1);
    expect(draft.structured.experience[0]?.startDate).toBe('2022-01');
    expect(draft.structured.experience[0]?.location).toBe('Seattle, WA');
    expect(draft.structured.experience[0]?.highlights).toHaveLength(1);

    // Education grouped into 2 clean entries instead of 6 separate lines!
    expect(draft.structured.education).toHaveLength(2);
    const uw = draft.structured.education[0]!;
    expect(uw.institution).toContain('University of Washington');
    expect(uw.institution).toContain('Seattle, WA');
    expect(uw.degree).toMatch(/Bachelor of Science/i);
    expect(uw.degreeLevel).toBe('bachelor');
    expect(uw.fieldOfStudy).toBe('Computer Science');
    expect(uw.startDate).toBe('2018-09');
    expect(uw.endDate).toBe('2022-06');
    expect(uw.gpa).toBe('3.92/4.0');
    expect(uw.honors).toContain("Dean's List");

    const mit = draft.structured.education[1]!;
    expect(mit.institution).toBe('Massachusetts Institute of Technology');
    expect(mit.degreeLevel).toBe('master');
    expect(mit.fieldOfStudy).toBe('Data Science');
    expect(mit.startDate).toBe('2022');
    expect(mit.endDate).toBe('2024');

    // Only 1 merged evidence record per education entry + 1 deduped telemetry bullet
    const eduEvidence = draft.evidence.filter((e) => e.section === 'education');
    expect(eduEvidence).toHaveLength(2);
    const dashEvidence = draft.evidence.filter((e) => e.excerpt.includes('telemetry dashboards'));
    expect(dashEvidence).toHaveLength(1);
  });
});
