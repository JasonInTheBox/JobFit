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
  type AIAnswerDraftResponse,
  type AIAvailabilityResult,
  type AIFieldClassificationResponse,
  type AIRequirementEvaluationResponse,
  type AIRequirementExtractionResponse,
} from '../schemas';
import {
  AIProviderError,
  assertSafeHttpsBaseUrl,
  assertSafeModelId,
  fetchJsonWithTimeoutAndRetry,
} from './http-utils';

export const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com';

const OpenAIChatResponseSchema = z.object({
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

function requireOpenAIConfig(ctx: AIProviderRuntimeContext): {
  apiKey: string;
  baseUrl: string;
  model: string;
} {
  if (!ctx.config.directBrowserRiskAcknowledged) {
    throw new AIProviderError(
      'Direct browser OpenAI API usage requires explicit acknowledgment of browser API key risks in Settings → AI Providers.',
      { code: 'AI_UNAVAILABLE' },
    );
  }
  const apiKey = ctx.credential?.trim();
  if (!apiKey) {
    throw new AIProviderError('OpenAI API key is not configured.', { code: 'AI_UNAVAILABLE' });
  }
  // Never silently substitute the default OpenAI endpoint if the user entered an invalid custom URL.
  const baseUrl = assertSafeHttpsBaseUrl(ctx.config.endpointUrl, DEFAULT_OPENAI_BASE_URL);
  const model = assertSafeModelId(ctx.config.model);
  return { apiKey, baseUrl, model };
}

async function callOpenAIJson(
  systemInstruction: string,
  userPrompt: string,
  ctx: AIProviderRuntimeContext,
  minOutputTokens = 0,
): Promise<unknown> {
  const { apiKey, baseUrl, model } = requireOpenAIConfig(ctx);
  const url = `${baseUrl}/v1/chat/completions`;
  const effectiveMaxTokens = Math.min(8192, Math.max(ctx.config.maxOutputTokens, minOutputTokens));

  const raw = await fetchJsonWithTimeoutAndRetry(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: ctx.config.temperature,
        max_tokens: effectiveMaxTokens,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: userPrompt },
        ],
      }),
    },
    { timeoutMs: ctx.config.timeoutMs, maxRetries: ctx.config.maxRetries },
  );

  const parsed = OpenAIChatResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AIProviderError('OpenAI API returned an unexpected response envelope.');
  }

  const content = parsed.data.choices[0]?.message?.content?.trim();
  if (!content) {
    throw new AIProviderError('OpenAI API returned an empty completion.');
  }
  return extractJsonObjectFromText(content);
}

export const openaiDirectProvider: AIProvider = {
  id: 'openai_direct',
  displayName: 'OpenAI (Direct BYOK)',
  capabilities: {
    runsLocallyOnDevice: false,
    requiresCredential: true,
    supportsRequirementExtraction: true,
    supportsRequirementEvaluation: true,
    supportsFieldClassification: true,
    supportsAnswerDrafting: true,
  },

  async checkAvailability(ctx: AIProviderRuntimeContext): Promise<AIAvailabilityResult> {
    if (!ctx.credential?.trim() || !ctx.config.directBrowserRiskAcknowledged) {
      return {
        providerId: 'openai_direct',
        state: 'not_configured',
        model: ctx.config.model,
        message: !ctx.config.directBrowserRiskAcknowledged
          ? 'Acknowledge direct browser API key risk in Settings to use OpenAI Direct.'
          : 'Save your OpenAI API key in the encrypted vault to connect.',
      };
    }

    try {
      const { apiKey, baseUrl, model } = requireOpenAIConfig(ctx);
      await fetchJsonWithTimeoutAndRetry(
        `${baseUrl}/v1/models/${encodeURIComponent(model)}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${apiKey}`,
          },
        },
        { timeoutMs: Math.min(ctx.config.timeoutMs, 10_000), maxRetries: 0 },
      );
      return {
        providerId: 'openai_direct',
        state: 'available',
        model,
        message: `Connected to OpenAI (${model}).`,
      };
    } catch (err) {
      return {
        providerId: 'openai_direct',
        state: 'unavailable',
        model: ctx.config.model,
        message: err instanceof Error ? err.message : 'Failed to connect to OpenAI API.',
      };
    }
  },

  async extractRequirements(
    input: AIExtractRequirementsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIRequirementExtractionResponse> {
    const prompt = buildRequirementExtractionPrompt(input);
    const json = await callOpenAIJson(prompt.systemInstruction, prompt.userPrompt, ctx, 4096);
    const parsed = AIRequirementExtractionResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AIProviderError('OpenAI returned an invalid requirement extraction schema.');
    }
    return parsed.data;
  },

  async evaluateRequirements(
    input: AIEvaluateRequirementsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIRequirementEvaluationResponse> {
    const prompt = buildRequirementEvaluationPrompt(input);
    const json = await callOpenAIJson(prompt.systemInstruction, prompt.userPrompt, ctx, 4096);
    const parsed = AIRequirementEvaluationResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AIProviderError('OpenAI returned an invalid requirement evaluation schema.');
    }
    return parsed.data;
  },

  async classifyFields(
    input: AIClassifyFieldsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIFieldClassificationResponse> {
    const prompt = buildFieldClassificationPrompt(input);
    const json = await callOpenAIJson(prompt.systemInstruction, prompt.userPrompt, ctx);
    const parsed = AIFieldClassificationResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AIProviderError('OpenAI returned an invalid field classification schema.');
    }
    return parsed.data;
  },

  async draftAnswer(
    input: AIDraftAnswerInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIAnswerDraftResponse> {
    const prompt = buildAnswerDraftPrompt(input);
    const json = await callOpenAIJson(prompt.systemInstruction, prompt.userPrompt, ctx);
    const parsed = AIAnswerDraftResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AIProviderError('OpenAI returned an invalid answer draft schema.');
    }
    return parsed.data;
  },
};
