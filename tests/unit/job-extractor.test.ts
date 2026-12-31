import { describe, expect, it } from 'vitest';
import { extractJobSnapshotFromDocument } from '../../src/browser/adapters/job-extractor';

describe('job-extractor (JSON-LD, Greenhouse, Lever, generic)', () => {
  it('extracts structured JobPosting from JSON-LD @graph', () => {
    document.head.innerHTML = `
      <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "JobPosting",
              "title": "Senior Financial Analyst",
              "hiringOrganization": { "@type": "Organization", "name": "Northwind Corp" },
              "jobLocationType": "TELECOMMUTE",
              "employmentType": "FULL_TIME",
              "baseSalary": {
                "currency": "USD",
                "value": { "minValue": 110000, "maxValue": 135000, "unitText": "YEAR" }
              },
              "description": "<h2>Requirements</h2><ul><li>5+ years of financial modeling and US GAAP experience</li><li>CPA certification required</li></ul>"
            }
          ]
        }
      </script>
    `;
    document.body.innerHTML = '<main>Fallback body</main>';

    const snap = extractJobSnapshotFromDocument(document);
    expect(snap.extractionMethod).toBe('json_ld');
    expect(snap.title).toBe('Senior Financial Analyst');
    expect(snap.company).toBe('Northwind Corp');
    expect(snap.workArrangement).toBe('remote');
    expect(snap.employmentType).toBe('full_time');
    expect(snap.compensation?.minAmount).toBe(110000);
    expect(snap.requirements.some((r) => r.constraints.requiredSkillKeys.includes('gaap'))).toBe(
      true,
    );
    // Block-level HTML newlines must be preserved so "CPA" isn't merged with prior bullet.
    expect(
      snap.requirements.some((r) => r.constraints.requiredCredentialNames.includes('CPA')),
    ).toBe(true);
  });

  it('does not falsely treat the English word "as" as an Associate degree', () => {
    document.head.innerHTML = '';
    document.body.innerHTML = `
      <main>
        <h2>Requirements</h2>
        <ul>
          <li>Experience with tools such as Git and Docker as well as SQL</li>
        </ul>
      </main>
    `;
    const snap = extractJobSnapshotFromDocument(document);
    expect(snap.requirements.some((r) => r.constraints.requiredDegreeLevel === 'associate')).toBe(
      false,
    );
  });
});
