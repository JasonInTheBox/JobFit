#!/usr/bin/env node
/* global chrome, document, window */
/**
 * Repeatable Chrome Web Store screenshot & promo-tile generator.
 *
 * Uses 100% synthetic candidate, resume, and job data against the real production
 * MV3 bundle (`.output/chrome-mv3`) in Playwright Chromium to produce exact
 * Chrome Web Store dimensions:
 *   - 5 screenshots at 1280x800 PNG
 *   - 1 small promotional tile at 440x280 PNG
 */

import { chromium } from '@playwright/test';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = process.cwd();
const PROD_EXT_DIR = resolve(ROOT, '.output/chrome-mv3');
const OUT_DIR = resolve(ROOT, 'docs/store-assets');

if (!existsSync(join(PROD_EXT_DIR, 'manifest.json'))) {
  console.error('Production bundle missing. Run `pnpm build` first.');
  process.exit(1);
}

mkdirSync(OUT_DIR, { recursive: true });

function futureDateIso(daysAhead) {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const APPLY_BY_MAIN = futureDateIso(5);
const APPLY_BY_SOON = futureDateIso(3);
const APPLY_BY_LATER = futureDateIso(18);

const JOB_POSTING_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Senior Full-Stack Engineer — Northwind Climate</title>
  <script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: 'Senior Full-Stack Engineer',
    hiringOrganization: { '@type': 'Organization', name: 'Northwind Climate' },
    employmentType: 'FULL_TIME',
    validThrough: `${APPLY_BY_MAIN}T23:59:59Z`,
    jobLocation: {
      '@type': 'Place',
      address: { addressLocality: 'Seattle', addressRegion: 'WA', addressCountry: 'US' },
    },
    baseSalary: {
      '@type': 'MonetaryAmount',
      currency: 'USD',
      value: { '@type': 'QuantitativeValue', minValue: 155000, maxValue: 190000, unitText: 'YEAR' },
    },
  })}</script>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #f8fafc;
      color: #0f172a;
      line-height: 1.55;
    }
    header {
      background: #ffffff;
      border-bottom: 1px solid #e2e8f0;
      padding: 16px 36px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 16px; color: #0f172a; }
    .dot { width: 10px; height: 10px; border-radius: 999px; background: #0d9488; }
    .nav { font-size: 13px; color: #64748b; display: flex; gap: 20px; }
    main { max-width: 760px; margin: 28px auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 30px 34px; }
    .eyebrow { font-size: 12px; font-weight: 600; color: #0d9488; text-transform: uppercase; letter-spacing: 0.06em; }
    h1 { margin: 6px 0 10px; font-size: 26px; letter-spacing: -0.02em; }
    .meta { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 20px; }
    .pill { font-size: 12px; background: #f1f5f9; color: #334155; padding: 4px 10px; border-radius: 999px; font-weight: 500; }
    h2 { font-size: 15px; margin: 20px 0 8px; color: #0f172a; }
    ul { margin: 0; padding-left: 20px; color: #334155; font-size: 14px; }
    li { margin-bottom: 6px; }
    p { font-size: 14px; color: #334155; margin: 0 0 12px; }
  </style>
</head>
<body>
  <header>
    <div class="brand"><span class="dot"></span> Northwind Climate Careers</div>
    <div class="nav"><span>Open Roles</span><span>Engineering</span><span>Mission</span></div>
  </header>
  <main data-testid="job-description">
    <div class="eyebrow">Grid Analytics Platform · Hybrid</div>
    <h1>Senior Full-Stack Engineer</h1>
    <div class="meta">
      <span class="pill">Seattle, WA (Hybrid)</span>
      <span class="pill">Full-Time</span>
      <span class="pill">$155,000 – $190,000 / year</span>
      <span class="pill">Apply by ${APPLY_BY_MAIN}</span>
    </div>
    <p>Help build reliable, accessible grid forecasting tools used by clean-energy operators across North America.</p>
    <h2>Required Qualifications</h2>
    <ul>
      <li>5+ years building production web applications with TypeScript and React.</li>
      <li>Hands-on experience designing relational schemas in PostgreSQL and SQL.</li>
      <li>Experience deploying services on AWS with automated CI/CD pipelines.</li>
      <li>Bachelor's degree in Computer Science or related technical field.</li>
      <li>U.S. work authorization required without visa sponsorship.</li>
    </ul>
    <h2>Preferred Qualifications</h2>
    <ul>
      <li>Experience with Docker containers and GraphQL APIs.</li>
      <li>Exposure to Kubernetes cluster operations.</li>
    </ul>
  </main>
</body>
</html>`;

const APPLICATION_FORM_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Apply — Senior Full-Stack Engineer | Northwind Climate</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #f8fafc;
      color: #0f172a;
    }
    header {
      background: #ffffff;
      border-bottom: 1px solid #e2e8f0;
      padding: 16px 36px;
      font-weight: 700;
      font-size: 16px;
    }
    main { max-width: 720px; margin: 24px auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 26px 32px; }
    h1 { margin: 0 0 4px; font-size: 21px; }
    .sub { font-size: 13px; color: #64748b; margin-bottom: 20px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px; }
    label { display: block; font-size: 12.5px; font-weight: 600; color: #334155; margin-bottom: 5px; }
    input[type="text"], input[type="email"], input[type="tel"], input[type="url"], select {
      width: 100%;
      padding: 9px 11px;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      font-size: 13.5px;
      background: #fff;
    }
    .field { margin-bottom: 14px; }
    .consent { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: #475569; margin: 16px 0; }
    .submit { background: #0f172a; color: #fff; border: 0; padding: 10px 18px; border-radius: 8px; font-weight: 600; font-size: 13.5px; }
  </style>
</head>
<body>
  <header>Northwind Climate — Application</header>
  <main>
    <h1>Senior Full-Stack Engineer</h1>
    <div class="sub">Seattle, WA · Hybrid · Full-Time</div>
    <form id="application-form" onsubmit="event.preventDefault();">
      <div class="grid">
        <div>
          <label for="first_name">First Name *</label>
          <input id="first_name" name="first_name" type="text" autocomplete="given-name" required />
        </div>
        <div>
          <label for="last_name">Last Name *</label>
          <input id="last_name" name="last_name" type="text" autocomplete="family-name" required />
        </div>
      </div>
      <div class="grid">
        <div>
          <label for="email">Email Address *</label>
          <input id="email" name="email" type="email" autocomplete="email" required />
        </div>
        <div>
          <label for="phone">Phone Number</label>
          <input id="phone" name="phone" type="tel" autocomplete="tel" />
        </div>
      </div>
      <div class="grid">
        <div>
          <label for="city">City</label>
          <input id="city" name="city" type="text" autocomplete="address-level2" />
        </div>
        <div>
          <label for="linkedin">LinkedIn Profile</label>
          <input id="linkedin" name="linkedin" type="url" placeholder="https://linkedin.com/in/..." />
        </div>
      </div>
      <div class="grid">
        <div>
          <label for="salary">Desired Annual Salary (USD)</label>
          <input id="salary" name="salary" type="text" placeholder="e.g. $160,000" />
        </div>
        <div>
          <label for="sponsorship">Will you now or in the future require visa sponsorship?</label>
          <select id="sponsorship" name="sponsorship">
            <option value="">Select...</option>
            <option value="Yes">Yes</option>
            <option value="No">No</option>
          </select>
        </div>
      </div>
      <div class="field">
        <label for="eeo_race">Voluntary Self-Identification — Race / Ethnicity (EEO)</label>
        <select id="eeo_race" name="eeo_race">
          <option value="">Prefer not to answer</option>
          <option value="decline">I do not wish to answer</option>
        </select>
      </div>
      <label class="consent">
        <input id="terms_consent" type="checkbox" name="terms_consent" />
        I acknowledge the Privacy Policy and attest that my responses are truthful.
      </label>
      <button type="submit" class="submit">Submit Application</button>
    </form>
  </main>
</body>
</html>`;

async function startMockServer() {
  const server = createServer((req, res) => {
    const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (pathname === '/apply') {
      res.end(APPLICATION_FORM_HTML);
      return;
    }
    res.end(JOB_POSTING_HTML);
  });
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((r) => server.close(r)),
  };
}

function createScopedExtensionCopy() {
  const tempExtDir = mkdtempSync(join(tmpdir(), 'jobfit-store-ext-'));
  cpSync(PROD_EXT_DIR, tempExtDir, { recursive: true });
  const manifestPath = join(tempExtDir, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'));
  // Scoped strictly to local fixture server for automated screenshot capture only.
  manifest.host_permissions = ['http://127.0.0.1/*'];
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return tempExtDir;
}

async function compositeSideBySide(page, leftPngBuf, rightPngBuf, outputPath) {
  const leftB64 = leftPngBuf.toString('base64');
  const rightB64 = rightPngBuf.toString('base64');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.setContent(`<!doctype html>
    <html>
      <body style="margin:0;padding:0;width:1280px;height:800px;display:flex;overflow:hidden;background:#e2e8f0;">
        <img src="data:image/png;base64,${leftB64}" style="width:859px;height:800px;object-fit:cover;display:block;" />
        <div style="width:1px;height:800px;background:#cbd5e1;flex-shrink:0;"></div>
        <img src="data:image/png;base64,${rightB64}" style="width:420px;height:800px;object-fit:cover;display:block;" />
      </body>
    </html>`);
  await page.screenshot({ path: outputPath, type: 'png' });
}

async function capturePromoTile(page, outputPath) {
  await page.setViewportSize({ width: 440, height: 280 });
  await page.setContent(`<!doctype html>
    <html lang="en">
    <head>
      <meta charset="utf-8" />
      <style>
        * { box-sizing: border-box; }
        body {
          margin: 0;
          width: 440px;
          height: 280px;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          background: #1B1D21;
          color: #F6F1E7;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          padding: 30px 32px;
        }
        .top { display: flex; align-items: center; gap: 14px; }
        .badge {
          width: 46px;
          height: 46px;
          border-radius: 12px;
          background: #123F3C;
          border: 1px solid rgba(255, 255, 255, 0.14);
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }
        .name { font-size: 24px; font-weight: 700; letter-spacing: -0.02em; color: #F6F1E7; }
        .tag { font-size: 11px; color: #7DD3C7; font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; margin-top: 2px; }
        .headline { font-size: 18px; font-weight: 600; line-height: 1.35; color: #E5E7EB; margin: 0; }
        .pills { display: flex; flex-wrap: wrap; gap: 8px; }
        .pill {
          font-size: 11.5px;
          font-weight: 600;
          padding: 5px 10px;
          border-radius: 999px;
          background: #24282E;
          border: 1px solid #353B45;
          color: #E5E7EB;
        }
      </style>
    </head>
    <body>
      <div class="top">
        <div class="badge">
          <svg width="36" height="36" viewBox="0 0 128 128" fill="none">
            <g transform="translate(2 -3)">
              <path d="M 55.5 28.5 L 96.5 28.5 L 94.8 35.0 C 87.2 35.3, 84.3 37.4, 82.4 45.2 L 72.1 84.6 C 67.8 100.8, 57.6 107.8, 43.4 107.8 C 33.4 107.8, 26.8 102.6, 26.8 95.3 C 26.8 89.7, 31.1 85.4, 36.6 85.4 C 41.3 85.4, 44.6 88.6, 44.6 93.1 C 44.6 95.8, 43.4 97.9, 41.6 99.1 C 42.9 99.8, 44.6 100.2, 46.6 100.2 C 53.0 100.2, 56.9 95.8, 59.5 85.5 L 69.8 45.2 C 71.7 37.4, 69.8 35.3, 62.6 35.0 L 54.0 34.7 Z" fill="#F6F1E7" />
            </g>
          </svg>
        </div>
        <div>
          <div class="name">JobFit</div>
          <div class="tag">Open-Source Chrome Extension</div>
        </div>
      </div>
      <p class="headline">Explainable job fit analysis &amp; conservative autofill — 100% local-first.</p>
      <div class="pills">
        <span class="pill">Offline Core</span>
        <span class="pill">AES-256 Vault</span>
        <span class="pill">No Auto-Submit</span>
      </div>
    </body>
    </html>`);
  await page.screenshot({ path: outputPath, type: 'png' });
}

async function main() {
  const server = await startMockServer();
  const tempExtDir = createScopedExtensionCopy();
  const userDataDir = mkdtempSync(join(tmpdir(), 'jobfit-store-profile-'));

  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: true,
    args: [
      `--disable-extensions-except=${tempExtDir}`,
      `--load-extension=${tempExtDir}`,
      '--no-sandbox',
    ],
  });

  try {
    let [sw] = context.serviceWorkers();
    if (!sw) {
      sw = await context.waitForEvent('serviceworker', { timeout: 15_000 });
    }
    const extId = new URL(sw.url()).host;

    // 1. Setup vault, Warm Paper theme, synthetic Master Profile, Preferences & Resume
    const optionsPage = await context.newPage();
    await optionsPage.setViewportSize({ width: 1280, height: 800 });
    await optionsPage.goto(`chrome-extension://${extId}/options.html`, {
      waitUntil: 'domcontentloaded',
    });

    await optionsPage.locator('#vault-passphrase').fill('Store-Synthetic-Pass-2026!');
    await optionsPage.locator('#vault-passphrase-confirm').fill('Store-Synthetic-Pass-2026!');
    await optionsPage.getByRole('button', { name: /Create Encrypted Vault/i }).click();
    await optionsPage.getByText('Vault Unlocked').waitFor({ state: 'visible' });

    // Switch to Warm Paper theme for crisp editorial light screenshots
    await optionsPage.getByRole('button', { name: 'Appearance' }).click();
    await optionsPage.getByRole('radio', { name: /Warm Paper/i }).click();

    // Fill synthetic Master Profile (includes Docker & GraphQL which we'll omit from active resume)
    await optionsPage.getByRole('button', { name: 'Master Profile' }).click();
    await optionsPage.locator('#first-name').fill('Jordan');
    await optionsPage.locator('#last-name').fill('Rivera');
    await optionsPage.locator('#contact-email').fill('jordan.rivera@example.com');
    await optionsPage.locator('#contact-phone').fill('206-555-0148');
    await optionsPage.locator('#contact-city').fill('Seattle');
    await optionsPage.locator('#contact-state').fill('WA');
    await optionsPage.locator('#link-linkedin').fill('https://linkedin.com/in/jordanrivera');
    await optionsPage.locator('#link-github').fill('https://github.com/jordanrivera');

    await optionsPage.getByRole('button', { name: /\+ Add Experience/i }).click();
    await optionsPage.getByRole('textbox', { name: 'Company' }).first().fill('Cascade Cloud');
    await optionsPage
      .getByRole('textbox', { name: 'Job title' })
      .first()
      .fill('Senior Software Engineer');
    await optionsPage.getByRole('textbox', { name: 'Start date' }).first().fill('2020-01');
    await optionsPage.getByRole('checkbox', { name: 'Current' }).first().check();
    await optionsPage
      .getByRole('textbox', { name: 'Experience highlights' })
      .first()
      .fill(
        'Built production TypeScript and React web applications backed by PostgreSQL, AWS, Docker, GraphQL, and GitHub Actions CI/CD.',
      );

    await optionsPage.getByRole('button', { name: /\+ Add Education/i }).click();
    await optionsPage
      .getByPlaceholder(/Institution/i)
      .first()
      .fill('University of Washington');
    await optionsPage
      .getByPlaceholder(/Degree/i)
      .first()
      .fill('Bachelor of Science');
    await optionsPage
      .getByPlaceholder(/Field of Study/i)
      .first()
      .fill('Computer Science');

    const skillInput = optionsPage.getByRole('textbox', { name: 'Add skill' });
    for (const s of [
      'TypeScript',
      'React',
      'Node.js',
      'PostgreSQL',
      'GitHub Actions',
      'AWS',
      'Docker',
      'GraphQL',
    ]) {
      await skillInput.fill(s);
      await skillInput.press('Enter');
    }

    await optionsPage.getByRole('button', { name: /Save Profile/i }).click();
    await optionsPage
      .getByText(/Master Profile saved and encrypted locally/i)
      .waitFor({ state: 'visible' });

    // Screenshot 04: Dashboard Master Profile (Warm Paper)
    await optionsPage.evaluate(() => window.scrollTo(0, 0));
    await optionsPage.waitForTimeout(150);
    await optionsPage.screenshot({
      path: join(OUT_DIR, '04-dashboard-master-profile.png'),
      type: 'png',
    });

    // Configure Job Preferences (Employment, Arrangement, Compensation, US Work Authorization)
    await optionsPage.getByRole('button', { name: 'Job Preferences' }).click();
    await optionsPage.getByRole('button', { name: 'Full-time', exact: true }).click();
    await optionsPage.getByRole('button', { name: 'Hybrid', exact: true }).click();
    await optionsPage.getByRole('button', { name: 'Remote', exact: true }).click();
    await optionsPage.locator('#comp-min').fill('145000');
    await optionsPage.locator('#comp-pref').fill('175000');
    await optionsPage.getByRole('button', { name: /\+ Add Country/i }).click();
    await optionsPage.getByRole('button', { name: /Save Preferences/i }).click();
    await optionsPage.getByText(/Job preferences saved/i).waitFor({ state: 'visible' });

    // Import Active Resume (intentionally omits Docker & GraphQL so Resume Fit < Candidate Fit & Tailor tab shines)
    await optionsPage.getByRole('button', { name: 'Resumes' }).click();
    await optionsPage.getByRole('button', { name: /Paste Text \/ Manual/i }).click();
    const pasteNameInput = optionsPage.getByPlaceholder(/e\.g\. Software Engineer/i);
    if (await pasteNameInput.count()) {
      await pasteNameInput.fill('Full-Stack Resume (2026)');
    }
    await optionsPage
      .getByLabel('Resume text')
      .fill(
        [
          'Jordan Rivera',
          'jordan.rivera@example.com | Seattle, WA',
          '',
          'SUMMARY',
          'Senior Full-Stack Engineer with 6 years building resilient TypeScript, React, and PostgreSQL web platforms on AWS.',
          '',
          'SKILLS',
          'TypeScript, React, PostgreSQL, SQL, AWS, GitHub Actions',
          '',
          'EXPERIENCE',
          'Senior Software Engineer, Cascade Cloud (2020 - Present)',
          '- Architected real-time analytics dashboards in TypeScript and React serving 120k monthly users.',
          '- Designed PostgreSQL time-series schemas and automated deployment pipelines using GitHub Actions on AWS.',
          '',
          'Software Engineer, Puget Systems Lab (2018 - 2020)',
          '- Built customer-facing React applications and Node.js services with automated regression testing.',
          '',
          'EDUCATION',
          'B.S. in Computer Science, University of Washington',
        ].join('\n'),
      );
    await optionsPage.getByRole('button', { name: /Extract & Review/i }).click();
    await optionsPage.getByRole('button', { name: /Save Verified Resume/i }).waitFor();
    const reviewNameInput = optionsPage.getByLabel(/Resume name/i);
    if (await reviewNameInput.count()) {
      await reviewNameInput.fill('Full-Stack Resume (2026)');
    }
    await optionsPage.getByRole('button', { name: /Save Verified Resume/i }).click();
    await optionsPage
      .getByText(/Active/i)
      .first()
      .waitFor({ state: 'visible' });

    // Seed synthetic Application Tracker entries via CSV Import
    await optionsPage.getByRole('button', { name: 'Applications' }).click();
    const syntheticCsv = [
      'Title,Company,Status,Location,Work Arrangement,Platform,Resume Used,Resume Fit,Candidate Fit,Preference Fit,Compensation,Apply By,Posting URL,Notes',
      `Senior Full-Stack Engineer,Northwind Climate,Saved,"Seattle, WA",hybrid,greenhouse,Full-Stack Resume (2026),86%,94%,100%,$155k-$190k,${APPLY_BY_MAIN},https://boards.greenhouse.io/northwind/jobs/401,Strong match — highlight Docker & GraphQL from Master Profile.`,
      `Staff Frontend Engineer,Meridian Robotics,Interviewing,"San Francisco, CA",hybrid,lever,Full-Stack Resume (2026),82%,88%,92%,$175k-$205k,${APPLY_BY_SOON},https://jobs.lever.co/meridian/role-22,Architecture panel scheduled Thursday at 2pm.`,
      `Platform Engineer,Verve Health,Applied,"Remote (US)",remote,ashby,Full-Stack Resume (2026),79%,85%,96%,$150k-$180k,${APPLY_BY_LATER},https://jobs.ashbyhq.com/verve/992,Submitted with tailored summary.`,
      `Lead Web Engineer,Solaris Energy,Offer,"Seattle, WA",remote,workday,Full-Stack Resume (2026),91%,95%,100%,$168k-$195k,,https://solaris.wd1.myworkdayjobs.com/careers/job/88,Reviewing equity & benefits package.`,
    ].join('\r\n');

    const tempCsvPath = join(tmpdir(), 'jobfit-synthetic-tracker.csv');
    writeFileSync(tempCsvPath, syntheticCsv, 'utf-8');
    await optionsPage
      .locator('input[type="file"][aria-label="Import applications from CSV"]')
      .setInputFiles(tempCsvPath);
    await optionsPage.getByText(/Imported 4 application/i).waitFor({ state: 'visible' });
    rmSync(tempCsvPath, { force: true });

    // Switch to Warm Charcoal dark theme for Screenshot 05 (Application Tracker)
    await optionsPage.getByRole('button', { name: 'Appearance' }).click();
    await optionsPage.getByRole('radio', { name: /Warm Charcoal/i }).click();
    await optionsPage.getByRole('button', { name: 'Applications' }).click();
    await optionsPage.getByText('Northwind Climate').waitFor({ state: 'visible' });
    await optionsPage.waitForTimeout(150);
    await optionsPage.screenshot({
      path: join(OUT_DIR, '05-application-tracker-dark.png'),
      type: 'png',
    });

    // Switch back to Warm Paper for Side Panel screenshots 01-03
    await optionsPage.getByRole('button', { name: 'Appearance' }).click();
    await optionsPage.getByRole('radio', { name: /Warm Paper/i }).click();

    // 2. Open synthetic Job Posting page + Side Panel (capture 01 & 03)
    const jobPage = await context.newPage();
    await jobPage.setViewportSize({ width: 859, height: 800 });
    await jobPage.goto(`${server.baseUrl}/job-posting`, { waitUntil: 'domcontentloaded' });

    const sidePanel = await context.newPage();
    await sidePanel.setViewportSize({ width: 420, height: 800 });
    await sidePanel.goto(`chrome-extension://${extId}/sidepanel.html`, {
      waitUntil: 'domcontentloaded',
    });
    await sidePanel.getByText('Vault unlocked').waitFor({ state: 'visible' });

    const activateJobTab = async () => {
      await sw.evaluate(async (baseUrl) => {
        const tabs = await chrome.tabs.query({});
        const target = tabs.find((t) => typeof t.url === 'string' && t.url.startsWith(baseUrl));
        if (target?.id !== undefined) {
          await chrome.tabs.update(target.id, { active: true });
        }
      }, server.baseUrl);
    };

    await activateJobTab();
    await sidePanel.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) =>
        /Analyze Current Job/i.test(b.textContent || ''),
      );
      btn?.click();
    });
    await sidePanel.getByText('Resume Fit', { exact: true }).waitFor({ state: 'visible' });
    await sidePanel.waitForTimeout(300);

    const jobPagePng = await jobPage.screenshot({ type: 'png' });
    const sideOverviewPng = await sidePanel.screenshot({ type: 'png' });

    // Screenshot 03: Side Panel Grounded Tailoring & Cover Letter (scrolled directly to Tailor panel)
    await sidePanel.getByRole('tab', { name: /^Tailor/i }).click();
    const tailoringSection = sidePanel.locator(
      'section[aria-label="Grounded Resume Tailoring Assistant"]',
    );
    await tailoringSection.waitFor({ state: 'visible' });
    await sidePanel.evaluate(() => {
      const el = document.querySelector(
        'section[aria-label="Grounded Resume Tailoring Assistant"]',
      );
      if (el) el.scrollIntoView({ block: 'start' });
    });
    await sidePanel.waitForTimeout(200);
    const sideTailorPng = await sidePanel.screenshot({ type: 'png' });

    // 3. Open synthetic Application Form + Side Panel Autofill Preview (capture 02)
    await jobPage.goto(`${server.baseUrl}/apply`, { waitUntil: 'domcontentloaded' });
    await sidePanel.getByRole('tab', { name: 'Autofill' }).click();
    await sidePanel.getByRole('button', { name: /Scan Application Form/i }).waitFor({
      state: 'visible',
    });
    await activateJobTab();
    await sidePanel.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) =>
        /Scan Application Form/i.test(b.textContent || ''),
      );
      btn?.click();
    });
    await sidePanel
      .getByRole('button', { name: /Confirm & Fill/i })
      .waitFor({ state: 'visible', timeout: 15_000 });
    await sidePanel.waitForTimeout(250);

    const formPagePng = await jobPage.screenshot({ type: 'png' });
    const sideAutofillPng = await sidePanel.screenshot({ type: 'png' });

    // 4. Composite all side-by-side 1280x800 screenshots + 440x280 promo tile
    const compositor = await context.newPage();
    await compositeSideBySide(
      compositor,
      jobPagePng,
      sideOverviewPng,
      join(OUT_DIR, '01-job-fit-sidepanel.png'),
    );
    await compositeSideBySide(
      compositor,
      formPagePng,
      sideAutofillPng,
      join(OUT_DIR, '02-controlled-autofill-preview.png'),
    );
    await compositeSideBySide(
      compositor,
      jobPagePng,
      sideTailorPng,
      join(OUT_DIR, '03-grounded-tailoring-cover-letter.png'),
    );
    await capturePromoTile(compositor, join(OUT_DIR, 'promo-tile-440x280.png'));

    console.log('Captured Chrome Web Store assets in docs/store-assets/:');
    console.log('  - 01-job-fit-sidepanel.png (1280x800)');
    console.log('  - 02-controlled-autofill-preview.png (1280x800)');
    console.log('  - 03-grounded-tailoring-cover-letter.png (1280x800)');
    console.log('  - 04-dashboard-master-profile.png (1280x800)');
    console.log('  - 05-application-tracker-dark.png (1280x800)');
    console.log('  - promo-tile-440x280.png (440x280)');
  } finally {
    await context.close();
    await server.close();
    rmSync(tempExtDir, { recursive: true, force: true });
    rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
