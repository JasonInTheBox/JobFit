/**
 * Classifies active tab URLs so JobFit distinguishes Chrome-restricted pages
 * (which can never be scripted) from normal web pages that simply need an
 * activeTab gesture or per-origin optional host permission.
 */

const RESTRICTED_PROTOCOLS = new Set([
  'chrome:',
  'chrome-extension:',
  'chrome-search:',
  'chrome-untrusted:',
  'devtools:',
  'edge:',
  'about:',
  'view-source:',
  'data:',
  'blob:',
  'javascript:',
]);

const RESTRICTED_HOSTS = new Set([
  'chrome.google.com',
  'chromewebstore.google.com',
  'microsoftedge.microsoft.com',
]);

export type UrlClassification =
  | { kind: 'scriptable'; originPattern: string; origin: string }
  | { kind: 'restricted'; reason: string }
  | { kind: 'unknown_permission_needed'; reason: string };

export function classifyTabUrl(url: string | undefined | null): UrlClassification {
  if (!url) {
    // Without the `tabs` permission, Chrome omits `tab.url` unless `activeTab`
    // or a matching optional host permission is currently granted for that tab.
    return {
      kind: 'unknown_permission_needed',
      reason:
        'JobFit does not currently have temporary access to this tab. Click the JobFit toolbar icon or grant access for this site.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { kind: 'restricted', reason: 'This page URL cannot be inspected by extensions.' };
  }

  if (RESTRICTED_PROTOCOLS.has(parsed.protocol)) {
    return {
      kind: 'restricted',
      reason: `Browser-internal pages (${parsed.protocol}) cannot be read by extensions. Paste the job description manually instead.`,
    };
  }

  if (parsed.protocol === 'file:') {
    return {
      kind: 'restricted',
      reason:
        'Local file:// pages require enabling "Allow access to file URLs" in chrome://extensions, or pasting the text manually.',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      kind: 'restricted',
      reason: `Unsupported page protocol (${parsed.protocol}).`,
    };
  }

  if (RESTRICTED_HOSTS.has(parsed.hostname.toLowerCase())) {
    return {
      kind: 'restricted',
      reason:
        'Browser extension store pages are restricted by Chrome. Paste the text manually instead.',
    };
  }

  return {
    kind: 'scriptable',
    origin: parsed.origin,
    originPattern: `${parsed.origin}/*`,
  };
}
