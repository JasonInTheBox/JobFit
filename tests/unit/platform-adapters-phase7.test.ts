import { describe, expect, it } from 'vitest';
import { extractWithPlatformAdapter } from '../../src/browser/adapters/platform-adapters';

describe('Phase 7 platform job extraction adapters (Ashby, Workday, LinkedIn, Indeed)', () => {
  it('extracts structured job posting fields from Ashby DOM', () => {
    document.body.innerHTML = `
      <main>
        <h1 class="ashby-job-posting-heading">Staff Security Engineer</h1>
        <div data-testid="job-posting-location">San Francisco, CA (Hybrid)</div>
        <div data-testid="job-posting-description">
          <p>We are seeking a Staff Security Engineer to lead application security reviews and cloud infrastructure hardening across AWS and Kubernetes.</p>
          <ul><li>5+ years security engineering experience</li></ul>
        </div>
      </main>
    `;

    const res = extractWithPlatformAdapter(
      document,
      'https://jobs.ashbyhq.com/acme-labs/12345678-1234-1234-1234-1234567890ab',
    );
    expect(res?.platform).toBe('ashby');
    expect(res?.title).toBe('Staff Security Engineer');
    expect(res?.company).toBe('Acme Labs');
    expect(res?.location).toBe('San Francisco, CA (Hybrid)');
    expect(res?.description).toContain('application security reviews');
  });

  it('extracts structured job posting fields from Workday DOM', () => {
    document.body.innerHTML = `
      <div data-automation-id="jobPostingPage">
        <h2 data-automation-id="jobPostingHeader">Clinical Nurse Manager</h2>
        <div data-automation-id="locations"><dd>Boston, MA</dd></div>
        <div data-automation-id="jobPostingDescription">
          <p>Oversee inpatient nursing operations, ICU staffing, and clinical compliance audits across our regional medical center.</p>
        </div>
      </div>
    `;

    const res = extractWithPlatformAdapter(
      document,
      'https://northstar-health.wd5.myworkdayjobs.com/en-US/External/job/Clinical-Nurse-Manager',
    );
    expect(res?.platform).toBe('workday');
    expect(res?.title).toBe('Clinical Nurse Manager');
    expect(res?.company).toBe('Northstar Health');
    expect(res?.location).toBe('Boston, MA');
    expect(res?.description).toContain('inpatient nursing operations');
  });

  it('extracts read-only job posting containers from LinkedIn and Indeed', () => {
    document.body.innerHTML = `
      <h1 class="top-card-layout__title">Senior Financial Analyst</h1>
      <a class="topcard__org-name-link">Meridian Capital</a>
      <span class="topcard__flavor--bullet">New York, NY</span>
      <div class="show-more-less-html__markup">
        Own quarterly GAAP reporting, FP&amp;A budget variance analysis, and executive board forecasts.
      </div>
    `;
    const li = extractWithPlatformAdapter(document, 'https://www.linkedin.com/jobs/view/987654321');
    expect(li?.platform).toBe('linkedin');
    expect(li?.title).toBe('Senior Financial Analyst');
    expect(li?.company).toBe('Meridian Capital');
    expect(li?.description).toContain('GAAP reporting');

    document.body.innerHTML = `
      <h1 data-testid="jobsearch-JobInfoHeader-title">Supply Chain Planner</h1>
      <div data-testid="inlineHeader-companyName">Cascade Logistics</div>
      <div data-testid="inlineHeader-companyLocation">Portland, OR</div>
      <div id="jobDescriptionText">
        Manage vendor sourcing, SAP inventory forecasting, and regional freight fulfillment KPIs.
      </div>
    `;
    const ind = extractWithPlatformAdapter(document, 'https://www.indeed.com/viewjob?jk=abc123');
    expect(ind?.platform).toBe('indeed');
    expect(ind?.title).toBe('Supply Chain Planner');
    expect(ind?.company).toBe('Cascade Logistics');
    expect(ind?.description).toContain('SAP inventory forecasting');
  });
});
