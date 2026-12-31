import type { ActivePageExtractResult } from '../messaging/protocol';

const MAX_EXTRACTED_CHARS = 50_000;
const IGNORED_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'SVG',
  'IFRAME',
  'NAV',
  'HEADER',
  'FOOTER',
  'ASIDE',
]);

// Strip zero-width, soft-hyphen, bidirectional override, and Unicode Tag
// characters to harden downstream text analysis against hidden prompt-injection.
const INVISIBLE_UNICODE_RE =
  /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u{E0000}-\u{E007F}]/gu;

export function normalizeWhitespace(input: string): string {
  return input
    .replace(INVISIBLE_UNICODE_RE, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function isElementHidden(el: Element): boolean {
  if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') {
    return true;
  }
  const view = el.ownerDocument?.defaultView;
  if (view && typeof view.getComputedStyle === 'function') {
    const style = view.getComputedStyle(el);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.opacity === '0' ||
      style.fontSize === '0px' ||
      style.clipPath === 'inset(100%)'
    ) {
      return true;
    }
  }
  return false;
}

export function collectVisibleText(root: Element): string {
  const chunks: string[] = [];

  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.textContent?.trim();
      if (value) {
        chunks.push(value);
      }
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) {
      return;
    }

    const el = node as Element;
    if (IGNORED_TAGS.has(el.tagName) || isElementHidden(el)) {
      return;
    }

    const isBlock = /^(P|DIV|SECTION|ARTICLE|MAIN|LI|H[1-6]|TR|BR|DT|DD)$/.test(el.tagName);
    if (isBlock && chunks.length > 0 && chunks[chunks.length - 1] !== '\n') {
      chunks.push('\n');
    }

    for (const child of Array.from(el.childNodes)) {
      walk(child);
    }

    if (isBlock && chunks.length > 0 && chunks[chunks.length - 1] !== '\n') {
      chunks.push('\n');
    }
  };

  walk(root);
  return normalizeWhitespace(chunks.join(' '));
}

export function extractVisiblePageSnapshot(doc: Document = document): ActivePageExtractResult {
  const rawSelection = normalizeWhitespace(doc.getSelection?.()?.toString() ?? '');
  const selectedText =
    rawSelection.length > MAX_EXTRACTED_CHARS
      ? rawSelection.slice(0, MAX_EXTRACTED_CHARS)
      : rawSelection;

  // Prefer <main> or [role="main"] over <article> so sidebar job cards don't shadow main content.
  const primaryContainer =
    doc.querySelector('main, [role="main"]') ??
    doc.querySelector('article') ??
    doc.body ??
    doc.documentElement;

  let extractedText = primaryContainer ? collectVisibleText(primaryContainer) : '';

  // Fall back to full body if semantic main container was unexpectedly sparse.
  if (extractedText.length < 120 && doc.body && primaryContainer !== doc.body) {
    extractedText = collectVisibleText(doc.body);
  }

  const truncated = extractedText.length > MAX_EXTRACTED_CHARS;
  const finalText = truncated ? extractedText.slice(0, MAX_EXTRACTED_CHARS) : extractedText;

  return {
    url: doc.location?.href ?? '',
    title: normalizeWhitespace(doc.title ?? ''),
    selectedText,
    extractedText: finalText,
    charCount: finalText.length,
    truncated,
    extractedAt: new Date().toISOString(),
  };
}
