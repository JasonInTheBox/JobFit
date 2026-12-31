import type {
  AutofillApprovedWrite,
  AutofillExecutionReport,
  AutofillFieldResult,
  ControlKind,
  FileAttachmentPayload,
} from '../../domain/autofill/types';
import { normalizeWhitespace } from './extract-page-text';
import {
  buildFieldSecurityFingerprint,
  closestComposed,
  getActiveScanSession,
  getComposedParent,
  isComposedTreeVisible,
  isControlVisibleAndEditable,
  isFileUploadAccessible,
  onScanSessionCleared,
  readElementValueSafe,
  readInputCheckedSafe,
  resolveComboboxListbox,
  type RegisteredFieldHandle,
} from './form-scanner';

interface UndoSnapshot {
  fieldId: string;
  controlKind: ControlKind;
  handle: RegisteredFieldHandle;
  previousValue: string;
  previousSelectedIndex?: number;
  previousChecked?: boolean;
  writtenValue: string;
  writtenChecked?: boolean;
}

let lastUndoSession: {
  documentSessionToken: string;
  originPathname: string;
  snapshots: UndoSnapshot[];
} | null = null;

// Ensure detached DOM references in undo snapshots are cleared on re-scan / session clear (M3).
onScanSessionCleared(() => {
  lastUndoSession = null;
});

const inputValueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
const inputCheckedSetter = Object.getOwnPropertyDescriptor(
  HTMLInputElement.prototype,
  'checked',
)?.set;
const inputFilesGetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files')?.get;
const inputFilesSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files')?.set;
const textareaValueSetter = Object.getOwnPropertyDescriptor(
  HTMLTextAreaElement.prototype,
  'value',
)?.set;
const selectValueSetter = Object.getOwnPropertyDescriptor(
  HTMLSelectElement.prototype,
  'value',
)?.set;

const getAttr = (el: Element, name: string): string =>
  Element.prototype.getAttribute.call(el, name) ?? '';

const PROHIBITED_OPTION_TEXT_RE =
  /\b(submit|apply now|send application|i agree|i certify|consent|terms of service|privacy policy|accept all|sign)\b/i;

function readInputFilesSafe(el: HTMLInputElement): FileList | null {
  return inputFilesGetter ? (inputFilesGetter.call(el) as FileList | null) : el.files;
}

function dispatchFrameworkEvents(el: HTMLElement): void {
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('blur', { bubbles: true }));
}

function writeTextOrTextarea(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  if (el instanceof HTMLInputElement && inputValueSetter) {
    inputValueSetter.call(el, value);
  } else if (el instanceof HTMLTextAreaElement && textareaValueSetter) {
    textareaValueSetter.call(el, value);
  } else {
    el.value = value;
  }
  dispatchFrameworkEvents(el);
}

function writeSelect(el: HTMLSelectElement, value: string): boolean {
  const hasOpt = Array.from(el.options).some((opt) => !opt.disabled && opt.value === value);
  if (!hasOpt) return false;
  if (selectValueSetter) {
    selectValueSetter.call(el, value);
  } else {
    el.value = value;
  }
  dispatchFrameworkEvents(el);
  return true;
}

function writeCheckbox(el: HTMLInputElement, checked: boolean): void {
  if (inputCheckedSetter) {
    inputCheckedSetter.call(el, checked);
  } else {
    el.checked = checked;
  }
  dispatchFrameworkEvents(el);
}

function writeRadioGroup(radios: HTMLInputElement[], value: string): boolean {
  const target = radios.find((r) => readElementValueSafe(r) === value);
  if (!target || !isControlVisibleAndEditable(target)) return false;
  for (const r of radios) {
    const shouldCheck = r === target;
    if (inputCheckedSetter) {
      inputCheckedSetter.call(r, shouldCheck);
    } else {
      r.checked = shouldCheck;
    }
  }
  dispatchFrameworkEvents(target);
  return true;
}

/**
 * Strict safety gate applied before EVERY programmatic `.click()` on a custom
 * ARIA radio option, listbox option, or non-input combobox trigger (Review H1/M7).
 * - Must be visible, editable, and pass layout geometry (>= 4x4, not off-screen/clipped).
 * - Must NEVER be `<a href>`, `<form>`, `<input>`, or a submit `<button>` (including
 *   `<button>` without `type`, which defaults to `type="submit"` inside `<form>`).
 * - Must NEVER contain or be nested inside a submit `<button>`, `<a href>`, `<form>`, or `<input>`.
 * - Both visible `textContent` and `aria-label` must pass `PROHIBITED_OPTION_TEXT_RE`.
 */
function isSafeClickableControl(el: HTMLElement, requireNonEmptyText = true): boolean {
  if (!isControlVisibleAndEditable(el)) return false;
  const tag = el.tagName.toUpperCase();
  if (tag === 'A' || tag === 'INPUT' || tag === 'FORM') return false;
  if (tag === 'BUTTON') {
    const btnType = (getAttr(el, 'type') || 'submit').toLowerCase();
    if (btnType === 'submit') return false;
  }
  if (
    el.querySelector('input, a[href], form, button:not([type="button" i]):not([type="reset" i])')
  ) {
    return false;
  }
  const parent = getComposedParent(el);
  if (parent && closestComposed(parent, 'a[href], button[type="submit" i], button:not([type])')) {
    return false;
  }
  const text = normalizeWhitespace(el.textContent ?? '');
  const ariaLabel = normalizeWhitespace(getAttr(el, 'aria-label'));
  if (requireNonEmptyText && !text && !ariaLabel) return false;
  if (PROHIBITED_OPTION_TEXT_RE.test(text) || PROHIBITED_OPTION_TEXT_RE.test(ariaLabel)) {
    return false;
  }
  return true;
}

function writeAriaRadioGroup(radios: HTMLElement[], value: string): boolean {
  const normTarget = value.trim().toLowerCase();
  const target = radios.find((r) => {
    if (!isSafeClickableControl(r, true)) return false;
    const optText = normalizeWhitespace(getAttr(r, 'aria-label') || r.textContent || '');
    const optVal = getAttr(r, 'data-value').trim().toLowerCase();
    return optVal === normTarget || optText.toLowerCase() === normTarget;
  });
  if (!target) return false;
  target.click();
  dispatchFrameworkEvents(target);
  return true;
}

function readAriaRadioGroupValue(radios: HTMLElement[]): string {
  const checked = radios.find((r) => getAttr(r, 'aria-checked') === 'true');
  if (!checked) return '';
  return (
    getAttr(checked, 'data-value') ||
    normalizeWhitespace(getAttr(checked, 'aria-label') || checked.textContent || '')
  );
}

/**
 * Safely locates a visible, non-destructive `[role="option"]` inside a verified
 * `[role="listbox"]` popup.
 */
function findMatchingListboxOption(
  el: HTMLElement,
  value: string,
  doc: Document,
  allowActivePopupFallback = false,
): HTMLElement | null {
  const listbox = resolveComboboxListbox(el, doc, allowActivePopupFallback);
  if (!listbox || !(listbox instanceof HTMLElement) || !isComposedTreeVisible(listbox)) {
    return null;
  }

  const normTarget = value.trim().toLowerCase();
  const options = Array.from(listbox.querySelectorAll('[role="option"]'));
  for (const opt of options) {
    if (!(opt instanceof HTMLElement)) continue;
    if (getAttr(opt, 'aria-disabled') === 'true') continue;
    if (!isSafeClickableControl(opt, true)) continue;

    const optText = normalizeWhitespace(opt.textContent ?? '');
    const optAria = normalizeWhitespace(getAttr(opt, 'aria-label'));
    const optVal = getAttr(opt, 'data-value').trim().toLowerCase();
    if (
      optText.toLowerCase() === normTarget ||
      optAria.toLowerCase() === normTarget ||
      optVal === normTarget
    ) {
      return opt;
    }
  }
  return null;
}

function waitTick(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForMatchingListboxOption(
  el: HTMLElement,
  value: string,
  doc: Document,
  isStillValid: () => boolean,
  maxWaitMs = 350,
): Promise<HTMLElement | null> {
  if (!isStillValid()) return null;
  const immediate = findMatchingListboxOption(el, value, doc, true);
  if (immediate) return immediate;

  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    await waitTick(50);
    if (!el.isConnected || !isStillValid()) return null;
    const found = findMatchingListboxOption(el, value, doc, true);
    if (found) return found;
  }
  return null;
}

async function writeCombobox(
  el: HTMLElement,
  value: string,
  doc: Document,
  isStillValid: () => boolean,
): Promise<{ ok: boolean; verified: boolean; stale?: boolean }> {
  if (!isStillValid()) return { ok: false, verified: false, stale: true };

  if (el instanceof HTMLInputElement) {
    el.focus();
    writeTextOrTextarea(el, value);
    // Check synchronously first; if async dropdown (React-Select/Workday/Ashby), wait briefly.
    const hasPopupSignal =
      Boolean(getAttr(el, 'aria-controls') || getAttr(el, 'aria-owns')) ||
      getAttr(el, 'aria-expanded') === 'true' ||
      getAttr(el, 'aria-autocomplete') !== '';
    const matchedOpt = hasPopupSignal
      ? await waitForMatchingListboxOption(el, value, doc, isStillValid, 350)
      : findMatchingListboxOption(el, value, doc, false);
    if (!isStillValid()) return { ok: false, verified: false, stale: true };
    if (matchedOpt && isSafeClickableControl(matchedOpt, true)) {
      matchedOpt.click();
    }
    const current = readElementValueSafe(el).trim().toLowerCase();
    const target = value.trim().toLowerCase();
    return { ok: true, verified: current === target || current.includes(target) };
  }

  // Non-input ARIA combobox (button/div): click only a verified safe [role="option"].
  // If closed, safely click the combobox trigger (guarded by isSafeClickableControl) to open its listbox.
  let matchedOpt = findMatchingListboxOption(el, value, doc, true);
  if (!matchedOpt) {
    if (isSafeClickableControl(el, false)) {
      el.focus();
      el.click();
      matchedOpt = await waitForMatchingListboxOption(el, value, doc, isStillValid, 350);
    }
  }
  if (!isStillValid()) return { ok: false, verified: false, stale: true };
  if (!matchedOpt || !isSafeClickableControl(matchedOpt, true)) {
    return { ok: false, verified: false };
  }
  matchedOpt.click();
  dispatchFrameworkEvents(el);
  const after = normalizeWhitespace(el.textContent ?? '').toLowerCase();
  return {
    ok: true,
    verified:
      after.includes(value.trim().toLowerCase()) || getAttr(matchedOpt, 'aria-selected') === 'true',
  };
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function hasPdfMagicHeader(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d // -
  );
}

function writeFileUpload(
  el: HTMLInputElement,
  attachment: FileAttachmentPayload,
): { ok: boolean; verified: boolean; reason?: string } {
  if (typeof DataTransfer === 'undefined' || typeof File === 'undefined') {
    return {
      ok: false,
      verified: false,
      reason: 'Browser environment does not support programmatic DataTransfer file attachment.',
    };
  }
  try {
    // Preserve existing user-attached file by default (H2).
    const existing = readInputFilesSafe(el);
    if (existing && existing.length > 0) {
      return {
        ok: false,
        verified: false,
        reason: 'A file is already attached to this input; skipped to avoid overwriting.',
      };
    }

    const bytes = decodeBase64ToBytes(attachment.bytesBase64);
    if (!hasPdfMagicHeader(bytes)) {
      return {
        ok: false,
        verified: false,
        reason: 'Attachment bytes failed PDF (%PDF-) header validation.',
      };
    }

    const safeName = attachment.fileName.replace(/[/\\:*?"<>|]/g, '_').trim() || 'resume.pdf';
    const file = new File([bytes.buffer as ArrayBuffer], safeName, { type: attachment.mimeType });
    const dt = new DataTransfer();
    dt.items.add(file);
    if (inputFilesSetter) {
      inputFilesSetter.call(el, dt.files);
    } else {
      el.files = dt.files;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));

    const attached = readInputFilesSafe(el);
    const verified = Boolean(attached && attached.length === 1 && attached[0]?.name === safeName);
    return { ok: true, verified };
  } catch (err) {
    return {
      ok: false,
      verified: false,
      reason: err instanceof Error ? err.message : 'Failed to attach resume file.',
    };
  }
}

function clearFileUploadIfMatches(el: HTMLInputElement, expectedFileName: string): boolean {
  if (typeof DataTransfer === 'undefined') return false;
  try {
    const attached = readInputFilesSafe(el);
    const safeName = expectedFileName.replace(/[/\\:*?"<>|]/g, '_').trim() || 'resume.pdf';
    // Never clear if the user manually replaced the attached file after autofill (H2).
    if (!attached || attached.length !== 1 || attached[0]?.name !== safeName) {
      return false;
    }
    const dt = new DataTransfer();
    if (inputFilesSetter) {
      inputFilesSetter.call(el, dt.files);
    } else {
      el.files = dt.files;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    const after = readInputFilesSafe(el);
    return Boolean(!after || after.length === 0);
  } catch {
    return false;
  }
}

function isFingerprintUnchanged(
  handle: RegisteredFieldHandle,
  doc: Document,
  frameOrigin: string,
): boolean {
  const current = buildFieldSecurityFingerprint(handle, doc, frameOrigin);
  const expected = handle.fingerprint;
  return (
    current.controlKind === expected.controlKind &&
    current.tagName === expected.tagName &&
    current.inputType === expected.inputType &&
    current.nameAttr === expected.nameAttr &&
    current.idAttr === expected.idAttr &&
    current.automationId === expected.automationId &&
    current.acceptAttr === expected.acceptAttr &&
    current.autocompleteAttr === expected.autocompleteAttr &&
    current.ariaControls === expected.ariaControls &&
    current.ariaOwns === expected.ariaOwns &&
    current.placeholder === expected.placeholder &&
    current.normalizedLabel === expected.normalizedLabel &&
    current.sectionHeading === expected.sectionHeading &&
    current.formAttr === expected.formAttr &&
    current.formActionOrigin === expected.formActionOrigin &&
    current.radioSignature === expected.radioSignature &&
    current.comboboxSignature === expected.comboboxSignature
  );
}

function getCurrentOriginPathname(doc: Document): string {
  const href = doc.location?.href ?? '';
  try {
    const parsed = new URL(href);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return href;
  }
}

function hasStepTransitionedNow(
  session: NonNullable<ReturnType<typeof getActiveScanSession>>,
): boolean {
  if (session.stepTransitionDetected) return true;
  if (session.handles.size === 0) return false;
  let detached = 0;
  for (const h of session.handles.values()) {
    if (!h.element.isConnected) detached += 1;
  }
  if (detached >= Math.max(1, Math.ceil(session.handles.size * 0.5))) {
    session.stepTransitionDetected = true;
    return true;
  }
  return false;
}

/**
 * Revalidates document/step/field security fingerprints and applies ONLY
 * user-approved writes sequentially, verifying each resulting DOM value and
 * recording typed undo snapshots.
 */
export async function executeApprovedAutofillWrites(
  documentSessionToken: string,
  writes: readonly AutofillApprovedWrite[],
  doc: Document = document,
): Promise<AutofillExecutionReport> {
  const session = getActiveScanSession();
  const currentOriginPathname = getCurrentOriginPathname(doc);
  const stepChanged = session ? hasStepTransitionedNow(session) : false;

  if (
    !session ||
    session.documentSessionToken !== documentSessionToken ||
    session.originPathname !== currentOriginPathname ||
    stepChanged
  ) {
    return {
      documentSessionToken,
      frameId: session?.frameId ?? 0,
      frameOrigin: session?.frameOrigin ?? 'null',
      results: writes.map((w) => ({
        fieldId: w.fieldId,
        status: 'STALE',
        reason: stepChanged
          ? 'Multi-step form changed since scanning. Click Scan Application Form for the current step.'
          : 'Page navigated or form session expired. Please re-scan the form.',
      })),
      undoAvailable: false,
    };
  }

  const results: AutofillFieldResult[] = [];
  const nextUndo: UndoSnapshot[] = [];

  const isSessionStillValid = (): boolean =>
    getActiveScanSession() === session &&
    session.originPathname === getCurrentOriginPathname(doc) &&
    !hasStepTransitionedNow(session);

  for (const write of writes) {
    if (!isSessionStillValid()) {
      results.push({
        fieldId: write.fieldId,
        status: 'STALE',
        reason: 'Page navigated or form step changed during autofill. Please re-scan.',
      });
      continue;
    }

    const handle = session.handles.get(write.fieldId);
    if (!handle || handle.controlKind !== write.controlKind) {
      results.push({
        fieldId: write.fieldId,
        status: 'STALE',
        reason: 'Field no longer matches scan session.',
      });
      continue;
    }

    const isUsable =
      handle.controlKind === 'file_upload' && handle.element instanceof HTMLInputElement
        ? isFileUploadAccessible(handle.element, doc)
        : isControlVisibleAndEditable(handle.element);

    if (!isUsable) {
      results.push({
        fieldId: write.fieldId,
        status: 'STALE',
        reason: 'Field is detached, hidden, or no longer editable.',
      });
      continue;
    }

    if (!isFingerprintUnchanged(handle, doc, session.frameOrigin)) {
      results.push({
        fieldId: write.fieldId,
        status: 'STALE',
        reason: 'Field attributes, label, or form action changed since scanning.',
      });
      continue;
    }

    if (handle.controlKind === 'file_upload' && handle.element instanceof HTMLInputElement) {
      if (!write.fileAttachment) {
        results.push({
          fieldId: write.fieldId,
          status: 'SKIPPED',
          reason: 'No resume PDF payload supplied for attachment.',
        });
        continue;
      }
      const res = writeFileUpload(handle.element, write.fileAttachment);
      results.push({
        fieldId: write.fieldId,
        status: res.verified ? 'VERIFIED' : res.ok ? 'MISMATCH' : 'FAILED',
        reason: res.reason,
      });
      if (res.verified) {
        nextUndo.push({
          fieldId: write.fieldId,
          controlKind: 'file_upload',
          handle,
          previousValue: '',
          writtenValue: write.fileAttachment.fileName,
        });
      }
    } else if (handle.controlKind === 'combobox') {
      const prevVal = readElementValueSafe(handle.element);
      if (prevVal !== write.expectedCurrentValue) {
        results.push({
          fieldId: write.fieldId,
          status: 'STALE',
          reason: 'Combobox value changed since scanning.',
        });
        continue;
      }
      const res = await writeCombobox(handle.element, write.value, doc, isSessionStillValid);
      results.push({
        fieldId: write.fieldId,
        status: res.stale ? 'STALE' : res.verified ? 'VERIFIED' : res.ok ? 'MISMATCH' : 'FAILED',
        reason: res.stale
          ? 'Page navigated or form step changed while waiting for dropdown.'
          : res.ok
            ? undefined
            : 'Matching safe option was not rendered in custom dropdown. Select manually.',
      });
      if (res.verified && handle.element instanceof HTMLInputElement) {
        nextUndo.push({
          fieldId: write.fieldId,
          controlKind: 'combobox',
          handle,
          previousValue: prevVal,
          writtenValue: readElementValueSafe(handle.element),
        });
      }
    } else if (handle.controlKind === 'checkbox' && handle.element instanceof HTMLInputElement) {
      const currentChecked = readInputCheckedSafe(handle.element);
      if (write.expectedChecked !== undefined && currentChecked !== write.expectedChecked) {
        results.push({
          fieldId: write.fieldId,
          status: 'STALE',
          reason: 'Checkbox state changed since scanning.',
        });
        continue;
      }
      const nextChecked =
        write.value.toLowerCase() === 'true' || write.value.toLowerCase() === 'yes';
      writeCheckbox(handle.element, nextChecked);
      const verified = readInputCheckedSafe(handle.element) === nextChecked;
      results.push({ fieldId: write.fieldId, status: verified ? 'VERIFIED' : 'MISMATCH' });
      if (verified) {
        nextUndo.push({
          fieldId: write.fieldId,
          controlKind: 'checkbox',
          handle,
          previousValue: '',
          previousChecked: currentChecked,
          writtenValue: write.value,
          writtenChecked: nextChecked,
        });
      }
    } else if (handle.controlKind === 'radio_group' && handle.ariaRadioElements) {
      const prevVal = readAriaRadioGroupValue(handle.ariaRadioElements);
      if (prevVal !== write.expectedCurrentValue) {
        results.push({
          fieldId: write.fieldId,
          status: 'STALE',
          reason: 'Radio selection changed since scanning.',
        });
        continue;
      }
      const ok = writeAriaRadioGroup(handle.ariaRadioElements, write.value);
      const nowVal = readAriaRadioGroupValue(handle.ariaRadioElements);
      const verified = ok && nowVal.trim().toLowerCase() === write.value.trim().toLowerCase();
      results.push({
        fieldId: write.fieldId,
        status: verified ? 'VERIFIED' : ok ? 'MISMATCH' : 'FAILED',
        reason: ok ? undefined : 'Target custom radio option is unavailable.',
      });
      if (verified) {
        nextUndo.push({
          fieldId: write.fieldId,
          controlKind: 'radio_group',
          handle,
          previousValue: prevVal,
          writtenValue: nowVal,
        });
      }
    } else if (handle.controlKind === 'radio_group' && handle.radioElements) {
      const prevChecked = handle.radioElements.find((r) => readInputCheckedSafe(r));
      const prevVal = prevChecked ? readElementValueSafe(prevChecked) : '';
      if (prevVal !== write.expectedCurrentValue) {
        results.push({
          fieldId: write.fieldId,
          status: 'STALE',
          reason: 'Radio selection changed since scanning.',
        });
        continue;
      }
      const ok = writeRadioGroup(handle.radioElements, write.value);
      const nowChecked = handle.radioElements.find((r) => readInputCheckedSafe(r));
      const verified =
        ok && nowChecked !== undefined && readElementValueSafe(nowChecked) === write.value;
      results.push({
        fieldId: write.fieldId,
        status: verified ? 'VERIFIED' : ok ? 'MISMATCH' : 'FAILED',
        reason: ok ? undefined : 'Target radio option is unavailable.',
      });
      if (verified) {
        nextUndo.push({
          fieldId: write.fieldId,
          controlKind: 'radio_group',
          handle,
          previousValue: prevVal,
          writtenValue: write.value,
        });
      }
    } else if (handle.controlKind === 'select' && handle.element instanceof HTMLSelectElement) {
      const prevVal = readElementValueSafe(handle.element);
      const prevIdx = handle.element.selectedIndex;
      if (prevVal !== write.expectedCurrentValue) {
        results.push({
          fieldId: write.fieldId,
          status: 'STALE',
          reason: 'Select value changed since scanning.',
        });
        continue;
      }
      const ok = writeSelect(handle.element, write.value);
      const verified = ok && readElementValueSafe(handle.element) === write.value;
      results.push({
        fieldId: write.fieldId,
        status: verified ? 'VERIFIED' : ok ? 'MISMATCH' : 'FAILED',
        reason: ok ? undefined : 'Option not found in select dropdown.',
      });
      if (verified) {
        nextUndo.push({
          fieldId: write.fieldId,
          controlKind: 'select',
          handle,
          previousValue: prevVal,
          previousSelectedIndex: prevIdx,
          writtenValue: write.value,
        });
      }
    } else if (
      handle.element instanceof HTMLInputElement ||
      handle.element instanceof HTMLTextAreaElement
    ) {
      const prevVal = readElementValueSafe(handle.element);
      if (prevVal !== write.expectedCurrentValue) {
        results.push({
          fieldId: write.fieldId,
          status: 'STALE',
          reason: 'Field value changed since scanning.',
        });
        continue;
      }
      writeTextOrTextarea(handle.element, write.value);
      const verified = readElementValueSafe(handle.element) === write.value;
      results.push({ fieldId: write.fieldId, status: verified ? 'VERIFIED' : 'MISMATCH' });
      if (verified) {
        nextUndo.push({
          fieldId: write.fieldId,
          controlKind: handle.controlKind,
          handle,
          previousValue: prevVal,
          writtenValue: write.value,
        });
      }
    }

    await Promise.resolve();
  }

  if (nextUndo.length > 0) {
    lastUndoSession = {
      documentSessionToken,
      originPathname: currentOriginPathname,
      snapshots: nextUndo,
    };
  }

  return {
    documentSessionToken,
    frameId: session.frameId,
    frameOrigin: session.frameOrigin,
    results,
    undoAvailable:
      lastUndoSession !== null && lastUndoSession.documentSessionToken === documentSessionToken,
  };
}

export function undoLastAutofillExecution(
  documentSessionToken: string,
  doc: Document = document,
): { revertedCount: number; skippedCount: number } {
  const session = getActiveScanSession();
  const currentOriginPathname = getCurrentOriginPathname(doc);
  if (
    !session ||
    session.documentSessionToken !== documentSessionToken ||
    hasStepTransitionedNow(session) ||
    !lastUndoSession ||
    lastUndoSession.documentSessionToken !== documentSessionToken ||
    lastUndoSession.originPathname !== currentOriginPathname
  ) {
    return { revertedCount: 0, skippedCount: 0 };
  }

  let revertedCount = 0;
  let skippedCount = 0;

  for (const snap of lastUndoSession.snapshots) {
    const usable =
      snap.controlKind === 'file_upload' && snap.handle.element instanceof HTMLInputElement
        ? isFileUploadAccessible(snap.handle.element, doc)
        : isControlVisibleAndEditable(snap.handle.element);

    if (!usable) {
      skippedCount += 1;
      continue;
    }

    if (snap.controlKind === 'file_upload' && snap.handle.element instanceof HTMLInputElement) {
      if (clearFileUploadIfMatches(snap.handle.element, snap.writtenValue)) revertedCount += 1;
      else skippedCount += 1;
    } else if (snap.controlKind === 'checkbox' && snap.handle.element instanceof HTMLInputElement) {
      if (readInputCheckedSafe(snap.handle.element) === snap.writtenChecked) {
        writeCheckbox(snap.handle.element, Boolean(snap.previousChecked));
        revertedCount += 1;
      } else {
        skippedCount += 1;
      }
    } else if (snap.controlKind === 'radio_group' && snap.handle.ariaRadioElements) {
      const curVal = readAriaRadioGroupValue(snap.handle.ariaRadioElements);
      if (
        curVal.trim().toLowerCase() === snap.writtenValue.trim().toLowerCase() &&
        snap.previousValue
      ) {
        const ok = writeAriaRadioGroup(snap.handle.ariaRadioElements, snap.previousValue);
        if (ok) revertedCount += 1;
        else skippedCount += 1;
      } else {
        skippedCount += 1;
      }
    } else if (snap.controlKind === 'radio_group' && snap.handle.radioElements) {
      const cur = snap.handle.radioElements.find((r) => readInputCheckedSafe(r));
      if (cur && readElementValueSafe(cur) === snap.writtenValue) {
        if (snap.previousValue) {
          const ok = writeRadioGroup(snap.handle.radioElements, snap.previousValue);
          if (ok) revertedCount += 1;
          else skippedCount += 1;
        } else {
          for (const r of snap.handle.radioElements) {
            if (inputCheckedSetter) inputCheckedSetter.call(r, false);
            else r.checked = false;
          }
          dispatchFrameworkEvents(cur);
          revertedCount += 1;
        }
      } else {
        skippedCount += 1;
      }
    } else if (snap.controlKind === 'select' && snap.handle.element instanceof HTMLSelectElement) {
      if (readElementValueSafe(snap.handle.element) === snap.writtenValue) {
        if (snap.previousSelectedIndex === -1) {
          snap.handle.element.selectedIndex = -1;
          dispatchFrameworkEvents(snap.handle.element);
          revertedCount += 1;
        } else {
          const ok = writeSelect(snap.handle.element, snap.previousValue);
          if (ok) revertedCount += 1;
          else skippedCount += 1;
        }
      } else {
        skippedCount += 1;
      }
    } else if (
      snap.handle.element instanceof HTMLInputElement ||
      snap.handle.element instanceof HTMLTextAreaElement
    ) {
      if (readElementValueSafe(snap.handle.element) === snap.writtenValue) {
        writeTextOrTextarea(snap.handle.element, snap.previousValue);
        revertedCount += 1;
      } else {
        skippedCount += 1;
      }
    }
  }

  lastUndoSession = null;
  return { revertedCount, skippedCount };
}
