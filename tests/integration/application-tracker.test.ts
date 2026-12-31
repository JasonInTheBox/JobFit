// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildManualJobSnapshot } from '../../src/application/job-fit-service';
import {
  findTrackedApplicationForJob,
  getAllTrackedApplications,
  removeTrackedApplication,
  saveTrackedJobFromAnalysis,
  updateTrackedApplicationStatus,
  upsertTrackedApplication,
} from '../../src/application/tracker-service';
import {
  computeTrackerStats,
  filterTrackedApplications,
  isSafeHttpUrl,
  serializeTrackedApplicationsToCsv,
  TrackedApplicationSchema,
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
});
