import { normalizeFieldLabel } from '../../domain/autofill/classifier';
import type {
  ControlKind,
  FormScanResult,
  FormSectionKind,
  ScannedFieldMetadata,
  SelectOption,
} from '../../domain/autofill/types';
import { normalizeWhitespace } from './extract-page-text';

export interface FieldSecurityFingerprint {
  controlKind: ControlKind;
  tagName: string;
  inputType: string;
  nameAttr: string;
  idAttr: string;
  automationId: string;
  acceptAttr: string;
  autocompleteAttr: string;
  ariaControls: string;
  ariaOwns: string;
  placeholder: string;
  normalizedLabel: string;
  sectionHeading: string;
  formAttr: string;
  formActionOrigin: string;
  radioSignature: string;
  comboboxSignature: string;
}

export interface RegisteredFieldHandle {
  fieldId: string;
  controlKind: ControlKind;
  element: HTMLElement;
  radioElements?: HTMLInputElement[];
  ariaRadioElements?: HTMLElement[];
  fingerprint: FieldSecurityFingerprint;
}

export interface FormChangeNotice {
  documentSessionToken: string;
  frameId: number;
  reason: 'step_changed' | 'fields_changed';
}

export interface ActiveScanSession {
  documentSessionToken: string;
  originPathname: string;
  frameId: number;
  frameOrigin: string;
  handles: Map<string, RegisteredFieldHandle>;
  stepTransitionDetected: boolean;
  changeNotified: boolean;
  observers: MutationObserver[];
}

const getAttr = (el: Element, name: string): string =>
  Element.prototype.getAttribute.call(el, name) ?? '';

const inputValueGetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.get;
const inputCheckedGetter = Object.getOwnPropertyDescriptor(
  HTMLInputElement.prototype,
  'checked',
)?.get;
const textareaValueGetter = Object.getOwnPropertyDescriptor(
  HTMLTextAreaElement.prototype,
  'value',
)?.get;
const selectValueGetter = Object.getOwnPropertyDescriptor(
  HTMLSelectElement.prototype,
  'value',
)?.get;

export function readElementValueSafe(el: HTMLElement): string {
  if (el instanceof HTMLInputElement) {
    return inputValueGetter ? String(inputValueGetter.call(el) ?? '') : el.value;
  }
  if (el instanceof HTMLTextAreaElement) {
    return textareaValueGetter ? String(textareaValueGetter.call(el) ?? '') : el.value;
  }
  if (el instanceof HTMLSelectElement) {
    return selectValueGetter ? String(selectValueGetter.call(el) ?? '') : el.value;
  }
  return normalizeWhitespace(el.textContent ?? '');
}

export function readInputCheckedSafe(el: HTMLInputElement): boolean {
  return inputCheckedGetter ? Boolean(inputCheckedGetter.call(el)) : el.checked;
}

export function escapeCssIdent(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/([^\w-])/g, '\\$1');
}

/**
 * Walks ancestors across open ShadowRoot boundaries (`parentElement` -> `ShadowRoot.host`)
 * so visibility, safety denylist headings, and `<form action>` integrity work
 * consistently for Web Component ATS forms (H3).
 */
export function getComposedParent(node: Element): Element | null {
  if (node.parentElement) return node.parentElement;
  const root = node.getRootNode();
  if (root instanceof ShadowRoot && root.host instanceof Element) {
    return root.host;
  }
  return null;
}

export function closestComposed(el: Element, selector: string, maxSteps = 40): Element | null {
  let cur: Element | null = el;
  for (let i = 0; i < maxSteps && cur; i++) {
    try {
      if (cur.matches(selector)) return cur;
    } catch {
      return null;
    }
    cur = getComposedParent(cur);
  }
  return null;
}

function isSingleElementVisuallyHidden(el: Element): boolean {
  if (
    el.hasAttribute('hidden') ||
    getAttr(el, 'aria-hidden') === 'true' ||
    el.hasAttribute('inert')
  ) {
    return true;
  }
  const view = el.ownerDocument?.defaultView;
  if (view && typeof view.getComputedStyle === 'function') {
    const style = view.getComputedStyle(el);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.opacity === '0' ||
      style.clipPath === 'inset(100%)' ||
      /^rect\(\s*0(?:px)?[,\s]+0(?:px)?[,\s]+0(?:px)?[,\s]+0(?:px)?\s*\)$/i.test(style.clip ?? '')
    ) {
      return true;
    }
  }
  return false;
}

export function isComposedTreeVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  let cur: Element | null = el;
  for (let i = 0; i < 40 && cur; i++) {
    if (isSingleElementVisuallyHidden(cur)) return false;
    cur = getComposedParent(cur);
  }

  if (
    typeof (el as HTMLElement & { checkVisibility?: (opts?: object) => boolean })
      .checkVisibility === 'function'
  ) {
    try {
      const vis = (
        el as HTMLElement & { checkVisibility: (opts?: object) => boolean }
      ).checkVisibility({
        checkOpacity: true,
        checkVisibilityCSS: true,
      });
      if (!vis) return false;
    } catch {
      // Fallback to composed ancestor checks above
    }
  }

  return true;
}

export function isControlVisibleAndEditable(el: HTMLElement): boolean {
  if (!isComposedTreeVisible(el)) return false;
  if ('disabled' in el && (el as HTMLInputElement).disabled) return false;
  if ('readOnly' in el && (el as HTMLInputElement).readOnly) return false;
  if (getAttr(el, 'aria-disabled') === 'true' || getAttr(el, 'aria-readonly') === 'true') {
    return false;
  }

  // Guard against 1x1, off-screen, or ancestor-clipped honeypot inputs when real
  // layout geometry is available (non-jsdom) (Security Audit L1).
  if (typeof el.getBoundingClientRect === 'function') {
    const rect = el.getBoundingClientRect();
    const hasRealLayout =
      el.ownerDocument?.documentElement &&
      el.ownerDocument.documentElement.getBoundingClientRect().width > 0;
    if (hasRealLayout) {
      if (rect.width < 4 || rect.height < 4) {
        return false;
      }
      const view = el.ownerDocument?.defaultView;
      const scrollX = view?.scrollX ?? 0;
      const style = view?.getComputedStyle?.(el);
      if (
        (style?.position === 'absolute' || style?.position === 'fixed') &&
        rect.right + scrollX <= 0
      ) {
        return false;
      }
      let parent = getComposedParent(el);
      for (let i = 0; i < 15 && parent; i++) {
        const pStyle = view?.getComputedStyle?.(parent);
        if (
          pStyle &&
          (pStyle.overflow === 'hidden' ||
            pStyle.overflow === 'clip' ||
            pStyle.overflowX === 'hidden' ||
            pStyle.overflowY === 'hidden')
        ) {
          const pRect = parent.getBoundingClientRect();
          if (pRect.width < 4 || pRect.height < 4) {
            return false;
          }
        }
        parent = getComposedParent(parent);
      }
    }
  }

  return true;
}

/**
 * ATS file upload widgets (Greenhouse, Lever, Ashby, Workday) commonly hide
 * the native `<input type="file">` with `opacity: 0` or `sr-only` inside a
 * visible `<label>` or dropzone wrapper. Only allow that pattern when the
 * input is not disabled/hidden AND an associated visible `<label>` (via `for`
 * or wrapping) or visible non-body/non-form dropzone container is genuinely visible (H2).
 */
export function isFileUploadAccessible(el: HTMLInputElement, doc: Document = document): boolean {
  if (!el.isConnected || el.disabled) return false;
  if (el.hasAttribute('hidden') || getAttr(el, 'aria-hidden') === 'true') return false;
  if (closestComposed(el, '[hidden], [aria-hidden="true"], [inert]')) return false;
  if (isControlVisibleAndEditable(el)) return true;

  // Check associated <label for="..."> or wrapping <label>
  const root = queryRootForElement(el, doc);
  const id = getAttr(el, 'id');
  const linkedLabel = id ? queryByIdSafe(root, id, doc) : null;
  let explicitLabel: HTMLElement | null = null;
  if (id) {
    try {
      const candidate = root.querySelector(`label[for="${escapeCssIdent(id)}"]`);
      if (candidate instanceof HTMLElement) explicitLabel = candidate;
    } catch {
      explicitLabel = null;
    }
  }
  const wrappingLabel = el.closest('label');
  const labelTarget =
    explicitLabel ?? (wrappingLabel instanceof HTMLElement ? wrappingLabel : null);

  if (labelTarget && isComposedTreeVisible(labelTarget)) {
    const rect = labelTarget.getBoundingClientRect();
    const hasRealLayout =
      el.ownerDocument?.documentElement &&
      el.ownerDocument.documentElement.getBoundingClientRect().width > 0;
    if (!hasRealLayout || (rect.width >= 16 && rect.height >= 16)) {
      return true;
    }
  }

  // Never treat generic <body> or <form> as a visible dropzone wrapper for a hidden file input.
  const parent = el.parentElement;
  if (
    parent &&
    parent.tagName !== 'BODY' &&
    parent.tagName !== 'FORM' &&
    parent.tagName !== 'HTML' &&
    (linkedLabel === el ||
      /dropzone|upload|attach|file/i.test(
        `${getAttr(parent, 'class')} ${getAttr(parent, 'data-automation-id')} ${getAttr(parent, 'data-testid')}`,
      )) &&
    isComposedTreeVisible(parent)
  ) {
    const rect = parent.getBoundingClientRect();
    const hasRealLayout =
      el.ownerDocument?.documentElement &&
      el.ownerDocument.documentElement.getBoundingClientRect().width > 0;
    if (!hasRealLayout || (rect.width >= 16 && rect.height >= 16)) {
      return true;
    }
  }

  return false;
}

function queryRootForElement(el: HTMLElement, doc: Document): Document | ShadowRoot {
  const root = el.getRootNode();
  return root instanceof ShadowRoot ? root : doc;
}

export function queryByIdSafe(
  root: Document | ShadowRoot,
  id: string,
  doc: Document,
): Element | null {
  if (!id) return null;
  if (root instanceof Document) return root.getElementById(id);
  if (
    typeof (root as ShadowRoot & { getElementById?: (i: string) => Element | null })
      .getElementById === 'function'
  ) {
    return (root as ShadowRoot & { getElementById: (i: string) => Element | null }).getElementById(
      id,
    );
  }
  try {
    return root.querySelector(`#${escapeCssIdent(id)}`);
  } catch {
    return doc.getElementById(id) === null ? null : null;
  }
}

export function extractLabelText(el: HTMLElement, doc: Document): string {
  const root = queryRootForElement(el, doc);
  const id = getAttr(el, 'id');
  if (id) {
    try {
      const explicit = root.querySelector(`label[for="${escapeCssIdent(id)}"]`);
      if (explicit) {
        const txt = normalizeWhitespace(explicit.textContent ?? '');
        if (txt) return txt;
      }
    } catch {
      // Ignore invalid selector edge cases
    }
  }

  const wrappingLabel = el.closest('label');
  if (wrappingLabel) {
    const clone = wrappingLabel.cloneNode(true) as HTMLElement;
    for (const control of Array.from(clone.querySelectorAll('input, select, textarea'))) {
      control.remove();
    }
    const txt = normalizeWhitespace(clone.textContent ?? '');
    if (txt) return txt;
  }

  const labelledBy = getAttr(el, 'aria-labelledby');
  if (labelledBy) {
    const parts = labelledBy
      .split(/\s+/)
      .map((refId) => queryByIdSafe(root, refId, doc)?.textContent ?? '')
      .map(normalizeWhitespace)
      .filter(Boolean);
    if (parts.length > 0) return parts.join(' ');
  }

  // If inside a ShadowRoot and unlabeled internally, check the shadow host's own
  // accessible label (NEVER cross-root light-DOM `label[for=<shadow-id>]` which violates Shadow DOM spec).
  if (root instanceof ShadowRoot && root.host instanceof HTMLElement) {
    const host = root.host;
    const hostAria = normalizeWhitespace(getAttr(host, 'aria-label'));
    if (hostAria) return hostAria;
    const hostLabel = host.closest('label');
    if (hostLabel) {
      const txt = normalizeWhitespace(hostLabel.textContent ?? '');
      if (txt) return txt;
    }
  }

  // Fallback for modern ATS React wrappers (Ashby, Workday, Greenhouse React, SmartRecruiters)
  // that render question text as a sibling label/heading without `for=` or `aria-labelledby`.
  // Never run sibling/wrapper label recovery on <input type="file"> so nearby hints cannot
  // leak "resume" into `ownFileSurface` for non-resume file inputs (Review M7).
  if (el instanceof HTMLInputElement && (getAttr(el, 'type') || 'text').toLowerCase() === 'file') {
    return '';
  }

  const NON_LABEL_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'BUTTON', 'A']);
  const isCleanLabelCandidate = (candidate: Element | null): string => {
    if (!candidate || candidate === el) return '';
    if (NON_LABEL_TAGS.has(candidate.tagName.toUpperCase())) return '';
    if (isSingleElementVisuallyHidden(candidate)) return '';
    if (candidate.contains(el)) return '';
    if (
      candidate.querySelector('input, select, textarea, [role="combobox"], [role="radiogroup"]')
    ) {
      return '';
    }
    const txt = normalizeWhitespace(candidate.textContent ?? '');
    if (txt.length >= 2 && txt.length <= 180) return txt;
    return '';
  };

  const isFormControlElement = (node: Element): boolean => {
    const t = node.tagName.toUpperCase();
    const r = getAttr(node, 'role').toLowerCase();
    return (
      t === 'INPUT' || t === 'SELECT' || t === 'TEXTAREA' || r === 'combobox' || r === 'radiogroup'
    );
  };

  let prev = el.previousElementSibling;
  for (let steps = 0; steps < 2 && prev; steps++) {
    // Never step past a preceding form control (prevents bleeding field #1's label onto field #2).
    if (
      isFormControlElement(prev) ||
      prev.querySelector('input, select, textarea, [role="combobox"], [role="radiogroup"]')
    ) {
      break;
    }
    const txt = isCleanLabelCandidate(prev);
    if (txt) return txt;
    prev = prev.previousElementSibling;
  }

  const fieldWrapper = el.closest(
    '[class*="field" i], [class*="question" i], [class*="form-group" i], [data-automation-id*="formField" i], [data-testid*="field" i], li, fieldset',
  );
  if (fieldWrapper) {
    // Only pull a container-level label when the wrapper scopes a single control
    // (prevents a multi-field <fieldset> from leaking field #1's label onto field #2).
    const controlCount = fieldWrapper.querySelectorAll(
      'input:not([type="hidden"]), select, textarea, [role="combobox"], [role="radiogroup"]',
    ).length;
    if (controlCount === 1) {
      const labelCandidates = Array.from(
        fieldWrapper.querySelectorAll(
          'label, legend, [class*="label" i], [class*="question" i], [data-testid*="label" i], [data-automation-id*="label" i]',
        ),
      );
      for (const candidate of labelCandidates) {
        const txt = isCleanLabelCandidate(candidate);
        if (txt) return txt;
      }
    }
  }

  return '';
}

function extractAutomationId(el: HTMLElement): string {
  return (
    getAttr(el, 'data-automation-id') || getAttr(el, 'data-testid') || getAttr(el, 'data-qa') || ''
  );
}

function extractSectionHeading(el: HTMLElement): string {
  const fieldset = closestComposed(el, 'fieldset');
  if (fieldset) {
    const legend = fieldset.querySelector('legend');
    const txt = normalizeWhitespace(legend?.textContent ?? '');
    if (txt) return txt;
  }

  // Do NOT fall back to <form> (prevents form-wide <h1>Employment Application</h1>
  // from classifying every form field as Work Experience — H6).
  const container = closestComposed(
    el,
    '[data-automation-id*="workExperience"], [data-automation-id*="education"], [data-testid*="experience"], [data-testid*="education"], section, [role="group"]',
  );
  if (container) {
    const heading = container.querySelector('h1, h2, h3, h4, h5, h6');
    const txt = normalizeWhitespace(heading?.textContent ?? '');
    if (txt) return txt;
  }
  return '';
}

interface SectionContextTracker {
  experienceContainers: Map<Element, number>;
  educationContainers: Map<Element, number>;
  maxExperienceIdx: number;
  maxEducationIdx: number;
}

const EXPERIENCE_HEADING_RE =
  /\b(work experience|employment history|job history|previous employment|work history)\b/i;
const FALSE_EXPERIENCE_HEADING_RE =
  /\b(employment application|application for employment|equal employment|eeo)\b/i;
const EDUCATION_HEADING_RE = /\b(education|academic|schooling|degrees?)\b/i;

function detectSectionContext(
  el: HTMLElement,
  sectionHeading: string,
  tracker: SectionContextTracker,
): { sectionKind: FormSectionKind; sectionIndex: number } {
  // Prefer explicit repeatable experience/education containers before inner fieldsets (M5).
  const explicitContainer = closestComposed(
    el,
    '[data-automation-id*="workExperience"], [data-automation-id*="education"], [data-testid*="experience"], [data-testid*="education"]',
  );
  const container = explicitContainer ?? closestComposed(el, 'section, fieldset, [role="group"]');
  const autoId = container instanceof HTMLElement ? extractAutomationId(container) : '';
  const combined = `${autoId} ${sectionHeading}`;

  let sectionKind: FormSectionKind = 'general';
  if (
    !FALSE_EXPERIENCE_HEADING_RE.test(combined) &&
    (/work[-_]?experience|experience/i.test(autoId) ||
      EXPERIENCE_HEADING_RE.test(sectionHeading) ||
      /^experience(?:\s*#?\s*\d+)?$/i.test(sectionHeading.trim()))
  ) {
    sectionKind = 'experience';
  } else if (/education/i.test(autoId) || EDUCATION_HEADING_RE.test(sectionHeading)) {
    sectionKind = 'education';
  }

  if (sectionKind === 'general') {
    return { sectionKind: 'general', sectionIndex: 0 };
  }

  const map =
    sectionKind === 'experience' ? tracker.experienceContainers : tracker.educationContainers;

  if (container && map.has(container)) {
    return { sectionKind, sectionIndex: map.get(container)! };
  }

  // Check explicit 1-based numbering in heading (e.g., "Work Experience 2" -> index 1)
  const explicitNum = /(?:experience|employment|education|role|school)\s*#?\s*(\d+)\b/i.exec(
    sectionHeading,
  );
  if (explicitNum) {
    const parsed = Number(explicitNum[1]);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 20) {
      const idx = parsed - 1;
      if (container) map.set(container, idx);
      if (sectionKind === 'experience') {
        tracker.maxExperienceIdx = Math.max(tracker.maxExperienceIdx, idx);
      } else {
        tracker.maxEducationIdx = Math.max(tracker.maxEducationIdx, idx);
      }
      return { sectionKind, sectionIndex: idx };
    }
  }

  if (!container) {
    return { sectionKind, sectionIndex: 0 };
  }

  const nextIndex =
    sectionKind === 'experience'
      ? Math.max(map.size, tracker.maxExperienceIdx + 1)
      : Math.max(map.size, tracker.maxEducationIdx + 1);
  map.set(container, nextIndex);
  if (sectionKind === 'experience') {
    tracker.maxExperienceIdx = nextIndex;
  } else {
    tracker.maxEducationIdx = nextIndex;
  }
  return { sectionKind, sectionIndex: nextIndex };
}

function extractSurroundingText(el: HTMLElement): string {
  const wrapper = closestComposed(el, 'div, li, p, fieldset');
  if (!wrapper) return '';
  const text = normalizeWhitespace(wrapper.textContent ?? '');
  return text.length <= 240 ? text : text.slice(0, 240);
}

export function resolveComboboxListbox(
  el: HTMLElement,
  doc: Document,
  allowActivePopupFallback = false,
): Element | null {
  const root = queryRootForElement(el, doc);
  const controlledId = getAttr(el, 'aria-controls') || getAttr(el, 'aria-owns');
  if (controlledId) {
    const firstId = controlledId.split(/\s+/)[0];
    if (firstId) {
      const candidate =
        queryByIdSafe(root, firstId, doc) ?? (root !== doc ? doc.getElementById(firstId) : null);
      if (candidate) {
        return getAttr(candidate, 'role').toLowerCase() === 'listbox' ? candidate : null;
      }
      if (!allowActivePopupFallback) return null;
    }
  }
  const parent = el.closest('[role="combobox"], div, fieldset');
  const localListbox = parent?.querySelector('[role="listbox"]') ?? null;
  if (localListbox) return localListbox;

  // For React-Select / Workday / Ashby portals rendered directly under <body>
  // while this specific combobox is focused or aria-expanded="true".
  if (
    allowActivePopupFallback &&
    (getAttr(el, 'aria-expanded') === 'true' || doc.activeElement === el)
  ) {
    const visibleListboxes = Array.from(doc.querySelectorAll('[role="listbox"]')).filter(
      (lb): lb is HTMLElement => lb instanceof HTMLElement && isComposedTreeVisible(lb),
    );
    if (visibleListboxes.length === 1) {
      return visibleListboxes[0] ?? null;
    }
  }
  return null;
}

function extractComboboxOptions(el: HTMLElement, doc: Document): SelectOption[] {
  const listbox = resolveComboboxListbox(el, doc);
  if (!listbox) return [];

  return Array.from(listbox.querySelectorAll('[role="option"]'))
    .filter((opt) => getAttr(opt, 'aria-disabled') !== 'true')
    .slice(0, 50)
    .map((opt) => {
      const label = normalizeWhitespace(opt.textContent ?? '');
      const value = getAttr(opt, 'data-value') || label;
      return { value, label: label || value };
    })
    .filter((o) => o.label.length > 0);
}

const inputFormGetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'form')?.get;
const textareaFormGetter = Object.getOwnPropertyDescriptor(
  HTMLTextAreaElement.prototype,
  'form',
)?.get;
const selectFormGetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'form')?.get;

function getOwningFormSafe(el: HTMLElement): HTMLFormElement | null {
  if (el instanceof HTMLInputElement && inputFormGetter) {
    const f = inputFormGetter.call(el);
    if (f instanceof HTMLFormElement) return f;
  } else if (el instanceof HTMLTextAreaElement && textareaFormGetter) {
    const f = textareaFormGetter.call(el);
    if (f instanceof HTMLFormElement) return f;
  } else if (el instanceof HTMLSelectElement && selectFormGetter) {
    const f = selectFormGetter.call(el);
    if (f instanceof HTMLFormElement) return f;
  }
  const composedForm = closestComposed(el, 'form');
  return composedForm instanceof HTMLFormElement ? composedForm : null;
}

export function resolveFormActionOrigin(el: HTMLElement, pageOrigin: string): string {
  const form = getOwningFormSafe(el);
  if (!form) return pageOrigin;
  // Use getAttribute to avoid DOM clobbering (e.g. <input name="action">).
  const rawAction = getAttr(form, 'action').trim();
  if (!rawAction) return pageOrigin;
  try {
    return new URL(rawAction, el.ownerDocument?.location?.href ?? pageOrigin).origin;
  } catch {
    return pageOrigin;
  }
}

export function buildFieldSecurityFingerprint(
  handle: Pick<
    RegisteredFieldHandle,
    'controlKind' | 'element' | 'radioElements' | 'ariaRadioElements'
  >,
  doc: Document,
  pageOrigin: string,
): FieldSecurityFingerprint {
  const el = handle.element;
  const labelText = extractLabelText(el, doc);
  const ariaLabel = normalizeWhitespace(getAttr(el, 'aria-label'));
  const sectionHeading = normalizeFieldLabel(extractSectionHeading(el));
  const radioSignature =
    handle.controlKind === 'radio_group' && handle.radioElements
      ? handle.radioElements
          .map((r) => `${readElementValueSafe(r)}=${normalizeFieldLabel(extractLabelText(r, doc))}`)
          .join('|')
      : handle.controlKind === 'radio_group' && handle.ariaRadioElements
        ? handle.ariaRadioElements
            .map(
              (r) =>
                `${getAttr(r, 'data-value') || normalizeWhitespace(getAttr(r, 'aria-label') || r.textContent || '')}=${normalizeFieldLabel(getAttr(r, 'aria-label') || r.textContent || '')}`,
            )
            .join('|')
        : '';
  const comboboxSignature =
    handle.controlKind === 'combobox'
      ? extractComboboxOptions(el, doc)
          .map((o) => `${o.value}=${normalizeFieldLabel(o.label)}`)
          .join('|')
      : '';

  return {
    controlKind: handle.controlKind,
    tagName: el.tagName.toUpperCase(),
    inputType: el instanceof HTMLInputElement ? (getAttr(el, 'type') || 'text').toLowerCase() : '',
    nameAttr: getAttr(el, 'name'),
    idAttr: getAttr(el, 'id'),
    automationId: extractAutomationId(el),
    acceptAttr: el instanceof HTMLInputElement ? getAttr(el, 'accept') : '',
    autocompleteAttr: getAttr(el, 'autocomplete'),
    ariaControls: getAttr(el, 'aria-controls'),
    ariaOwns: getAttr(el, 'aria-owns'),
    placeholder: normalizeFieldLabel(getAttr(el, 'placeholder')),
    normalizedLabel: normalizeFieldLabel(labelText || ariaLabel),
    sectionHeading,
    formAttr: getAttr(el, 'form'),
    formActionOrigin: resolveFormActionOrigin(el, pageOrigin),
    radioSignature,
    comboboxSignature,
  };
}

interface DiscoveredControl {
  node: HTMLElement;
  inShadowDom: boolean;
}

/**
 * Traverses the document and any visible **open** Shadow DOM trees (depth <= 8)
 * to discover standard form controls and custom ARIA comboboxes.
 * Skips hidden/inert shadow hosts before descending (H3).
 */
function collectFormControlsDeep(
  root: Document | ShadowRoot | Element,
  inShadowDom = false,
  depth = 0,
  out: DiscoveredControl[] = [],
  seen = new Set<Element>(),
  discoveredShadowRoots = new Set<ShadowRoot>(),
): { controls: DiscoveredControl[]; shadowRoots: Set<ShadowRoot> } {
  if (depth > 8) return { controls: out, shadowRoots: discoveredShadowRoots };

  const elements = Array.from(root.querySelectorAll('*'));
  for (const el of elements) {
    if (seen.has(el)) continue;
    seen.add(el);

    const tag = el.tagName.toUpperCase();
    const role = getAttr(el, 'role').toLowerCase();
    const hasListboxPopup = getAttr(el, 'aria-haspopup').toLowerCase() === 'listbox';

    if (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      role === 'combobox' ||
      role === 'radiogroup' ||
      (hasListboxPopup && (tag === 'BUTTON' || el.hasAttribute('tabindex')))
    ) {
      if (el instanceof HTMLElement) {
        out.push({ node: el, inShadowDom });
      }
    }

    if (el.shadowRoot && !isSingleElementVisuallyHidden(el)) {
      discoveredShadowRoots.add(el.shadowRoot);
      collectFormControlsDeep(el.shadowRoot, true, depth + 1, out, seen, discoveredShadowRoots);
    }
  }
  return { controls: out, shadowRoots: discoveredShadowRoots };
}

let activeSession: ActiveScanSession | null = null;
const sessionClearListeners = new Set<() => void>();
const formChangeListeners = new Set<(notice: FormChangeNotice) => void>();

export function onScanSessionCleared(listener: () => void): void {
  sessionClearListeners.add(listener);
}

export function onScanFormChanged(listener: (notice: FormChangeNotice) => void): () => void {
  formChangeListeners.add(listener);
  return () => formChangeListeners.delete(listener);
}

function notifyFormChanged(notice: FormChangeNotice): void {
  for (const fn of formChangeListeners) {
    try {
      fn(notice);
    } catch {
      // Best-effort notification
    }
  }
}

export function getActiveScanSession(): ActiveScanSession | null {
  return activeSession;
}

export function disconnectSessionObservers(session: ActiveScanSession | null): void {
  if (!session) return;
  for (const obs of session.observers) {
    try {
      obs.disconnect();
    } catch {
      // Ignore observer cleanup errors
    }
  }
  session.observers = [];
}

export function clearActiveScanSession(): void {
  disconnectSessionObservers(activeSession);
  activeSession = null;
  for (const fn of sessionClearListeners) {
    try {
      fn();
    } catch {
      // Best-effort cleanup
    }
  }
}

export function scanDocumentFormFields(doc: Document = document, frameId = 0): FormScanResult {
  // Clean up any prior session's MutationObservers and undo snapshots before starting a new scan.
  clearActiveScanSession();

  const pageUrl = doc.location?.href ?? '';
  let frameOrigin = 'null';
  let originPathname = pageUrl;
  try {
    const parsed = new URL(pageUrl);
    frameOrigin = parsed.origin;
    originPathname = `${parsed.origin}${parsed.pathname}`;
  } catch {
    // Non-HTTP test environment fallback
  }

  const documentSessionToken = `scan_${crypto.randomUUID()}`;
  const handles = new Map<string, RegisteredFieldHandle>();
  const fields: ScannedFieldMetadata[] = [];
  const seenRadioGroups = new Set<string>();
  const rootIds = new Map<Node, number>();
  const formIds = new Map<HTMLFormElement, number>();
  const getNodeId = <T extends Node>(map: Map<T, number>, key: T): number => {
    const existing = map.get(key);
    if (existing !== undefined) return existing;
    const next = map.size + 1;
    map.set(key, next);
    return next;
  };

  const sectionTracker: SectionContextTracker = {
    experienceContainers: new Map(),
    educationContainers: new Map(),
    maxExperienceIdx: -1,
    maxEducationIdx: -1,
  };

  const { controls: discovered, shadowRoots } = collectFormControlsDeep(doc);
  const discoveredNodes = discovered.map((d) => d.node);

  for (const { node, inShadowDom } of discovered) {
    const tag = node.tagName.toUpperCase();
    const role = getAttr(node, 'role').toLowerCase();
    const hasListboxPopup = getAttr(node, 'aria-haspopup').toLowerCase() === 'listbox';

    // Custom ARIA [role="radiogroup"] with [role="radio"] buttons (Ashby, Workday, LinkedIn Easy Apply).
    // Skip if it wraps native <input type="radio"> so we never double-register a native radio group.
    if (role === 'radiogroup') {
      if (node.querySelector('input[type="radio"]')) {
        continue;
      }
      if (!isComposedTreeVisible(node)) continue;
      const ariaRadios = Array.from(node.querySelectorAll('[role="radio"]')).filter(
        (r): r is HTMLElement => {
          if (!(r instanceof HTMLElement) || !isControlVisibleAndEditable(r)) return false;
          const rTag = r.tagName.toUpperCase();
          if (rTag === 'A' || rTag === 'FORM' || rTag === 'INPUT') return false;
          if (rTag === 'BUTTON' && (getAttr(r, 'type') || 'submit').toLowerCase() === 'submit') {
            return false;
          }
          if (
            r.querySelector(
              'input, form, a[href], button:not([type="button" i]):not([type="reset" i])',
            )
          ) {
            return false;
          }
          const parentAncestor = getComposedParent(r);
          if (
            parentAncestor &&
            closestComposed(parentAncestor, 'a[href], button[type="submit" i], button:not([type])')
          ) {
            return false;
          }
          return true;
        },
      );
      if (ariaRadios.length === 0) continue;

      const options: SelectOption[] = ariaRadios
        .map((r) => {
          const label = normalizeWhitespace(getAttr(r, 'aria-label') || r.textContent || '');
          const value = getAttr(r, 'data-value') || label;
          return { value, label: label || value };
        })
        .filter((o) => o.label.length > 0);
      if (options.length === 0) continue;

      const checkedEl = ariaRadios.find((r) => getAttr(r, 'aria-checked') === 'true');
      const currentValue = checkedEl
        ? getAttr(checkedEl, 'data-value') ||
          normalizeWhitespace(getAttr(checkedEl, 'aria-label') || checkedEl.textContent || '')
        : '';

      const fieldId = `fld_${fields.length + 1}`;
      const labelText =
        extractLabelText(node, doc) ||
        normalizeWhitespace(getAttr(node, 'aria-label')) ||
        extractSectionHeading(node);
      const sectionHeading = extractSectionHeading(node);
      const { sectionKind, sectionIndex } = detectSectionContext(
        node,
        sectionHeading,
        sectionTracker,
      );
      const fingerprint = buildFieldSecurityFingerprint(
        { controlKind: 'radio_group', element: node, ariaRadioElements: ariaRadios },
        doc,
        frameOrigin,
      );

      handles.set(fieldId, {
        fieldId,
        controlKind: 'radio_group',
        element: node,
        ariaRadioElements: ariaRadios,
        fingerprint,
      });

      fields.push({
        fieldId,
        frameId,
        frameOrigin,
        controlKind: 'radio_group',
        tagName: tag,
        inputType: 'radio',
        nameAttr: getAttr(node, 'name') || getAttr(node, 'id'),
        idAttr: getAttr(node, 'id'),
        automationId: extractAutomationId(node),
        acceptAttr: '',
        autocompleteAttr: '',
        labelText,
        placeholder: '',
        ariaLabel: normalizeWhitespace(getAttr(node, 'aria-label')),
        surroundingText: extractSurroundingText(node),
        sectionHeading,
        sectionKind,
        sectionIndex,
        inShadowDom,
        options,
        required: getAttr(node, 'aria-required') === 'true',
        currentValue,
        formActionOrigin: fingerprint.formActionOrigin,
      });
      continue;
    }

    // Avoid duplicating wrapper <div role="combobox"> that contains a real <input role="combobox">.
    if (
      tag !== 'INPUT' &&
      tag !== 'TEXTAREA' &&
      tag !== 'SELECT' &&
      node.querySelector('input, select, textarea')
    ) {
      continue;
    }

    const isFileInput =
      node instanceof HTMLInputElement &&
      (getAttr(node, 'type') || 'text').toLowerCase() === 'file';

    if (isFileInput) {
      if (!isFileUploadAccessible(node, doc)) continue;
    } else if (!isControlVisibleAndEditable(node)) {
      continue;
    }

    // Radio groups: scope strictly by (rootNode, owningForm, radioName) so Shadow DOM
    // forms never collide or merge independent radio groups (M4).
    if (
      node instanceof HTMLInputElement &&
      (getAttr(node, 'type') || 'text').toLowerCase() === 'radio'
    ) {
      const radioName = getAttr(node, 'name');
      if (!radioName) continue;
      const nodeRoot = node.getRootNode();
      const rootId = getNodeId(rootIds, nodeRoot);
      const formId = node.form ? getNodeId(formIds, node.form) : 0;
      const groupKey = `${rootId}::${formId}::${radioName}`;
      if (seenRadioGroups.has(groupKey)) continue;
      seenRadioGroups.add(groupKey);

      const groupRadios = discoveredNodes.filter(
        (c): c is HTMLInputElement =>
          c instanceof HTMLInputElement &&
          (getAttr(c, 'type') || 'text').toLowerCase() === 'radio' &&
          getAttr(c, 'name') === radioName &&
          c.getRootNode() === nodeRoot &&
          c.form === node.form &&
          isControlVisibleAndEditable(c),
      );
      if (groupRadios.length === 0) continue;

      const options: SelectOption[] = groupRadios.map((r) => ({
        value: readElementValueSafe(r),
        label: extractLabelText(r, doc) || readElementValueSafe(r),
      }));
      const checkedRadio = groupRadios.find((r) => readInputCheckedSafe(r));
      const fieldId = `fld_${fields.length + 1}`;
      const fieldsetLegend = extractSectionHeading(node);
      const { sectionKind, sectionIndex } = detectSectionContext(
        node,
        fieldsetLegend,
        sectionTracker,
      );
      const surrounding = extractSurroundingText(node);
      const fingerprint = buildFieldSecurityFingerprint(
        { controlKind: 'radio_group', element: node, radioElements: groupRadios },
        doc,
        frameOrigin,
      );

      handles.set(fieldId, {
        fieldId,
        controlKind: 'radio_group',
        element: node,
        radioElements: groupRadios,
        fingerprint,
      });

      fields.push({
        fieldId,
        frameId,
        frameOrigin,
        controlKind: 'radio_group',
        tagName: 'INPUT',
        inputType: 'radio',
        nameAttr: radioName,
        idAttr: getAttr(node, 'id'),
        automationId: extractAutomationId(node),
        acceptAttr: '',
        autocompleteAttr: getAttr(node, 'autocomplete'),
        labelText: fieldsetLegend || normalizeWhitespace(getAttr(node, 'aria-label')) || radioName,
        placeholder: '',
        ariaLabel: normalizeWhitespace(getAttr(node, 'aria-label')),
        surroundingText: surrounding,
        sectionHeading: fieldsetLegend,
        sectionKind,
        sectionIndex,
        inShadowDom,
        options,
        required: groupRadios.some((r) => r.required || getAttr(r, 'aria-required') === 'true'),
        currentValue: checkedRadio ? readElementValueSafe(checkedRadio) : '',
        formActionOrigin: fingerprint.formActionOrigin,
      });
      continue;
    }

    let controlKind: ControlKind = 'text';
    let inputType = '';
    let options: SelectOption[] = [];
    let checked: boolean | undefined;

    if (node instanceof HTMLTextAreaElement) {
      controlKind = 'textarea';
      inputType = 'textarea';
    } else if (node instanceof HTMLSelectElement) {
      controlKind = 'select';
      inputType = 'select';
      options = Array.from(node.options)
        .filter((opt) => !opt.disabled)
        .map((opt) => ({
          value: opt.value,
          label: normalizeWhitespace(opt.textContent ?? opt.label ?? opt.value),
        }));
    } else if (node instanceof HTMLInputElement) {
      inputType = (getAttr(node, 'type') || 'text').toLowerCase();
      if (['hidden', 'submit', 'button', 'reset', 'image'].includes(inputType)) {
        continue;
      }
      if (inputType === 'file') {
        controlKind = 'file_upload';
      } else if (inputType === 'checkbox') {
        controlKind = 'checkbox';
        checked = readInputCheckedSafe(node);
      } else if (role === 'combobox' || hasListboxPopup) {
        controlKind = 'combobox';
        options = extractComboboxOptions(node, doc);
      } else {
        controlKind = 'text';
      }
    } else {
      controlKind = 'combobox';
      inputType = 'combobox';
      options = extractComboboxOptions(node, doc);
    }

    const fieldId = `fld_${fields.length + 1}`;
    const labelText = extractLabelText(node, doc);
    const ariaLabel = normalizeWhitespace(getAttr(node, 'aria-label'));
    const sectionHeading = extractSectionHeading(node);
    const { sectionKind, sectionIndex } = detectSectionContext(
      node,
      sectionHeading,
      sectionTracker,
    );
    const fingerprint = buildFieldSecurityFingerprint(
      { controlKind, element: node },
      doc,
      frameOrigin,
    );

    handles.set(fieldId, {
      fieldId,
      controlKind,
      element: node,
      fingerprint,
    });

    fields.push({
      fieldId,
      frameId,
      frameOrigin,
      controlKind,
      tagName: tag,
      inputType,
      nameAttr: getAttr(node, 'name'),
      idAttr: getAttr(node, 'id'),
      automationId: extractAutomationId(node),
      acceptAttr: node instanceof HTMLInputElement ? getAttr(node, 'accept') : '',
      autocompleteAttr: getAttr(node, 'autocomplete'),
      labelText,
      placeholder: normalizeWhitespace(getAttr(node, 'placeholder')),
      ariaLabel,
      surroundingText: extractSurroundingText(node),
      sectionHeading,
      sectionKind,
      sectionIndex,
      inShadowDom,
      options,
      required:
        ('required' in node && Boolean((node as HTMLInputElement).required)) ||
        getAttr(node, 'aria-required') === 'true',
      // Never read plaintext password or file values out of the DOM.
      currentValue:
        inputType === 'password' || inputType === 'file' ? '' : readElementValueSafe(node),
      checked,
      formActionOrigin: fingerprint.formActionOrigin,
    });
  }

  // Attach MutationObservers to BOTH doc.body AND every discovered open ShadowRoot.
  // Detects multi-step transitions (disconnected handles) AND dynamically revealed
  // conditional form fields so the Side Panel can display a calm Re-scan notice (Q5).
  const trackedElements = new Set<Element>();
  for (const h of handles.values()) {
    trackedElements.add(h.element);
    if (h.radioElements) {
      for (const r of h.radioElements) trackedElements.add(r);
    }
    if (h.ariaRadioElements) {
      for (const r of h.ariaRadioElements) trackedElements.add(r);
    }
  }

  const session: ActiveScanSession = {
    documentSessionToken,
    originPathname,
    frameId,
    frameOrigin,
    handles,
    stepTransitionDetected: false,
    changeNotified: false,
    observers: [],
  };

  if (typeof MutationObserver !== 'undefined' && handles.size > 0) {
    const checkMutations = (mutations: MutationRecord[]) => {
      let detachedCount = 0;
      for (const h of session.handles.values()) {
        if (!h.element.isConnected) detachedCount += 1;
      }
      if (detachedCount >= Math.max(1, Math.ceil(session.handles.size * 0.5))) {
        session.stepTransitionDetected = true;
        disconnectSessionObservers(session);
        if (!session.changeNotified) {
          session.changeNotified = true;
          notifyFormChanged({
            documentSessionToken: session.documentSessionToken,
            frameId: session.frameId,
            reason: 'step_changed',
          });
        }
        return;
      }

      if (session.changeNotified) return;

      // Check if a conditional/dynamic visible form control was newly added to the DOM.
      for (const m of mutations) {
        for (const added of Array.from(m.addedNodes)) {
          if (!(added instanceof HTMLElement)) continue;
          const candidates: Element[] = [];
          const tag = added.tagName.toUpperCase();
          const role = getAttr(added, 'role').toLowerCase();
          if (
            tag === 'INPUT' ||
            tag === 'TEXTAREA' ||
            tag === 'SELECT' ||
            role === 'combobox' ||
            role === 'radiogroup'
          ) {
            candidates.push(added);
          } else if (typeof added.querySelectorAll === 'function') {
            candidates.push(
              ...Array.from(
                added.querySelectorAll(
                  'input, textarea, select, [role="combobox"], [role="radiogroup"]',
                ),
              ),
            );
          }
          for (const c of candidates) {
            if (trackedElements.has(c)) continue;
            if (!(c instanceof HTMLElement)) continue;
            if (
              c instanceof HTMLInputElement &&
              ['hidden', 'submit', 'button', 'reset', 'image'].includes(
                (getAttr(c, 'type') || 'text').toLowerCase(),
              )
            ) {
              continue;
            }
            if (isControlVisibleAndEditable(c)) {
              session.changeNotified = true;
              notifyFormChanged({
                documentSessionToken: session.documentSessionToken,
                frameId: session.frameId,
                reason: 'fields_changed',
              });
              return;
            }
          }
        }
      }
    };

    const targets: Node[] = [];
    if (doc.body) targets.push(doc.body);
    for (const sr of shadowRoots) targets.push(sr);

    for (const target of targets) {
      const obs = new MutationObserver(checkMutations);
      obs.observe(target, { childList: true, subtree: true });
      session.observers.push(obs);
    }
  }

  activeSession = session;

  return {
    documentSessionToken,
    pageUrl,
    pageOrigin: frameOrigin,
    frameId,
    frameOrigin,
    scannedAt: new Date().toISOString(),
    fields,
  };
}
