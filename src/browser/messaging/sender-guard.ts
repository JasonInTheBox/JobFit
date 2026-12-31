/**
 * Validates that an incoming chrome.runtime message originated from a trusted
 * JobFit extension HTML surface (popup, sidepanel, or options page).
 *
 * Security invariant: Options pages open in a browser tab and therefore carry
 * `sender.tab`, so we never rely on `!sender.tab`. Instead we require exact
 * extension ID, exact extension origin, top-level frame (`frameId === 0` or
 * undefined for non-tab extension views), and an exact HTML entrypoint path.
 */

const ALLOWED_UI_PATHS = new Set(['/popup.html', '/sidepanel.html', '/options.html']);

export interface SenderLike {
  id?: string;
  url?: string;
  origin?: string;
  frameId?: number;
  tab?: { id?: number; url?: string };
}

export interface SenderValidationResult {
  valid: boolean;
  reason?: string;
}

function getCanonicalExtensionOrigin(parsed: URL): string | null {
  // WHATWG URL.origin returns "null" for non-special schemes like chrome-extension:
  // in Node/jsdom, whereas Chrome reports sender.origin as "chrome-extension://<id>".
  if (parsed.protocol !== 'chrome-extension:' || !parsed.host) {
    return null;
  }
  return `${parsed.protocol}//${parsed.host}`;
}

export function validateTrustedUiSender(
  sender: SenderLike,
  extensionId: string,
  extensionBaseUrl: string,
): SenderValidationResult {
  if (!sender.id || sender.id !== extensionId) {
    return { valid: false, reason: 'Sender extension ID does not match this extension.' };
  }

  let expectedOrigin: string | null;
  try {
    expectedOrigin = getCanonicalExtensionOrigin(new URL(extensionBaseUrl));
  } catch {
    return { valid: false, reason: 'Invalid extension base URL.' };
  }

  if (!expectedOrigin) {
    return { valid: false, reason: 'Invalid extension base URL origin.' };
  }

  if (sender.origin && sender.origin !== expectedOrigin) {
    return { valid: false, reason: 'Sender origin does not match extension origin.' };
  }

  // Non-tab extension views (popup, sidepanel) may omit frameId; tab-hosted
  // options pages must be top-level (frameId === 0).
  if (sender.frameId !== undefined && sender.frameId !== 0) {
    return { valid: false, reason: 'Subframe senders are not allowed for trusted UI commands.' };
  }

  if (!sender.url) {
    return { valid: false, reason: 'Sender URL is missing.' };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(sender.url);
  } catch {
    return { valid: false, reason: 'Sender URL could not be parsed.' };
  }

  if (getCanonicalExtensionOrigin(parsedUrl) !== expectedOrigin) {
    return { valid: false, reason: 'Sender URL origin does not match extension origin.' };
  }

  if (!ALLOWED_UI_PATHS.has(parsedUrl.pathname)) {
    return {
      valid: false,
      reason: `Sender path "${parsedUrl.pathname}" is not an allowlisted trusted UI entrypoint.`,
    };
  }

  return { valid: true };
}
