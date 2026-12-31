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
  createMessage,
  type ActivePageExtractResult,
  type ExtensionError,
  type MessageResponse,
} from '../messaging/protocol';
import { classifyTabUrl } from '../permissions/url-guard';
import { ensureTrustedStorageAccess } from '../../storage/storage-access';

const PAGE_AGENT_SCRIPT_PATH = '/page-agent.js';
const TRANSIENT_RETRY_DELAY_MS = 250;

function isTransientScriptingError(err: unknown, tabStatus?: string): boolean {
  const lower = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (
    lower.includes('cannot access contents of') ||
    lower.includes('host permission') ||
    lower.includes('must request permission') ||
    lower.includes('cannot access a chrome://') ||
    lower.includes('extensions gallery')
  ) {
    return false;
  }
  return (
    tabStatus === 'loading' ||
    lower.includes('frame was removed') ||
    lower.includes('no frame with id') ||
    lower.includes('message port closed') ||
    lower.includes('receiving end does not exist')
  );
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function classifyScriptingError(err: unknown, originPattern?: string): ExtensionError {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const lower = rawMessage.toLowerCase();

  if (
    lower.includes('cannot access a chrome://') ||
    lower.includes('extensions gallery cannot be scripted') ||
    lower.includes('cannot access a chrome-extension://') ||
    lower.includes('restricted')
  ) {
    return {
      code: 'RESTRICTED_PAGE',
      message:
        'Chrome restricts extensions from reading this page. You can paste the job description manually instead.',
      recoverable: true,
    };
  }

  if (
    lower.includes('cannot access contents of') ||
    lower.includes('host permission') ||
    lower.includes('must request permission')
  ) {
    return {
      code: 'PERMISSION_REQUIRED',
      message:
        'JobFit needs temporary access to read this page. Click the JobFit toolbar icon or grant access for this site.',
      recoverable: true,
      originPattern,
    };
  }

  return {
    code: 'EXTRACTION_FAILED',
    message: `Could not read the active page: ${rawMessage}`,
    recoverable: true,
  };
}

async function isPageAgentLoaded(tabId: number): Promise<boolean> {
  try {
    const response = (await chrome.tabs.sendMessage(tabId, createMessage('PING_PAGE_AGENT', {}), {
      frameId: 0,
    })) as MessageResponse<{ ready: boolean }> | undefined;
    return Boolean(response?.ok && response.data.ready);
  } catch {
    return false;
  }
}

export async function ensurePageAgentInjected(
  tab: chrome.tabs.Tab,
): Promise<{ ok: true; tabId: number } | { ok: false; error: ExtensionError }> {
  if (tab.id === undefined) {
    return {
      ok: false,
      error: {
        code: 'EXTRACTION_FAILED',
        message: 'No active browser tab was found.',
        recoverable: true,
      },
    };
  }

  const classification = classifyTabUrl(tab.url);
  if (classification.kind === 'restricted') {
    return {
      ok: false,
      error: {
        code: 'RESTRICTED_PAGE',
        message: classification.reason,
        recoverable: true,
      },
    };
  }

  // Always harden chrome.storage.local before injecting any content script.
  await ensureTrustedStorageAccess();

  const alreadyLoaded = await isPageAgentLoaded(tab.id);
  if (alreadyLoaded) {
    return { ok: true, tabId: tab.id };
  }

  const originPattern =
    classification.kind === 'scriptable' ? classification.originPattern : undefined;

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [0] },
      files: [PAGE_AGENT_SCRIPT_PATH],
    });
    return { ok: true, tabId: tab.id };
  } catch (err) {
    if (isTransientScriptingError(err, tab.status)) {
      await delayMs(TRANSIENT_RETRY_DELAY_MS);
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id, frameIds: [0] },
          files: [PAGE_AGENT_SCRIPT_PATH],
        });
        return { ok: true, tabId: tab.id };
      } catch (retryErr) {
        return { ok: false, error: classifyScriptingError(retryErr, originPattern) };
      }
    }
    return { ok: false, error: classifyScriptingError(err, originPattern) };
  }
}

export async function extractActivePageTextFromTab(
  tab: chrome.tabs.Tab,
): Promise<{ ok: true; data: ActivePageExtractResult } | { ok: false; error: ExtensionError }> {
  const injection = await ensurePageAgentInjected(tab);
  if (!injection.ok) {
    return injection;
  }

  try {
    const rawResponse = (await chrome.tabs.sendMessage(
      injection.tabId,
      createMessage('EXTRACT_ACTIVE_PAGE_TEXT', {}),
      { frameId: 0 },
    )) as MessageResponse<unknown> | undefined;

    if (!rawResponse) {
      return {
        ok: false,
        error: {
          code: 'EXTRACTION_FAILED',
          message: 'The page agent did not return a response.',
          recoverable: true,
        },
      };
    }

    if (!rawResponse.ok) {
      return { ok: false, error: rawResponse.error };
    }

    const parsed = ActivePageExtractResultSchema.safeParse(rawResponse.data);
    if (!parsed.success) {
      return {
        ok: false,
        error: {
          code: 'EXTRACTION_FAILED',
          message: 'Page extraction returned an invalid payload.',
          recoverable: true,
        },
      };
    }

    return { ok: true, data: parsed.data };
  } catch (err) {
    const classification = classifyTabUrl(tab.url);
    const originPattern =
      classification.kind === 'scriptable' ? classification.originPattern : undefined;
    return { ok: false, error: classifyScriptingError(err, originPattern) };
  }
}

export async function extractJobSnapshotFromTab(
  tab: chrome.tabs.Tab,
): Promise<{ ok: true; data: JobSnapshot } | { ok: false; error: ExtensionError }> {
  const injection = await ensurePageAgentInjected(tab);
  if (!injection.ok) {
    return injection;
  }

  try {
    const rawResponse = (await chrome.tabs.sendMessage(
      injection.tabId,
      createMessage('EXTRACT_JOB_SNAPSHOT', {}),
      { frameId: 0 },
    )) as MessageResponse<unknown> | undefined;

    if (!rawResponse) {
      return {
        ok: false,
        error: {
          code: 'EXTRACTION_FAILED',
          message: 'The page agent did not return a job snapshot.',
          recoverable: true,
        },
      };
    }

    if (!rawResponse.ok) {
      return { ok: false, error: rawResponse.error };
    }

    const parsed = JobSnapshotSchema.safeParse(rawResponse.data);
    if (!parsed.success) {
      return {
        ok: false,
        error: {
          code: 'EXTRACTION_FAILED',
          message: 'Job extraction returned an invalid payload.',
          recoverable: true,
        },
      };
    }

    return { ok: true, data: parsed.data };
  } catch (err) {
    const classification = classifyTabUrl(tab.url);
    const originPattern =
      classification.kind === 'scriptable' ? classification.originPattern : undefined;
    return { ok: false, error: classifyScriptingError(err, originPattern) };
  }
}

/**
 * Scans form fields across the top frame and any accessible embedded ATS iframes
 * (e.g. embedded Greenhouse/Lever forms). Each frame's result carries its exact
 * `frameId` and `frameOrigin` so the Autofill Preview UI groups them by origin.
 */
export async function scanFormFieldsFromTab(
  tab: chrome.tabs.Tab,
  confirmBeforeSubmit = true,
): Promise<{ ok: true; data: FormScanResult[] } | { ok: false; error: ExtensionError }> {
  if (tab.id === undefined) {
    return {
      ok: false,
      error: {
        code: 'EXTRACTION_FAILED',
        message: 'No active browser tab was found.',
        recoverable: true,
      },
    };
  }

  const classification = classifyTabUrl(tab.url);
  if (classification.kind === 'restricted') {
    return {
      ok: false,
      error: { code: 'RESTRICTED_PAGE', message: classification.reason, recoverable: true },
    };
  }

  await ensureTrustedStorageAccess();

  const originPattern =
    classification.kind === 'scriptable' ? classification.originPattern : undefined;

  let frameIds: number[] = [0];
  const executeAllFrames = async () =>
    chrome.scripting.executeScript({
      target: { tabId: tab.id!, allFrames: true },
      files: [PAGE_AGENT_SCRIPT_PATH],
    });

  try {
    const injectedFrames = await executeAllFrames();
    const discovered = injectedFrames
      .map((r) => r.frameId)
      .filter((id): id is number => typeof id === 'number');
    if (discovered.length > 0) {
      frameIds = Array.from(new Set(discovered));
    }
  } catch (err) {
    if (isTransientScriptingError(err, tab.status)) {
      await delayMs(TRANSIENT_RETRY_DELAY_MS);
      try {
        const retryFrames = await executeAllFrames();
        const discovered = retryFrames
          .map((r) => r.frameId)
          .filter((id): id is number => typeof id === 'number');
        if (discovered.length > 0) {
          frameIds = Array.from(new Set(discovered));
        }
      } catch (retryErr) {
        return { ok: false, error: classifyScriptingError(retryErr, originPattern) };
      }
    } else {
      return { ok: false, error: classifyScriptingError(err, originPattern) };
    }
  }

  const scans: FormScanResult[] = [];
  for (const frameId of frameIds) {
    try {
      const rawResponse = (await chrome.tabs.sendMessage(
        tab.id,
        createMessage('SCAN_FORM_FIELDS', { frameId, confirmBeforeSubmit }),
        { frameId },
      )) as MessageResponse<unknown> | undefined;

      if (rawResponse?.ok) {
        const parsed = FormScanResultSchema.safeParse(rawResponse.data);
        if (parsed.success && parsed.data.fields.length > 0) {
          scans.push({ ...parsed.data, tabId: tab.id });
        }
      }
    } catch {
      // Skip non-responsive subframes (e.g. sandboxed ad frames)
    }
  }

  return { ok: true, data: scans };
}

export async function executeAutofillInTabFrame(
  tab: chrome.tabs.Tab,
  frameId: number,
  documentSessionToken: string,
  writes: readonly AutofillApprovedWrite[],
  confirmBeforeSubmit = true,
): Promise<{ ok: true; data: AutofillExecutionReport } | { ok: false; error: ExtensionError }> {
  if (tab.id === undefined) {
    return {
      ok: false,
      error: {
        code: 'STALE_PLAN',
        message: 'Target tab is no longer available.',
        recoverable: true,
      },
    };
  }

  try {
    const rawResponse = (await chrome.tabs.sendMessage(
      tab.id,
      createMessage('EXECUTE_AUTOFILL_PLAN', {
        tabId: tab.id,
        frameId,
        documentSessionToken,
        writes: [...writes],
        confirmBeforeSubmit,
      }),
      { frameId },
    )) as MessageResponse<unknown> | undefined;

    if (!rawResponse) {
      return {
        ok: false,
        error: {
          code: 'STALE_PLAN',
          message: 'Form session is no longer active. Please re-scan the form.',
          recoverable: true,
        },
      };
    }

    if (!rawResponse.ok) return { ok: false, error: rawResponse.error };

    const parsed = AutofillExecutionReportSchema.safeParse(rawResponse.data);
    if (!parsed.success) {
      return {
        ok: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Autofill execution returned an invalid report.',
          recoverable: true,
        },
      };
    }
    return { ok: true, data: parsed.data };
  } catch (err) {
    const classification = classifyTabUrl(tab.url);
    const originPattern =
      classification.kind === 'scriptable' ? classification.originPattern : undefined;
    return { ok: false, error: classifyScriptingError(err, originPattern) };
  }
}

export async function undoAutofillInTabFrame(
  tab: chrome.tabs.Tab,
  frameId: number,
  documentSessionToken: string,
): Promise<
  | { ok: true; data: { revertedCount: number; skippedCount: number } }
  | { ok: false; error: ExtensionError }
> {
  if (tab.id === undefined) {
    return {
      ok: false,
      error: {
        code: 'STALE_PLAN',
        message: 'Target tab is no longer available.',
        recoverable: true,
      },
    };
  }

  try {
    const rawResponse = (await chrome.tabs.sendMessage(
      tab.id,
      createMessage('UNDO_AUTOFILL_EXECUTION', {
        tabId: tab.id,
        frameId,
        documentSessionToken,
      }),
      { frameId },
    )) as MessageResponse<{ revertedCount: number; skippedCount: number }> | undefined;

    if (!rawResponse || !rawResponse.ok) {
      return {
        ok: false,
        error:
          rawResponse?.ok === false
            ? rawResponse.error
            : {
                code: 'STALE_PLAN',
                message: 'Undo session is no longer available.',
                recoverable: true,
              },
      };
    }
    return { ok: true, data: rawResponse.data };
  } catch (err) {
    return { ok: false, error: classifyScriptingError(err) };
  }
}

export async function setSubmitGuardInTabFrame(
  tab: chrome.tabs.Tab,
  frameId: number,
  enabled: boolean,
): Promise<{ ok: true; data: { armed: boolean } } | { ok: false; error: ExtensionError }> {
  if (tab.id === undefined) {
    return {
      ok: false,
      error: {
        code: 'STALE_PLAN',
        message: 'Target tab is no longer available.',
        recoverable: true,
      },
    };
  }

  try {
    const rawResponse = (await chrome.tabs.sendMessage(
      tab.id,
      createMessage('SET_SUBMIT_GUARD', {
        tabId: tab.id,
        frameId,
        enabled,
      }),
      { frameId },
    )) as MessageResponse<{ armed: boolean }> | undefined;

    if (!rawResponse || !rawResponse.ok) {
      return {
        ok: false,
        error:
          rawResponse?.ok === false
            ? rawResponse.error
            : {
                code: 'STALE_PLAN',
                message: 'Active form session is no longer available.',
                recoverable: true,
              },
      };
    }
    return { ok: true, data: rawResponse.data };
  } catch (err) {
    return { ok: false, error: classifyScriptingError(err) };
  }
}
