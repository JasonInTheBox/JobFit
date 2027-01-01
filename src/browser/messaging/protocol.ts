import { z } from 'zod';
import {
  AutofillApprovedWriteSchema,
  ControlKindSchema,
  FormSectionKindSchema,
} from '../../domain/autofill/types';

export const PROTOCOL_VERSION = 1 as const;

export const ExtensionErrorCodeSchema = z.enum([
  'INVALID_MESSAGE',
  'UNAUTHORIZED_SENDER',
  'RESTRICTED_PAGE',
  'PERMISSION_REQUIRED',
  'PERMISSION_DENIED',
  'VAULT_LOCKED',
  'STALE_PLAN',
  'EXTRACTION_FAILED',
  'AI_UNAVAILABLE',
  'AI_PROVIDER_ERROR',
  'INTERNAL_ERROR',
]);

export type ExtensionErrorCode = z.infer<typeof ExtensionErrorCodeSchema>;

export const ExtensionErrorSchema = z.object({
  code: ExtensionErrorCodeSchema,
  message: z.string().min(1),
  recoverable: z.boolean(),
  originPattern: z.string().optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});

export type ExtensionError = z.infer<typeof ExtensionErrorSchema>;

export const ActivePageExtractResultSchema = z.object({
  url: z.string(),
  title: z.string(),
  selectedText: z.string(),
  extractedText: z.string(),
  charCount: z.number().int().nonnegative(),
  truncated: z.boolean(),
  extractedAt: z.iso.datetime(),
});

export type ActivePageExtractResult = z.infer<typeof ActivePageExtractResultSchema>;

export const ActiveTabStatusSchema = z.object({
  tabId: z.number().int().nullable(),
  title: z.string().nullable(),
  url: z.string().nullable(),
  accessState: z.enum(['scriptable', 'restricted', 'permission_required', 'no_active_tab']),
  originPattern: z.string().nullable(),
  reason: z.string().optional(),
});

export type ActiveTabStatus = z.infer<typeof ActiveTabStatusSchema>;

export const VaultStatusSchema = z.object({
  initialized: z.boolean(),
  unlocked: z.boolean(),
  unlockedUntil: z.number().int().positive().nullable(),
  autoLockMinutes: z.number().int().min(1).max(240),
  strictIdleLock: z.boolean(),
});
export type VaultStatus = z.infer<typeof VaultStatusSchema>;

export const FormChangePayloadSchema = z.object({
  tabId: z.number().int().positive(),
  frameId: z.number().int().nonnegative(),
  documentSessionToken: z.string().min(1).max(120),
  reason: z.enum(['step_changed', 'fields_changed']),
});
export type FormChangePayload = z.infer<typeof FormChangePayloadSchema>;

/**
 * Strictly non-PII notification sent by `page-agent.js` when MutationObserver
 * detects newly revealed conditional fields or a multi-step transition.
 * Carries zero DOM text, URLs, or candidate data.
 */
export const PageFormChangedNoticeSchema = z.object({
  protocolVersion: z.literal(PROTOCOL_VERSION),
  type: z.literal('PAGE_FORM_CHANGED'),
  payload: z.object({
    documentSessionToken: z.string().min(1).max(120),
    frameId: z.number().int().nonnegative(),
    reason: z.enum(['step_changed', 'fields_changed']),
  }),
});
export type PageFormChangedNotice = z.infer<typeof PageFormChangedNoticeSchema>;

export const BackgroundEventSchema = z.object({
  protocolVersion: z.literal(PROTOCOL_VERSION),
  type: z.enum([
    'JOBFIT_EVENT_VAULT_LOCKED',
    'JOBFIT_EVENT_VAULT_UNLOCKED',
    'JOBFIT_EVENT_DATA_CHANGED',
    'JOBFIT_EVENT_FORM_CHANGED',
  ]),
  timestamp: z.iso.datetime(),
  formChange: FormChangePayloadSchema.optional(),
});
export type BackgroundEvent = z.infer<typeof BackgroundEventSchema>;

export function createBackgroundEvent(
  type: BackgroundEvent['type'],
  formChange?: FormChangePayload,
): BackgroundEvent {
  return {
    protocolVersion: PROTOCOL_VERSION,
    type,
    timestamp: new Date().toISOString(),
    ...(formChange ? { formChange } : {}),
  };
}

const EnvelopeBaseSchema = z.object({
  protocolVersion: z.literal(PROTOCOL_VERSION),
  requestId: z.string().min(1),
  timestamp: z.iso.datetime(),
});

export const PingPageAgentMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('PING_PAGE_AGENT'),
  payload: z.object({}).default({}),
});

export const ExtractActivePageMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('EXTRACT_ACTIVE_PAGE_TEXT'),
  payload: z
    .object({
      tabId: z.number().int().positive().optional(),
    })
    .default({}),
});

export const ExtractJobSnapshotMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('EXTRACT_JOB_SNAPSHOT'),
  payload: z
    .object({
      tabId: z.number().int().positive().optional(),
    })
    .default({}),
});

export const ScanFormFieldsMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('SCAN_FORM_FIELDS'),
  payload: z
    .object({
      tabId: z.number().int().positive().optional(),
      frameId: z.number().int().nonnegative().optional(),
      confirmBeforeSubmit: z.boolean().optional(),
    })
    .default({}),
});

export const ExecuteAutofillPlanMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('EXECUTE_AUTOFILL_PLAN'),
  payload: z.object({
    tabId: z.number().int().positive(),
    frameId: z.number().int().nonnegative(),
    documentSessionToken: z.string().min(1),
    writes: z.array(AutofillApprovedWriteSchema).max(200),
    confirmBeforeSubmit: z.boolean().optional(),
  }),
});

export const UndoAutofillExecutionMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('UNDO_AUTOFILL_EXECUTION'),
  payload: z.object({
    tabId: z.number().int().positive(),
    frameId: z.number().int().nonnegative(),
    documentSessionToken: z.string().min(1),
  }),
});

export const SetSubmitGuardMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('SET_SUBMIT_GUARD'),
  payload: z.object({
    tabId: z.number().int().positive(),
    frameId: z.number().int().nonnegative(),
    enabled: z.boolean(),
  }),
});

export const GetActiveTabStatusMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('GET_ACTIVE_TAB_STATUS'),
  payload: z.object({}).default({}),
});

export const VaultGetStatusMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('VAULT_GET_STATUS'),
  payload: z.object({}).default({}),
});

export const VaultSetupMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('VAULT_SETUP'),
  payload: z.object({
    passphrase: z.string().min(1),
    autoLockMinutes: z.number().int().min(1).max(240).optional(),
    strictIdleLock: z.boolean().optional(),
  }),
});

export const VaultUnlockMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('VAULT_UNLOCK'),
  payload: z.object({
    passphrase: z.string().min(1),
    autoLockMinutes: z.number().int().min(1).max(240).optional(),
    strictIdleLock: z.boolean().optional(),
  }),
});

export const VaultLockMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('VAULT_LOCK'),
  payload: z.object({}).default({}),
});

export const AIEvidencePromptItemSchema = z.object({
  id: z.string().min(1),
  section: z.string(),
  excerpt: z.string().max(4000),
});

export const AIRequirementPromptItemSchema = z.object({
  id: z.string().min(1),
  category: z.string(),
  priority: z.string(),
  description: z.string().max(600),
  sourceText: z.string().max(1000),
});

export const AISanitizedFieldPayloadSchema = z.object({
  fieldId: z.string().min(1),
  controlKind: ControlKindSchema,
  inputType: z.string(),
  labelText: z.string().max(200),
  placeholder: z.string().max(120),
  ariaLabel: z.string().max(200),
  sectionHeading: z.string().max(120),
  sectionKind: FormSectionKindSchema.optional().default('general'),
  nameAttr: z.string().max(100),
  autocompleteAttr: z.string().max(80),
  optionLabels: z.array(z.string().max(80)).max(20),
});

export const AICheckAvailabilityMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('AI_CHECK_AVAILABILITY'),
  payload: z.object({}).default({}),
});

export const AIExtractRequirementsMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('AI_EXTRACT_REQUIREMENTS'),
  payload: z.object({
    jobTitle: z.string().max(200).optional(),
    company: z.string().max(200).optional(),
    rawDescription: z.string().min(20).max(16_000),
  }),
});

export const AIEvaluateRequirementsMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('AI_EVALUATE_REQUIREMENTS'),
  payload: z.object({
    requirements: z.array(AIRequirementPromptItemSchema).max(100),
    evidence: z.array(AIEvidencePromptItemSchema).max(200),
  }),
});

export const AIClassifyFieldsMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('AI_CLASSIFY_FIELDS'),
  payload: z.object({
    fields: z.array(AISanitizedFieldPayloadSchema).max(60),
  }),
});

export const AIDraftAnswerMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('AI_DRAFT_ANSWER'),
  payload: z.object({
    question: z.string().min(1).max(1500),
    jobTitle: z.string().max(200).optional(),
    company: z.string().max(200).optional(),
    jobSummary: z.string().max(6000),
    evidence: z.array(AIEvidencePromptItemSchema).max(120),
    userInstructions: z.string().max(600).optional(),
  }),
});

export const PageAgentMessageSchema = z.discriminatedUnion('type', [
  PingPageAgentMessageSchema,
  ExtractActivePageMessageSchema,
  ExtractJobSnapshotMessageSchema,
  ScanFormFieldsMessageSchema,
  ExecuteAutofillPlanMessageSchema,
  UndoAutofillExecutionMessageSchema,
  SetSubmitGuardMessageSchema,
]);

export type PageAgentMessage = z.infer<typeof PageAgentMessageSchema>;

export const RuntimeMessageSchema = z.discriminatedUnion('type', [
  PingPageAgentMessageSchema,
  ExtractActivePageMessageSchema,
  ExtractJobSnapshotMessageSchema,
  ScanFormFieldsMessageSchema,
  ExecuteAutofillPlanMessageSchema,
  UndoAutofillExecutionMessageSchema,
  SetSubmitGuardMessageSchema,
  GetActiveTabStatusMessageSchema,
  VaultGetStatusMessageSchema,
  VaultSetupMessageSchema,
  VaultUnlockMessageSchema,
  VaultLockMessageSchema,
  AICheckAvailabilityMessageSchema,
  AIExtractRequirementsMessageSchema,
  AIEvaluateRequirementsMessageSchema,
  AIClassifyFieldsMessageSchema,
  AIDraftAnswerMessageSchema,
]);

export type RuntimeMessage = z.infer<typeof RuntimeMessageSchema>;

export type MessageResponse<TData> =
  | { ok: true; requestId: string; data: TData }
  | { ok: false; requestId: string; error: ExtensionError };

export function createMessage<TType extends RuntimeMessage['type']>(
  type: TType,
  payload: Extract<RuntimeMessage, { type: TType }>['payload'],
): Extract<RuntimeMessage, { type: TType }> {
  return {
    protocolVersion: PROTOCOL_VERSION,
    requestId: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    type,
    payload,
  } as Extract<RuntimeMessage, { type: TType }>;
}

export function createSuccessResponse<TData>(
  requestId: string,
  data: TData,
): MessageResponse<TData> {
  return { ok: true, requestId, data };
}

export function createErrorResponse(
  requestId: string,
  error: ExtensionError,
): MessageResponse<never> {
  return { ok: false, requestId, error };
}
