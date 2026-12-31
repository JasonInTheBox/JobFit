import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteAllUserData, getOrInitMasterProfile } from '../../src/application/profile-service';
import {
  deleteSavedResume,
  getActiveResumeId,
  listSavedResumes,
  loadOriginalResumePdfBytes,
  parsePlainTextResumeDraft,
  saveVerifiedResume,
  setActiveResumeId,
} from '../../src/application/resume-service';
import { MIN_PBKDF2_ITERATIONS } from '../../src/storage/encryption/vault-crypto';
import { resetStorageAccessCacheForTests } from '../../src/storage/storage-access';
import { setupVaultSession } from '../../src/storage/vault-session';

function createMemoryStorageArea() {
  const data = new Map<string, unknown>();
  return {
    setAccessLevel: vi.fn(async () => {}),
    get: vi.fn(async (keys?: string | string[] | null) => {
      if (!keys) return Object.fromEntries(data.entries());
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const k of list) {
        if (data.has(k)) out[k] = data.get(k);
      }
      return out;
    }),
    set: vi.fn(async (items: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(items)) data.set(k, v);
    }),
    remove: vi.fn(async (keys: string | string[]) => {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) data.delete(k);
    }),
    clear: vi.fn(async () => {
      data.clear();
    }),
  };
}

describe('resume-service integration', () => {
  beforeEach(async () => {
    vi.stubGlobal('chrome', {
      storage: {
        local: createMemoryStorageArea(),
        session: createMemoryStorageArea(),
      },
      alarms: {
        create: vi.fn(async () => {}),
        clear: vi.fn(async () => true),
      },
      runtime: {
        sendMessage: vi.fn(async () => {}),
      },
    });
    await setupVaultSession('resume-service-passphrase-2026', {
      iterations: MIN_PBKDF2_ITERATIONS,
    });
  });

  afterEach(async () => {
    await deleteAllUserData();
    resetStorageAccessCacheForTests();
    vi.unstubAllGlobals();
  });

  it('keeps multiple resumes isolated, encrypts original PDF blobs, manages active resume, and deletes atomically', async () => {
    const draft1 = await parsePlainTextResumeDraft(
      'jane@example.com\n\nSkills\nPython, SQL\n\nExperience\nData Analyst at Acme 2022 - Present\n- Built KPI dashboards.',
      'Data Resume',
    );
    expect(draft1.ok).toBe(true);
    if (!draft1.ok) return;

    const fakePdf = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]);
    const saved1 = await saveVerifiedResume({
      resume: {
        schemaVersion: 1,
        id: draft1.data.resumeId,
        name: 'Data Resume',
        sourceFormat: 'pdf',
        extractedText: draft1.data.draft.extractedText,
        extractionWarnings: [],
        structured: draft1.data.draft.structured,
        evidence: draft1.data.draft.evidence,
        createdAt: '2026-12-25T00:00:00.000Z',
        updatedAt: '2026-12-25T00:00:00.000Z',
      },
      originalPdf: { fileName: 'data.pdf', mimeType: 'application/pdf', bytes: fakePdf },
      mergePreview: draft1.data.profileMergePreview,
      selectedContactFields: new Set(['contact.email']),
      mergeNewSkills: true,
    });
    expect(saved1.ok).toBe(true);
    if (!saved1.ok) return;

    expect(await getActiveResumeId()).toBe(saved1.data.id);
    expect(saved1.data.evidence.every((e) => e.verifiedByUser)).toBe(true);

    // Master profile received user-approved email & skills.
    const master = await getOrInitMasterProfile();
    expect(master.ok && master.data.contact.email).toBe('jane@example.com');
    expect(master.ok && master.data.skills.map((s) => s.normalizedKey)).toContain('python');

    // Original PDF blob is retrievable while resume exists.
    const blobId = saved1.data.originalFileRef?.blobId;
    expect(blobId).toBeTruthy();
    const loadedPdf = await loadOriginalResumePdfBytes(blobId!);
    expect(loadedPdf.ok && Array.from(loadedPdf.data ?? [])).toEqual(Array.from(fakePdf));

    // Add second resume with distinct skills; verify isolation.
    const draft2 = await parsePlainTextResumeDraft(
      'Skills\nFigma, UX Research\n\nExperience\nProduct Designer at Beta 2020 - 2022',
      'Design Resume',
    );
    expect(draft2.ok).toBe(true);
    if (!draft2.ok) return;

    const saved2 = await saveVerifiedResume({
      resume: {
        schemaVersion: 1,
        id: draft2.data.resumeId,
        name: 'Design Resume',
        sourceFormat: 'plain_text',
        extractedText: draft2.data.draft.extractedText,
        extractionWarnings: [],
        structured: draft2.data.draft.structured,
        evidence: draft2.data.draft.evidence,
        createdAt: '2026-12-25T00:05:00.000Z',
        updatedAt: '2026-12-25T00:05:00.000Z',
      },
    });
    expect(saved2.ok).toBe(true);
    if (!saved2.ok) return;

    const all = await listSavedResumes();
    expect(all.ok && all.data).toHaveLength(2);

    await setActiveResumeId(saved1.data.id);
    const del = await deleteSavedResume(saved1.data.id);
    expect(del.ok).toBe(true);

    // Deleting active resume falls back to remaining resume and removes encrypted PDF blob.
    expect(await getActiveResumeId()).toBe(saved2.data.id);
    const deletedBlob = await loadOriginalResumePdfBytes(blobId!);
    expect(deletedBlob.ok && deletedBlob.data).toBeNull();
  });
});
