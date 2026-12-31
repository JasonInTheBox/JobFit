import { normalizeWhitespace } from './extract-page-text';

/**
 * Application Submit Confirmation Guard (runs inside on-demand `page-agent.ts`).
 *
 * When armed after JobFit scans or autofills an application form, intercepts
 * final application submit clicks, keyboard activations on `[role="button"]`
 * submits, and `<form>` submit events in the capture phase and asks the
 * applicant to explicitly confirm before submitting.
 *
 * Design & compatibility invariants:
 * - Uses synchronous `window.confirm()` so clicking OK lets the browser's
 *   genuine `isTrusted: true` user event proceed natively through React, Shadow
 *   DOM, and ATS submit handlers, while clicking Cancel blocks submission cleanly
 *   with `preventDefault()` + `stopImmediatePropagation()`.
 * - Deduplicates `click`/`keydown` → `submit` within a 1500 ms window so a
 *   confirmed submit button activation never triggers two consecutive dialogs.
 * - Ignores multi-step navigation, search, save-draft, and utility buttons
 *   (e.g. "Next", "Continue", "Back", "Save & Continue", "Add Experience", "Search"),
 *   while still catching compound final-submit controls like "Save and Submit"
 *   or Workday's `bottom-navigation-next-button-submit`.
 */

const FINAL_SUBMIT_TEXT_RE =
  /\b(submit(\s+my)?(\s+job)?\s+application|submit\s+now|submit\s+form|send\s+application|complete\s+application|(?:save|preview|review|finish|confirm)\s*(?:&|and)\s*submit|apply\s+now)\b/i;

const GENERIC_SUBMIT_TEXT_RE = /^submit$/i;

const EXCLUDED_CONTROL_TEXT_RE =
  /\b(next|continue|back|previous|prev|save(\s+draft|\s*(?:&|and)\s*continue)?|search|filter|sign\s*in|log\s*in|sign\s*out|log\s*out|add\s+another|add\s+experience|add\s+education|add\s+skill|remove|delete|cancel|close|upload|attach|browse|choose\s+file|preview|edit|reset|clear|undo|dismiss)\b/i;

const CONFIRM_DEDUPE_WINDOW_MS = 1500;

interface SubmitGuardState {
  armed: boolean;
  filledFieldCount: number;
  lastConfirmedAt: number;
  clickHandler: (event: Event) => void;
  keydownHandler: (event: Event) => void;
  submitHandler: (event: Event) => void;
}

const guardByDocument = new WeakMap<Document, SubmitGuardState>();

const getAttr = (el: Element, name: string): string =>
  Element.prototype.getAttribute.call(el, name) ?? '';

function getControlLabelParts(el: Element): string[] {
  const seen = new Set<string>();
  const parts: string[] = [];
  const pushPart = (raw: string | null | undefined) => {
    const cleaned = normalizeWhitespace(raw ?? '');
    if (!cleaned) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    parts.push(cleaned);
  };

  pushPart(getAttr(el, 'aria-label'));
  pushPart(getAttr(el, 'title'));
  if (el instanceof HTMLInputElement && el.value) {
    pushPart(el.value);
  }
  pushPart(el.textContent);
  return parts;
}

function isInsideSearchLandmark(el: Element): boolean {
  let cur: Node | null = el;
  while (cur) {
    if (cur instanceof Element) {
      if (getAttr(cur, 'role').toLowerCase() === 'search') return true;
      if (cur.tagName.toLowerCase() === 'search') return true;
    }
    if (cur.parentNode) {
      cur = cur.parentNode;
    } else if (typeof ShadowRoot !== 'undefined' && cur instanceof ShadowRoot) {
      cur = cur.host;
    } else {
      cur = null;
    }
  }
  return false;
}

function isStandaloneSearchForm(form: HTMLFormElement): boolean {
  if (isInsideSearchLandmark(form)) return true;
  const inputs = Array.from(form.querySelectorAll('input, textarea, select')).filter((el) => {
    if (el instanceof HTMLInputElement) {
      const t = el.type.toLowerCase();
      return t !== 'hidden' && t !== 'submit' && t !== 'button' && t !== 'reset';
    }
    return true;
  });
  if (inputs.length !== 1) return false;
  const only = inputs[0]!;
  if (only instanceof HTMLInputElement && only.type.toLowerCase() === 'search') {
    return true;
  }
  const hints = [
    getAttr(only, 'name'),
    getAttr(only, 'id'),
    getAttr(only, 'placeholder'),
    getAttr(only, 'aria-label'),
  ]
    .join(' ')
    .toLowerCase();
  return /\b(search|query|keyword)\b/.test(hints) || hints.trim() === 'q';
}

/**
 * Determines whether an interactive element represents a final application
 * submit control rather than a multi-step navigation, search, or utility button.
 */
export function isLikelyFinalSubmitControl(el: Element): boolean {
  if (isInsideSearchLandmark(el)) return false;

  const tag = el.tagName.toLowerCase();
  const role = getAttr(el, 'role').toLowerCase();
  const isButtonLike =
    tag === 'button' ||
    (tag === 'input' &&
      ['submit', 'button', 'image'].includes(getAttr(el, 'type').toLowerCase())) ||
    role === 'button' ||
    tag === 'a';

  if (!isButtonLike) return false;

  if ((el instanceof HTMLButtonElement || el instanceof HTMLInputElement) && el.disabled) {
    return false;
  }
  if (getAttr(el, 'aria-disabled').toLowerCase() === 'true') {
    return false;
  }

  const labelParts = getControlLabelParts(el);
  const combinedLabel = labelParts.join(' ');
  const dataAutomationId = getAttr(el, 'data-automation-id').toLowerCase();

  // Check unambiguous final-submit automation IDs & explicit submit phrases FIRST
  // so compound labels like "Save and Submit" or "Preview & Submit" are never bypassed (H2).
  const isUnambiguousFinalSubmit =
    dataAutomationId.includes('submitapplication') ||
    dataAutomationId === 'bottom-navigation-next-button-submit' ||
    FINAL_SUBMIT_TEXT_RE.test(combinedLabel) ||
    labelParts.some((p) => FINAL_SUBMIT_TEXT_RE.test(p) || GENERIC_SUBMIT_TEXT_RE.test(p));

  if (isUnambiguousFinalSubmit) {
    return true;
  }

  if (EXCLUDED_CONTROL_TEXT_RE.test(combinedLabel)) {
    return false;
  }

  // Native submit button (`<input type="submit">`, `<button type="submit">`,
  // or `<button>` without `type` associated with a `<form>` via ancestry or `form=""`).
  const isNativeSubmit =
    (tag === 'input' && getAttr(el, 'type').toLowerCase() === 'submit') ||
    (tag === 'button' &&
      (getAttr(el, 'type').toLowerCase() === 'submit' ||
        (getAttr(el, 'type') === '' &&
          ((el instanceof HTMLButtonElement && el.form !== null) || el.closest('form') !== null))));

  return isNativeSubmit;
}

function findActivatedSubmitControl(event: Event): Element | null {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
  for (const node of path) {
    if (!(node instanceof Element)) continue;
    if (isLikelyFinalSubmitControl(node)) {
      return node;
    }
    const tag = node.tagName.toLowerCase();
    const role = getAttr(node, 'role').toLowerCase();
    if (tag === 'button' || tag === 'a' || role === 'button') {
      return null;
    }
  }
  return null;
}

function buildConfirmationMessage(filledFieldCount: number): string {
  const fillNote =
    filledFieldCount > 0
      ? `JobFit autofilled ${filledFieldCount} field(s) on this page.`
      : 'JobFit is active on this application form.';
  return (
    `JobFit Submission Warning\n\n` +
    `You are about to submit this job application. ${fillNote}\n\n` +
    `Please confirm that you have reviewed all entered information, resume attachments, and legal/consent questions.\n\n` +
    `Click OK to submit your application, or Cancel to stay on this page and review.`
  );
}

function confirmOrBlockEvent(doc: Document, state: SubmitGuardState, event: Event): void {
  const now = Date.now();
  if (now - state.lastConfirmedAt < CONFIRM_DEDUPE_WINDOW_MS) {
    return;
  }

  const win = doc.defaultView ?? (typeof window !== 'undefined' ? window : null);
  if (!win || typeof win.confirm !== 'function') {
    return;
  }

  const confirmed = win.confirm(buildConfirmationMessage(state.filledFieldCount));
  if (confirmed) {
    state.lastConfirmedAt = Date.now();
  } else {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}

export function armSubmitConfirmationGuard(
  doc: Document = document,
  options: {
    enabled: boolean;
    addFilledCount?: number;
    subtractFilledCount?: number;
    resetFilledCount?: boolean;
  },
): boolean {
  if (!options.enabled) {
    disarmSubmitConfirmationGuard(doc);
    return false;
  }

  const state = guardByDocument.get(doc);
  if (!state) {
    const initialCount = Math.max(
      0,
      (options.addFilledCount ?? 0) - (options.subtractFilledCount ?? 0),
    );
    const created: SubmitGuardState = {
      armed: true,
      filledFieldCount: initialCount,
      lastConfirmedAt: 0,
      clickHandler: (event: Event) => {
        const cur = guardByDocument.get(doc);
        if (!cur?.armed) return;
        const submitControl = findActivatedSubmitControl(event);
        if (!submitControl) return;
        confirmOrBlockEvent(doc, cur, event);
      },
      keydownHandler: (event: Event) => {
        const cur = guardByDocument.get(doc);
        if (!cur?.armed) return;
        const ke = event as KeyboardEvent;
        if (ke.key !== 'Enter' && ke.key !== ' ') return;
        const submitControl = findActivatedSubmitControl(event);
        if (!submitControl) return;
        // Native <button>/<input> elements synthesize a click on Enter/Space;
        // only intercept non-native [role="button"] / <a> controls on keydown.
        const tag = submitControl.tagName.toLowerCase();
        if (tag === 'button' || tag === 'input') return;
        confirmOrBlockEvent(doc, cur, event);
      },
      submitHandler: (event: Event) => {
        const cur = guardByDocument.get(doc);
        if (!cur?.armed) return;
        const form = event.target instanceof HTMLFormElement ? event.target : null;
        if (form && isStandaloneSearchForm(form)) return;
        const submitter =
          'submitter' in event && (event as SubmitEvent).submitter instanceof Element
            ? (event as SubmitEvent).submitter
            : null;
        if (submitter && !isLikelyFinalSubmitControl(submitter)) {
          return;
        }
        confirmOrBlockEvent(doc, cur, event);
      },
    };
    doc.addEventListener('click', created.clickHandler, true);
    doc.addEventListener('keydown', created.keydownHandler, true);
    doc.addEventListener('submit', created.submitHandler, true);
    guardByDocument.set(doc, created);
    return true;
  }

  if (options.resetFilledCount) {
    state.filledFieldCount = 0;
  }
  if (options.addFilledCount && options.addFilledCount > 0) {
    state.filledFieldCount += options.addFilledCount;
  }
  if (options.subtractFilledCount && options.subtractFilledCount > 0) {
    state.filledFieldCount = Math.max(0, state.filledFieldCount - options.subtractFilledCount);
  }
  state.armed = true;
  return true;
}

export function disarmSubmitConfirmationGuard(doc: Document = document): void {
  const state = guardByDocument.get(doc);
  if (!state) return;
  state.armed = false;
  doc.removeEventListener('click', state.clickHandler, true);
  doc.removeEventListener('keydown', state.keydownHandler, true);
  doc.removeEventListener('submit', state.submitHandler, true);
  guardByDocument.delete(doc);
}

export function getSubmitGuardState(doc: Document = document): {
  armed: boolean;
  filledFieldCount: number;
} {
  const state = guardByDocument.get(doc);
  return {
    armed: Boolean(state?.armed),
    filledFieldCount: state?.filledFieldCount ?? 0,
  };
}
