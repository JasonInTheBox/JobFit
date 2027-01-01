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

export const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com';

const GeminiGenerateResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        finishReason: z.string().optional(),
        content: z
          .object({
            parts: z
              .array(
                z.object({
                  text: z.string().optional(),
                  thought: z.boolean().optional(),
                }),
              )
              .default([]),
          })
          .optional(),
      }),
    )
    .default([]),
});

function requireGeminiConfig(ctx: AIProviderRuntimeContext): {
  apiKey: string;
  baseUrl: string;
  model: string;
} {
  if (!ctx.config.directBrowserRiskAcknowledged) {
    throw new AIProviderError(
      'Direct browser Gemini API usage requires explicit acknowledgment of browser API key risks in Settings → AI Providers.',
      { code: 'AI_UNAVAILABLE' },
    );
  }
  const apiKey = ctx.credential?.trim();
  if (!apiKey) {
    throw new AIProviderError('Gemini API key is not configured.', { code: 'AI_UNAVAILABLE' });
  }
  // Never silently substitute the default Google endpoint if the user entered an invalid custom URL.
  const baseUrl = assertSafeHttpsBaseUrl(ctx.config.endpointUrl, DEFAULT_GEMINI_BASE_URL);
  const model = assertSafeModelId(ctx.config.model);
  return { apiKey, baseUrl, model };
}

async function callGeminiJson(
  systemInstruction: string,
  userPrompt: string,
  ctx: AIProviderRuntimeContext,
  minOutputTokens = 0,
): Promise<unknown> {
  const { apiKey, baseUrl, model } = requireGeminiConfig(ctx);
  // Security invariant: pass Gemini API key strictly in the `x-goog-api-key`
  // header, NEVER in URL query parameters where it could leak in logs/history.
  const url = `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const effectiveMaxOutputTokens = Math.min(
    8192,
    Math.max(ctx.config.maxOutputTokens, minOutputTokens),
  );

  const raw = await fetchJsonWithTimeoutAndRetry(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: systemInstruction }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: userPrompt }],
          },
        ],
        generationConfig: {
          temperature: ctx.config.temperature,
          maxOutputTokens: effectiveMaxOutputTokens,
          responseMimeType: 'application/json',
        },
      }),
    },
    { timeoutMs: ctx.config.timeoutMs, maxRetries: ctx.config.maxRetries },
  );

  const parsed = GeminiGenerateResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AIProviderError('Gemini API returned an unexpected response envelope.');
  }

  const candidate = parsed.data.candidates[0];
  // Exclude Gemini 2.5 thinking blocks (`thought: true`) so reasoning text never corrupts JSON.
  const text = (candidate?.content?.parts ?? [])
    .filter((p) => !p.thought)
    .map((p) => p.text ?? '')
    .join('')
    .trim();
  if (!text) {
    throw new AIProviderError('Gemini API returned an empty completion.');
  }
  try {
    return extractJsonObjectFromText(text);
  } catch (err) {
    if (candidate?.finishReason === 'MAX_TOKENS') {
      throw new AIProviderError(
        'Gemini response was truncated at the output token limit (MAX_TOKENS). Increase Max Tokens in Settings → AI Providers.',
      );
    }
    throw err;
  }
}

export const geminiDirectProvider: AIProvider = {
  id: 'gemini_direct',
  displayName: 'Google Gemini (Direct BYOK)',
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
        providerId: 'gemini_direct',
        state: 'not_configured',
        model: ctx.config.model,
        message: !ctx.config.directBrowserRiskAcknowledged
          ? 'Acknowledge direct browser API key risk in Settings to use Gemini Direct.'
          : 'Save your Gemini API key in the encrypted vault to connect.',
      };
    }

    try {
      const { apiKey, baseUrl, model } = requireGeminiConfig(ctx);
      // Lightweight metadata lookup for the configured model via header auth.
      await fetchJsonWithTimeoutAndRetry(
        `${baseUrl}/v1beta/models/${encodeURIComponent(model)}`,
        {
          method: 'GET',
          headers: {
            'x-goog-api-key': apiKey,
          },
        },
        { timeoutMs: Math.min(ctx.config.timeoutMs, 10_000), maxRetries: 0 },
      );
      return {
        providerId: 'gemini_direct',
        state: 'available',
        model,
        message: `Connected to Google Gemini (${model}).`,
      };
    } catch (err) {
      return {
        providerId: 'gemini_direct',
        state: 'unavailable',
        model: ctx.config.model,
        message: err instanceof Error ? err.message : 'Failed to connect to Gemini API.',
      };
    }
  },

  async extractRequirements(
    input: AIExtractRequirementsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIRequirementExtractionResponse> {
    const prompt = buildRequirementExtractionPrompt(input);
    const json = await callGeminiJson(prompt.systemInstruction, prompt.userPrompt, ctx, 4096);
    const parsed = AIRequirementExtractionResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AIProviderError('Gemini returned an invalid requirement extraction schema.');
    }
    return parsed.data;
  },

  async evaluateRequirements(
    input: AIEvaluateRequirementsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIRequirementEvaluationResponse> {
    const prompt = buildRequirementEvaluationPrompt(input);
    // Ensure multi-requirement evaluations always have headroom (even for Gemini 2.5 thinking models).
    const json = await callGeminiJson(prompt.systemInstruction, prompt.userPrompt, ctx, 4096);
    const parsed = AIRequirementEvaluationResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AIProviderError('Gemini returned an invalid requirement evaluation schema.');
    }
    return parsed.data;
  },

  async classifyFields(
    input: AIClassifyFieldsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIFieldClassificationResponse> {
    const prompt = buildFieldClassificationPrompt(input);
    const json = await callGeminiJson(prompt.systemInstruction, prompt.userPrompt, ctx);
    const parsed = AIFieldClassificationResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AIProviderError('Gemini returned an invalid field classification schema.');
    }
    return parsed.data;
  },

  async draftAnswer(
    input: AIDraftAnswerInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIAnswerDraftResponse> {
    const prompt = buildAnswerDraftPrompt(input);
    const json = await callGeminiJson(prompt.systemInstruction, prompt.userPrompt, ctx);
    const parsed = AIAnswerDraftResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AIProviderError('Gemini returned an invalid answer draft schema.');
    }
    return parsed.data;
  },
};
