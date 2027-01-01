export const GITHUB_NEW_ISSUE_URL = 'https://github.com/JasonInTheBox/JobFit/issues/new';

export type IssueReportCategory =
  'job_fit' | 'autofill' | 'resume_import' | 'ai_providers' | 'tracker' | 'ui_vault' | 'other';

export const ISSUE_CATEGORY_LABELS: Record<IssueReportCategory, string> = {
  job_fit: 'Job Fit Analysis',
  autofill: 'Autofill',
  resume_import: 'Resume Import (PDF / DOCX / Text)',
  ai_providers: 'AI Providers',
  tracker: 'Application Tracker',
  ui_vault: 'Vault / Privacy / UI',
  other: 'Other',
};

export interface SafeDiagnosticContext {
  surface: 'dashboard' | 'sidepanel' | 'popup';
  extensionVersion: string;
  browserInfo: string;
  aiProviderMode?: string;
  platform?: string;
  siteHostname?: string;
  errorCode?: string;
}

const SURFACE_LABELS: Record<SafeDiagnosticContext['surface'], string> = {
  dashboard: 'Dashboard / Options',
  sidepanel: 'Side Panel',
  popup: 'Popup',
};

const PRIVATE_OR_LOCAL_HOST_RE =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|.*\.(local|internal|localhost))$/i;

/**
 * Extracts only a public hostname (never paths, query strings, tokens, or
 * internal/private IP addresses) so bug reports never leak URLs or intranet hosts.
 */
export function sanitizeSiteHostname(rawUrlOrHost?: string | null): string | undefined {
  const trimmed = rawUrlOrHost?.trim();
  if (!trimmed) return undefined;

  let host: string;
  try {
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  } catch {
    return undefined;
  }

  if (!host || !host.includes('.') || PRIVATE_OR_LOCAL_HOST_RE.test(host)) {
    return undefined;
  }
  return host.slice(0, 120);
}

/**
 * Extracts a minimal, non-fingerprinting browser + OS summary (e.g. `Chrome 134 (Windows)`).
 */
export function summarizeBrowserInfo(userAgent: string): string {
  const chromeMatch = /Chrome\/(\d+)/i.exec(userAgent);
  const edgeMatch = /Edg\/(\d+)/i.exec(userAgent);
  const browser = edgeMatch
    ? `Edge ${edgeMatch[1]}`
    : chromeMatch
      ? `Chrome ${chromeMatch[1]}`
      : 'Chromium';

  let os = 'Unknown OS';
  if (/Windows/i.test(userAgent)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(userAgent)) os = 'macOS';
  else if (/CrOS/i.test(userAgent)) os = 'ChromeOS';
  else if (/Linux/i.test(userAgent)) os = 'Linux';

  return `${browser} (${os})`;
}

function cleanSingleLine(raw: string | undefined, maxLen: number): string {
  if (!raw) return '';
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Formats an inspectable, strictly non-PII diagnostic summary.
 * Security invariant: Never accepts or includes profile fields, resume text,
 * job descriptions, custom answers, full URLs, or AI credentials/endpoints.
 */
export function buildDiagnosticMarkdown(ctx: SafeDiagnosticContext): string {
  const lines: string[] = [
    `- **JobFit Version:** ${cleanSingleLine(ctx.extensionVersion, 32) || 'unknown'}`,
    `- **Browser / OS:** ${cleanSingleLine(ctx.browserInfo, 64) || 'unknown'}`,
    `- **Surface:** ${SURFACE_LABELS[ctx.surface]}`,
  ];

  const aiMode = cleanSingleLine(ctx.aiProviderMode, 40);
  if (aiMode) {
    lines.push(`- **AI Mode:** \`${aiMode}\``);
  }

  const platform = cleanSingleLine(ctx.platform, 40);
  if (platform) {
    lines.push(`- **Detected Platform:** \`${platform}\``);
  }

  const safeHost = sanitizeSiteHostname(ctx.siteHostname);
  if (safeHost) {
    lines.push(`- **Site Hostname:** \`${safeHost}\``);
  }

  const safeErrorCode = cleanSingleLine(ctx.errorCode, 48).replace(/[^A-Za-z0-9_-]/g, '');
  if (safeErrorCode) {
    lines.push(`- **Error Code:** \`${safeErrorCode}\``);
  }

  return lines.join('\n');
}

export interface BuildBugReportParams {
  category: IssueReportCategory;
  summary?: string;
  includeDiagnostics: boolean;
  diagnostics: SafeDiagnosticContext;
}

/**
 * Builds a pre-filled GitHub Issue Form URL capped safely under 1,800 characters
 * so GitHub always loads the template cleanly.
 */
export function buildGitHubBugReportUrl(params: BuildBugReportParams): string {
  const url = new URL(GITHUB_NEW_ISSUE_URL);
  url.searchParams.set('template', 'bug_report.yml');
  url.searchParams.set('category', ISSUE_CATEGORY_LABELS[params.category]);

  const cleanSummary = cleanSingleLine(params.summary, 120);
  if (cleanSummary) {
    url.searchParams.set('title', `[Bug]: ${cleanSummary}`);
  }

  if (params.includeDiagnostics) {
    url.searchParams.set('environment', buildDiagnosticMarkdown(params.diagnostics));
  }

  const finalUrl = url.toString();
  return finalUrl.length <= 1800 ? finalUrl : finalUrl.slice(0, 1800);
}

/**
 * Builds a plain-text report for the "Copy Diagnostics" fallback button.
 */
export function buildPlaintextReportForClipboard(params: BuildBugReportParams): string {
  const parts: string[] = [`JobFit Bug Report (${ISSUE_CATEGORY_LABELS[params.category]})`];
  const cleanSummary = cleanSingleLine(params.summary, 200);
  if (cleanSummary) {
    parts.push(`Summary: ${cleanSummary}`);
  }
  if (params.includeDiagnostics) {
    parts.push('', 'Safe Diagnostics (non-PII):', buildDiagnosticMarkdown(params.diagnostics));
  }
  parts.push('', `Report URL: ${GITHUB_NEW_ISSUE_URL}?template=bug_report.yml`);
  return parts.join('\n');
}
