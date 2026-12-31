import { createBackgroundAIHandlers } from '../src/application/background-ai-executor';
import { handleTrustedRuntimeMessage } from '../src/browser/messaging/background-router';
import {
  createBackgroundEvent,
  createErrorResponse,
  PageFormChangedNoticeSchema,
} from '../src/browser/messaging/protocol';
import {
  executeAutofillInTabFrame,
  extractActivePageTextFromTab,
  extractJobSnapshotFromTab,
  scanFormFieldsFromTab,
  setSubmitGuardInTabFrame,
  undoAutofillInTabFrame,
} from '../src/browser/scripting/inject-page-agent';
import { ensureTrustedStorageAccess } from '../src/storage/storage-access';
import {
  getVaultStatus,
  lockVaultSession,
  setupVaultSession,
  unlockVaultSession,
  VAULT_AUTOLOCK_ALARM,
} from '../src/storage/vault-session';

export default defineBackground(() => {
  // Harden chrome.storage.local & session on every service worker wake-up.
  // Startup warm-up swallows rejection to avoid unhandled SW errors; every
  // script-injection path awaits ensureTrustedStorageAccess() and fails closed.
  void ensureTrustedStorageAccess().catch(() => {});

  chrome.runtime.onInstalled.addListener(() => {
    void ensureTrustedStorageAccess().catch(() => {});
  });

  chrome.alarms?.onAlarm.addListener((alarm) => {
    if (alarm.name === VAULT_AUTOLOCK_ALARM) {
      // Check current deadline rather than locking unconditionally so a delayed
      // stale alarm cannot lock a freshly unlocked session.
      void getVaultStatus().catch(() => {});
    }
  });

  chrome.idle?.onStateChanged.addListener((newState) => {
    if (newState === 'locked' || newState === 'idle') {
      void getVaultStatus()
        .then((status) => {
          if (status.unlocked && status.strictIdleLock) {
            return lockVaultSession();
          }
          return undefined;
        })
        .catch(() => {});
    }
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // Allow strictly non-PII PAGE_FORM_CHANGED notifications from our own injected
    // page-agent content script, using Chrome-verified sender.tab.id & sender.frameId.
    // Content scripts NEVER bypass validateTrustedUiSender for any privileged route.
    if (
      sender.id === chrome.runtime.id &&
      typeof sender.tab?.id === 'number' &&
      sender.tab.id > 0 &&
      typeof sender.frameId === 'number' &&
      sender.frameId >= 0
    ) {
      const formNotice = PageFormChangedNoticeSchema.safeParse(message);
      if (formNotice.success) {
        const event = createBackgroundEvent('JOBFIT_EVENT_FORM_CHANGED', {
          tabId: sender.tab.id,
          frameId: sender.frameId,
          documentSessionToken: formNotice.data.payload.documentSessionToken,
          reason: formNotice.data.payload.reason,
        });
        void chrome.runtime.sendMessage(event).catch(() => {});
        sendResponse({ ok: true });
        return false;
      }
    }

    void handleTrustedRuntimeMessage(message, sender, {
      extensionId: chrome.runtime.id,
      extensionBaseUrl: chrome.runtime.getURL(''),
      queryActiveTab: async () => {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        return tab;
      },
      getTabById: async (tabId) => {
        try {
          return await chrome.tabs.get(tabId);
        } catch {
          return undefined;
        }
      },
      extractFromTab: extractActivePageTextFromTab,
      extractJobFromTab: extractJobSnapshotFromTab,
      scanFormFromTab: scanFormFieldsFromTab,
      executeAutofillInTab: executeAutofillInTabFrame,
      undoAutofillInTab: undoAutofillInTabFrame,
      setSubmitGuardInTab: setSubmitGuardInTabFrame,
      vault: {
        getStatus: () => getVaultStatus(),
        setup: (passphrase, options) => setupVaultSession(passphrase, options),
        unlock: (passphrase, options) => unlockVaultSession(passphrase, options),
        lock: () => lockVaultSession(),
      },
      ai: createBackgroundAIHandlers(),
    })
      .then(sendResponse)
      .catch((err: unknown) => {
        sendResponse(
          createErrorResponse('unknown', {
            code: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : 'Unexpected background worker error.',
            recoverable: true,
          }),
        );
      });

    // Keep the message channel open for async sendResponse.
    return true;
  });
});
