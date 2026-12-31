import { z } from 'zod';

/**
 * Cross-view synchronization signal for encrypted IndexedDB mutations.
 *
 * Security & privacy invariant:
 * - Writes ONLY a non-sensitive revision token, scope name, and timestamp to
 *   `chrome.storage.local` (never any candidate PII, profile fields, or keys).
 * - `chrome.storage.local` is locked to `TRUSTED_CONTEXTS`, so untrusted
 *   content scripts cannot read or subscribe to these notifications.
 * - Uses a single ref-counted `chrome.storage.onChanged` listener per view
 *   so multiple mounted components (e.g. `JobFitPanel` and `AutofillPanel` in
 *   the Side Panel) all receive every cross-view update without dropping events.
 */

export const VaultDataScopeSchema = z.enum([
  'master_profile',
  'job_preferences',
  'resumes',
  'custom_answers',
  'learned_mappings',
  'tracked_applications',
  'all',
]);
export type VaultDataScope = z.infer<typeof VaultDataScopeSchema>;

export const VaultDataChangeEventSchema = z.object({
  revision: z.string().min(1),
  scope: VaultDataScopeSchema,
  updatedAt: z.iso.datetime(),
});
export type VaultDataChangeEvent = z.infer<typeof VaultDataChangeEventSchema>;

export const DATA_REVISION_STORAGE_KEY = 'jobfit_data_revision_v1';

const localListeners = new Set<(event: VaultDataChangeEvent) => void>();
const seenRevisions = new Set<string>();
let activeStorageHandler:
  ((changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void) | null = null;

function rememberRevision(revision: string): boolean {
  if (seenRevisions.has(revision)) {
    return false;
  }
  seenRevisions.add(revision);
  if (seenRevisions.size > 128) {
    const oldest = seenRevisions.values().next().value;
    if (oldest) seenRevisions.delete(oldest);
  }
  return true;
}

function fanOutEvent(event: VaultDataChangeEvent): void {
  for (const listener of [...localListeners]) {
    try {
      listener(event);
    } catch {
      // Ignore individual subscriber errors so other mounted views still update.
    }
  }
}

function attachSharedStorageListener(): void {
  if (activeStorageHandler || typeof chrome === 'undefined' || !chrome.storage?.onChanged) {
    return;
  }
  const handler = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ): void => {
    if (areaName !== 'local' || !(DATA_REVISION_STORAGE_KEY in changes)) {
      return;
    }
    const parsed = VaultDataChangeEventSchema.safeParse(
      changes[DATA_REVISION_STORAGE_KEY]?.newValue,
    );
    if (!parsed.success) return;
    if (!rememberRevision(parsed.data.revision)) return;
    fanOutEvent(parsed.data);
  };
  chrome.storage.onChanged.addListener(handler);
  activeStorageHandler = handler;
}

function detachSharedStorageListenerIfUnused(): void {
  if (localListeners.size > 0 || !activeStorageHandler) {
    return;
  }
  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.removeListener(activeStorageHandler);
  }
  activeStorageHandler = null;
}

export async function notifyVaultDataChanged(scope: VaultDataScope): Promise<void> {
  const event: VaultDataChangeEvent = {
    revision:
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    scope,
    updatedAt: new Date().toISOString(),
  };

  // Deduplicate if chrome.storage.onChanged also delivers our own write back to this view.
  rememberRevision(event.revision);
  fanOutEvent(event);

  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    try {
      await chrome.storage.local.set({ [DATA_REVISION_STORAGE_KEY]: event });
    } catch {
      // Non-fatal: local data is already safely persisted in IndexedDB.
    }
  }
}

export function subscribeVaultDataChanged(
  listener: (event: VaultDataChangeEvent) => void,
): () => void {
  localListeners.add(listener);
  attachSharedStorageListener();

  return () => {
    localListeners.delete(listener);
    detachSharedStorageListenerIfUnused();
  };
}
