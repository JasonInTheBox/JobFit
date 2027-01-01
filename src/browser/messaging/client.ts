import { z } from 'zod';
import {
  AIAnswerDraftResponseSchema,
  AIAvailabilityResultSchema,
  AIFieldClassificationResponseSchema,
  AIRequirementEvaluationResponseSchema,
  AIRequirementExtractionResponseSchema,
  type AIAnswerDraftResponse,
  type AIAvailabilityResult,
  type AIFieldClassificationResponse,
  type AIRequirementEvaluationResponse,
  type AIRequirementExtractionResponse,
} from '../../ai/schemas';
import {
  AutofillExecutionReportSchema,
  FormScanResultSchema,
  type AutofillApprovedWrite,
  type AutofillExecutionReport,
  type FormScanResult,
} from '../../domain/autofill/types';
import { JobSnapshotSchema, type JobSnapshot } from '../../domain/job/schemas';
import {
  ActivePageExtractResultSchema,
  ActiveTabStatusSchema,
  BackgroundEventSchema,
  createMessage,
  ExtensionErrorSchema,
  VaultStatusSchema,
  type ActivePageExtractResult,
  type ActiveTabStatus,
  type BackgroundEvent,
  type ExtensionError,
  type MessageResponse,
  type RuntimeMessage,
  type VaultStatus,
} from './protocol';

const RawResponseEnvelopeSchema = z.union([
  z.object({ ok: z.literal(true), requestId: z.string(), data: z.unknown() }),
  z.object({ ok: z.literal(false), requestId: z.string(), error: ExtensionErrorSchema }),
]);

async function sendRuntimeRequest(
  message: ReturnType<typeof createMessage>,
): Promise<MessageResponse<unknown>> {
  try {
    const raw: unknown = await chrome.runtime.sendMessage(message);
    const parsed = RawResponseEnvelopeSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        ok: false,
        requestId: message.requestId,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Background service worker returned an invalid response envelope.',
          recoverable: true,
        },
      };
    }
    return parsed.data;
  } catch (err) {
    return {
      ok: false,
      requestId: message.requestId,
      error: {
        code: 'INTERNAL_ERROR',
        message: err instanceof Error ? err.message : 'Failed to reach background worker.',
        recoverable: true,
      },
    };
  }
}

export async function requestActiveTabStatus(): Promise<
  { ok: true; data: ActiveTabStatus } | { ok: false; error: ExtensionError }
> {
  const res = await sendRuntimeRequest(createMessage('GET_ACTIVE_TAB_STATUS', {}));
  if (!res.ok) return res;

  const parsed = ActiveTabStatusSchema.safeParse(res.data);
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Invalid active tab status response.',
        recoverable: true,
      },
    };
  }
  return { ok: true, data: parsed.data };
}

export async function requestActivePageExtract(
  tabId?: number,
): Promise<{ ok: true; data: ActivePageExtractResult } | { ok: false; error: ExtensionError }> {
  const res = await sendRuntimeRequest(
    createMessage('EXTRACT_ACTIVE_PAGE_TEXT', tabId !== undefined ? { tabId } : {}),
  );
  if (!res.ok) return res;

  const parsed = ActivePageExtractResultSchema.safeParse(res.data);
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: 'EXTRACTION_FAILED',
        message: 'Invalid page extraction response.',
        recoverable: true,
      },
    };
  }
  return { ok: true, data: parsed.data };
}

export async function requestJobSnapshot(
  tabId?: number,
): Promise<{ ok: true; data: JobSnapshot } | { ok: false; error: ExtensionError }> {
  const res = await sendRuntimeRequest(
    createMessage('EXTRACT_JOB_SNAPSHOT', tabId !== undefined ? { tabId } : {}),
  );
  if (!res.ok) return res;

  const parsed = JobSnapshotSchema.safeParse(res.data);
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: 'EXTRACTION_FAILED',
        message: 'Invalid job snapshot response.',
        recoverable: true,
      },
    };
  }
  return { ok: true, data: parsed.data };
}

export async function requestFormScan(
  tabId?: number,
  confirmBeforeSubmit = true,
): Promise<{ ok: true; data: FormScanResult[] } | { ok: false; error: ExtensionError }> {
  const res = await sendRuntimeRequest(
    createMessage('SCAN_FORM_FIELDS', {
      ...(tabId !== undefined ? { tabId } : {}),
      confirmBeforeSubmit,
    }),
  );
  if (!res.ok) return res;

  const parsed = z.array(FormScanResultSchema).safeParse(res.data);
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: 'EXTRACTION_FAILED',
        message: 'Invalid form scan response.',
        recoverable: true,
      },
    };
  }
  return { ok: true, data: parsed.data };
}

export async function requestExecuteAutofill(params: {
  tabId: number;
  frameId: number;
  documentSessionToken: string;
  writes: AutofillApprovedWrite[];
  confirmBeforeSubmit?: boolean;
}): Promise<{ ok: true; data: AutofillExecutionReport } | { ok: false; error: ExtensionError }> {
  const res = await sendRuntimeRequest(createMessage('EXECUTE_AUTOFILL_PLAN', params));
  if (!res.ok) return res;

  const parsed = AutofillExecutionReportSchema.safeParse(res.data);
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Invalid autofill execution report.',
        recoverable: true,
      },
    };
  }
  return { ok: true, data: parsed.data };
}

export async function requestSetSubmitGuard(params: {
  tabId: number;
  frameId: number;
  enabled: boolean;
}): Promise<{ ok: true; data: { armed: boolean } } | { ok: false; error: ExtensionError }> {
  const res = await sendRuntimeRequest(createMessage('SET_SUBMIT_GUARD', params));
  if (!res.ok) return res;

  const parsed = z.object({ armed: z.boolean() }).safeParse(res.data);
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Invalid submit guard response.',
        recoverable: true,
      },
    };
  }
  return { ok: true, data: parsed.data };
}

export async function requestUndoAutofill(params: {
  tabId: number;
  frameId: number;
  documentSessionToken: string;
}): Promise<
  | { ok: true; data: { revertedCount: number; skippedCount: number } }
  | { ok: false; error: ExtensionError }
> {
  const res = await sendRuntimeRequest(createMessage('UNDO_AUTOFILL_EXECUTION', params));
  if (!res.ok) return res;

  const parsed = z
    .object({
      revertedCount: z.number().int().nonnegative(),
      skippedCount: z.number().int().nonnegative(),
    })
    .safeParse(res.data);
  if (!parsed.success) {
    return {
      ok: false,
      error: { code: 'INTERNAL_ERROR', message: 'Invalid undo response.', recoverable: true },
    };
  }
  return { ok: true, data: parsed.data };
}

export async function requestVaultStatus(): Promise<
  { ok: true; data: VaultStatus } | { ok: false; error: ExtensionError }
> {
  const res = await sendRuntimeRequest(createMessage('VAULT_GET_STATUS', {}));
  if (!res.ok) return res;

  const parsed = VaultStatusSchema.safeParse(res.data);
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Invalid vault status response.',
        recoverable: true,
      },
    };
  }
  return { ok: true, data: parsed.data };
}

export async function requestVaultSetup(
  passphrase: string,
  options?: { autoLockMinutes?: number; strictIdleLock?: boolean },
): Promise<{ ok: true; data: VaultStatus } | { ok: false; error: ExtensionError }> {
  const res = await sendRuntimeRequest(
    createMessage('VAULT_SETUP', {
      passphrase,
      autoLockMinutes: options?.autoLockMinutes,
      strictIdleLock: options?.strictIdleLock,
    }),
  );
  if (!res.ok) return res;

  const parsed = VaultStatusSchema.safeParse(res.data);
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Invalid vault setup response.',
        recoverable: true,
      },
    };
  }
  return { ok: true, data: parsed.data };
}

export async function requestVaultUnlock(
  passphrase: string,
  options?: { autoLockMinutes?: number; strictIdleLock?: boolean },
): Promise<{ ok: true; data: VaultStatus } | { ok: false; error: ExtensionError }> {
  const res = await sendRuntimeRequest(
    createMessage('VAULT_UNLOCK', {
      passphrase,
      autoLockMinutes: options?.autoLockMinutes,
      strictIdleLock: options?.strictIdleLock,
    }),
  );
  if (!res.ok) return res;

  const parsed = VaultStatusSchema.safeParse(res.data);
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Invalid vault unlock response.',
        recoverable: true,
      },
    };
  }
  return { ok: true, data: parsed.data };
}

export async function requestVaultLock(): Promise<
  { ok: true; data: { locked: boolean } } | { ok: false; error: ExtensionError }
> {
  const res = await sendRuntimeRequest(createMessage('VAULT_LOCK', {}));
  if (!res.ok) return res;
  return { ok: true, data: { locked: true } };
}

export async function requestAICheckAvailability(): Promise<
  { ok: true; data: AIAvailabilityResult } | { ok: false; error: ExtensionError }
> {
  const res = await sendRuntimeRequest(createMessage('AI_CHECK_AVAILABILITY', {}));
  if (!res.ok) return res;
  const parsed = AIAvailabilityResultSchema.safeParse(res.data);
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: 'AI_PROVIDER_ERROR',
        message: 'Invalid AI availability response.',
        recoverable: true,
      },
    };
  }
  return { ok: true, data: parsed.data };
}

export async function requestAIExtractRequirements(
  payload: Extract<RuntimeMessage, { type: 'AI_EXTRACT_REQUIREMENTS' }>['payload'],
): Promise<
  { ok: true; data: AIRequirementExtractionResponse } | { ok: false; error: ExtensionError }
> {
  const res = await sendRuntimeRequest(createMessage('AI_EXTRACT_REQUIREMENTS', payload));
  if (!res.ok) return res;
  const parsed = AIRequirementExtractionResponseSchema.safeParse(res.data);
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: 'AI_PROVIDER_ERROR',
        message: 'Invalid AI requirement extraction response.',
        recoverable: true,
      },
    };
  }
  return { ok: true, data: parsed.data };
}

export async function requestAIEvaluateRequirements(
  payload: Extract<RuntimeMessage, { type: 'AI_EVALUATE_REQUIREMENTS' }>['payload'],
): Promise<
  { ok: true; data: AIRequirementEvaluationResponse } | { ok: false; error: ExtensionError }
> {
  const res = await sendRuntimeRequest(createMessage('AI_EVALUATE_REQUIREMENTS', payload));
  if (!res.ok) return res;
  const parsed = AIRequirementEvaluationResponseSchema.safeParse(res.data);
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: 'AI_PROVIDER_ERROR',
        message: 'Invalid AI requirement evaluation response.',
        recoverable: true,
      },
    };
  }
  return { ok: true, data: parsed.data };
}

export async function requestAIClassifyFields(
  payload: Extract<RuntimeMessage, { type: 'AI_CLASSIFY_FIELDS' }>['payload'],
): Promise<
  { ok: true; data: AIFieldClassificationResponse } | { ok: false; error: ExtensionError }
> {
  const res = await sendRuntimeRequest(createMessage('AI_CLASSIFY_FIELDS', payload));
  if (!res.ok) return res;
  const parsed = AIFieldClassificationResponseSchema.safeParse(res.data);
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: 'AI_PROVIDER_ERROR',
        message: 'Invalid AI field classification response.',
        recoverable: true,
      },
    };
  }
  return { ok: true, data: parsed.data };
}

export async function requestAIDraftAnswer(
  payload: Extract<RuntimeMessage, { type: 'AI_DRAFT_ANSWER' }>['payload'],
): Promise<{ ok: true; data: AIAnswerDraftResponse } | { ok: false; error: ExtensionError }> {
  const res = await sendRuntimeRequest(createMessage('AI_DRAFT_ANSWER', payload));
  if (!res.ok) return res;
  const parsed = AIAnswerDraftResponseSchema.safeParse(res.data);
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: 'AI_PROVIDER_ERROR',
        message: 'Invalid AI answer draft response.',
        recoverable: true,
      },
    };
  }
  return { ok: true, data: parsed.data };
}

export function subscribeBackgroundEvents(listener: (event: BackgroundEvent) => void): () => void {
  if (typeof chrome === 'undefined' || !chrome.runtime?.onMessage) {
    return () => {};
  }

  const handler = (raw: unknown, sender: chrome.runtime.MessageSender): void => {
    // Accept background broadcast events strictly from our own extension service worker.
    if (sender.id !== chrome.runtime.id || sender.tab !== undefined) {
      return;
    }
    const parsed = BackgroundEventSchema.safeParse(raw);
    if (parsed.success) {
      listener(parsed.data);
    }
  };

  chrome.runtime.onMessage.addListener(handler);
  return () => chrome.runtime.onMessage.removeListener(handler);
}
