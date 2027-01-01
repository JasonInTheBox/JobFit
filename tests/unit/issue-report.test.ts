import { describe, expect, it } from 'vitest';
import {
  buildDiagnosticMarkdown,
  buildGitHubBugReportUrl,
  buildPlaintextReportForClipboard,
  sanitizeSiteHostname,
  summarizeBrowserInfo,
} from '../../src/utils/issue-report';

describe('Safe Bug Report & Non-PII Diagnostic Builder', () => {
  it('sanitizes hostnames to public domains only and strips paths, queries, and private/local IPs', () => {
    expect(
      sanitizeSiteHostname('https://boards.greenhouse.io/acme/jobs/123?gh_src=secret_token#apply'),
    ).toBe('boards.greenhouse.io');
    expect(sanitizeSiteHostname('acme.wd5.myworkdayjobs.com')).toBe('acme.wd5.myworkdayjobs.com');
    expect(sanitizeSiteHostname('http://127.0.0.1:43117/v1')).toBeUndefined();
    expect(sanitizeSiteHostname('http://localhost:3000/apply')).toBeUndefined();
    expect(sanitizeSiteHostname('https://192.168.1.50/careers')).toBeUndefined();
    expect(sanitizeSiteHostname('https://10.0.0.5/internal')).toBeUndefined();
    expect(sanitizeSiteHostname('javascript:alert(1)')).toBeUndefined();
    expect(sanitizeSiteHostname('chrome://extensions')).toBeUndefined();
  });

  it('summarizes minimal browser & OS version cleanly', () => {
    expect(
      summarizeBrowserInfo(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
      ),
    ).toBe('Chrome 134 (Windows)');
    expect(
      summarizeBrowserInfo(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/133.0.0.0 Safari/537.36 Edg/133.0.0.0',
      ),
    ).toBe('Edge 133 (macOS)');
  });

  it('builds safe pre-filled GitHub Issue URLs and respects includeDiagnostics toggle', () => {
    const diagnostics = {
      surface: 'sidepanel' as const,
      extensionVersion: '0.1.0',
      browserInfo: 'Chrome 134 (Windows)',
      aiProviderMode: 'disabled',
      platform: 'workday',
      siteHostname: 'https://acme.wd1.myworkdayjobs.com/en-US/jobs/42?token=abc',
      errorCode: 'AI_PROVIDER_ERROR',
    };

    const md = buildDiagnosticMarkdown(diagnostics);
    expect(md).toContain('0.1.0');
    expect(md).toContain('`workday`');
    expect(md).toContain('`acme.wd1.myworkdayjobs.com`');
    expect(md).not.toContain('token=abc');
    expect(md).not.toContain('/en-US/jobs/42');

    const withDiagUrl = new URL(
      buildGitHubBugReportUrl({
        category: 'autofill',
        summary: 'Date picker skipped on step 2',
        includeDiagnostics: true,
        diagnostics,
      }),
    );
    expect(withDiagUrl.origin).toBe('https://github.com');
    expect(withDiagUrl.pathname).toBe('/JasonInTheBox/JobFit/issues/new');
    expect(withDiagUrl.searchParams.get('template')).toBe('bug_report.yml');
    expect(withDiagUrl.searchParams.get('category')).toBe('Autofill');
    expect(withDiagUrl.searchParams.get('title')).toBe('[Bug]: Date picker skipped on step 2');
    expect(withDiagUrl.searchParams.get('environment')).toContain('acme.wd1.myworkdayjobs.com');

    const withoutDiagUrl = new URL(
      buildGitHubBugReportUrl({
        category: 'job_fit',
        includeDiagnostics: false,
        diagnostics,
      }),
    );
    expect(withoutDiagUrl.searchParams.get('environment')).toBeNull();

    const clip = buildPlaintextReportForClipboard({
      category: 'autofill',
      summary: 'Test issue',
      includeDiagnostics: true,
      diagnostics,
    });
    expect(clip).toContain('Safe Diagnostics (non-PII):');
    expect(clip).toContain(
      'https://github.com/JasonInTheBox/JobFit/issues/new?template=bug_report.yml',
    );
  });
});
