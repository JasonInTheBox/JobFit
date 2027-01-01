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
import { AIProviderError } from './http-utils';

interface ChromeLanguageModelSession {
  prompt(input: string, options?: { signal?: AbortSignal }): Promise<string>;
  destroy(): void;
}

interface ChromeDownloadProgressEvent {
  loaded: number;
  total: number;
}

interface ChromeLanguageModelMonitor {
  addEventListener(
    type: 'downloadprogress',
    listener: (event: ChromeDownloadProgressEvent) => void,
  ): void;
}

interface ChromeLanguageModelStatic {
  availability(options?: Record<string, unknown>): Promise<string>;
  params?(): Promise<{ defaultTopK?: number; maxTopK?: number; defaultTemperature?: number }>;
  create(options?: {
    initialPrompts?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    temperature?: number;
    topK?: number;
    signal?: AbortSignal;
    monitor?: (monitor: ChromeLanguageModelMonitor) => void;
  }): Promise<ChromeLanguageModelSession>;
}

function getLanguageModelApi(): ChromeLanguageModelStatic | null {
  const g = globalThis as unknown as { LanguageModel?: ChromeLanguageModelStatic };
  if (
    typeof g.LanguageModel === 'object' &&
    g.LanguageModel !== null &&
    typeof g.LanguageModel.availability === 'function' &&
    typeof g.LanguageModel.create === 'function'
  ) {
    return g.LanguageModel;
  }
  return null;
}

async function runChromeBuiltInJsonPrompt(
  systemInstruction: string,
  userPrompt: string,
  ctx: AIProviderRuntimeContext,
): Promise<unknown> {
  const api = getLanguageModelApi();
  if (!api) {
    throw new AIProviderError(
      'Chrome Built-in AI (LanguageModel API) is not available in this browser or context.',
      { code: 'AI_UNAVAILABLE' },
    );
  }

  const availability = await api.availability();
  if (availability === 'unavailable' || availability === 'no') {
    throw new AIProviderError(
      'Chrome Built-in AI is unavailable on this device (unsupported hardware or disabled policy).',
      { code: 'AI_UNAVAILABLE' },
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ctx.config.timeoutMs);
  let session: ChromeLanguageModelSession | null = null;

  try {
    // Chrome Prompt API requires BOTH `temperature` and `topK`, or NEITHER.
    let samplingParams: { temperature?: number; topK?: number } = {};
    if (typeof api.params === 'function') {
      try {
        const modelParams = await api.params();
        if (typeof modelParams?.defaultTopK === 'number' && modelParams.defaultTopK >= 1) {
          samplingParams = {
            temperature: ctx.config.temperature,
            topK: modelParams.defaultTopK,
          };
        }
      } catch {
        samplingParams = {};
      }
    }

    session = await api.create({
      initialPrompts: [{ role: 'system', content: systemInstruction }],
      ...samplingParams,
      signal: controller.signal,
      monitor: ctx.onDownloadProgress
        ? (monitor) => {
            monitor.addEventListener('downloadprogress', (event) => {
              ctx.onDownloadProgress?.(event.loaded, event.total);
            });
          }
        : undefined,
    });

    const rawText = await session.prompt(userPrompt, { signal: controller.signal });
    return extractJsonObjectFromText(rawText);
  } catch (err) {
    if (err instanceof AIProviderError) throw err;
    const isAbort = err instanceof Error && err.name === 'AbortError';
    throw new AIProviderError(
      isAbort
        ? `Chrome Built-in AI timed out after ${ctx.config.timeoutMs} ms.`
        : err instanceof Error
          ? `Chrome Built-in AI failed: ${err.message}`
          : 'Chrome Built-in AI request failed.',
      { code: 'AI_PROVIDER_ERROR' },
    );
  } finally {
    clearTimeout(timer);
    if (session) {
      try {
        session.destroy();
      } catch {
        // Best-effort resource cleanup.
      }
    }
  }
}

export const chromeBuiltInProvider: AIProvider = {
  id: 'chrome_builtin',
  displayName: 'Chrome Built-in AI (On-Device)',
  capabilities: {
    runsLocallyOnDevice: true,
    requiresCredential: false,
    supportsRequirementExtraction: true,
    supportsRequirementEvaluation: true,
    supportsFieldClassification: true,
    supportsAnswerDrafting: true,
  },

  async checkAvailability(): Promise<AIAvailabilityResult> {
    const api = getLanguageModelApi();
    if (!api) {
      return {
        providerId: 'chrome_builtin',
        state: 'unavailable',
        model: 'chrome-on-device',
        message:
          'Chrome Built-in AI (LanguageModel API) is not exposed in this Chrome version or context.',
      };
    }

    try {
      const raw = await api.availability();
      if (raw === 'available' || raw === 'readily') {
        return {
          providerId: 'chrome_builtin',
          state: 'available',
          model: 'chrome-on-device',
          message: 'Chrome Built-in AI is ready for local on-device inference.',
        };
      }
      if (raw === 'downloadable' || raw === 'after-download') {
        return {
          providerId: 'chrome_builtin',
          state: 'downloadable',
          model: 'chrome-on-device',
          message:
            'Chrome Built-in AI model can be downloaded locally when you trigger an AI action.',
          requiresUserGesture: true,
        };
      }
      if (raw === 'downloading') {
        return {
          providerId: 'chrome_builtin',
          state: 'downloading',
          model: 'chrome-on-device',
          message: 'Chrome Built-in AI model is currently downloading.',
        };
      }
      return {
        providerId: 'chrome_builtin',
        state: 'unavailable',
        model: 'chrome-on-device',
        message: `Chrome Built-in AI reported unavailable (${raw}).`,
      };
    } catch (err) {
      return {
        providerId: 'chrome_builtin',
        state: 'unavailable',
        model: 'chrome-on-device',
        message:
          err instanceof Error ? err.message : 'Failed to query Chrome Built-in AI availability.',
      };
    }
  },

  async extractRequirements(
    input: AIExtractRequirementsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIRequirementExtractionResponse> {
    const prompt = buildRequirementExtractionPrompt(input);
    const json = await runChromeBuiltInJsonPrompt(prompt.systemInstruction, prompt.userPrompt, ctx);
    const parsed = AIRequirementExtractionResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AIProviderError('Chrome Built-in AI returned an invalid extraction payload.');
    }
    return parsed.data;
  },

  async evaluateRequirements(
    input: AIEvaluateRequirementsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIRequirementEvaluationResponse> {
    const prompt = buildRequirementEvaluationPrompt(input);
    const json = await runChromeBuiltInJsonPrompt(prompt.systemInstruction, prompt.userPrompt, ctx);
    const parsed = AIRequirementEvaluationResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AIProviderError('Chrome Built-in AI returned an invalid evaluation payload.');
    }
    return parsed.data;
  },

  async classifyFields(
    input: AIClassifyFieldsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIFieldClassificationResponse> {
    const prompt = buildFieldClassificationPrompt(input);
    const json = await runChromeBuiltInJsonPrompt(prompt.systemInstruction, prompt.userPrompt, ctx);
    const parsed = AIFieldClassificationResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AIProviderError('Chrome Built-in AI returned an invalid classification payload.');
    }
    return parsed.data;
  },

  async draftAnswer(
    input: AIDraftAnswerInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIAnswerDraftResponse> {
    const prompt = buildAnswerDraftPrompt(input);
    const json = await runChromeBuiltInJsonPrompt(prompt.systemInstruction, prompt.userPrompt, ctx);
    const parsed = AIAnswerDraftResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AIProviderError('Chrome Built-in AI returned an invalid answer draft payload.');
    }
    return parsed.data;
  },
};
