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
  assertSafeLoopbackCompanionUrl,
  assertSafeModelId,
  fetchJsonWithTimeoutAndRetry,
} from './http-utils';

export const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434';

const OllamaTagsResponseSchema = z.object({
  models: z
    .array(
      z.object({
        name: z.string(),
      }),
    )
    .default([]),
});

const OllamaChatResponseSchema = z.object({
  message: z
    .object({
      content: z.string().optional(),
    })
    .optional(),
});

function requireOllamaConfig(ctx: AIProviderRuntimeContext): { baseUrl: string; model: string } {
  const baseUrl = assertSafeLoopbackCompanionUrl(
    ctx.config.endpointUrl,
    DEFAULT_OLLAMA_BASE_URL,
    'Ollama',
  );
  const model = assertSafeModelId(ctx.config.model);
  return { baseUrl, model };
}

function modelMatchesInstalled(requested: string, installedName: string): boolean {
  const req = requested.trim().toLowerCase();
  const inst = installedName.trim().toLowerCase();
  if (req === inst) return true;
  if (!req.includes(':') && inst === `${req}:latest`) return true;
  return false;
}

async function callOllamaJson(
  systemInstruction: string,
  userPrompt: string,
  ctx: AIProviderRuntimeContext,
  minOutputTokens = 0,
): Promise<unknown> {
  const { baseUrl, model } = requireOllamaConfig(ctx);
  const effectiveMaxTokens = Math.min(8192, Math.max(ctx.config.maxOutputTokens, minOutputTokens));

  const raw = await fetchJsonWithTimeoutAndRetry(
    `${baseUrl}/api/chat`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        format: 'json',
        options: {
          temperature: ctx.config.temperature,
          num_predict: effectiveMaxTokens,
        },
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: userPrompt },
        ],
      }),
    },
    { timeoutMs: ctx.config.timeoutMs, maxRetries: ctx.config.maxRetries },
  );

  const parsed = OllamaChatResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AIProviderError('Ollama returned an unexpected response envelope.');
  }

  const content = parsed.data.message?.content?.trim();
  if (!content) {
    throw new AIProviderError('Ollama returned an empty response.');
  }
  return extractJsonObjectFromText(content);
}

/**
 * 100% local Ollama provider (loopback-only: 127.0.0.1 or localhost).
 * Zero API key required; resumes and job descriptions never leave the device.
 */
export const ollamaLocalProvider: AIProvider = {
  id: 'ollama_local',
  displayName: 'Ollama (Local)',
  capabilities: {
    runsLocallyOnDevice: false,
    requiresCredential: false,
    supportsRequirementExtraction: true,
    supportsRequirementEvaluation: true,
    supportsFieldClassification: true,
    supportsAnswerDrafting: true,
  },

  async checkAvailability(ctx: AIProviderRuntimeContext): Promise<AIAvailabilityResult> {
    try {
      const { baseUrl, model } = requireOllamaConfig(ctx);
      const raw = await fetchJsonWithTimeoutAndRetry(
        `${baseUrl}/api/tags`,
        { method: 'GET' },
        { timeoutMs: Math.min(ctx.config.timeoutMs, 8_000), maxRetries: 0 },
      );
      const parsed = OllamaTagsResponseSchema.safeParse(raw);
      if (!parsed.success) {
        return {
          providerId: 'ollama_local',
          state: 'unavailable',
          model,
          message: 'Connected to endpoint, but it did not return a valid Ollama /api/tags list.',
        };
      }
      const installed = parsed.data.models.map((m) => m.name);
      const hasModel = installed.some((name) => modelMatchesInstalled(model, name));
      if (!hasModel) {
        const preview = installed.slice(0, 5).join(', ');
        return {
          providerId: 'ollama_local',
          state: 'unavailable',
          model,
          message:
            installed.length > 0
              ? `Ollama is running, but "${model}" is not installed (found: ${preview}). Run "ollama pull ${model}" or choose an installed model.`
              : `Ollama is running, but no local models are installed. Run "ollama pull ${model}".`,
        };
      }
      return {
        providerId: 'ollama_local',
        state: 'available',
        model,
        message: `Connected to local Ollama (${model}).`,
      };
    } catch (err) {
      return {
        providerId: 'ollama_local',
        state: 'unavailable',
        model: ctx.config.model,
        message:
          err instanceof Error
            ? `${err.message} Ensure Ollama is running locally (and allows chrome-extension origins via OLLAMA_ORIGINS if needed).`
            : 'Failed to reach local Ollama server.',
      };
    }
  },

  async extractRequirements(
    input: AIExtractRequirementsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIRequirementExtractionResponse> {
    const prompt = buildRequirementExtractionPrompt(input);
    const json = await callOllamaJson(prompt.systemInstruction, prompt.userPrompt, ctx, 4096);
    const parsed = AIRequirementExtractionResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AIProviderError('Ollama returned an invalid requirement extraction schema.');
    }
    return parsed.data;
  },

  async evaluateRequirements(
    input: AIEvaluateRequirementsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIRequirementEvaluationResponse> {
    const prompt = buildRequirementEvaluationPrompt(input);
    const json = await callOllamaJson(prompt.systemInstruction, prompt.userPrompt, ctx, 4096);
    const parsed = AIRequirementEvaluationResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AIProviderError('Ollama returned an invalid requirement evaluation schema.');
    }
    return parsed.data;
  },

  async classifyFields(
    input: AIClassifyFieldsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIFieldClassificationResponse> {
    const prompt = buildFieldClassificationPrompt(input);
    const json = await callOllamaJson(prompt.systemInstruction, prompt.userPrompt, ctx);
    const parsed = AIFieldClassificationResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AIProviderError('Ollama returned an invalid field classification schema.');
    }
    return parsed.data;
  },

  async draftAnswer(
    input: AIDraftAnswerInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIAnswerDraftResponse> {
    const prompt = buildAnswerDraftPrompt(input);
    const json = await callOllamaJson(prompt.systemInstruction, prompt.userPrompt, ctx);
    const parsed = AIAnswerDraftResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AIProviderError('Ollama returned an invalid answer draft schema.');
    }
    return parsed.data;
  },
};
