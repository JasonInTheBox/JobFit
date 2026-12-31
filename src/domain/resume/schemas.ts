import { z } from 'zod';
import {
  CredentialItemSchema,
  EducationItemSchema,
  ExperienceItemSchema,
  LanguageItemSchema,
  ProjectItemSchema,
  SkillRecordSchema,
} from '../profile/schemas';
import {
  EvidenceRecordSchema,
  IsoTimestampSchema,
  NonEmptyStringSchema,
} from '../shared/primitives';

export const ResumeOriginalFileRefSchema = z.object({
  blobId: NonEmptyStringSchema,
  fileName: NonEmptyStringSchema,
  mimeType: NonEmptyStringSchema,
  byteLength: z.number().int().nonnegative(),
});
export type ResumeOriginalFileRef = z.infer<typeof ResumeOriginalFileRefSchema>;

export const ResumeStructuredSchema = z.object({
  summary: z.string().trim().optional(),
  education: z.array(EducationItemSchema).default([]),
  experience: z.array(ExperienceItemSchema).default([]),
  projects: z.array(ProjectItemSchema).default([]),
  skills: z.array(SkillRecordSchema).default([]),
  credentials: z.array(CredentialItemSchema).default([]),
  languages: z.array(LanguageItemSchema).default([]),
  achievements: z.array(NonEmptyStringSchema).default([]),
});
export type ResumeStructured = z.infer<typeof ResumeStructuredSchema>;

export const ResumeRecordSchema = z.object({
  schemaVersion: z.literal(1),
  id: NonEmptyStringSchema,
  name: NonEmptyStringSchema,
  sourceFormat: z.enum(['pdf', 'docx', 'plain_text', 'manual', 'json_import']),
  originalFileRef: ResumeOriginalFileRefSchema.optional(),
  extractedText: z.string(),
  pageCount: z.number().int().positive().optional(),
  extractionWarnings: z.array(z.string()).default([]),
  // Strictly resume-scoped qualifications and evidence (distinct from Master Profile).
  structured: ResumeStructuredSchema,
  evidence: z.array(EvidenceRecordSchema).default([]),
  createdAt: IsoTimestampSchema,
  updatedAt: IsoTimestampSchema,
});
export type ResumeRecord = z.infer<typeof ResumeRecordSchema>;
