import { z } from 'zod';
import { IsoTimestampSchema, NonEmptyStringSchema, SafeHttpUrlSchema } from '../shared/primitives';

export const CustomAnswerSchema = z.object({
  schemaVersion: z.literal(1),
  id: NonEmptyStringSchema,
  canonicalQuestion: NonEmptyStringSchema,
  questionAliases: z.array(NonEmptyStringSchema).default([]),
  category: z.enum([
    'relocation',
    'work_authorization',
    'salary',
    'availability',
    'experience',
    'motivation',
    'other',
  ]),
  answerText: NonEmptyStringSchema,
  requiresConfirmation: z.boolean().default(true),
  updatedAt: IsoTimestampSchema,
});
export type CustomAnswer = z.infer<typeof CustomAnswerSchema>;

export const FieldSignatureSchema = z
  .object({
    normalizedLabel: z.string().trim().min(1).optional(),
    nameAttr: z.string().trim().min(1).optional(),
    autocompleteAttr: z.string().trim().min(1).optional(),
    inputType: z.string().trim().min(1).optional(),
    sectionHeading: z.string().trim().min(1).optional(),
  })
  .refine(
    (sig) =>
      Boolean(
        sig.normalizedLabel ||
        sig.nameAttr ||
        sig.autocompleteAttr ||
        sig.inputType ||
        sig.sectionHeading,
      ),
    { message: 'fieldSignature must include at least one non-empty identifying attribute' },
  );

export const LearnedFieldMappingSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: NonEmptyStringSchema,
    scope: z.enum(['site', 'global']),
    origin: SafeHttpUrlSchema.transform((url) => new URL(url).origin).optional(),
    fieldSignature: FieldSignatureSchema,
    targetKind: z.enum(['profile_field', 'custom_answer']),
    targetKey: NonEmptyStringSchema,
    confirmedCount: z.number().int().positive().default(1),
    updatedAt: IsoTimestampSchema,
  })
  .refine((m) => (m.scope === 'site' ? Boolean(m.origin) : m.origin === undefined), {
    message: 'origin is required when scope is "site" and must be omitted when scope is "global"',
    path: ['origin'],
  });
export type LearnedFieldMapping = z.infer<typeof LearnedFieldMappingSchema>;
