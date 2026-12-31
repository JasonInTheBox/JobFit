// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildManualJobSnapshot } from '../../src/application/job-fit-service';
import {
  findTrackedApplicationForJob,
  getAllTrackedApplications,
  importTrackedApplicationsFromCsv,
  removeTrackedApplication,
  saveTrackedJobFromAnalysis,
  updateTrackedApplicationStatus,
  upsertTrackedApplication,
} from '../../src/application/tracker-service';
import {
  computeTrackerStats,
  filterTrackedApplications,
  isApplicationDueSoon,
  isSafeHttpUrl,
  parseTrackedApplicationsCsv,
  serializeTrackedApplicationsToCsv,
  sortTrackedApplications,
  TrackedApplicationSchema,
  type TrackedApplication,
} from '../../src/domain/tracker/schemas';
import { deleteJobFitDatabase } from '../../src/storage/idb/database';
import {
  exportPlaintextBundle,
  importPlaintextBundle,
} from '../../src/storage/repositories/vault-repository';
import { setupVaultSession } from '../../src/storage/vault-session';

function stubChromeStorage() {
  const localStore: Record<string, unknown> = {};
  const sessionStore: Record<string, unknown> = {};

  const makeArea = (backing: Record<string, unknown>) => ({
    setAccessLevel: vi.fn(async () => {}),
    get: vi.fn(async (key?: string | string[]) => {
      if (typeof key === 'string') return { [key]: backing[key] };
      if (Array.isArray(key)) return Object.fromEntries(key.map((k) => [k, backing[k]]));
      return { ...backing };
    }),
    set: vi.fn(async (items: Record<string, unknown>) => {
      Object.assign(backing, items);
    }),
    remove: vi.fn(async (keys: string | string[]) => {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete backing[k];
    }),
    clear: vi.fn(async () => {
      for (const k of Object.keys(backing)) delete backing[k];
    }),
  });

  vi.stubGlobal('chrome', {
    storage: {
      local: makeArea(localStore),
      session: makeArea(sessionStore),
      onChanged: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
    },
    alarms: { create: vi.fn(async () => {}), clear: vi.fn(async () => true) },
    runtime: { id: 'jobfit-test', sendMessage: vi.fn(async () => undefined) },
  });
}

describe('Local Application Tracker (encrypted vault, deduplication, filtering, and backups)', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await deleteJobFitDatabase().catch(() => {});
  });

  it('rejects unsafe javascript:/data: URLs in schema validation', () => {
    expect(isSafeHttpUrl('https://boards.greenhouse.io/acme/jobs/123')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,<script>alert(1)</script>')).toBe(false);

    const bad = TrackedApplicationSchema.safeParse({
      schemaVersion: 1,
      id: 'app_1',
      title: 'Engineer',
      sourceUrl: 'javascript:alert(1)',
      savedAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z',
    });
    expect(bad.success).toBe(false);
  });

  it('saves, deduplicates revisits by normalized URL, updates status/appliedAt, filters, computes stats, and round-trips backups', async () => {
    stubChromeStorage();
    await setupVaultSession('Tracker-Vault-Pass-2026!', { iterations: 100_000 });

    const job = buildManualJobSnapshot({
      title: 'Senior Product Engineer',
      company: 'Acme Orbital',
      location: 'Seattle, WA',
      sourceUrl: 'https://jobs.ashbyhq.com/acme/role-42/#apply',
      rawDescription:
        'Requirements:\n- TypeScript and React\n- $170,000 - $200,000 per year\nWe anticipate this job posting will be posted until 12/31/2026.',
    });

    const saved = await saveTrackedJobFromAnalysis({
      job,
      status: 'saved',
      notes: 'Strong team culture.',
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.data.status).toBe('saved');
    expect(saved.data.applyByDate).toBe('2026-12-31');
    expect(saved.data.appliedAt).toBeUndefined();

    // Revisiting the same posting URL without hash/trailing slash deduplicates & updates existing record
    const revisitedJob = buildManualJobSnapshot({
      title: 'Senior Product Engineer',
      company: 'Acme Orbital',
      sourceUrl: 'https://jobs.ashbyhq.com/acme/role-42',
      rawDescription: 'Requirements:\n- TypeScript and React',
    });
    const found = await findTrackedApplicationForJob(revisitedJob);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.data?.id).toBe(saved.data.id);

    const markedApplied = await saveTrackedJobFromAnalysis({
      job: revisitedJob,
      status: 'applied',
    });
    expect(markedApplied.ok).toBe(true);
    if (!markedApplied.ok) return;
    expect(markedApplied.data.id).toBe(saved.data.id);
    expect(markedApplied.data.status).toBe('applied');
    expect(markedApplied.data.appliedAt).toBeDefined();
    expect(markedApplied.data.notes).toBe('Strong team culture.');

    // Add a second manual application and test status transition + filtering + stats
    const manual = await upsertTrackedApplication({
      title: 'Clinical Operations Lead',
      company: 'Northstar Health',
      status: 'interviewing',
      notes: 'Panel scheduled Friday',
    });
    expect(manual.ok).toBe(true);
    if (!manual.ok) return;

    const upgraded = await updateTrackedApplicationStatus(manual.data, 'offer');
    expect(upgraded.ok).toBe(true);

    const allRes = await getAllTrackedApplications();
    expect(allRes.ok).toBe(true);
    if (!allRes.ok) return;
    expect(allRes.data).toHaveLength(2);

    const stats = computeTrackerStats(allRes.data);
    expect(stats.total).toBe(2);
    expect(stats.byStatus.applied).toBe(1);
    expect(stats.byStatus.offer).toBe(1);

    expect(filterTrackedApplications(allRes.data, { status: 'offer' })).toHaveLength(1);
    expect(filterTrackedApplications(allRes.data, { query: 'Friday' })).toHaveLength(1);

    // Export plaintext backup, delete one, re-import, and verify full restore
    const backup = await exportPlaintextBundle();
    expect(backup.trackedApplications).toHaveLength(2);

    await removeTrackedApplication(saved.data.id);
    const afterDelete = await getAllTrackedApplications();
    expect(afterDelete.ok && afterDelete.data.length).toBe(1);

    await importPlaintextBundle(backup);
    const afterRestore = await getAllTrackedApplications();
    expect(afterRestore.ok && afterRestore.data.length).toBe(2);

    // Verify RFC-4180 CSV serialization + spreadsheet formula-injection neutralization
    const csv = serializeTrackedApplicationsToCsv([
      {
        ...saved.data,
        title: '=HYPERLINK("https://evil.example","Click")',
        notes: 'Line 1, "quoted"\n+SUM(A1:A2)',
      },
    ]);
    expect(csv).toContain('Title,Company,Status');
    expect(csv).toContain(`"'=HYPERLINK(""https://evil.example"",""Click"")"`);
    expect(csv).toContain('"Line 1, ""quoted""\n+SUM(A1:A2)"');
  });

  it('supports Due-Soon filtering, multi-mode sorting, inline deadline clearing, and safe RFC-4180 CSV import with deduplication', async () => {
    stubChromeStorage();
    await setupVaultSession('Tracker-Csv-Pass-2026!', { iterations: 100_000 });

    const baseNow = '2026-05-01T10:00:00.000Z';
    const makeApp = (overrides: Partial<TrackedApplication>): TrackedApplication =>
      TrackedApplicationSchema.parse({
        schemaVersion: 1,
        id: `app_${crypto.randomUUID().slice(0, 8)}`,
        title: 'Backend Engineer',
        company: 'Acme Corp',
        status: 'saved',
        savedAt: baseNow,
        updatedAt: baseNow,
        ...overrides,
      });

    const dueSoonApp = makeApp({
      title: 'ML Engineer',
      company: 'Nova Labs',
      status: 'saved',
      applyByDate: '2026-05-05',
      resumeFitScore: 72,
      updatedAt: '2026-05-01T08:00:00.000Z',
    });
    const farDeadlineHighFit = makeApp({
      title: 'Staff Engineer',
      company: 'Orbit Systems',
      status: 'applied',
      applyByDate: '2026-06-15',
      resumeFitScore: 91,
      updatedAt: '2026-05-01T12:00:00.000Z',
    });
    const closedSoonApp = makeApp({
      title: 'Closed Role',
      company: 'OldCo',
      status: 'rejected',
      applyByDate: '2026-05-03',
      resumeFitScore: 80,
      updatedAt: '2026-05-01T09:00:00.000Z',
    });
    const noDeadlineNoFit = makeApp({
      title: 'Generalist',
      company: 'Starter Inc',
      status: 'saved',
      updatedAt: '2026-05-01T11:00:00.000Z',
    });

    const list = [dueSoonApp, farDeadlineHighFit, closedSoonApp, noDeadlineNoFit];

    // Due-soon filter (within 7 days of 2026-05-01, active statuses only)
    expect(isApplicationDueSoon(dueSoonApp, 7, '2026-05-01')).toBe(true);
    expect(isApplicationDueSoon(farDeadlineHighFit, 7, '2026-05-01')).toBe(false);
    expect(isApplicationDueSoon(closedSoonApp, 7, '2026-05-01')).toBe(false);
    const filteredDueSoon = filterTrackedApplications(list, {
      dueSoonOnly: true,
      withinDays: 7,
      todayLocalIso: '2026-05-01',
    });
    expect(filteredDueSoon.map((a) => a.title)).toEqual(['ML Engineer']);

    // Sorting modes
    expect(sortTrackedApplications(list, 'apply_by_asc').map((a) => a.title)).toEqual([
      'Closed Role',
      'ML Engineer',
      'Staff Engineer',
      'Generalist',
    ]);
    expect(sortTrackedApplications(list, 'fit_desc').map((a) => a.title)).toEqual([
      'Staff Engineer',
      'Closed Role',
      'ML Engineer',
      'Generalist',
    ]);

    // Round-trip CSV export -> import with formula-prefix unwrapping + embedded quotes/newlines
    const exportedCsv = serializeTrackedApplicationsToCsv([
      {
        ...dueSoonApp,
        sourceUrl: 'https://boards.greenhouse.io/novalabs/jobs/101',
        title: '=HYPERLINK("https://example.com","ML Engineer")',
        notes: 'Referred by Alex, "top choice"\n+Follow up Monday',
      },
    ]);
    const parsedRoundTrip = parseTrackedApplicationsCsv(exportedCsv, baseNow);
    expect(parsedRoundTrip.skippedCount).toBe(0);
    expect(parsedRoundTrip.applications).toHaveLength(1);
    expect(parsedRoundTrip.applications[0]?.title).toBe(
      '=HYPERLINK("https://example.com","ML Engineer")',
    );
    expect(parsedRoundTrip.applications[0]?.notes).toBe(
      'Referred by Alex, "top choice"\n+Follow up Monday',
    );
    expect(parsedRoundTrip.applications[0]?.applyByDate).toBe('2026-05-05');
    expect(parsedRoundTrip.applications[0]?.resumeFitScore).toBe(72);

    // Import CSV into vault with unsafe URL rejection + URL & (title, company) deduplication
    const externalCsv = [
      'Title,Company,Status,Apply By,Posting URL,Notes',
      'Frontend Engineer,Acme,Applied,2026-05-07,https://jobs.lever.co/acme/123,"Great product, remote"',
      'Frontend Engineer (Duplicate URL),Acme,Saved,2026-05-07,https://jobs.lever.co/acme/123/#apply,"Same URL"',
      'Frontend Engineer,Acme,Saved,2026-05-07,,"Same title & company"',
      'Malicious Role,EvilCo,Saved,2026-05-07,javascript:alert(1),"Must be skipped"',
      'Data Analyst,Beta Health,Interviewing,05/20/2026,https://beta.example.com/jobs/9,"Slash date"',
    ].join('\r\n');

    const importRes = await importTrackedApplicationsFromCsv(externalCsv);
    expect(importRes.ok).toBe(true);
    if (!importRes.ok) return;
    expect(importRes.data.importedCount).toBe(2);
    expect(importRes.data.duplicateCount).toBe(2);
    expect(importRes.data.skippedCount).toBe(1);
    expect(importRes.data.errors[0]).toContain('non-http(s) URL');

    // Re-importing the exact same CSV yields 0 new imports and 4 duplicates (all 4 valid rows)
    const secondImport = await importTrackedApplicationsFromCsv(externalCsv);
    expect(secondImport.ok).toBe(true);
    if (!secondImport.ok) return;
    expect(secondImport.data.importedCount).toBe(0);
    expect(secondImport.data.duplicateCount).toBe(4);
    expect(secondImport.data.skippedCount).toBe(1);

    // Inline editing can clear an existing applyByDate cleanly
    const allImported = await getAllTrackedApplications();
    expect(allImported.ok).toBe(true);
    if (!allImported.ok) return;
    const betaApp = allImported.data.find((a) => a.company === 'Beta Health');
    expect(betaApp?.applyByDate).toBe('2026-05-20');
    if (!betaApp) return;

    const cleared = await upsertTrackedApplication({
      id: betaApp.id,
      title: betaApp.title,
      company: betaApp.company,
      status: betaApp.status,
      applyByDate: '',
      notes: 'Cleared deadline',
      existing: betaApp,
    });
    expect(cleared.ok).toBe(true);
    if (cleared.ok) {
      expect(cleared.data.applyByDate).toBeUndefined();
      expect(cleared.data.notes).toBe('Cleared deadline');
    }

    // Security & edge-case CSV regressions: unclosed quote, missing Title header, leading-space formula & garbage timestamps
    const unclosedQuote = await importTrackedApplicationsFromCsv(
      'Title,Company\r\n"Broken Role,Acme',
    );
    expect(unclosedQuote.ok).toBe(false);

    const missingTitle = await importTrackedApplicationsFromCsv('Company,Status\r\nAcme,Saved');
    expect(missingTitle.ok).toBe(false);

    const leadingSpaceFormulaCsv = serializeTrackedApplicationsToCsv([
      makeApp({
        title: '=HYPERLINK("https://evil.example","Hi")',
        notes: ' =1+1\n+2',
      }),
      makeApp({
        title: 'Control Char Note',
        notes: '\n=SUM(A1:A2)',
      }),
    ]);
    expect(leadingSpaceFormulaCsv).toContain(`"' =1+1`);
    expect(leadingSpaceFormulaCsv).toContain(`"'\n=SUM(A1:A2)"`);
    const parsedSpaceFormula = parseTrackedApplicationsCsv(leadingSpaceFormulaCsv, baseNow);
    expect(parsedSpaceFormula.applications[0]?.notes).toBe(' =1+1\n+2');
    expect(parsedSpaceFormula.applications[1]?.notes).toBe('\n=SUM(A1:A2)');

    const garbageTimestampParsed = parseTrackedApplicationsCsv(
      'Title,Company,Saved At\r\nProduct Manager,Gamma,Row 12',
      baseNow,
    );
    expect(garbageTimestampParsed.skippedCount).toBe(0);
    expect(garbageTimestampParsed.applications[0]?.savedAt).toBe(baseNow);
  });
});
