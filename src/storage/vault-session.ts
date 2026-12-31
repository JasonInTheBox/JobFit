import { z } from 'zod';
import { createBackgroundEvent, type VaultStatus } from '../browser/messaging/protocol';
import {
  base64ToBytes,
  bytesToBase64,
  createVaultMaterial,
  importOperationalDek,
  rotateVaultPassphrase,
  unlockVaultMaterial,
  VaultMetadataSchema,
  type VaultMetadata,
} from './encryption/vault-crypto';
import { ensureTrustedStorageAccess } from './storage-access';

export const VAULT_METADATA_STORAGE_KEY = 'jobfit_vault_meta_v1';
export const VAULT_LOCK_PREFS_STORAGE_KEY = 'jobfit_vault_prefs_v1';
export const VAULT_SESSION_STORAGE_KEY = 'jobfit_vault_session_v1';
export const VAULT_AUTOLOCK_ALARM = 'jobfit_vault_autolock';
export const DEFAULT_AUTOLOCK_MINUTES = 30;

/**
 * All sensitive session keys wiped atomically whenever the vault locks or
 * expires, ensuring no decrypted fit reports or autofill plans linger in RAM.
 */
export const SENSITIVE_SESSION_KEYS = [
  VAULT_SESSION_STORAGE_KEY,
  'jobfit_session_fit_reports_v1',
  'jobfit_session_autofill_plan_v1',
] as const;

const VaultLockPrefsSchema = z.object({
  autoLockMinutes: z.number().int().min(1).max(240).default(DEFAULT_AUTOLOCK_MINUTES),
  strictIdleLock: z.boolean().default(false),
});
type VaultLockPrefs = z.infer<typeof VaultLockPrefsSchema>;

const VaultSessionRecordSchema = z.object({
  dekBase64: z.string().min(1),
  unlockedUntil: z.number().int().positive(),
  autoLockMinutes: z.number().int().min(1).max(240),
  strictIdleLock: z.boolean().default(false),
});
type VaultSessionRecord = z.infer<typeof VaultSessionRecordSchema>;

let setupInFlight: Promise<VaultStatus> | null = null;

function notifyVaultEvent(type: 'JOBFIT_EVENT_VAULT_LOCKED' | 'JOBFIT_EVENT_VAULT_UNLOCKED'): void {
  if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
    void Promise.resolve(chrome.runtime.sendMessage(createBackgroundEvent(type))).catch(() => {});
  }
}

async function getStoredVaultMetadata(): Promise<VaultMetadata | null> {
  await ensureTrustedStorageAccess();
  const raw = await chrome.storage.local.get(VAULT_METADATA_STORAGE_KEY);
  const parsed = VaultMetadataSchema.safeParse(raw[VAULT_METADATA_STORAGE_KEY]);
  return parsed.success ? parsed.data : null;
}

async function getStoredLockPrefs(): Promise<VaultLockPrefs> {
  await ensureTrustedStorageAccess();
  const raw = await chrome.storage.local.get(VAULT_LOCK_PREFS_STORAGE_KEY);
  const parsed = VaultLockPrefsSchema.safeParse(raw[VAULT_LOCK_PREFS_STORAGE_KEY]);
  return parsed.success
    ? parsed.data
    : { autoLockMinutes: DEFAULT_AUTOLOCK_MINUTES, strictIdleLock: false };
}

async function saveLockPrefs(prefs: VaultLockPrefs): Promise<void> {
  await ensureTrustedStorageAccess();
  await chrome.storage.local.set({ [VAULT_LOCK_PREFS_STORAGE_KEY]: prefs });
}

async function getStoredSession(): Promise<VaultSessionRecord | null> {
  await ensureTrustedStorageAccess();
  const raw = await chrome.storage.session.get(VAULT_SESSION_STORAGE_KEY);
  const parsed = VaultSessionRecordSchema.safeParse(raw[VAULT_SESSION_STORAGE_KEY]);
  return parsed.success ? parsed.data : null;
}

async function scheduleAutoLockAlarm(autoLockMinutes: number): Promise<void> {
  if (typeof chrome !== 'undefined' && chrome.alarms?.create) {
    await chrome.alarms.clear(VAULT_AUTOLOCK_ALARM);
    await chrome.alarms.create(VAULT_AUTOLOCK_ALARM, { delayInMinutes: autoLockMinutes });
  }
}

async function persistSessionDek(
  dekBytes: Uint8Array,
  options?: { autoLockMinutes?: number; strictIdleLock?: boolean; nowMs?: number },
): Promise<VaultStatus> {
  const existingPrefs = await getStoredLockPrefs();
  const autoLockMinutes = options?.autoLockMinutes ?? existingPrefs.autoLockMinutes;
  const strictIdleLock = options?.strictIdleLock ?? existingPrefs.strictIdleLock;
  const nowMs = options?.nowMs ?? Date.now();
  const unlockedUntil = nowMs + autoLockMinutes * 60_000;

  await saveLockPrefs({ autoLockMinutes, strictIdleLock });

  const session: VaultSessionRecord = {
    dekBase64: bytesToBase64(dekBytes),
    unlockedUntil,
    autoLockMinutes,
    strictIdleLock,
  };

  await chrome.storage.session.set({ [VAULT_SESSION_STORAGE_KEY]: session });
  await scheduleAutoLockAlarm(autoLockMinutes);
  notifyVaultEvent('JOBFIT_EVENT_VAULT_UNLOCKED');

  return {
    initialized: true,
    unlocked: true,
    unlockedUntil,
    autoLockMinutes,
    strictIdleLock,
  };
}

export async function getVaultStatus(nowMs = Date.now()): Promise<VaultStatus> {
  const [metadata, prefs] = await Promise.all([getStoredVaultMetadata(), getStoredLockPrefs()]);
  if (!metadata) {
    return {
      initialized: false,
      unlocked: false,
      unlockedUntil: null,
      autoLockMinutes: prefs.autoLockMinutes,
      strictIdleLock: prefs.strictIdleLock,
    };
  }

  const session = await getStoredSession();
  if (!session) {
    return {
      initialized: true,
      unlocked: false,
      unlockedUntil: null,
      autoLockMinutes: prefs.autoLockMinutes,
      strictIdleLock: prefs.strictIdleLock,
    };
  }

  // Lazy deadline check fails closed even if the OS slept past the alarm time.
  if (nowMs >= session.unlockedUntil) {
    await lockVaultSession();
    return {
      initialized: true,
      unlocked: false,
      unlockedUntil: null,
      autoLockMinutes: session.autoLockMinutes,
      strictIdleLock: session.strictIdleLock,
    };
  }

  return {
    initialized: true,
    unlocked: true,
    unlockedUntil: session.unlockedUntil,
    autoLockMinutes: session.autoLockMinutes,
    strictIdleLock: session.strictIdleLock,
  };
}

export async function setupVaultSession(
  passphrase: string,
  options?: {
    autoLockMinutes?: number;
    strictIdleLock?: boolean;
    iterations?: number;
    nowMs?: number;
  },
): Promise<VaultStatus> {
  if (setupInFlight) {
    throw new Error('Vault setup is already in progress.');
  }

  const task = (async () => {
    await ensureTrustedStorageAccess();
    const existing = await getStoredVaultMetadata();
    if (existing) {
      throw new Error('Vault is already initialized. Unlock or reset the vault first.');
    }

    const { metadata, dekBytes } = await createVaultMaterial(passphrase, {
      iterations: options?.iterations,
      now: new Date(options?.nowMs ?? Date.now()).toISOString(),
    });

    try {
      await chrome.storage.local.set({ [VAULT_METADATA_STORAGE_KEY]: metadata });
      return await persistSessionDek(dekBytes, options);
    } finally {
      dekBytes.fill(0);
    }
  })();

  setupInFlight = task;
  try {
    return await task;
  } finally {
    setupInFlight = null;
  }
}

export async function unlockVaultSession(
  passphrase: string,
  options?: { autoLockMinutes?: number; strictIdleLock?: boolean; nowMs?: number },
): Promise<VaultStatus> {
  const metadata = await getStoredVaultMetadata();
  if (!metadata) {
    throw new Error('Vault has not been initialized yet.');
  }

  const dekBytes = await unlockVaultMaterial(passphrase, metadata);
  try {
    return await persistSessionDek(dekBytes, options);
  } finally {
    dekBytes.fill(0);
  }
}

export async function lockVaultSession(): Promise<void> {
  await ensureTrustedStorageAccess();
  await chrome.storage.session.remove([...SENSITIVE_SESSION_KEYS]);
  if (typeof chrome !== 'undefined' && chrome.alarms?.clear) {
    await chrome.alarms.clear(VAULT_AUTOLOCK_ALARM);
  }
  notifyVaultEvent('JOBFIT_EVENT_VAULT_LOCKED');
}

export async function getUnlockedDekKey(nowMs = Date.now()): Promise<CryptoKey | null> {
  const session = await getStoredSession();
  if (!session) return null;

  if (nowMs >= session.unlockedUntil) {
    await lockVaultSession();
    return null;
  }

  const dekBytes = base64ToBytes(session.dekBase64);
  try {
    return await importOperationalDek(dekBytes);
  } finally {
    dekBytes.fill(0);
  }
}

export async function changeVaultPassphrase(
  currentPassphrase: string,
  newPassphrase: string,
  options?: { iterations?: number; nowMs?: number },
): Promise<void> {
  const metadata = await getStoredVaultMetadata();
  if (!metadata) {
    throw new Error('Vault has not been initialized yet.');
  }

  const dekBytes = await unlockVaultMaterial(currentPassphrase, metadata);
  try {
    const rotated = await rotateVaultPassphrase(dekBytes, newPassphrase, metadata, {
      iterations: options?.iterations,
      now: new Date(options?.nowMs ?? Date.now()).toISOString(),
    });
    await chrome.storage.local.set({ [VAULT_METADATA_STORAGE_KEY]: rotated });
  } finally {
    dekBytes.fill(0);
  }
}

export async function getVaultMetadataForBackup(): Promise<VaultMetadata | null> {
  return getStoredVaultMetadata();
}

/**
 * Watches `chrome.storage.session` directly so locking or wiping the vault
 * from ANY trusted extension view (including tab-hosted `options.html`, whose
 * runtime messages carry `sender.tab`) immediately purges decrypted state in
 * Side Panel and Popup (Security Audit M2).
 */
export function subscribeVaultSessionCleared(listener: () => void): () => void {
  if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) {
    return () => {};
  }
  const handler = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ): void => {
    if (areaName !== 'session' || !(VAULT_SESSION_STORAGE_KEY in changes)) {
      return;
    }
    if (changes[VAULT_SESSION_STORAGE_KEY]?.newValue === undefined) {
      listener();
    }
  };
  chrome.storage.onChanged.addListener(handler);
  return () => chrome.storage.onChanged.removeListener(handler);
}
