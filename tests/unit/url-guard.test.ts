import { describe, expect, it } from 'vitest';
import {
  resolveRememberOriginPattern,
  SUPPORTED_JOB_BOARD_ORIGINS,
} from '../../src/browser/permissions/site-permissions';
import { classifyTabUrl } from '../../src/browser/permissions/url-guard';

describe('classifyTabUrl', () => {
  it('classifies normal https and http pages as scriptable with exact origin pattern', () => {
    const res = classifyTabUrl('https://boards.greenhouse.io/acme/jobs/123?gh_src=abc');
    expect(res).toEqual({
      kind: 'scriptable',
      origin: 'https://boards.greenhouse.io',
      originPattern: 'https://boards.greenhouse.io/*',
    });
  });

  it('classifies browser-internal and Chrome Web Store URLs as restricted', () => {
    expect(classifyTabUrl('chrome://extensions').kind).toBe('restricted');
    expect(classifyTabUrl('chrome-extension://abc/options.html').kind).toBe('restricted');
    expect(classifyTabUrl('edge://settings').kind).toBe('restricted');
    expect(classifyTabUrl('about:blank').kind).toBe('restricted');
    expect(classifyTabUrl('https://chromewebstore.google.com/detail/xyz').kind).toBe('restricted');
    expect(classifyTabUrl('https://chrome.google.com/webstore/detail/xyz').kind).toBe('restricted');
    expect(classifyTabUrl('file:///C:/Users/test/resume.html').kind).toBe('restricted');
  });

  it('classifies missing tab.url as unknown_permission_needed', () => {
    const res = classifyTabUrl(undefined);
    expect(res.kind).toBe('unknown_permission_needed');
  });
});

describe('site-permissions helpers', () => {
  it('normalizes multi-subdomain ATS hosts to wildcard patterns and keeps custom company domains exact', () => {
    expect(
      resolveRememberOriginPattern(
        'https://accenture.wd103.myworkdayjobs.com/en-US/AccentureCareers/job/123',
      ),
    ).toBe('https://*.myworkdayjobs.com/*');
    expect(resolveRememberOriginPattern('https://careers.customstartup.com/roles/42')).toBe(
      'https://careers.customstartup.com/*',
    );
    expect(SUPPORTED_JOB_BOARD_ORIGINS).toContain('https://*.myworkdayjobs.com/*');
    expect(SUPPORTED_JOB_BOARD_ORIGINS).not.toContain('https://*/*');
  });
});
