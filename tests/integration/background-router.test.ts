import { describe, expect, it, vi } from 'vitest';
import {
  handleTrustedRuntimeMessage,
  type BackgroundRouterDeps,
} from '../../src/browser/messaging/background-router';
import { createMessage } from '../../src/browser/messaging/protocol';

const EXT_ID = 'test-extension-id';
const EXT_BASE = `chrome-extension://${EXT_ID}/`;
const TRUSTED_SENDER = {
  id: EXT_ID,
  origin: `chrome-extension://${EXT_ID}`,
  url: `${EXT_BASE}sidepanel.html`,
};

function makeDeps(overrides: Partial<BackgroundRouterDeps> = {}): BackgroundRouterDeps {
  return {
    extensionId: EXT_ID,
    extensionBaseUrl: EXT_BASE,
    queryActiveTab: vi.fn(
      async () =>
        ({
          id: 10,
          title: 'Staff Nurse — General Hospital',
          url: 'https://careers.hospital.org/jobs/55',
        }) as chrome.tabs.Tab,
    ),
    getTabById: vi.fn(async () => undefined),
    extractFromTab: vi.fn(async () => ({
      ok: true as const,
      data: {
        url: 'https://careers.hospital.org/jobs/55',
        title: 'Staff Nurse — General Hospital',
        selectedText: '',
        extractedText: 'Active RN license required.',
        charCount: 26,
        truncated: false,
        extractedAt: new Date().toISOString(),
      },
    })),
    ...overrides,
  };
}

describe('handleTrustedRuntimeMessage', () => {
  it('rejects messages from untrusted content script senders', async () => {
    const res = await handleTrustedRuntimeMessage(
      createMessage('GET_ACTIVE_TAB_STATUS', {}),
      {
        id: EXT_ID,
        origin: 'https://evil.example.com',
        url: 'https://evil.example.com/page',
        frameId: 0,
      },
      makeDeps(),
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('UNAUTHORIZED_SENDER');
    }
  });

  it('reports restricted status for chrome:// pages', async () => {
    const res = await handleTrustedRuntimeMessage(
      createMessage('GET_ACTIVE_TAB_STATUS', {}),
      TRUSTED_SENDER,
      makeDeps({
        queryActiveTab: vi.fn(
          async () =>
            ({
              id: 1,
              title: 'Extensions',
              url: 'chrome://extensions/',
            }) as chrome.tabs.Tab,
        ),
      }),
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect((res.data as { accessState: string }).accessState).toBe('restricted');
    }
  });

  it('reports permission_required when active tab url is unavailable', async () => {
    const res = await handleTrustedRuntimeMessage(
      createMessage('GET_ACTIVE_TAB_STATUS', {}),
      TRUSTED_SENDER,
      makeDeps({
        queryActiveTab: vi.fn(
          async () =>
            ({
              id: 7,
            }) as chrome.tabs.Tab,
        ),
      }),
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect((res.data as { accessState: string }).accessState).toBe('permission_required');
    }
  });

  it('dispatches active page extraction for trusted UI senders', async () => {
    const deps = makeDeps();
    const res = await handleTrustedRuntimeMessage(
      createMessage('EXTRACT_ACTIVE_PAGE_TEXT', {}),
      TRUSTED_SENDER,
      deps,
    );

    expect(res.ok).toBe(true);
    expect(deps.extractFromTab).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed messages and PING_PAGE_AGENT from UI senders', async () => {
    const badRes = await handleTrustedRuntimeMessage({ bogus: true }, TRUSTED_SENDER, makeDeps());
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) {
      expect(badRes.error.code).toBe('INVALID_MESSAGE');
    }

    const pingRes = await handleTrustedRuntimeMessage(
      createMessage('PING_PAGE_AGENT', {}),
      TRUSTED_SENDER,
      makeDeps(),
    );
    expect(pingRes.ok).toBe(false);
    if (!pingRes.ok) {
      expect(pingRes.error.code).toBe('INVALID_MESSAGE');
    }
  });
});
