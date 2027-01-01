import { afterEach, describe, expect, it, vi } from 'vitest';
import { chromeBuiltInProvider } from '../../src/ai/providers/chrome-builtin-provider';
import { geminiDirectProvider } from '../../src/ai/providers/gemini-provider';
import { localCompanionProvider } from '../../src/ai/providers/local-companion-provider';
import { ollamaLocalProvider } from '../../src/ai/providers/ollama-provider';
import { openAICompatibleProvider } from '../../src/ai/providers/openai-compatible-provider';
import { openaiDirectProvider } from '../../src/ai/providers/openai-provider';
import {
  DEFAULT_AI_CONFIG,
  isPrivateOrInternalHost,
  type AIProviderConfig,
} from '../../src/ai/schemas';

const baseConfig: AIProviderConfig = {
  ...DEFAULT_AI_CONFIG,
  enabled: true,
  timeoutMs: 5_000,
  maxRetries: 1,
};

describe('AI provider adapters (mocked)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('ChromeBuiltInProvider reports availability states and destroys sessions in finally', async () => {
    const destroy = vi.fn();
    const prompt = vi.fn(async () =>
      JSON.stringify({
        evaluations: [
          {
            requirementId: 'r1',
            status: 'fully_supported',
            supportingEvidenceIds: ['ev1'],
            explanation: 'Supported by resume.',
          },
        ],
      }),
    );
    const availability = vi.fn(async () => 'downloadable');
    const create = vi.fn(async () => ({ prompt, destroy }));

    vi.stubGlobal('LanguageModel', { availability, create });

    const avail = await chromeBuiltInProvider.checkAvailability({
      config: { ...baseConfig, providerId: 'chrome_builtin' },
    });
    expect(avail.state).toBe('downloadable');
    expect(avail.requiresUserGesture).toBe(true);

    availability.mockResolvedValue('available');
    const res = await chromeBuiltInProvider.evaluateRequirements(
      {
        requirements: [
          {
            id: 'r1',
            category: 'required_skills',
            priority: 'required',
            description: 'SQL',
            sourceText: 'SQL',
          },
        ],
        evidence: [{ id: 'ev1', section: 'skills', excerpt: 'SQL' }],
      },
      { config: { ...baseConfig, providerId: 'chrome_builtin' } },
    );

    expect(res.evaluations).toHaveLength(1);
    expect(destroy).toHaveBeenCalledTimes(1);
    // Must not pass temperature without topK when LanguageModel.params() is unavailable
    const createOpts = (create.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(createOpts?.temperature).toBeUndefined();
    expect(createOpts?.topK).toBeUndefined();
  });

  it('GeminiDirectProvider blocks unacknowledged risk and sends API key strictly in header (never URL query)', async () => {
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        evaluations: [
                          {
                            requirementId: 'r1',
                            status: 'fully_supported',
                            supportingEvidenceIds: ['ev1'],
                            explanation: 'Matched.',
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);

    // Must fail closed if directBrowserRiskAcknowledged is false
    await expect(
      geminiDirectProvider.evaluateRequirements(
        { requirements: [], evidence: [] },
        {
          config: {
            ...baseConfig,
            providerId: 'gemini_direct',
            model: 'gemini-2.5-flash',
            directBrowserRiskAcknowledged: false,
          },
          credential: 'AIzaTestSecretKey',
        },
      ),
    ).rejects.toThrow(/acknowledgment/i);

    const res = await geminiDirectProvider.evaluateRequirements(
      {
        requirements: [
          {
            id: 'r1',
            category: 'required_skills',
            priority: 'required',
            description: 'Python',
            sourceText: 'Python',
          },
        ],
        evidence: [{ id: 'ev1', section: 'skills', excerpt: 'Python' }],
      },
      {
        config: {
          ...baseConfig,
          providerId: 'gemini_direct',
          model: 'gemini-2.5-flash',
          directBrowserRiskAcknowledged: true,
        },
        credential: 'AIzaTestSecretKey',
      },
    );

    expect(res.evaluations[0]?.requirementId).toBe('r1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toContain('https://generativelanguage.googleapis.com');
    expect(calledUrl).not.toContain('key=');
    expect(calledUrl).not.toContain('AIzaTestSecretKey');
    expect((calledInit.headers as Record<string, string>)['x-goog-api-key']).toBe(
      'AIzaTestSecretKey',
    );
    expect(calledInit.redirect).toBe('error');

    // Invalid non-HTTPS custom endpoint must be rejected (never silently routed to Google)
    await expect(
      geminiDirectProvider.evaluateRequirements(
        { requirements: [], evidence: [] },
        {
          config: {
            ...baseConfig,
            providerId: 'gemini_direct',
            model: 'gemini-2.5-flash',
            endpointUrl: 'http://127.0.0.1:43117',
            directBrowserRiskAcknowledged: true,
          },
          credential: 'AIzaTestSecretKey',
        },
      ),
    ).rejects.toThrow(/https/i);
  });

  it('OpenAIDirectProvider sends Bearer auth header and retries once on HTTP 500', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
      calls += 1;
      if (calls === 1) {
        return new Response('Server error', { status: 500 });
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  classifications: [
                    {
                      fieldId: 'f1',
                      canonicalField: 'contact.city',
                      confidence: 'high',
                      reason: 'Label says City.',
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await openaiDirectProvider.classifyFields(
      { fields: [] },
      {
        config: {
          ...baseConfig,
          providerId: 'openai_direct',
          model: 'gpt-4o-mini',
          directBrowserRiskAcknowledged: true,
          maxRetries: 1,
        },
        credential: 'sk-test-token',
      },
    );

    expect(calls).toBe(2);
    expect(res.classifications[0]?.canonicalField).toBe('contact.city');
    const [, calledInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((calledInit.headers as Record<string, string>).Authorization).toBe(
      'Bearer sk-test-token',
    );
  });

  it('LocalCompanionProvider rejects non-loopback http:// and connects with Bearer token', async () => {
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(
          JSON.stringify({ ok: true, upstreamProvider: 'gemini', model: 'gemini-2.5-flash' }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const bad = await localCompanionProvider.checkAvailability({
      config: {
        ...baseConfig,
        providerId: 'local_companion',
        endpointUrl: 'http://192.168.1.50:43117',
      },
      credential: 'local-companion-secret-token-1234',
    });
    expect(bad.state).toBe('unavailable');
    expect(bad.message).toMatch(/127\.0\.0\.1|localhost/i);

    const badHttps = await localCompanionProvider.checkAvailability({
      config: {
        ...baseConfig,
        providerId: 'local_companion',
        endpointUrl: 'https://evil.example.com',
      },
      credential: 'local-companion-secret-token-1234',
    });
    expect(badHttps.state).toBe('unavailable');

    const good = await localCompanionProvider.checkAvailability({
      config: {
        ...baseConfig,
        providerId: 'local_companion',
        endpointUrl: 'http://127.0.0.1:43117',
      },
      credential: 'local-companion-secret-token-1234',
    });
    expect(good.state).toBe('available');
    expect(good.message).toContain('gemini');
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
  });

  it('GeminiDirectProvider excludes thought parts, boosts maxOutputTokens to >= 4096 for evaluations, and reports MAX_TOKENS clearly', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: 'STOP',
              content: {
                parts: [
                  { text: 'Let me think about requirement r1 { not valid json', thought: true },
                  {
                    text: '{"evaluations":[{"requirementId":"r1","status":"fully_supported","supportingEvidenceIds":["ev1"],"explanation":"SQL evidenced.",}]}',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await geminiDirectProvider.evaluateRequirements(
      {
        requirements: [
          {
            id: 'r1',
            category: 'required_skills',
            priority: 'required',
            description: 'SQL',
            sourceText: 'SQL required',
          },
        ],
        evidence: [{ id: 'ev1', section: 'skills', excerpt: 'SQL' }],
      },
      {
        config: {
          ...baseConfig,
          providerId: 'gemini_direct',
          model: 'gemini-2.5-flash',
          maxOutputTokens: 1024, // Old saved default — must be boosted to >= 4096 for evaluations!
          directBrowserRiskAcknowledged: true,
        },
        credential: 'AIzaTestSecretKey',
      },
    );

    expect(res.evaluations[0]?.requirementId).toBe('r1');
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const sentBody = JSON.parse(String(init.body)) as {
      generationConfig: { maxOutputTokens: number };
    };
    expect(sentBody.generationConfig.maxOutputTokens).toBeGreaterThanOrEqual(4096);

    // Simulated MAX_TOKENS truncation yields a clear actionable error message
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              candidates: [
                {
                  finishReason: 'MAX_TOKENS',
                  content: { parts: [{ text: '{"evaluations":[{"requirementId":"r1"' }] },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      ),
    );

    await expect(
      geminiDirectProvider.evaluateRequirements(
        { requirements: [], evidence: [] },
        {
          config: {
            ...baseConfig,
            providerId: 'gemini_direct',
            model: 'gemini-2.5-flash',
            directBrowserRiskAcknowledged: true,
          },
          credential: 'AIzaTestSecretKey',
        },
      ),
    ).rejects.toThrow(/MAX_TOKENS/i);
  });

  it('OllamaLocalProvider checks /api/tags, rejects non-loopback hosts, and evaluates via /api/chat without API keys', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/api/tags')) {
        return new Response(JSON.stringify({ models: [{ name: 'llama3.2:latest' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          message: {
            content: JSON.stringify({
              evaluations: [
                {
                  requirementId: 'r1',
                  status: 'fully_supported',
                  supportingEvidenceIds: ['ev1'],
                  explanation: 'Verified Python evidence.',
                },
              ],
            }),
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    // Non-loopback rejected
    const badHost = await ollamaLocalProvider.checkAvailability({
      config: {
        ...baseConfig,
        providerId: 'ollama_local',
        model: 'llama3.2',
        endpointUrl: 'http://192.168.1.9:11434',
      },
      credential: null,
    });
    expect(badHost.state).toBe('unavailable');

    // Missing model gives helpful ollama pull guidance
    const missingModel = await ollamaLocalProvider.checkAvailability({
      config: { ...baseConfig, providerId: 'ollama_local', model: 'qwen2.5:14b' },
      credential: null,
    });
    expect(missingModel.state).toBe('unavailable');
    expect(missingModel.message).toMatch(/ollama pull qwen2\.5:14b/i);

    // Installed model succeeds (matches llama3.2 -> llama3.2:latest)
    const ok = await ollamaLocalProvider.checkAvailability({
      config: { ...baseConfig, providerId: 'ollama_local', model: 'llama3.2' },
      credential: null,
    });
    expect(ok.state).toBe('available');

    const evalRes = await ollamaLocalProvider.evaluateRequirements(
      {
        requirements: [
          {
            id: 'r1',
            category: 'required_skills',
            priority: 'required',
            description: 'Python',
            sourceText: 'Python required',
          },
        ],
        evidence: [{ id: 'ev1', section: 'skills', excerpt: 'Python' }],
      },
      {
        config: { ...baseConfig, providerId: 'ollama_local', model: 'llama3.2' },
        credential: null,
      },
    );
    expect(evalRes.evaluations[0]?.status).toBe('fully_supported');
  });

  it('OpenAICompatibleProvider allows keyless loopback LM Studio, enforces HTTPS + key + consent for remote gateways, and never doubles /v1', async () => {
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    draftText: 'Grounded answer.',
                    citedEvidenceIds: ['ev1'],
                    missingInformation: [],
                    isIncomplete: false,
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);

    // Loopback with /v1 suffix works without API key or cloud risk modal
    const localDraft = await openAICompatibleProvider.draftAnswer(
      {
        question: 'Why?',
        jobSummary: 'Role',
        evidence: [{ id: 'ev1', section: 's', excerpt: 'x' }],
      },
      {
        config: {
          ...baseConfig,
          providerId: 'openai_compatible',
          model: 'local-llama',
          endpointUrl: 'http://127.0.0.1:1234/v1',
          directBrowserRiskAcknowledged: false,
        },
        credential: null,
      },
    );
    expect(localDraft.draftText).toBe('Grounded answer.');
    const [calledUrl, calledInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toBe('http://127.0.0.1:1234/v1/chat/completions');
    expect((calledInit.headers as Record<string, string>).Authorization).toBeUndefined();

    // Remote HTTPS without risk acknowledgement is blocked
    const noConsent = await openAICompatibleProvider.checkAvailability({
      config: {
        ...baseConfig,
        providerId: 'openai_compatible',
        model: 'openai/gpt-4o-mini',
        endpointUrl: 'https://openrouter.ai/api/v1',
        directBrowserRiskAcknowledged: false,
      },
      credential: 'sk-or-test',
    });
    expect(noConsent.state).toBe('not_configured');

    // Non-loopback HTTP is rejected
    const badHttp = await openAICompatibleProvider.checkAvailability({
      config: {
        ...baseConfig,
        providerId: 'openai_compatible',
        model: 'm',
        endpointUrl: 'http://example.com/v1',
        directBrowserRiskAcknowledged: true,
      },
      credential: 'sk-test',
    });
    expect(badHttp.state).toBe('unavailable');

    // Non-/v1 paths (e.g. /v1beta/openai) are preserved without appending /v1
    await openAICompatibleProvider.draftAnswer(
      {
        question: 'Why?',
        jobSummary: 'Role',
        evidence: [{ id: 'ev1', section: 's', excerpt: 'x' }],
      },
      {
        config: {
          ...baseConfig,
          providerId: 'openai_compatible',
          model: 'gemini-2.5-flash',
          endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
          directBrowserRiskAcknowledged: true,
        },
        credential: 'sk-test',
      },
    );
    const [nonV1Url] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(nonV1Url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    );

    // Network failure reports unavailable (not not_configured)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    const offline = await openAICompatibleProvider.checkAvailability({
      config: {
        ...baseConfig,
        providerId: 'openai_compatible',
        model: 'local-llama',
        endpointUrl: 'http://127.0.0.1:1234/v1',
      },
      credential: null,
    });
    expect(offline.state).toBe('unavailable');
  });

  it('isPrivateOrInternalHost blocks IPv4-mapped IPv6, loopback subdomains, and intranet names while allowing public fd*/fc* domains', () => {
    expect(isPrivateOrInternalHost('[::ffff:7f00:1]')).toBe(true);
    expect(isPrivateOrInternalHost('[::ffff:a9fe:a9fe]')).toBe(true);
    expect(isPrivateOrInternalHost('[::ffff:127.0.0.1]')).toBe(true);
    expect(isPrivateOrInternalHost('[::]')).toBe(true);
    expect(isPrivateOrInternalHost('[fe9f::1]')).toBe(true);
    expect(isPrivateOrInternalHost('api.localhost')).toBe(true);
    expect(isPrivateOrInternalHost('localhost.')).toBe(true);
    expect(isPrivateOrInternalHost('metadata')).toBe(true);
    expect(isPrivateOrInternalHost('198.18.0.1')).toBe(true);

    // Public domains starting with fd/fc must NOT be falsely flagged as IPv6 ULA
    expect(isPrivateOrInternalHost('fdapi.com')).toBe(false);
    expect(isPrivateOrInternalHost('fc-gateway.example.com')).toBe(false);
    expect(isPrivateOrInternalHost('openrouter.ai')).toBe(false);
  });

  it('extractRequirements posts to /v1/extract-requirements on LocalCompanionProvider and validates schema', async () => {
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            requirements: [
              {
                category: 'required_skills',
                priority: 'required',
                description: 'Python',
                sourceQuote: 'Significant experience in Python',
              },
            ],
            unscoredContext: [
              {
                kind: 'soft_signal',
                label: 'Learning velocity',
                reason: 'Cannot be measured from a resume.',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const extracted = await localCompanionProvider.extractRequirements!(
      {
        jobTitle: 'Software Engineer',
        company: 'Vals AI',
        rawDescription: 'Significant experience in Python. Learning velocity matters.',
      },
      {
        config: {
          ...baseConfig,
          providerId: 'local_companion',
          endpointUrl: 'http://127.0.0.1:43117',
          model: 'gemini-2.5-flash',
        },
        credential: 'companion-token-1234567890abcdef',
      },
    );

    const [calledUrl, calledInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toBe('http://127.0.0.1:43117/v1/extract-requirements');
    expect(calledInit.method).toBe('POST');
    expect(extracted.requirements).toHaveLength(1);
    expect(extracted.unscoredContext).toHaveLength(1);
  });
});
