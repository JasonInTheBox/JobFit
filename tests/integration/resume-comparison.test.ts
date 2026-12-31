// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildManualJobSnapshot,
  compareAllResumesForJob,
} from '../../src/application/job-fit-service';
import {
  parsePlainTextResumeDraft,
  saveVerifiedResume,
} from '../../src/application/resume-service';
import { deleteJobFitDatabase } from '../../src/storage/idb/database';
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

describe('compareAllResumesForJob integration', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await deleteJobFitDatabase().catch(() => {});
  });

  it('ranks the strongest resume #1 per job posting while keeping each resume strictly isolated', async () => {
    stubChromeStorage();
    await setupVaultSession('Compare-Vault-Pass-2026!', { iterations: 100_000 });

    const feDraft = await parsePlainTextResumeDraft(
      [
        'Ada Lovelace',
        'SKILLS',
        'TypeScript, React, Next.js, Tailwind CSS, Playwright',
        'EXPERIENCE',
        'Senior Frontend Engineer, Acme Web (2021 - Present)',
        '- Built accessible React and TypeScript design systems.',
      ].join('\n'),
      'Frontend Resume',
    );
    expect(feDraft.ok).toBe(true);
    if (!feDraft.ok) return;

    const beDraft = await parsePlainTextResumeDraft(
      [
        'Ada Lovelace',
        'SKILLS',
        'Python, Django, PostgreSQL, Docker, Kubernetes, AWS, GitHub Actions',
        'EXPERIENCE',
        'Backend Platform Engineer, CloudCore (2020 - Present)',
        '- Scaled Django APIs on AWS and Kubernetes with GitHub Actions CI/CD.',
      ].join('\n'),
      'Backend & Cloud Resume',
    );
    expect(beDraft.ok).toBe(true);
    if (!beDraft.ok) return;

    const now = '2026-12-30T00:00:00.000Z';
    const saveFe = await saveVerifiedResume({
      resume: {
        schemaVersion: 1,
        id: feDraft.data.resumeId,
        name: 'Frontend Resume',
        sourceFormat: 'plain_text',
        extractionWarnings: [],
        extractedText: feDraft.data.draft.extractedText,
        structured: feDraft.data.draft.structured,
        evidence: feDraft.data.draft.evidence,
        createdAt: now,
        updatedAt: now,
      },
      setAsActive: true,
    });
    expect(saveFe.ok).toBe(true);

    const saveBe = await saveVerifiedResume({
      resume: {
        schemaVersion: 1,
        id: beDraft.data.resumeId,
        name: 'Backend & Cloud Resume',
        sourceFormat: 'plain_text',
        extractionWarnings: [],
        extractedText: beDraft.data.draft.extractedText,
        structured: beDraft.data.draft.structured,
        evidence: beDraft.data.draft.evidence,
        createdAt: now,
        updatedAt: now,
      },
    });
    expect(saveBe.ok).toBe(true);

    const backendJob = buildManualJobSnapshot({
      title: 'Backend Infrastructure Engineer',
      company: 'CloudScale',
      rawDescription: [
        'Required Qualifications:',
        '- Python and Django experience required',
        '- PostgreSQL and AWS experience required',
        '- Kubernetes and CI/CD pipeline experience required',
      ].join('\n'),
    });

    const backendCompare = await compareAllResumesForJob(backendJob);
    expect(backendCompare.ok).toBe(true);
    if (!backendCompare.ok) return;
    expect(backendCompare.data.comparedCount).toBe(2);
    expect(backendCompare.data.bestResumeId).toBe(beDraft.data.resumeId);
    expect(backendCompare.data.entries[0]?.resumeName).toBe('Backend & Cloud Resume');
    expect(backendCompare.data.entries[0]?.isBestMatch).toBe(true);
    expect(backendCompare.data.entries[0]?.uniqueStrengths.length).toBeGreaterThan(0);

    const frontendJob = buildManualJobSnapshot({
      title: 'Senior Frontend Engineer',
      company: 'PixelCraft',
      rawDescription: [
        'Required Qualifications:',
        '- TypeScript and React experience required',
        '- Next.js and Tailwind CSS experience required',
        '- Automated testing with Playwright required',
      ].join('\n'),
    });

    const frontendCompare = await compareAllResumesForJob(frontendJob);
    expect(frontendCompare.ok).toBe(true);
    if (!frontendCompare.ok) return;
    expect(frontendCompare.data.bestResumeId).toBe(feDraft.data.resumeId);
    expect(frontendCompare.data.entries[0]?.resumeName).toBe('Frontend Resume');
  });
});
