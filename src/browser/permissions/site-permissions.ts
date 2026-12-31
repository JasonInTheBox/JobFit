/**
 * Optional site access helpers for 1-click Job Fit & Autofill without
 * requesting permanent `<all_urls>` host permissions by default (AGENTS.md §1).
 *
 * Security invariants:
 * - Zero permanent host_permissions in manifest.json.
 * - Every `chrome.permissions.request()` call MUST occur synchronously from a
 *   direct user click gesture (before any `await`).
 * - Even when site permissions are granted, JobFit NEVER reads pages in the
 *   background — injection occurs strictly on explicit Analyze / Scan clicks.
 */

export const SUPPORTED_JOB_BOARD_ORIGINS: readonly string[] = [
  'https://*.greenhouse.io/*',
  'https://*.lever.co/*',
  'https://*.ashbyhq.com/*',
  'https://*.myworkdayjobs.com/*',
  'https://*.myworkdaysite.com/*',
  'https://*.linkedin.com/*',
  'https://*.indeed.com/*',
  'https://*.smartrecruiters.com/*',
  'https://*.workable.com/*',
  'https://*.rippling.com/*',
  'https://*.bamboohr.com/*',
  'https://*.icims.com/*',
  'https://*.taleo.net/*',
  'https://*.oraclecloud.com/*',
  'https://*.jobvite.com/*',
  'https://*.wellfound.com/*',
  'https://*.joinhandshake.com/*',
  'https://*.glassdoor.com/*',
  'https://*.builtin.com/*',
];

export const ALL_HTTPS_ORIGIN = 'https://*/*';

const MULTI_SUBDOMAIN_ATS_SUFFIXES = [
  'myworkdayjobs.com',
  'myworkdaysite.com',
  'greenhouse.io',
  'lever.co',
  'ashbyhq.com',
  'smartrecruiters.com',
  'workable.com',
  'rippling.com',
  'bamboohr.com',
  'icims.com',
  'taleo.net',
  'oraclecloud.com',
  'jobvite.com',
];

/**
 * Returns the cleanest origin pattern to remember for a given URL.
 * Multi-subdomain ATS hosts (e.g., `accenture.wd103.myworkdayjobs.com`) map to
 * their wildcard ATS domain (`https://*.myworkdayjobs.com/*`) so granting once
 * covers every employer hosted on that ATS without repeated prompts.
 */
export function resolveRememberOriginPattern(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.protocol === 'https:') {
      const host = parsed.hostname.toLowerCase();
      for (const suffix of MULTI_SUBDOMAIN_ATS_SUFFIXES) {
        if (host === suffix || host.endsWith(`.${suffix}`)) {
          return `https://*.${suffix}/*`;
        }
      }
    }
    return `${parsed.origin}/*`;
  } catch {
    return null;
  }
}

export async function hasSupportedJobBoardsPermission(): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.contains) return false;
  try {
    return await chrome.permissions.contains({ origins: [...SUPPORTED_JOB_BOARD_ORIGINS] });
  } catch {
    return false;
  }
}

export async function hasAllHttpsPermission(): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.contains) return false;
  try {
    return await chrome.permissions.contains({ origins: [ALL_HTTPS_ORIGIN] });
  } catch {
    return false;
  }
}

/**
 * MUST be invoked synchronously inside a click handler before any `await`.
 */
export function requestSupportedJobBoardsPermission(): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.request) {
    return Promise.resolve(false);
  }
  return chrome.permissions
    .request({ origins: [...SUPPORTED_JOB_BOARD_ORIGINS] })
    .catch(() => false);
}

/**
 * Explicit opt-in for 1-click access on custom company career websites.
 * MUST be invoked synchronously inside a click handler before any `await`.
 */
export function requestAllHttpsPermission(): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.request) {
    return Promise.resolve(false);
  }
  return chrome.permissions.request({ origins: [ALL_HTTPS_ORIGIN] }).catch(() => false);
}

export async function revokeOptionalOrigins(origins: readonly string[]): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.remove) return false;
  try {
    return await chrome.permissions.remove({ origins: [...origins] });
  } catch {
    return false;
  }
}
