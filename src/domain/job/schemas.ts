import { z } from 'zod';
import { DegreeLevelSchema, SecurityClearanceLevelSchema } from '../profile/schemas';
import {
  IsoDateSchema,
  IsoTimestampSchema,
  NonEmptyStringSchema,
  SafeHttpUrlSchema,
} from '../shared/primitives';

export const RequirementCategorySchema = z.enum([
  'required_skills',
  'experience_responsibilities',
  'preferred_qualifications',
  'education_certifications',
  'other_required',
  'eligibility',
]);
export type RequirementCategory = z.infer<typeof RequirementCategorySchema>;

export const UnscoredContextKindSchema = z.enum(['soft_signal', 'role_duty', 'routine_practice']);
export type UnscoredContextKind = z.infer<typeof UnscoredContextKindSchema>;

export const UnscoredJobContextItemSchema = z.object({
  id: NonEmptyStringSchema,
  kind: UnscoredContextKindSchema,
  label: NonEmptyStringSchema,
  sourceText: NonEmptyStringSchema,
  reason: NonEmptyStringSchema,
});
export type UnscoredJobContextItem = z.infer<typeof UnscoredJobContextItemSchema>;

export const RequirementPrioritySchema = z.enum(['required', 'preferred', 'unspecified']);
export type RequirementPriority = z.infer<typeof RequirementPrioritySchema>;

export const RequirementConstraintsSchema = z.object({
  minYearsExperience: z.number().min(0).max(50).optional(),
  requiredDegreeLevel: DegreeLevelSchema.optional(),
  requiredSkillKeys: z.array(NonEmptyStringSchema).default([]),
  requiredCredentialNames: z.array(NonEmptyStringSchema).default([]),
  locationConstraint: z.string().trim().optional(),
  workAuthCountry: z
    .string()
    .trim()
    .regex(/^[A-Z]{2}$/)
    .optional(),
  sponsorshipProhibited: z.boolean().optional(),
  requiredClearanceLevel: SecurityClearanceLevelSchema.optional(),
  clearanceMustBeActive: z.boolean().optional(),
  exportControlRequired: z.boolean().optional(),
  minimumAgeRequired: z.number().int().min(16).max(25).optional(),
  driversLicenseRequired: z.boolean().optional(),
  maxTravelPercent: z.number().min(0).max(100).optional(),
});
export type RequirementConstraints = z.infer<typeof RequirementConstraintsSchema>;

export const AtomicRequirementSchema = z.object({
  id: NonEmptyStringSchema,
  sourceText: NonEmptyStringSchema,
  normalizedDescription: NonEmptyStringSchema,
  category: RequirementCategorySchema,
  priority: RequirementPrioritySchema,
  constraints: RequirementConstraintsSchema.default({
    requiredSkillKeys: [],
    requiredCredentialNames: [],
  }),
  sourceLocation: z.string().trim().optional(),
});
export type AtomicRequirement = z.infer<typeof AtomicRequirementSchema>;

export const JobCompensationSchema = z.object({
  currency: z.string().trim().length(3).optional(),
  period: z.enum(['annual', 'monthly', 'hourly']).default('annual'),
  minAmount: z.number().nonnegative().optional(),
  maxAmount: z.number().nonnegative().optional(),
  rawText: z.string().trim().optional(),
});
export type JobCompensation = z.infer<typeof JobCompensationSchema>;

export const JobSnapshotSchema = z.object({
  schemaVersion: z.literal(1),
  id: NonEmptyStringSchema,
  sourceUrl: SafeHttpUrlSchema.optional(),
  platform: z.enum([
    'generic',
    'greenhouse',
    'lever',
    'ashby',
    'workday',
    'linkedin',
    'indeed',
    'smartrecruiters',
    'workable',
    'rippling',
    'bamboohr',
    'icims',
    'taleo',
    'oracle_hcm',
    'jobvite',
    'wellfound',
    'handshake',
    'glassdoor',
    'builtin',
    'manual',
  ]),
  extractionMethod: z.enum([
    'json_ld',
    'platform_adapter',
    'semantic_dom',
    'visible_text',
    'selection',
    'manual_paste',
  ]),
  title: z.string().trim().optional(),
  company: z.string().trim().optional(),
  location: z.string().trim().optional(),
  industry: z.string().trim().optional(),
  workArrangement: z.enum(['remote', 'hybrid', 'onsite', 'unknown']).default('unknown'),
  employmentType: z
    .enum(['full_time', 'part_time', 'contract', 'internship', 'unknown'])
    .default('unknown'),
  seniority: z.string().trim().optional(),
  travelPercent: z.number().min(0).max(100).optional(),
  applyByDate: IsoDateSchema.optional(),
  compensation: JobCompensationSchema.optional(),
  rawDescription: z.string(),
  requirements: z.array(AtomicRequirementSchema).default([]),
  unscoredContext: z.array(UnscoredJobContextItemSchema).optional(),
  extractionWarnings: z.array(z.string()).default([]),
  extractedAt: IsoTimestampSchema,
});
export type JobSnapshot = z.infer<typeof JobSnapshotSchema>;
