import {
  createErrorResponse,
  createSuccessResponse,
  RuntimeMessageSchema,
  type ActiveTabStatus,
  type ExtensionError,
  type MessageResponse,
  type RuntimeMessage,
  type VaultStatus,
} from './protocol';
import { validateTrustedUiSender, type SenderLike } from './sender-guard';
import { classifyTabUrl } from '../permissions/url-guard';
import {
  executeAutofillInTabFrame,
  extractActivePageTextFromTab,
  extractJobSnapshotFromTab,
  scanFormFieldsFromTab,
  setSubmitGuardInTabFrame,
  undoAutofillInTabFrame,
} from '../scripting/inject-page-agent';

function isVaultCryptoError(err: unknown): boolean {
  return err instanceof Error && err.name === 'VaultCryptoError';
}

export interface VaultRouterHandlers {
  getStatus: () => Promise<VaultStatus>;
  setup: (
    passphrase: string,
    options?: { autoLockMinutes?: number; strictIdleLock?: boolean },
  ) => Promise<VaultStatus>;
  unlock: (
    passphrase: string,
    options?: { autoLockMinutes?: number; strictIdleLock?: boolean },
  ) => Promise<VaultStatus>;
  lock: () => Promise<void>;
}

export interface AIRouterHandlers {
  checkAvailability: () => Promise<
    { ok: true; data: unknown } | { ok: false; error: ExtensionError }
  >;
  extractRequirements?: (
    payload: Extract<RuntimeMessage, { type: 'AI_EXTRACT_REQUIREMENTS' }>['payload'],
  ) => Promise<{ ok: true; data: unknown } | { ok: false; error: ExtensionError }>;
  evaluateRequirements: (
    payload: Extract<RuntimeMessage, { type: 'AI_EVALUATE_REQUIREMENTS' }>['payload'],
  ) => Promise<{ ok: true; data: unknown } | { ok: false; error: ExtensionError }>;
  classifyFields: (
    payload: Extract<RuntimeMessage, { type: 'AI_CLASSIFY_FIELDS' }>['payload'],
  ) => Promise<{ ok: true; data: unknown } | { ok: false; error: ExtensionError }>;
  draftAnswer: (
    payload: Extract<RuntimeMessage, { type: 'AI_DRAFT_ANSWER' }>['payload'],
  ) => Promise<{ ok: true; data: unknown } | { ok: false; error: ExtensionError }>;
}

export interface BackgroundRouterDeps {
  extensionId: string;
  extensionBaseUrl: string;
  queryActiveTab: () => Promise<chrome.tabs.Tab | undefined>;
  getTabById: (tabId: number) => Promise<chrome.tabs.Tab | undefined>;
  extractFromTab: typeof extractActivePageTextFromTab;
  extractJobFromTab?: typeof extractJobSnapshotFromTab;
  scanFormFromTab?: typeof scanFormFieldsFromTab;
  executeAutofillInTab?: typeof executeAutofillInTabFrame;
  undoAutofillInTab?: typeof undoAutofillInTabFrame;
  setSubmitGuardInTab?: typeof setSubmitGuardInTabFrame;
  vault?: VaultRouterHandlers;
  ai?: AIRouterHandlers;
}

export async function handleTrustedRuntimeMessage(
  rawMessage: unknown,
  sender: SenderLike,
  deps: BackgroundRouterDeps,
): Promise<MessageResponse<unknown>> {
  const senderCheck = validateTrustedUiSender(sender, deps.extensionId, deps.extensionBaseUrl);
  if (!senderCheck.valid) {
    return createErrorResponse('unknown', {
      code: 'UNAUTHORIZED_SENDER',
      message: senderCheck.reason ?? 'Unauthorized message sender.',
      recoverable: false,
    });
  }

  const parsed = RuntimeMessageSchema.safeParse(rawMessage);
  if (!parsed.success) {
    return createErrorResponse('unknown', {
      code: 'INVALID_MESSAGE',
      message: 'Malformed runtime message payload.',
      recoverable: false,
      details: { issues: parsed.error.issues.map((i) => i.message) },
    });
  }

  const message = parsed.data;

  switch (message.type) {
    case 'GET_ACTIVE_TAB_STATUS': {
      const tab = await deps.queryActiveTab();
      if (!tab || tab.id === undefined) {
        const status: ActiveTabStatus = {
          tabId: null,
          title: null,
          url: null,
          accessState: 'no_active_tab',
          originPattern: null,
          reason: 'No active tab detected in the current window.',
        };
        return createSuccessResponse(message.requestId, status);
      }

      const classification = classifyTabUrl(tab.url);
      if (classification.kind === 'restricted') {
        const status: ActiveTabStatus = {
          tabId: tab.id,
          title: tab.title ?? null,
          url: tab.url ?? null,
          accessState: 'restricted',
          originPattern: null,
          reason: classification.reason,
        };
        return createSuccessResponse(message.requestId, status);
      }

      if (classification.kind === 'unknown_permission_needed') {
        const status: ActiveTabStatus = {
          tabId: tab.id,
          title: tab.title ?? null,
          url: null,
          accessState: 'permission_required',
          originPattern: null,
          reason: classification.reason,
        };
        return createSuccessResponse(message.requestId, status);
      }

      const status: ActiveTabStatus = {
        tabId: tab.id,
        title: tab.title ?? null,
        url: tab.url ?? null,
        accessState: 'scriptable',
        originPattern: classification.originPattern,
      };
      return createSuccessResponse(message.requestId, status);
    }

    case 'EXTRACT_ACTIVE_PAGE_TEXT': {
      const tab =
        message.payload.tabId !== undefined
          ? await deps.getTabById(message.payload.tabId)
          : await deps.queryActiveTab();

      if (!tab || tab.id === undefined) {
        return createErrorResponse(message.requestId, {
          code: 'EXTRACTION_FAILED',
          message: 'No active browser tab was found.',
          recoverable: true,
        });
      }

      const result = await deps.extractFromTab(tab);
      if (!result.ok) {
        return createErrorResponse(message.requestId, result.error);
      }
      return createSuccessResponse(message.requestId, result.data);
    }

    case 'EXTRACT_JOB_SNAPSHOT': {
      if (!deps.extractJobFromTab) {
        return createErrorResponse(message.requestId, {
          code: 'INTERNAL_ERROR',
          message: 'Job extraction handler is not configured.',
          recoverable: false,
        });
      }
      const tab =
        message.payload.tabId !== undefined
          ? await deps.getTabById(message.payload.tabId)
          : await deps.queryActiveTab();

      if (!tab || tab.id === undefined) {
        return createErrorResponse(message.requestId, {
          code: 'EXTRACTION_FAILED',
          message: 'No active browser tab was found.',
          recoverable: true,
        });
      }

      const result = await deps.extractJobFromTab(tab);
      if (!result.ok) {
        return createErrorResponse(message.requestId, result.error);
      }
      return createSuccessResponse(message.requestId, result.data);
    }

    case 'SCAN_FORM_FIELDS': {
      if (!deps.scanFormFromTab) {
        return createErrorResponse(message.requestId, {
          code: 'INTERNAL_ERROR',
          message: 'Form scanner handler is not configured.',
          recoverable: false,
        });
      }
      const tab =
        message.payload.tabId !== undefined
          ? await deps.getTabById(message.payload.tabId)
          : await deps.queryActiveTab();
      if (!tab || tab.id === undefined) {
        return createErrorResponse(message.requestId, {
          code: 'EXTRACTION_FAILED',
          message: 'No active browser tab was found.',
          recoverable: true,
        });
      }
      const result = await deps.scanFormFromTab(tab, message.payload.confirmBeforeSubmit ?? true);
      if (!result.ok) return createErrorResponse(message.requestId, result.error);
      return createSuccessResponse(message.requestId, result.data);
    }

    case 'EXECUTE_AUTOFILL_PLAN': {
      if (!deps.executeAutofillInTab) {
        return createErrorResponse(message.requestId, {
          code: 'INTERNAL_ERROR',
          message: 'Autofill execution handler is not configured.',
          recoverable: false,
        });
      }
      // Strictly target the exact scanned tabId so PII can never cross into a different tab.
      const tab = await deps.getTabById(message.payload.tabId);
      if (!tab || tab.id === undefined) {
        return createErrorResponse(message.requestId, {
          code: 'STALE_PLAN',
          message: 'The scanned browser tab is no longer open. Please re-scan.',
          recoverable: true,
        });
      }
      const result = await deps.executeAutofillInTab(
        tab,
        message.payload.frameId,
        message.payload.documentSessionToken,
        message.payload.writes,
        message.payload.confirmBeforeSubmit ?? true,
      );
      if (!result.ok) return createErrorResponse(message.requestId, result.error);
      return createSuccessResponse(message.requestId, result.data);
    }

    case 'UNDO_AUTOFILL_EXECUTION': {
      if (!deps.undoAutofillInTab) {
        return createErrorResponse(message.requestId, {
          code: 'INTERNAL_ERROR',
          message: 'Autofill undo handler is not configured.',
          recoverable: false,
        });
      }
      const tab = await deps.getTabById(message.payload.tabId);
      if (!tab || tab.id === undefined) {
        return createErrorResponse(message.requestId, {
          code: 'STALE_PLAN',
          message: 'The scanned browser tab is no longer open.',
          recoverable: true,
        });
      }
      const result = await deps.undoAutofillInTab(
        tab,
        message.payload.frameId,
        message.payload.documentSessionToken,
      );
      if (!result.ok) return createErrorResponse(message.requestId, result.error);
      return createSuccessResponse(message.requestId, result.data);
    }

    case 'SET_SUBMIT_GUARD': {
      if (!deps.setSubmitGuardInTab) {
        return createErrorResponse(message.requestId, {
          code: 'INTERNAL_ERROR',
          message: 'Submit guard handler is not configured.',
          recoverable: false,
        });
      }
      const tab = await deps.getTabById(message.payload.tabId);
      if (!tab || tab.id === undefined) {
        return createErrorResponse(message.requestId, {
          code: 'STALE_PLAN',
          message: 'The scanned browser tab is no longer open.',
          recoverable: true,
        });
      }
      const result = await deps.setSubmitGuardInTab(
        tab,
        message.payload.frameId,
        message.payload.enabled,
      );
      if (!result.ok) return createErrorResponse(message.requestId, result.error);
      return createSuccessResponse(message.requestId, result.data);
    }

    case 'VAULT_GET_STATUS': {
      if (!deps.vault) {
        return createErrorResponse(message.requestId, {
          code: 'INTERNAL_ERROR',
          message: 'Vault handlers are not configured.',
          recoverable: false,
        });
      }
      try {
        const status = await deps.vault.getStatus();
        return createSuccessResponse(message.requestId, status);
      } catch (err) {
        return createErrorResponse(message.requestId, {
          code: 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : 'Failed to query vault status.',
          recoverable: true,
        });
      }
    }

    case 'VAULT_SETUP': {
      if (!deps.vault) {
        return createErrorResponse(message.requestId, {
          code: 'INTERNAL_ERROR',
          message: 'Vault handlers are not configured.',
          recoverable: false,
        });
      }
      try {
        const status = await deps.vault.setup(message.payload.passphrase, {
          autoLockMinutes: message.payload.autoLockMinutes,
          strictIdleLock: message.payload.strictIdleLock,
        });
        return createSuccessResponse(message.requestId, status);
      } catch (err) {
        return createErrorResponse(message.requestId, {
          code: isVaultCryptoError(err) ? 'INVALID_MESSAGE' : 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : 'Failed to initialize vault.',
          recoverable: true,
        });
      }
    }

    case 'VAULT_UNLOCK': {
      if (!deps.vault) {
        return createErrorResponse(message.requestId, {
          code: 'INTERNAL_ERROR',
          message: 'Vault handlers are not configured.',
          recoverable: false,
        });
      }
      try {
        const status = await deps.vault.unlock(message.payload.passphrase, {
          autoLockMinutes: message.payload.autoLockMinutes,
          strictIdleLock: message.payload.strictIdleLock,
        });
        return createSuccessResponse(message.requestId, status);
      } catch (err) {
        return createErrorResponse(message.requestId, {
          code: isVaultCryptoError(err) ? 'VAULT_LOCKED' : 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : 'Failed to unlock vault.',
          recoverable: true,
        });
      }
    }

    case 'VAULT_LOCK': {
      if (!deps.vault) {
        return createErrorResponse(message.requestId, {
          code: 'INTERNAL_ERROR',
          message: 'Vault handlers are not configured.',
          recoverable: false,
        });
      }
      try {
        await deps.vault.lock();
        return createSuccessResponse(message.requestId, { locked: true });
      } catch (err) {
        return createErrorResponse(message.requestId, {
          code: 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : 'Failed to lock vault.',
          recoverable: true,
        });
      }
    }

    case 'AI_CHECK_AVAILABILITY': {
      if (!deps.ai) {
        return createErrorResponse(message.requestId, {
          code: 'AI_UNAVAILABLE',
          message: 'AI handlers are not configured.',
          recoverable: true,
        });
      }
      const res = await deps.ai.checkAvailability();
      if (!res.ok) return createErrorResponse(message.requestId, res.error);
      return createSuccessResponse(message.requestId, res.data);
    }

    case 'AI_EXTRACT_REQUIREMENTS': {
      if (!deps.ai?.extractRequirements) {
        return createErrorResponse(message.requestId, {
          code: 'AI_UNAVAILABLE',
          message: 'AI requirement extraction handler is not configured.',
          recoverable: true,
        });
      }
      const res = await deps.ai.extractRequirements(message.payload);
      if (!res.ok) return createErrorResponse(message.requestId, res.error);
      return createSuccessResponse(message.requestId, res.data);
    }

    case 'AI_EVALUATE_REQUIREMENTS': {
      if (!deps.ai) {
        return createErrorResponse(message.requestId, {
          code: 'AI_UNAVAILABLE',
          message: 'AI handlers are not configured.',
          recoverable: true,
        });
      }
      const res = await deps.ai.evaluateRequirements(message.payload);
      if (!res.ok) return createErrorResponse(message.requestId, res.error);
      return createSuccessResponse(message.requestId, res.data);
    }

    case 'AI_CLASSIFY_FIELDS': {
      if (!deps.ai) {
        return createErrorResponse(message.requestId, {
          code: 'AI_UNAVAILABLE',
          message: 'AI handlers are not configured.',
          recoverable: true,
        });
      }
      const res = await deps.ai.classifyFields(message.payload);
      if (!res.ok) return createErrorResponse(message.requestId, res.error);
      return createSuccessResponse(message.requestId, res.data);
    }

    case 'AI_DRAFT_ANSWER': {
      if (!deps.ai) {
        return createErrorResponse(message.requestId, {
          code: 'AI_UNAVAILABLE',
          message: 'AI handlers are not configured.',
          recoverable: true,
        });
      }
      const res = await deps.ai.draftAnswer(message.payload);
      if (!res.ok) return createErrorResponse(message.requestId, res.error);
      return createSuccessResponse(message.requestId, res.data);
    }

    case 'PING_PAGE_AGENT': {
      return createErrorResponse(message.requestId, {
        code: 'INVALID_MESSAGE',
        message: 'PING_PAGE_AGENT is only valid when sent from background to page-agent.',
        recoverable: false,
      });
    }
  }
}
