import { describe, expect, it } from 'vitest';
import {
  ActivePageExtractResultSchema,
  createMessage,
  PROTOCOL_VERSION,
  RuntimeMessageSchema,
} from '../../src/browser/messaging/protocol';

describe('messaging protocol', () => {
  it('creates and validates a typed runtime message envelope', () => {
    const msg = createMessage('EXTRACT_ACTIVE_PAGE_TEXT', { tabId: 42 });
    expect(msg.protocolVersion).toBe(PROTOCOL_VERSION);
    expect(msg.requestId).toBeTruthy();

    const parsed = RuntimeMessageSchema.safeParse(msg);
    expect(parsed.success).toBe(true);
    if (parsed.success && parsed.data.type === 'EXTRACT_ACTIVE_PAGE_TEXT') {
      expect(parsed.data.payload.tabId).toBe(42);
    }
  });

  it('rejects unknown message types and mismatched protocol versions', () => {
    const badType = RuntimeMessageSchema.safeParse({
      protocolVersion: 1,
      requestId: 'req-1',
      timestamp: new Date().toISOString(),
      type: 'ARBITRARY_EXEC',
      payload: {},
    });
    expect(badType.success).toBe(false);

    const badVersion = RuntimeMessageSchema.safeParse({
      protocolVersion: 2,
      requestId: 'req-2',
      timestamp: new Date().toISOString(),
      type: 'GET_ACTIVE_TAB_STATUS',
      payload: {},
    });
    expect(badVersion.success).toBe(false);
  });

  it('validates extracted page payload structure', () => {
    const valid = ActivePageExtractResultSchema.safeParse({
      url: 'https://boards.greenhouse.io/acme/jobs/123',
      title: 'Senior Engineer — Acme',
      selectedText: '',
      extractedText: 'We are looking for a Senior Engineer...',
      charCount: 39,
      truncated: false,
      extractedAt: new Date().toISOString(),
    });
    expect(valid.success).toBe(true);
  });
});
