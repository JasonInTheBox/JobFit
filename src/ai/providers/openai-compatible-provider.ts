import { z } from 'zod';
import {
  buildAnswerDraftPrompt,
  buildFieldClassificationPrompt,
  buildRequirementEvaluationPrompt,
  buildRequirementExtractionPrompt,
} from '../prompts/builders';
import type {
  AIClassifyFieldsInput,
  AIDraftAnswerInput,
  AIEvaluateRequirementsInput,
  AIExtractRequirementsInput,
  AIProvider,
  AIProviderRuntimeContext,
} from '../provider-interface';
import { extractJsonObjectFromText } from '../sanitizer';
import {
  AIAnswerDraftResponseSchema,
  AIFieldClassificationResponseSchema,
  AIRequirementEvaluationResponseSchema,
  AIRequirementExtractionResponseSchema,
  isLoopbackHostname,
  isPrivateOrInternalHost,
  type AIAnswerDraftResponse,
  type AIAvailabilityResult,
  type AIFieldClassificationResponse,
  type AIRequirementEvaluationResponse,
  type AIRequirementExtractionResponse,
} from '../schemas';
import { AIProviderError, assertSafeModelId, fetchJsonWithTimeoutAndRetry } from './http-utils';

export const DEFAULT_OPENAI_COMPATIBLE_BASE_URL = 'http://127.0.0.1:1234/v1';

const CompatibleChatResponseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z
          .object({
            content: z.string().nullable().optional(),
          })
          .optional(),
      }),
    )
    .default([]),
});

export function assertSafeOpenAICompatibleBaseUrl(rawUrl: string | undefined): {
  baseUrl: string;
  isLoopback: boolean;
} {
  const candidate = rawUrl?.trim() ? rawUrl.trim() : DEFAULT_OPENAI_COMPATIBLE_BASE_URL;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new AIProviderError('Invalid OpenAI-compatible endpoint URL.');
  }
  if (parsed.username || parsed.password) {
    throw new AIProviderError('Endpoint URL must not include embedded credentials.');
  }
  if (parsed.search || parsed.hash) {
    throw new AIProviderError('Endpoint URL must not include query strings or fragments.');
  }

  const loopback = isLoopbackHostname(parsed.hostname);
  if (parsed.protocol === 'http:') {
    if (!loopback) {
      throw new AIProviderError(
        'Non-local OpenAI-compatible endpoints must use https:// (http:// is allowed only for 127.0.0.1 or localhost).',
      );
    }
  } else if (parsed.protocol === 'https:') {
    if (isPrivateOrInternalHost(parsed.hostname)) {
      throw new AIProviderError(
        'Remote HTTPS endpoints cannot target loopback or private network addresses.',
      );
    }
  } else {
    throw new AIProviderError('Endpoint URL must use https:// or loopback http://.');
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const baseUrl = `${parsed.protocol}//${parsed.host}${cleanPath}`;
  return { baseUrl, isLoopback: loopback };
}

function buildV1Url(baseUrl: string, suffix: string): string {
  // Append `/v1` only when the user entered a bare origin (empty/root path).
  // Preserves explicit paths like `/v1`, `/v1beta/openai`, or `/api/v2` without mangling them.
  try {
    const parsed = new URL(baseUrl);
    if (!parsed.pathname || parsed.pathname === '/') {
      return `${baseUrl}/v1${suffix}`;
    }
  } catch {
    // Fallback below
  }
  return `${baseUrl}${suffix}`;
}

function requireCompatibleConfig(ctx: AIProviderRuntimeContext): {
  baseUrl: string;
  isLoopback: boolean;
  apiKey: string | null;
  model: string;
} {
  const { baseUrl, isLoopback } = assertSafeOpenAICompatibleBaseUrl(ctx.config.endpointUrl);
  const apiKey = ctx.credential?.trim() || null;

  if (!isLoopback) {
    if (!ctx.config.directBrowserRiskAcknowledged) {
      throw new AIProviderError(
        'Remote OpenAI-compatible HTTPS endpoints require acknowledging browser API key risks in Settings → AI Providers.',
        { code: 'AI_UNAVAILABLE' },
      );
    }
    if (!apiKey) {
      throw new AIProviderError(
        'Save an API key in your encrypted vault for remote OpenAI-compatible endpoints.',
        { code: 'AI_UNAVAILABLE' },
      );
    }
  }

  const model = assertSafeModelId(ctx.config.model);
  return { baseUrl, isLoopback, apiKey, model };
}

async function callCompatibleJson(
  systemInstruction: string,
  userPrompt: string,
  ctx: AIProviderRuntimeContext,
  minOutputTokens = 0,
): Promise<unknown> {
  const { baseUrl, apiKey, model } = requireCompatibleConfig(ctx);
  const url = buildV1Url(baseUrl, '/chat/completions');
  const effectiveMaxTokens = Math.min(8192, Math.max(ctx.config.maxOutputTokens, minOutputTokens));

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const raw = await fetchJsonWithTimeoutAndRetry(
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        temperature: ctx.config.temperature,
        max_tokens: effectiveMaxTokens,
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: userPrompt },
        ],
      }),
    },
    { timeoutMs: ctx.config.timeoutMs, maxRetries: ctx.config.maxRetries },
  );

  const parsed = CompatibleChatResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AIProviderError('OpenAI-compatible endpoint returned an unexpected response.');
  }

  const content = parsed.data.choices[0]?.message?.content?.trim();
  if (!content) {
    throw new AIProviderError('OpenAI-compatible endpoint returned an empty completion.');
  }
  return extractJsonObjectFromText(content);
}

/**
 * Provider for OpenAI-compatible servers — both local loopback engines
 * (LM Studio, vLLM, llama.cpp on http://127.0.0.1) and remote HTTPS gateways
 * (OpenRouter, Groq, Together, self-hosted HTTPS proxies).
 */
export const openAICompatibleProvider: AIProvider = {
  id: 'openai_compatible',
  displayName: 'OpenAI-Compatible Endpoint',
  capabilities: {
    runsLocallyOnDevice: false,
    requiresCredential: true,
    supportsRequirementExtraction: true,
    supportsRequirementEvaluation: true,
    supportsFieldClassification: true,
    supportsAnswerDrafting: true,
  },

  async checkAvailability(ctx: AIProviderRuntimeContext): Promise<AIAvailabilityResult> {
    let configResolved: ReturnType<typeof requireCompatibleConfig>;
    try {
      configResolved = requireCompatibleConfig(ctx);
    } catch (err) {
      return {
        providerId: 'openai_compatible',
        state:
          err instanceof AIProviderError && err.code === 'AI_UNAVAILABLE'
            ? 'not_configured'
            : 'unavailable',
        model: ctx.config.model,
        message: err instanceof Error ? err.message : 'Invalid OpenAI-compatible configuration.',
      };
    }

    try {
      const { baseUrl, isLoopback, apiKey, model } = configResolved;
      const headers: Record<string, string> = {};
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }
      await fetchJsonWithTimeoutAndRetry(
        buildV1Url(baseUrl, '/models'),
        { method: 'GET', headers },
        { timeoutMs: Math.min(ctx.config.timeoutMs, 10_000), maxRetries: 0 },
      );
      return {
        providerId: 'openai_compatible',
        state: 'available',
        model,
        message: isLoopback
          ? `Connected to local OpenAI-compatible server (${model}).`
          : `Connected to custom OpenAI-compatible endpoint (${model}).`,
      };
    } catch (err) {
      return {
        providerId: 'openai_compatible',
        state: 'unavailable',
        model: configResolved.model,
        message:
          err instanceof Error ? err.message : 'Failed to connect to OpenAI-compatible endpoint.',
      };
    }
  },

  async extractRequirements(
    input: AIExtractRequirementsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIRequirementExtractionResponse> {
    const prompt = buildRequirementExtractionPrompt(input);
    const json = await callCompatibleJson(prompt.systemInstruction, prompt.userPrompt, ctx, 4096);
    const parsed = AIRequirementExtractionResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AIProviderError(
        'OpenAI-compatible endpoint returned an invalid requirement extraction schema.',
      );
    }
    return parsed.data;
  },

  async evaluateRequirements(
    input: AIEvaluateRequirementsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIRequirementEvaluationResponse> {
    const prompt = buildRequirementEvaluationPrompt(input);
    const json = await callCompatibleJson(prompt.systemInstruction, prompt.userPrompt, ctx, 4096);
    const parsed = AIRequirementEvaluationResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AIProviderError(
        'OpenAI-compatible endpoint returned an invalid requirement evaluation schema.',
      );
    }
    return parsed.data;
  },

  async classifyFields(
    input: AIClassifyFieldsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIFieldClassificationResponse> {
    const prompt = buildFieldClassificationPrompt(input);
    const json = await callCompatibleJson(prompt.systemInstruction, prompt.userPrompt, ctx);
    const parsed = AIFieldClassificationResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AIProviderError(
        'OpenAI-compatible endpoint returned an invalid field classification schema.',
      );
    }
    return parsed.data;
  },

  async draftAnswer(
    input: AIDraftAnswerInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIAnswerDraftResponse> {
    const prompt = buildAnswerDraftPrompt(input);
    const json = await callCompatibleJson(prompt.systemInstruction, prompt.userPrompt, ctx);
    const parsed = AIAnswerDraftResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AIProviderError(
        'OpenAI-compatible endpoint returned an invalid answer draft schema.',
      );
    }
    return parsed.data;
  },
};
