import { z } from 'zod';
import { CanonicalProfileFieldSchema } from '../domain/autofill/types';
import { DegreeLevelSchema } from '../domain/profile/schemas';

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

function isPrivateIpv4Octets(a: number, b: number, c: number, d: number): boolean {
  if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  return false;
}

export function isPrivateOrInternalHost(hostname: string): boolean {
  const norm = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (!norm) return true;

  if (
    norm === 'localhost' ||
    norm.endsWith('.localhost') ||
    norm === '::' ||
    norm === '::1' ||
    norm === '0.0.0.0' ||
    norm.endsWith('.local') ||
    norm.endsWith('.internal')
  ) {
    return true;
  }

  // Single-label intranet hostnames (e.g., `metadata`, `intranet`) have no dot or colon.
  if (!norm.includes('.') && !norm.includes(':')) {
    return true;
  }

  // IPv6 private/reserved/loopback/mapped ranges (strictly gated on `:` so public domains like `fdapi.com` pass).
  if (norm.includes(':')) {
    if (
      /^f[cd][0-9a-f]{2}:/.test(norm) || // ULA fc00::/7
      /^fe[89ab][0-9a-f]:/.test(norm) || // Link-local fe80::/10
      /^ff[0-9a-f]{2}:/.test(norm) || // Multicast ff00::/8
      norm.startsWith('64:ff9b:') || // NAT64 well-known prefix
      /^0*:0*:0*:0*:0*:0*:0*:[01]$/.test(norm)
    ) {
      return true;
    }

    // IPv4-mapped IPv6 canonical hex form: `::ffff:7f00:1` or `0:0:0:0:0:ffff:7f00:1`
    const mappedHex = /^(?:0*:)*::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(norm);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1]!, 16);
      const lo = parseInt(mappedHex[2]!, 16);
      return isPrivateIpv4Octets((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff);
    }

    // IPv4-mapped IPv6 dotted-quad form: `::ffff:127.0.0.1`
    const mappedQuad = /^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(norm);
    if (mappedQuad) {
      return isPrivateIpv4Octets(
        Number(mappedQuad[1]),
        Number(mappedQuad[2]),
        Number(mappedQuad[3]),
        Number(mappedQuad[4]),
      );
    }
    return false;
  }

  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(norm);
  if (ipv4Match) {
    return isPrivateIpv4Octets(
      Number(ipv4Match[1]),
      Number(ipv4Match[2]),
      Number(ipv4Match[3]),
      Number(ipv4Match[4]),
    );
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

export const AIExtractedRequirementCategorySchema = z.enum([
  'required_skills',
  'experience_responsibilities',
  'preferred_qualifications',
  'education_certifications',
  'other_required',
]);
export type AIExtractedRequirementCategory = z.infer<typeof AIExtractedRequirementCategorySchema>;

export const AIExtractedRequirementItemSchema = z.object({
  category: AIExtractedRequirementCategorySchema,
  priority: z.enum(['required', 'preferred']).default('required'),
  description: z.string().trim().min(2).max(160),
  sourceQuote: z.string().trim().min(2).max(300),
  minYearsExperience: z.number().int().min(0).max(30).optional(),
  requiredDegreeLevel: DegreeLevelSchema.optional(),
});
export type AIExtractedRequirementItem = z.infer<typeof AIExtractedRequirementItemSchema>;

export const AIExtractedUnscoredContextItemSchema = z.object({
  kind: z.enum(['soft_signal', 'role_duty', 'routine_practice']),
  label: z.string().trim().min(2).max(100),
  sourceQuote: z.string().trim().min(2).max(300).optional(),
  reason: z.string().trim().min(2).max(200),
});
export type AIExtractedUnscoredContextItem = z.infer<typeof AIExtractedUnscoredContextItemSchema>;

export const AIRequirementExtractionResponseSchema = z.object({
  requirements: z.array(AIExtractedRequirementItemSchema).max(40).default([]),
  unscoredContext: z.array(AIExtractedUnscoredContextItemSchema).max(30).default([]),
});
export type AIRequirementExtractionResponse = z.infer<typeof AIRequirementExtractionResponseSchema>;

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
