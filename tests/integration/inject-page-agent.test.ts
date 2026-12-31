import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ensurePageAgentInjected,
  scanFormFieldsFromTab,
} from '../../src/browser/scripting/inject-page-agent';
import { resetStorageAccessCacheForTests } from '../../src/storage/storage-access';

describe('ensurePageAgentInjected', () => {
  afterEach(() => {
    resetStorageAccessCacheForTests();
    vi.unstubAllGlobals();
  });

  it('awaits TRUSTED_CONTEXTS storage hardening BEFORE calling chrome.scripting.executeScript', async () => {
    const callOrder: string[] = [];

    vi.stubGlobal('chrome', {
      storage: {
        local: {
          setAccessLevel: vi.fn(async () => {
            callOrder.push('setAccessLevel');
          }),
        },
      },
      tabs: {
        sendMessage: vi.fn(async () => {
          throw new Error('Receiving end does not exist');
        }),
      },
      scripting: {
        executeScript: vi.fn(async () => {
          callOrder.push('executeScript');
        }),
      },
    });

    const res = await ensurePageAgentInjected({
      id: 42,
      url: 'https://boards.greenhouse.io/acme/jobs/1',
    } as chrome.tabs.Tab);

    expect(res).toEqual({ ok: true, tabId: 42 });
    expect(callOrder).toEqual(['setAccessLevel', 'executeScript']);
  });

  it('skips executeScript when PING_PAGE_AGENT confirms the agent is already loaded', async () => {
    const executeScript = vi.fn();
    vi.stubGlobal('chrome', {
      storage: { local: { setAccessLevel: vi.fn(async () => {}) } },
      tabs: {
        sendMessage: vi.fn(async () => ({ ok: true, requestId: '1', data: { ready: true } })),
      },
      scripting: { executeScript },
    });

    const res = await ensurePageAgentInjected({
      id: 9,
      url: 'https://jobs.lever.co/acme/123',
    } as chrome.tabs.Tab);

    expect(res).toEqual({ ok: true, tabId: 9 });
    expect(executeScript).not.toHaveBeenCalled();
  });

  it('returns PERMISSION_REQUIRED with originPattern and does NOT retry on permission errors', async () => {
    const executeScript = vi.fn(async () => {
      throw new Error('Cannot access contents of url "https://jobs.lever.co/acme/123".');
    });
    vi.stubGlobal('chrome', {
      storage: { local: { setAccessLevel: vi.fn(async () => {}) } },
      tabs: {
        sendMessage: vi.fn(async () => {
          throw new Error('not loaded');
        }),
      },
      scripting: { executeScript },
    });

    const res = await ensurePageAgentInjected({
      id: 9,
      url: 'https://jobs.lever.co/acme/123',
      status: 'loading',
    } as chrome.tabs.Tab);

    expect(res.ok).toBe(false);
    expect(executeScript).toHaveBeenCalledTimes(1);
    if (!res.ok) {
      expect(res.error.code).toBe('PERMISSION_REQUIRED');
      expect(res.error.originPattern).toBe('https://jobs.lever.co/*');
    }
  });

  it('retries once and succeeds on transient frame/loading scripting errors', async () => {
    let attempts = 0;
    const executeScript = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('Frame with ID 0 was removed.');
      }
      return [];
    });
    vi.stubGlobal('chrome', {
      storage: { local: { setAccessLevel: vi.fn(async () => {}) } },
      tabs: {
        sendMessage: vi.fn(async () => {
          throw new Error('Receiving end does not exist');
        }),
      },
      scripting: { executeScript },
    });

    const res = await ensurePageAgentInjected({
      id: 77,
      url: 'https://boards.greenhouse.io/acme/jobs/1',
      status: 'loading',
    } as chrome.tabs.Tab);

    expect(res).toEqual({ ok: true, tabId: 77 });
    expect(executeScript).toHaveBeenCalledTimes(2);
  });

  it('scanFormFieldsFromTab retries once on transient scripting error and never retries permission errors', async () => {
    let attempts = 0;
    const executeScript = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('No frame with id 0 in tab 88');
      }
      return [{ frameId: 0 }];
    });
    vi.stubGlobal('chrome', {
      storage: { local: { setAccessLevel: vi.fn(async () => {}) } },
      tabs: {
        sendMessage: vi.fn(async () => ({
          ok: true,
          requestId: 'req_1',
          data: {
            documentSessionToken: 'scan_1',
            tabId: 88,
            frameId: 0,
            frameOrigin: 'https://jobs.lever.co',
            pageUrl: 'https://jobs.lever.co/acme/123',
            fields: [],
            scannedAt: new Date().toISOString(),
          },
        })),
      },
      scripting: { executeScript },
    });

    const res = await scanFormFieldsFromTab({
      id: 88,
      url: 'https://jobs.lever.co/acme/123',
      status: 'loading',
    } as chrome.tabs.Tab);

    expect(res).toEqual({ ok: true, data: [] });
    expect(executeScript).toHaveBeenCalledTimes(2);
  });
});
