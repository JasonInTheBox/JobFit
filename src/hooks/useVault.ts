import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getVaultStatus,
  lockVault,
  setupVault,
  subscribeVaultLocked,
  subscribeVaultUnlocked,
  unlockVault,
  type VaultStatus,
} from '../application/vault-service';

export function useVault(onLocked?: () => void): {
  status: VaultStatus | null;
  loading: boolean;
  error: string | null;
  refresh: (options?: { silent?: boolean }) => Promise<void>;
  setup: (
    passphrase: string,
    options?: { autoLockMinutes?: number; strictIdleLock?: boolean },
  ) => Promise<boolean>;
  unlock: (
    passphrase: string,
    options?: { autoLockMinutes?: number; strictIdleLock?: boolean },
  ) => Promise<boolean>;
  lock: () => Promise<void>;
} {
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const onLockedRef = useRef(onLocked);
  const mountedRef = useRef(true);

  useEffect(() => {
    onLockedRef.current = onLocked;
  }, [onLocked]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async (options?: { silent?: boolean }) => {
    if (!options?.silent && mountedRef.current) {
      setLoading(true);
    }
    const res = await getVaultStatus();
    if (!mountedRef.current) return;
    setLoading(false);
    if (res.ok) {
      setStatus(res.data);
      setError(null);
      if (!res.data.unlocked) {
        onLockedRef.current?.();
      }
    } else {
      setError(res.error.message);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const unsubLocked = subscribeVaultLocked(() => {
      // Immediately flip local unlocked state synchronously so sensitive UI
      // unmounts on the same tick without waiting for an async status round-trip.
      setStatus((prev) => (prev ? { ...prev, unlocked: false, unlockedUntil: null } : prev));
      onLockedRef.current?.();
      void refresh({ silent: true });
    });
    const unsubUnlocked = subscribeVaultUnlocked(() => {
      void refresh({ silent: true });
    });
    const handleFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void refresh({ silent: true });
      }
    };
    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);
    return () => {
      unsubLocked();
      unsubUnlocked();
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
    };
  }, [refresh]);

  const setup = useCallback(
    async (
      passphrase: string,
      options?: { autoLockMinutes?: number; strictIdleLock?: boolean },
    ) => {
      if (mountedRef.current) setError(null);
      const res = await setupVault(passphrase, options);
      if (!mountedRef.current) return false;
      if (res.ok) {
        setStatus(res.data);
        return true;
      }
      setError(res.error.message);
      return false;
    },
    [],
  );

  const unlock = useCallback(
    async (
      passphrase: string,
      options?: { autoLockMinutes?: number; strictIdleLock?: boolean },
    ) => {
      if (mountedRef.current) setError(null);
      const res = await unlockVault(passphrase, options);
      if (!mountedRef.current) return false;
      if (res.ok) {
        setStatus(res.data);
        return true;
      }
      setError(res.error.message);
      return false;
    },
    [],
  );

  const lock = useCallback(async () => {
    await lockVault();
    onLockedRef.current?.();
    await refresh({ silent: true });
  }, [refresh]);

  return { status, loading, error, refresh, setup, unlock, lock };
}
