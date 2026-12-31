import { z } from 'zod';
import { CanonicalProfileFieldSchema } from '../domain/autofill/types';

export const AIProviderIdSchema = z.enum([
  'disabled',
  'chrome_builtin',
  'ollama_local',
  'local_companion',
  'gemini_direct',
  'openai_direct',
  'openai_compatible',
]);
export type AIProviderId = z.infer<typeof AIProviderIdSchema>;

export function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === '127.0.0.1' || lower === 'localhost';
}

export function isPrivateOrInternalHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  // IPv6 ULA (fc00::/7) or link-local (fe80::/10)
  if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:')) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

export const AIProviderConfigSchema = z
  .object({
    enabled: z.boolean().default(false),
    providerId: AIProviderIdSchema.default('disabled'),
    model: z.string().trim().min(1).max(120).default('gemini-2.5-flash'),
    endpointUrl: z.string().trim().max(300).optional(),
    temperature: z.number().min(0).max(1).default(0.1),
    maxOutputTokens: z.number().int().min(128).max(8192).default(4096),
    timeoutMs: z.number().int().min(3_000).max(120_000).default(30_000),
    maxRetries: z.number().int().min(0).max(3).default(1),
    directBrowserRiskAcknowledged: z.boolean().default(false),
    autoEnhanceJobFit: z.boolean().default(false),
    autoClassifyAutofillFields: z.boolean().default(false),
  })
  .superRefine((cfg, ctx) => {
    const raw = cfg.endpointUrl?.trim();
    if (!raw) return;

    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      ctx.addIssue({
        code: 'custom',
        path: ['endpointUrl'],
        message: 'Invalid AI endpoint URL.',
      });
      return;
    }

    if (parsed.username || parsed.password) {
      ctx.addIssue({
        code: 'custom',
        path: ['endpointUrl'],
        message: 'Endpoint URLs must not contain embedded credentials.',
      });
      return;
    }

    if (parsed.search || parsed.hash) {
      ctx.addIssue({
        code: 'custom',
        path: ['endpointUrl'],
        message:
          'Endpoint URLs must not include query strings or fragments (store API keys in the encrypted vault instead).',
      });
      return;
    }

    if (cfg.providerId === 'local_companion' || cfg.providerId === 'ollama_local') {
      if (parsed.protocol !== 'http:' || !isLoopbackHostname(parsed.hostname)) {
        ctx.addIssue({
          code: 'custom',
          path: ['endpointUrl'],
          message:
            cfg.providerId === 'ollama_local'
              ? 'Ollama URL must use http://127.0.0.1:<port> or http://localhost:<port>.'
              : 'Local Companion URL must use http://127.0.0.1:<port> or http://localhost:<port>.',
        });
      }
      return;
    }

    if (cfg.providerId === 'openai_compatible') {
      if (parsed.protocol === 'http:') {
        if (!isLoopbackHostname(parsed.hostname)) {
          ctx.addIssue({
            code: 'custom',
            path: ['endpointUrl'],
            message:
              'Non-local OpenAI-compatible endpoints must use https:// (http:// is allowed only on 127.0.0.1 or localhost).',
          });
        }
        return;
      }
      if (parsed.protocol !== 'https:') {
        ctx.addIssue({
          code: 'custom',
          path: ['endpointUrl'],
          message: 'OpenAI-compatible endpoints must use https:// or loopback http://.',
        });
        return;
      }
      if (isPrivateOrInternalHost(parsed.hostname)) {
        ctx.addIssue({
          code: 'custom',
          path: ['endpointUrl'],
          message: 'Remote HTTPS endpoints cannot target loopback or private network hosts.',
        });
      }
      return;
    }

    if (cfg.providerId === 'gemini_direct' || cfg.providerId === 'openai_direct') {
      if (parsed.protocol !== 'https:') {
        ctx.addIssue({
          code: 'custom',
          path: ['endpointUrl'],
          message: 'Direct cloud AI endpoints must use https://.',
        });
        return;
      }
      if (isPrivateOrInternalHost(parsed.hostname)) {
        ctx.addIssue({
          code: 'custom',
          path: ['endpointUrl'],
          message: 'Direct cloud AI endpoints cannot target loopback or private network hosts.',
        });
      }
    }
  });

export type AIProviderConfig = z.infer<typeof AIProviderConfigSchema>;

export const DEFAULT_AI_CONFIG: AIProviderConfig = {
  enabled: false,
  providerId: 'disabled',
  model: 'gemini-2.5-flash',
  endpointUrl: undefined,
  temperature: 0.1,
  maxOutputTokens: 4096,
  timeoutMs: 30_000,
  maxRetries: 1,
  directBrowserRiskAcknowledged: false,
  autoEnhanceJobFit: false,
  autoClassifyAutofillFields: false,
};

export const AIAvailabilityStateSchema = z.enum([
  'available',
  'downloadable',
  'downloading',
  'unavailable',
  'not_configured',
]);
export type AIAvailabilityState = z.infer<typeof AIAvailabilityStateSchema>;

export const AIAvailabilityResultSchema = z.object({
  providerId: AIProviderIdSchema,
  state: AIAvailabilityStateSchema,
  model: z.string(),
  message: z.string(),
  requiresUserGesture: z.boolean().optional(),
});
export type AIAvailabilityResult = z.infer<typeof AIAvailabilityResultSchema>;

export const AIMatchStatusSchema = z.enum([
  'fully_supported',
  'partially_supported',
  'not_evidenced',
  'contradicted',
  'unknown',
  'not_applicable',
]);

export const AIRequirementEvaluationItemSchema = z.object({
  requirementId: z.string().min(1),
  status: AIMatchStatusSchema,
  supportingEvidenceIds: z.array(z.string().min(1)).default([]),
  explanation: z.string().trim().min(1).max(600),
  limitations: z.string().trim().max(400).optional(),
});
export type AIRequirementEvaluationItem = z.infer<typeof AIRequirementEvaluationItemSchema>;

export const AIRequirementEvaluationResponseSchema = z.object({
  evaluations: z.array(AIRequirementEvaluationItemSchema).max(100),
});
export type AIRequirementEvaluationResponse = z.infer<typeof AIRequirementEvaluationResponseSchema>;

export const AIFieldClassificationItemSchema = z.object({
  fieldId: z.string().min(1),
  canonicalField: CanonicalProfileFieldSchema.nullable(),
  confidence: z.enum(['high', 'medium', 'low']),
  reason: z.string().trim().min(1).max(300),
});
export type AIFieldClassificationItem = z.infer<typeof AIFieldClassificationItemSchema>;

export const AIFieldClassificationResponseSchema = z.object({
  classifications: z.array(AIFieldClassificationItemSchema).max(100),
});
export type AIFieldClassificationResponse = z.infer<typeof AIFieldClassificationResponseSchema>;

export const AIAnswerDraftResponseSchema = z.object({
  draftText: z.string().trim().min(1).max(4000),
  citedEvidenceIds: z.array(z.string().min(1)).default([]),
  missingInformation: z.array(z.string().trim().min(1).max(200)).default([]),
  isIncomplete: z.boolean().default(false),
});
export type AIAnswerDraftResponse = z.infer<typeof AIAnswerDraftResponseSchema>;
