/**
 * Restricts `chrome.storage.local` to `TRUSTED_CONTEXTS` only.
 *
 * Security invariant: In Chrome MV3, `chrome.storage.local` defaults to
 * `TRUSTED_AND_UNTRUSTED_CONTEXTS` and `setAccessLevel` does NOT persist across
 * browser restarts. Every script-injection path must await this promise before
 * calling `chrome.scripting.executeScript` so no injected content script can
 * ever race and read extension storage directly.
 */

let storageAccessPromise: Promise<void> | null = null;

export function ensureTrustedStorageAccess(): Promise<void> {
  if (!storageAccessPromise) {
    storageAccessPromise = (async () => {
      if (typeof chrome !== 'undefined' && chrome.storage?.local?.setAccessLevel) {
        await chrome.storage.local.setAccessLevel({
          accessLevel: 'TRUSTED_CONTEXTS',
        });
      }
      if (typeof chrome !== 'undefined' && chrome.storage?.session?.setAccessLevel) {
        await chrome.storage.session.setAccessLevel({
          accessLevel: 'TRUSTED_CONTEXTS',
        });
      }
    })().catch((err) => {
      // Reset cached promise so a subsequent call can retry if initialization failed.
      storageAccessPromise = null;
      throw err;
    });
  }

  return storageAccessPromise;
}

export function resetStorageAccessCacheForTests(): void {
  storageAccessPromise = null;
}
