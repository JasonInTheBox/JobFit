import { extractJobSnapshotFromDocument } from '../src/browser/adapters/job-extractor';
import { extractVisiblePageSnapshot } from '../src/browser/dom/extract-page-text';
import { onScanFormChanged, scanDocumentFormFields } from '../src/browser/dom/form-scanner';
import {
  executeApprovedAutofillWrites,
  undoLastAutofillExecution,
} from '../src/browser/dom/form-writer';
import { armSubmitConfirmationGuard, getSubmitGuardState } from '../src/browser/dom/submit-guard';
import {
  createErrorResponse,
  createSuccessResponse,
  PageAgentMessageSchema,
  PROTOCOL_VERSION,
} from '../src/browser/messaging/protocol';

declare global {
  interface Window {
    __JOBFIT_PAGE_AGENT_LOADED__?: boolean;
  }
}

export default defineUnlistedScript(() => {
  // Prevent duplicate listener registration if injected more than once.
  if (window.__JOBFIT_PAGE_AGENT_LOADED__) {
    return;
  }
  window.__JOBFIT_PAGE_AGENT_LOADED__ = true;

  // Broadcast strictly non-PII form-change notifications (session token + reason only)
  // so an open Side Panel can surface a calm "New fields detected — Re-scan" banner.
  onScanFormChanged((notice) => {
    try {
      void chrome.runtime
        .sendMessage({
          protocolVersion: PROTOCOL_VERSION,
          type: 'PAGE_FORM_CHANGED',
          payload: notice,
        })
        .catch(() => {});
    } catch {
      // Extension context may have reloaded; ignore cleanly.
    }
  });

  // Never listen to window.postMessage from the untrusted host webpage;
  // accept only chrome.runtime messages from our own extension background worker.
  chrome.runtime.onMessage.addListener((rawMessage, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || sender.tab !== undefined) {
      return false;
    }

    const parsed = PageAgentMessageSchema.safeParse(rawMessage);
    if (!parsed.success) {
      // Ignore messages not targeted at the page agent.
      return false;
    }

    const message = parsed.data;

    if (message.type === 'PING_PAGE_AGENT') {
      sendResponse(createSuccessResponse(message.requestId, { ready: true }));
      return false;
    }

    if (message.type === 'EXTRACT_ACTIVE_PAGE_TEXT') {
      try {
        const snapshot = extractVisiblePageSnapshot(document);
        sendResponse(createSuccessResponse(message.requestId, snapshot));
      } catch (err) {
        sendResponse(
          createErrorResponse(message.requestId, {
            code: 'EXTRACTION_FAILED',
            message: err instanceof Error ? err.message : 'Failed to extract page text.',
            recoverable: true,
          }),
        );
      }
      return false;
    }

    if (message.type === 'EXTRACT_JOB_SNAPSHOT') {
      try {
        const snapshot = extractJobSnapshotFromDocument(document);
        sendResponse(createSuccessResponse(message.requestId, snapshot));
      } catch (err) {
        sendResponse(
          createErrorResponse(message.requestId, {
            code: 'EXTRACTION_FAILED',
            message: err instanceof Error ? err.message : 'Failed to extract job description.',
            recoverable: true,
          }),
        );
      }
      return false;
    }

    if (message.type === 'SCAN_FORM_FIELDS') {
      try {
        const scan = scanDocumentFormFields(document, message.payload.frameId ?? 0);
        const confirmBeforeSubmit = message.payload.confirmBeforeSubmit ?? true;
        if (!confirmBeforeSubmit) {
          armSubmitConfirmationGuard(document, { enabled: false });
        } else if (scan.fields.length >= 2) {
          armSubmitConfirmationGuard(document, { enabled: true });
        }
        sendResponse(createSuccessResponse(message.requestId, scan));
      } catch (err) {
        sendResponse(
          createErrorResponse(message.requestId, {
            code: 'EXTRACTION_FAILED',
            message: err instanceof Error ? err.message : 'Failed to scan form fields.',
            recoverable: true,
          }),
        );
      }
      return false;
    }

    if (message.type === 'EXECUTE_AUTOFILL_PLAN') {
      void executeApprovedAutofillWrites(
        message.payload.documentSessionToken,
        message.payload.writes,
        document,
      )
        .then((report) => {
          const verifiedCount = report.results.filter((r) => r.status === 'VERIFIED').length;
          const confirmBeforeSubmit = message.payload.confirmBeforeSubmit ?? true;
          const submitGuardActive = armSubmitConfirmationGuard(document, {
            enabled: confirmBeforeSubmit,
            addFilledCount: verifiedCount,
          });
          sendResponse(
            createSuccessResponse(message.requestId, {
              ...report,
              submitGuardActive,
            }),
          );
        })
        .catch((err: unknown) =>
          sendResponse(
            createErrorResponse(message.requestId, {
              code: 'INTERNAL_ERROR',
              message: err instanceof Error ? err.message : 'Autofill execution failed.',
              recoverable: true,
            }),
          ),
        );
      return true;
    }

    if (message.type === 'SET_SUBMIT_GUARD') {
      try {
        const armed = armSubmitConfirmationGuard(document, {
          enabled: message.payload.enabled,
        });
        sendResponse(createSuccessResponse(message.requestId, { armed }));
      } catch (err) {
        sendResponse(
          createErrorResponse(message.requestId, {
            code: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : 'Failed to update submit guard.',
            recoverable: true,
          }),
        );
      }
      return false;
    }

    if (message.type === 'UNDO_AUTOFILL_EXECUTION') {
      try {
        const result = undoLastAutofillExecution(message.payload.documentSessionToken, document);
        if (result.revertedCount > 0 && getSubmitGuardState(document).armed) {
          armSubmitConfirmationGuard(document, {
            enabled: true,
            subtractFilledCount: result.revertedCount,
          });
        }
        sendResponse(createSuccessResponse(message.requestId, result));
      } catch (err) {
        sendResponse(
          createErrorResponse(message.requestId, {
            code: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : 'Failed to undo autofill.',
            recoverable: true,
          }),
        );
      }
      return false;
    }

    return false;
  });
});
