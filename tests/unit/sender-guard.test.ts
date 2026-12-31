import { describe, expect, it } from 'vitest';
import { validateTrustedUiSender } from '../../src/browser/messaging/sender-guard';

const EXT_ID = 'abcdefghijklmnopabcdefghijklmnop';
const EXT_BASE = `chrome-extension://${EXT_ID}/`;

describe('validateTrustedUiSender', () => {
  it('allows popup, sidepanel, and tab-hosted options page from this extension', () => {
    expect(
      validateTrustedUiSender(
        { id: EXT_ID, origin: `chrome-extension://${EXT_ID}`, url: `${EXT_BASE}popup.html` },
        EXT_ID,
        EXT_BASE,
      ).valid,
    ).toBe(true);

    expect(
      validateTrustedUiSender(
        { id: EXT_ID, origin: `chrome-extension://${EXT_ID}`, url: `${EXT_BASE}sidepanel.html` },
        EXT_ID,
        EXT_BASE,
      ).valid,
    ).toBe(true);

    // Options page opens inside a browser tab and carries sender.tab + frameId: 0.
    expect(
      validateTrustedUiSender(
        {
          id: EXT_ID,
          origin: `chrome-extension://${EXT_ID}`,
          url: `${EXT_BASE}options.html`,
          frameId: 0,
          tab: { id: 9, url: `${EXT_BASE}options.html` },
        },
        EXT_ID,
        EXT_BASE,
      ).valid,
    ).toBe(true);
  });

  it('rejects content scripts running on web pages', () => {
    const res = validateTrustedUiSender(
      {
        id: EXT_ID,
        origin: 'https://evil.example.com',
        url: 'https://evil.example.com/jobs/1',
        frameId: 0,
        tab: { id: 5, url: 'https://evil.example.com/jobs/1' },
      },
      EXT_ID,
      EXT_BASE,
    );
    expect(res.valid).toBe(false);
  });

  it('rejects subframes, other extensions, and non-allowlisted extension paths', () => {
    expect(
      validateTrustedUiSender(
        {
          id: EXT_ID,
          origin: `chrome-extension://${EXT_ID}`,
          url: `${EXT_BASE}options.html`,
          frameId: 2,
        },
        EXT_ID,
        EXT_BASE,
      ).valid,
    ).toBe(false);

    expect(
      validateTrustedUiSender(
        { id: 'other-extension-id', url: `${EXT_BASE}popup.html` },
        EXT_ID,
        EXT_BASE,
      ).valid,
    ).toBe(false);

    expect(
      validateTrustedUiSender(
        { id: EXT_ID, url: `${EXT_BASE}unexpected.html`, frameId: 0 },
        EXT_ID,
        EXT_BASE,
      ).valid,
    ).toBe(false);
  });
});
