import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEncryptedBackupExport,
  createPlaintextBackupExport,
  deleteAllUserData,
  getOrInitJobPreferences,
  getOrInitMasterProfile,
  importPlaintextBackupJson,
  updateJobPreferences,
  updateMasterProfile,
} from '../../src/application/profile-service';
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

describe('profile-service integration', () => {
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
    await setupVaultSession('strong-service-passphrase-2026', {
      iterations: MIN_PBKDF2_ITERATIONS,
    });
  });

  afterEach(async () => {
    await deleteAllUserData();
    resetStorageAccessCacheForTests();
    vi.unstubAllGlobals();
  });

  it('initializes, updates, exports, and re-imports Master Profile and Job Preferences', async () => {
    const initialProf = await getOrInitMasterProfile();
    expect(initialProf.ok).toBe(true);
    if (!initialProf.ok) return;

    initialProf.data.identity.firstName = 'Sam';
    initialProf.data.identity.lastName = 'Patel';
    initialProf.data.contact.email = 'sam.patel@example.com';

    const savedProf = await updateMasterProfile(initialProf.data);
    expect(savedProf.ok).toBe(true);

    const initialPrefs = await getOrInitJobPreferences();
    expect(initialPrefs.ok).toBe(true);
    if (!initialPrefs.ok) return;

    initialPrefs.data.targetTitles = ['Financial Analyst'];
    initialPrefs.data.compensation = {
      currency: 'USD',
      period: 'annual',
      minimum: 90000,
      preferred: 110000,
    };
    const savedPrefs = await updateJobPreferences(initialPrefs.data);
    expect(savedPrefs.ok).toBe(true);

    const encExport = await createEncryptedBackupExport();
    expect(encExport.ok).toBe(true);

    const plainExport = await createPlaintextBackupExport();
    expect(plainExport.ok).toBe(true);
    if (!plainExport.ok) return;
    expect(plainExport.data.masterProfile?.identity.firstName).toBe('Sam');
    expect(plainExport.data.jobPreferences?.targetTitles).toEqual(['Financial Analyst']);

    // Mutate and re-import to verify roundtrip
    const reimport = await importPlaintextBackupJson(JSON.stringify(plainExport.data));
    expect(reimport.ok).toBe(true);
  });

  it('rejects invalid URLs, invalid compensation ranges, and malformed JSON imports cleanly', async () => {
    const prof = await getOrInitMasterProfile();
    expect(prof.ok).toBe(true);
    if (!prof.ok) return;

    prof.data.links.portfolio = 'javascript:alert(1)';
    const badProf = await updateMasterProfile(prof.data);
    expect(badProf.ok).toBe(false);

    const prefs = await getOrInitJobPreferences();
    expect(prefs.ok).toBe(true);
    if (!prefs.ok) return;

    prefs.data.compensation = {
      currency: 'USD',
      period: 'annual',
      minimum: 120000,
      preferred: 90000,
    };
    const badPrefs = await updateJobPreferences(prefs.data);
    expect(badPrefs.ok).toBe(false);

    const badJson = await importPlaintextBackupJson('{not valid json');
    expect(badJson.ok).toBe(false);

    const badSchema = await importPlaintextBackupJson(JSON.stringify({ schemaVersion: 99 }));
    expect(badSchema.ok).toBe(false);

    const oversized = await importPlaintextBackupJson('x'.repeat(10 * 1024 * 1024 + 1));
    expect(oversized.ok).toBe(false);
    if (!oversized.ok) {
      expect(oversized.error).toContain('10 MB');
    }
  });
});
