import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEmptyJobPreferences,
  createEmptyMasterProfile,
} from '../../src/domain/profile/schemas';
import { MIN_PBKDF2_ITERATIONS } from '../../src/storage/encryption/vault-crypto';
import { idbPut, STORE_CREDENTIALS } from '../../src/storage/idb/database';
import {
  deleteResumeRecord,
  exportEncryptedBackup,
  exportPlaintextBundle,
  importPlaintextBundle,
  listResumeRecords,
  loadEncryptedResumeBlob,
  loadJobPreferences,
  loadMasterProfile,
  saveEncryptedResumeBlob,
  saveJobPreferences,
  saveMasterProfile,
  saveResumeRecord,
  VaultLockedError,
  wipeAllLocalData,
} from '../../src/storage/repositories/vault-repository';
import { resetStorageAccessCacheForTests } from '../../src/storage/storage-access';
import {
  getVaultStatus,
  lockVaultSession,
  SENSITIVE_SESSION_KEYS,
  setupVaultSession,
  unlockVaultSession,
  VAULT_AUTOLOCK_ALARM,
} from '../../src/storage/vault-session';

const TEST_ITERATIONS = MIN_PBKDF2_ITERATIONS;
const PASSPHRASE = 'local-first-vault-passphrase-2026';

function createMemoryStorageArea() {
  const data = new Map<string, unknown>();
  return {
    data,
    setAccessLevel: vi.fn(async () => {}),
    get: vi.fn(async (keys?: string | string[] | null) => {
      if (keys === undefined || keys === null) {
        return Object.fromEntries(data.entries());
      }
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const k of list) {
        if (data.has(k)) out[k] = data.get(k);
      }
      return out;
    }),
    set: vi.fn(async (items: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(items)) {
        data.set(k, v);
      }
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

describe('vault-session & vault-repository integration', () => {
  let localStore: ReturnType<typeof createMemoryStorageArea>;
  let sessionStore: ReturnType<typeof createMemoryStorageArea>;
  let alarmsCreate: ReturnType<typeof vi.fn>;
  let alarmsClear: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStore = createMemoryStorageArea();
    sessionStore = createMemoryStorageArea();
    alarmsCreate = vi.fn();
    alarmsClear = vi.fn(async () => true);

    vi.stubGlobal('chrome', {
      storage: {
        local: localStore,
        session: sessionStore,
      },
      alarms: {
        create: alarmsCreate,
        clear: alarmsClear,
      },
    });
  });

  afterEach(async () => {
    await wipeAllLocalData().catch(() => {});
    resetStorageAccessCacheForTests();
    vi.unstubAllGlobals();
  });

  it('persists encrypted profile, preferences, multiple resumes, and binary PDF across lock/unlock', async () => {
    const status = await setupVaultSession(PASSPHRASE, {
      iterations: TEST_ITERATIONS,
      autoLockMinutes: 15,
    });
    expect(status.initialized).toBe(true);
    expect(status.unlocked).toBe(true);
    expect(alarmsCreate).toHaveBeenCalledWith(VAULT_AUTOLOCK_ALARM, { delayInMinutes: 15 });

    const profile = createEmptyMasterProfile('2026-12-25T00:00:00.000Z');
    profile.identity.firstName = 'Jordan';
    profile.identity.lastName = 'Rivera';
    profile.contact.email = 'jordan@example.com';

    const prefs = createEmptyJobPreferences('2026-12-25T00:00:00.000Z');
    prefs.targetTitles = ['Product Manager'];

    await saveMasterProfile(profile);
    await saveJobPreferences(prefs);
    await saveResumeRecord({
      schemaVersion: 1,
      id: 'res_pm',
      name: 'PM Resume',
      sourceFormat: 'pdf',
      extractedText: 'Led cross-functional product launches.',
      extractionWarnings: [],
      structured: {
        education: [],
        experience: [],
        projects: [],
        skills: [],
        credentials: [],
        languages: [],
        achievements: [],
      },
      evidence: [],
      createdAt: '2026-12-25T00:00:00.000Z',
      updatedAt: '2026-12-25T00:00:00.000Z',
    });
    const fakePdf = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]);
    await saveEncryptedResumeBlob('blob_pm', fakePdf);

    // Simulate cached sensitive session artifacts present before locking.
    await sessionStore.set({
      jobfit_session_fit_reports_v1: { secret: 'resume excerpt' },
      jobfit_session_autofill_plan_v1: { secret: 'email' },
    });

    await lockVaultSession();
    expect(alarmsClear).toHaveBeenCalledWith(VAULT_AUTOLOCK_ALARM);
    for (const key of SENSITIVE_SESSION_KEYS) {
      expect(sessionStore.data.has(key)).toBe(false);
    }

    // Access must fail closed while locked.
    await expect(loadMasterProfile()).rejects.toBeInstanceOf(VaultLockedError);

    // Unlock without re-specifying options and verify autoLockMinutes persisted.
    const unlockedStatus = await unlockVaultSession(PASSPHRASE);
    expect(unlockedStatus.autoLockMinutes).toBe(15);

    const loadedProfile = await loadMasterProfile();
    const loadedPrefs = await loadJobPreferences();
    const loadedResumes = await listResumeRecords();
    const loadedPdf = await loadEncryptedResumeBlob('blob_pm');

    expect(loadedProfile?.identity.firstName).toBe('Jordan');
    expect(loadedPrefs?.targetTitles).toEqual(['Product Manager']);
    expect(loadedResumes).toHaveLength(1);
    expect(loadedResumes[0]?.id).toBe('res_pm');
    expect(Array.from(loadedPdf ?? [])).toEqual(Array.from(fakePdf));

    // Deleting resume without passing blobId explicitly should still delete linked blob if referenced.
    await deleteResumeRecord('res_pm', 'blob_pm');
    expect(await listResumeRecords()).toHaveLength(0);
    expect(await loadEncryptedResumeBlob('blob_pm')).toBeNull();
  });

  it('auto-locks lazily when unlockedUntil deadline has passed', async () => {
    const startMs = 1_700_000_000_000;
    await setupVaultSession(PASSPHRASE, {
      iterations: TEST_ITERATIONS,
      autoLockMinutes: 10,
      nowMs: startMs,
    });

    const stillOpen = await getVaultStatus(startMs + 5 * 60_000);
    expect(stillOpen.unlocked).toBe(true);

    const expired = await getVaultStatus(startMs + 11 * 60_000);
    expect(expired.unlocked).toBe(false);
    expect(sessionStore.data.size).toBe(0);
  });

  it('excludes credentials from both encrypted and plaintext backups and rejects invalid imports', async () => {
    await setupVaultSession(PASSPHRASE, { iterations: TEST_ITERATIONS });
    const profile = createEmptyMasterProfile('2026-12-25T00:00:00.000Z');
    profile.identity.firstName = 'Taylor';
    await saveMasterProfile(profile);

    // Write a credential record to the dedicated credentials store.
    await idbPut(STORE_CREDENTIALS, 'openai_key', { ciphertext: 'super-secret-api-key' });

    const encBackup = await exportEncryptedBackup('2026-12-25T00:00:00.000Z');
    expect(JSON.stringify(encBackup)).not.toContain('super-secret-api-key');
    expect(Object.keys(encBackup.records)).toEqual(['master_profile']);

    const plainBackup = await exportPlaintextBundle('2026-12-25T00:00:00.000Z');
    expect(JSON.stringify(plainBackup)).not.toContain('super-secret-api-key');
    expect(plainBackup.masterProfile?.identity.firstName).toBe('Taylor');

    await expect(importPlaintextBundle({ schemaVersion: 99, bogus: true })).rejects.toThrow();

    await wipeAllLocalData();
    const afterWipe = await getVaultStatus();
    expect(afterWipe.initialized).toBe(false);
  });
});
