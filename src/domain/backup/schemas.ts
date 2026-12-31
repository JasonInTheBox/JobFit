import { z } from 'zod';
import { CustomAnswerSchema, LearnedFieldMappingSchema } from '../autofill/schemas';
import { JobPreferencesSchema, MasterProfileSchema } from '../profile/schemas';
import { ResumeRecordSchema } from '../resume/schemas';
import { IsoTimestampSchema } from '../shared/primitives';
import { TrackedApplicationSchema } from '../tracker/schemas';

/**
 * Versioned plaintext export bundle.
 * Security invariant: Credentials (BYOK API keys, companion bearer tokens) are
 * NEVER included in plaintext exports or encrypted backups.
 */
export const PlaintextExportBundleSchema = z.object({
  schemaVersion: z.literal(1),
  exportKind: z.literal('plaintext'),
  exportedAt: IsoTimestampSchema,
  masterProfile: MasterProfileSchema.nullable(),
  jobPreferences: JobPreferencesSchema.nullable(),
  resumes: z.array(ResumeRecordSchema).default([]),
  customAnswers: z.array(CustomAnswerSchema).default([]),
  learnedMappings: z.array(LearnedFieldMappingSchema).default([]),
  trackedApplications: z.array(TrackedApplicationSchema).default([]),
});
export type PlaintextExportBundle = z.infer<typeof PlaintextExportBundleSchema>;
