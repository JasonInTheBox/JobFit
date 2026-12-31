import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ensureTrustedStorageAccess,
  resetStorageAccessCacheForTests,
} from '../../src/storage/storage-access';

describe('ensureTrustedStorageAccess', () => {
  afterEach(() => {
    resetStorageAccessCacheForTests();
    vi.unstubAllGlobals();
  });

  it('sets both local and session storage access levels to TRUSTED_CONTEXTS and caches the promise', async () => {
    const localSetAccessLevel = vi.fn(async () => {});
    const sessionSetAccessLevel = vi.fn(async () => {});

    vi.stubGlobal('chrome', {
      storage: {
        local: { setAccessLevel: localSetAccessLevel },
        session: { setAccessLevel: sessionSetAccessLevel },
      },
    });

    await ensureTrustedStorageAccess();
    await ensureTrustedStorageAccess();

    expect(localSetAccessLevel).toHaveBeenCalledTimes(1);
    expect(localSetAccessLevel).toHaveBeenCalledWith({ accessLevel: 'TRUSTED_CONTEXTS' });
    expect(sessionSetAccessLevel).toHaveBeenCalledTimes(1);
    expect(sessionSetAccessLevel).toHaveBeenCalledWith({ accessLevel: 'TRUSTED_CONTEXTS' });
  });

  it('resets cached promise on failure so subsequent callers can retry', async () => {
    const localSetAccessLevel = vi
      .fn()
      .mockRejectedValueOnce(new Error('transient error'))
      .mockResolvedValueOnce(undefined);

    vi.stubGlobal('chrome', {
      storage: {
        local: { setAccessLevel: localSetAccessLevel },
      },
    });

    await expect(ensureTrustedStorageAccess()).rejects.toThrow('transient error');
    await expect(ensureTrustedStorageAccess()).resolves.toBeUndefined();
    expect(localSetAccessLevel).toHaveBeenCalledTimes(2);
  });
});
