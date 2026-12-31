import type { ExtensionError, VaultStatus } from '../browser/messaging/protocol';
import {
  requestVaultLock,
  requestVaultSetup,
  requestVaultStatus,
  requestVaultUnlock,
  subscribeBackgroundEvents,
} from '../browser/messaging/client';
import { changeVaultPassphrase, subscribeVaultSessionCleared } from '../storage/vault-session';

export type { VaultStatus };

export async function getVaultStatus(): Promise<
  { ok: true; data: VaultStatus } | { ok: false; error: ExtensionError }
> {
  return requestVaultStatus();
}

export async function setupVault(
  passphrase: string,
  options?: { autoLockMinutes?: number; strictIdleLock?: boolean },
): Promise<{ ok: true; data: VaultStatus } | { ok: false; error: ExtensionError }> {
  return requestVaultSetup(passphrase, options);
}

export async function unlockVault(
  passphrase: string,
  options?: { autoLockMinutes?: number; strictIdleLock?: boolean },
): Promise<{ ok: true; data: VaultStatus } | { ok: false; error: ExtensionError }> {
  return requestVaultUnlock(passphrase, options);
}

export async function lockVault(): Promise<
  { ok: true; data: { locked: boolean } } | { ok: false; error: ExtensionError }
> {
  return requestVaultLock();
}

export async function rotatePassphrase(
  currentPassphrase: string,
  newPassphrase: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await changeVaultPassphrase(currentPassphrase, newPassphrase);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to change vault passphrase.',
    };
  }
}

export function subscribeVaultLocked(listener: () => void): () => void {
  const unsubRuntime = subscribeBackgroundEvents((event) => {
    if (event.type === 'JOBFIT_EVENT_VAULT_LOCKED') {
      listener();
    }
  });
  const unsubSession = subscribeVaultSessionCleared(listener);
  return () => {
    unsubRuntime();
    unsubSession();
  };
}

export function subscribeVaultUnlocked(listener: () => void): () => void {
  return subscribeBackgroundEvents((event) => {
    if (event.type === 'JOBFIT_EVENT_VAULT_UNLOCKED') {
      listener();
    }
  });
}
