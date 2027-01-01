import { z } from 'zod';
import type {
  AIClassifyFieldsInput,
  AIDraftAnswerInput,
  AIEvaluateRequirementsInput,
  AIExtractRequirementsInput,
  AIProvider,
  AIProviderRuntimeContext,
} from '../provider-interface';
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
  fetchJsonWithTimeoutAndRetry,
} from './http-utils';

export const DEFAULT_COMPANION_ENDPOINT = 'http://127.0.0.1:43117';

const CompanionHealthSchema = z.object({
  ok: z.literal(true),
  upstreamProvider: z.string().min(1),
  model: z.string().optional(),
});

function resolveCompanionBaseUrl(rawUrl: string | undefined): string {
  return assertSafeLoopbackCompanionUrl(rawUrl, DEFAULT_COMPANION_ENDPOINT);
}

function requireCompanionToken(ctx: AIProviderRuntimeContext): string {
  const token = ctx.credential?.trim();
  if (!token) {
    throw new AIProviderError(
      'Local Companion bearer token is not configured. Save it in Settings → AI Providers.',
      { code: 'AI_UNAVAILABLE' },
    );
  }
  return token;
}

export const localCompanionProvider: AIProvider = {
  id: 'local_companion',
  displayName: 'Local Companion Gateway (Recommended BYOK)',
  capabilities: {
    runsLocallyOnDevice: false,
    requiresCredential: true,
    supportsRequirementExtraction: true,
    supportsRequirementEvaluation: true,
    supportsFieldClassification: true,
    supportsAnswerDrafting: true,
  },

  async checkAvailability(ctx: AIProviderRuntimeContext): Promise<AIAvailabilityResult> {
    if (!ctx.credential?.trim()) {
      return {
        providerId: 'local_companion',
        state: 'not_configured',
        model: ctx.config.model,
        message: 'Save your Local Companion bearer token to connect.',
      };
    }

    try {
      const baseUrl = resolveCompanionBaseUrl(ctx.config.endpointUrl);
      // Use POST so Chrome MV3 service worker fetch reliably attaches
      // `Origin: chrome-extension://<id>` for strict companion CSRF validation.
      const raw = await fetchJsonWithTimeoutAndRetry(
        `${baseUrl}/v1/health`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ctx.credential.trim()}`,
          },
          body: '{}',
        },
        { timeoutMs: Math.min(ctx.config.timeoutMs, 10_000), maxRetries: 0 },
      );
      const parsed = CompanionHealthSchema.safeParse(raw);
      if (!parsed.success) {
        return {
          providerId: 'local_companion',
          state: 'unavailable',
          model: ctx.config.model,
          message: 'Companion server responded with an unexpected health payload.',
        };
      }
      return {
        providerId: 'local_companion',
        state: 'available',
        model: parsed.data.model || ctx.config.model,
        message: `Connected to Local Companion Gateway (upstream: ${parsed.data.upstreamProvider}).`,
      };
    } catch (err) {
      return {
        providerId: 'local_companion',
        state: 'unavailable',
        model: ctx.config.model,
        message: err instanceof Error ? err.message : 'Unable to reach Local Companion Gateway.',
      };
    }
  },

  async extractRequirements(
    input: AIExtractRequirementsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIRequirementExtractionResponse> {
    const baseUrl = resolveCompanionBaseUrl(ctx.config.endpointUrl);
    const token = requireCompanionToken(ctx);
    const raw = await fetchJsonWithTimeoutAndRetry(
      `${baseUrl}/v1/extract-requirements`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          model: ctx.config.model,
          temperature: ctx.config.temperature,
          maxOutputTokens: Math.min(8192, Math.max(ctx.config.maxOutputTokens, 4096)),
          jobTitle: input.jobTitle,
          company: input.company,
          rawDescription: input.rawDescription,
        }),
      },
      { timeoutMs: ctx.config.timeoutMs, maxRetries: ctx.config.maxRetries },
    );

    const parsed = AIRequirementExtractionResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AIProviderError('Companion gateway returned an invalid requirement extraction.');
    }
    return parsed.data;
  },

  async evaluateRequirements(
    input: AIEvaluateRequirementsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIRequirementEvaluationResponse> {
    const baseUrl = resolveCompanionBaseUrl(ctx.config.endpointUrl);
    const token = requireCompanionToken(ctx);
    const raw = await fetchJsonWithTimeoutAndRetry(
      `${baseUrl}/v1/evaluate-requirements`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          model: ctx.config.model,
          temperature: ctx.config.temperature,
          maxOutputTokens: Math.min(8192, Math.max(ctx.config.maxOutputTokens, 4096)),
          requirements: input.requirements,
          evidence: input.evidence,
        }),
      },
      { timeoutMs: ctx.config.timeoutMs, maxRetries: ctx.config.maxRetries },
    );

    const parsed = AIRequirementEvaluationResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AIProviderError('Companion gateway returned an invalid requirement evaluation.');
    }
    return parsed.data;
  },

  async classifyFields(
    input: AIClassifyFieldsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIFieldClassificationResponse> {
    const baseUrl = resolveCompanionBaseUrl(ctx.config.endpointUrl);
    const token = requireCompanionToken(ctx);
    const raw = await fetchJsonWithTimeoutAndRetry(
      `${baseUrl}/v1/classify-fields`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          model: ctx.config.model,
          temperature: ctx.config.temperature,
          maxOutputTokens: ctx.config.maxOutputTokens,
          fields: input.fields,
        }),
      },
      { timeoutMs: ctx.config.timeoutMs, maxRetries: ctx.config.maxRetries },
    );

    const parsed = AIFieldClassificationResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AIProviderError('Companion gateway returned an invalid field classification.');
    }
    return parsed.data;
  },

  async draftAnswer(
    input: AIDraftAnswerInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIAnswerDraftResponse> {
    const baseUrl = resolveCompanionBaseUrl(ctx.config.endpointUrl);
    const token = requireCompanionToken(ctx);
    const raw = await fetchJsonWithTimeoutAndRetry(
      `${baseUrl}/v1/draft-answer`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          model: ctx.config.model,
          temperature: ctx.config.temperature,
          maxOutputTokens: ctx.config.maxOutputTokens,
          question: input.question,
          jobTitle: input.jobTitle,
          company: input.company,
          jobSummary: input.jobSummary,
          evidence: input.evidence,
          userInstructions: input.userInstructions,
        }),
      },
      { timeoutMs: ctx.config.timeoutMs, maxRetries: ctx.config.maxRetries },
    );

    const parsed = AIAnswerDraftResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AIProviderError('Companion gateway returned an invalid answer draft.');
    }
    return parsed.data;
  },
};
