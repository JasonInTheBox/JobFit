import { z } from 'zod';
import {
  EvidenceProvenanceSchema,
  EvidenceRecordSchema,
  IsoDateSchema,
  IsoTimestampSchema,
  NonEmptyStringSchema,
  OptionalSafeHttpUrlSchema,
  SafeHttpUrlSchema,
} from '../shared/primitives';

export const LinkSchema = z.object({
  id: NonEmptyStringSchema,
  label: NonEmptyStringSchema,
  url: SafeHttpUrlSchema,
});
export type ProfileLink = z.infer<typeof LinkSchema>;

export const SkillRecordSchema = z.object({
  id: NonEmptyStringSchema,
  name: NonEmptyStringSchema,
  normalizedKey: NonEmptyStringSchema,
  category: z.string().trim().optional(),
  provenance: EvidenceProvenanceSchema,
  yearsOfExperience: z.number().min(0).max(70).optional(),
  evidenceIds: z.array(NonEmptyStringSchema).default([]),
});
export type SkillRecord = z.infer<typeof SkillRecordSchema>;

export const EmploymentTypeSchema = z.enum([
  'full_time',
  'part_time',
  'contract',
  'internship',
  'freelance',
  'other',
]);
export type EmploymentType = z.infer<typeof EmploymentTypeSchema>;

export const ExperienceItemSchema = z.object({
  id: NonEmptyStringSchema,
  company: NonEmptyStringSchema,
  title: NonEmptyStringSchema,
  location: z.string().trim().optional(),
  employmentType: EmploymentTypeSchema.optional(),
  startDate: IsoDateSchema,
  endDate: IsoDateSchema.optional(),
  isCurrent: z.boolean().default(false),
  summary: z.string().trim().optional(),
  highlights: z.array(NonEmptyStringSchema).default([]),
  skillsUsed: z.array(NonEmptyStringSchema).default([]),
  evidenceIds: z.array(NonEmptyStringSchema).default([]),
});
export type ExperienceItem = z.infer<typeof ExperienceItemSchema>;

export const DegreeLevelSchema = z.enum([
  'high_school',
  'associate',
  'bachelor',
  'master',
  'doctorate',
  'bootcamp',
  'other',
]);
export type DegreeLevel = z.infer<typeof DegreeLevelSchema>;

export const EducationItemSchema = z.object({
  id: NonEmptyStringSchema,
  institution: NonEmptyStringSchema,
  degree: z.string().trim().optional(),
  degreeLevel: DegreeLevelSchema.optional(),
  fieldOfStudy: z.string().trim().optional(),
  startDate: IsoDateSchema.optional(),
  endDate: IsoDateSchema.optional(),
  gpa: z.string().trim().optional(),
  honors: z.array(NonEmptyStringSchema).default([]),
  evidenceIds: z.array(NonEmptyStringSchema).default([]),
});
export type EducationItem = z.infer<typeof EducationItemSchema>;

export const ProjectItemSchema = z.object({
  id: NonEmptyStringSchema,
  name: NonEmptyStringSchema,
  role: z.string().trim().optional(),
  url: OptionalSafeHttpUrlSchema,
  startDate: IsoDateSchema.optional(),
  endDate: IsoDateSchema.optional(),
  description: z.string().trim().optional(),
  highlights: z.array(NonEmptyStringSchema).default([]),
  skillsUsed: z.array(NonEmptyStringSchema).default([]),
  evidenceIds: z.array(NonEmptyStringSchema).default([]),
});
export type ProjectItem = z.infer<typeof ProjectItemSchema>;

export const CredentialItemSchema = z.object({
  id: NonEmptyStringSchema,
  kind: z.enum(['certification', 'license']),
  name: NonEmptyStringSchema,
  issuer: z.string().trim().optional(),
  credentialId: z.string().trim().optional(),
  issuedDate: IsoDateSchema.optional(),
  expirationDate: IsoDateSchema.optional(),
  jurisdiction: z.string().trim().optional(),
  evidenceIds: z.array(NonEmptyStringSchema).default([]),
});
export type CredentialItem = z.infer<typeof CredentialItemSchema>;

export const LanguageItemSchema = z.object({
  id: NonEmptyStringSchema,
  language: NonEmptyStringSchema,
  proficiency: z.enum(['basic', 'conversational', 'professional', 'fluent', 'native']),
});
export type LanguageItem = z.infer<typeof LanguageItemSchema>;

export const PhoneDeviceTypeSchema = z.enum(['mobile', 'home', 'work']);
export type PhoneDeviceType = z.infer<typeof PhoneDeviceTypeSchema>;

const FORBIDDEN_CUSTOM_FIELD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const CustomFieldsRecordSchema = z
  .record(
    z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine((k) => !FORBIDDEN_CUSTOM_FIELD_KEYS.has(k), 'Reserved key name is not permitted'),
    z.string().trim().max(300),
  )
  .default({});

export const MasterProfileSchema = z.object({
  schemaVersion: z.literal(1),
  identity: z.object({
    firstName: z.string().trim().default(''),
    middleName: z.string().trim().optional(),
    lastName: z.string().trim().default(''),
    preferredName: z.string().trim().optional(),
    pronouns: z.string().trim().max(60).optional(),
  }),
  contact: z.object({
    email: z
      .string()
      .trim()
      .pipe(z.union([z.email(), z.literal('')]))
      .optional(),
    phoneCountryCode: z.string().trim().max(10).optional(),
    phone: z.string().trim().optional(),
    phoneDeviceType: PhoneDeviceTypeSchema.optional(),
    addressLine1: z.string().trim().optional(),
    addressLine2: z.string().trim().optional(),
    city: z.string().trim().optional(),
    stateOrProvince: z.string().trim().optional(),
    postalCode: z.string().trim().optional(),
    country: z.string().trim().optional(),
  }),
  links: z.object({
    linkedin: OptionalSafeHttpUrlSchema,
    github: OptionalSafeHttpUrlSchema,
    portfolio: OptionalSafeHttpUrlSchema,
    other: z.array(LinkSchema).default([]),
  }),
  summary: z.string().trim().optional(),
  education: z.array(EducationItemSchema).default([]),
  experience: z.array(ExperienceItemSchema).default([]),
  projects: z.array(ProjectItemSchema).default([]),
  skills: z.array(SkillRecordSchema).default([]),
  credentials: z.array(CredentialItemSchema).default([]),
  languages: z.array(LanguageItemSchema).default([]),
  achievements: z.array(NonEmptyStringSchema).default([]),
  customFields: CustomFieldsRecordSchema,
  evidence: z.array(EvidenceRecordSchema).default([]),
  updatedAt: IsoTimestampSchema,
});
export type MasterProfile = z.infer<typeof MasterProfileSchema>;

export const SeniorityLevelSchema = z.enum([
  'intern',
  'entry',
  'mid',
  'senior',
  'lead',
  'manager',
  'director',
  'executive',
]);
export type SeniorityLevel = z.infer<typeof SeniorityLevelSchema>;

export const CompensationPreferenceSchema = z
  .object({
    currency: z.string().trim().length(3).default('USD'),
    period: z.enum(['annual', 'monthly', 'hourly']).default('annual'),
    minimum: z.number().nonnegative().optional(),
    preferred: z.number().nonnegative().optional(),
  })
  .refine((c) => c.minimum === undefined || c.preferred === undefined || c.preferred >= c.minimum, {
    message: 'preferred compensation must be greater than or equal to minimum compensation',
    path: ['preferred'],
  });

export const WorkAuthorizationSchema = z.object({
  countryCode: z
    .string()
    .trim()
    .regex(/^[A-Z]{2}$/, 'Expected uppercase 2-letter ISO country code (e.g. US, CA, GB)'),
  authorized: z.boolean(),
  requiresSponsorship: z.boolean().optional(),
  visaOrStatusType: z.string().trim().max(80).optional(),
  exportControlEligible: z.enum(['yes', 'no', 'unspecified']).optional(),
});

export const SecurityClearanceLevelSchema = z.enum([
  'none',
  'public_trust',
  'secret',
  'top_secret',
  'ts_sci',
  'ts_sci_ci_poly',
  'ts_sci_full_poly',
  'doe_l',
  'doe_q',
  'other',
]);
export type SecurityClearanceLevel = z.infer<typeof SecurityClearanceLevelSchema>;

export const SecurityClearanceStatusSchema = z.enum([
  'active',
  'inactive_reinstatable',
  'expired',
  'eligible_willing',
  'not_eligible',
]);
export type SecurityClearanceStatus = z.infer<typeof SecurityClearanceStatusSchema>;

export const SecurityClearancePreferenceSchema = z.object({
  level: SecurityClearanceLevelSchema.default('none'),
  status: SecurityClearanceStatusSchema.default('eligible_willing'),
});
export type SecurityClearancePreference = z.infer<typeof SecurityClearancePreferenceSchema>;

export const SECURITY_CLEARANCE_LEVEL_LABELS: Record<SecurityClearanceLevel, string> = {
  none: 'None',
  public_trust: 'Public Trust',
  secret: 'Secret',
  top_secret: 'Top Secret',
  ts_sci: 'TS/SCI',
  ts_sci_ci_poly: 'TS/SCI w/ CI Polygraph',
  ts_sci_full_poly: 'TS/SCI w/ Full-Scope Polygraph',
  doe_l: 'DOE L',
  doe_q: 'DOE Q',
  other: 'Other',
};

export const SECURITY_CLEARANCE_STATUS_LABELS: Record<SecurityClearanceStatus, string> = {
  active: 'Active',
  inactive_reinstatable: 'Inactive / Reinstatable',
  expired: 'Expired',
  eligible_willing: 'Eligible / Willing to Obtain',
  not_eligible: 'Not Eligible',
};

export const NoticePeriodSchema = z.enum([
  'immediate',
  '1_week',
  '2_weeks',
  '30_days',
  '60_days',
  '90_days',
  'flexible',
  'unspecified',
]);
export type NoticePeriod = z.infer<typeof NoticePeriodSchema>;

export const NOTICE_PERIOD_LABELS: Record<NoticePeriod, string> = {
  immediate: 'Immediate',
  '1_week': '1 week',
  '2_weeks': '2 weeks',
  '30_days': '30 days',
  '60_days': '60 days',
  '90_days': '90 days',
  flexible: 'Flexible',
  unspecified: 'Unspecified',
};

export const ShiftAvailabilitySchema = z.enum(['day', 'evening', 'night', 'weekends', 'flexible']);
export type ShiftAvailability = z.infer<typeof ShiftAvailabilitySchema>;

export const TargetExperienceYearsSchema = z
  .object({
    min: z.number().int().min(0).max(30),
    // `null` represents an open-ended upper bound (e.g. "15+ years").
    max: z.number().int().min(0).max(30).nullable(),
  })
  .refine((r) => r.max === null || r.max >= r.min, {
    message: 'maximum target years must be greater than or equal to minimum years',
    path: ['max'],
  });
export type TargetExperienceYears = z.infer<typeof TargetExperienceYearsSchema>;

export const JobPreferencesSchema = z.object({
  schemaVersion: z.literal(1),
  targetTitles: z.array(NonEmptyStringSchema).default([]),
  targetIndustries: z.array(NonEmptyStringSchema).default([]),
  seniorityLevels: z.array(SeniorityLevelSchema).default([]),
  targetExperienceYears: TargetExperienceYearsSchema.optional(),
  employmentTypes: z
    .array(z.enum(['full_time', 'part_time', 'contract', 'internship']))
    .default([]),
  compensation: CompensationPreferenceSchema.optional(),
  preferredLocations: z.array(NonEmptyStringSchema).default([]),
  workArrangements: z.array(z.enum(['remote', 'hybrid', 'onsite'])).default([]),
  willingToRelocate: z.enum(['yes', 'no', 'conditional', 'unspecified']).default('unspecified'),
  // Sensitive eligibility fields — NEVER inferred automatically from a resume.
  workAuthorization: z.array(WorkAuthorizationSchema).default([]),
  securityClearance: SecurityClearancePreferenceSchema.optional(),
  meetsMinimumAge: z.enum(['yes', 'no', 'unspecified']).default('unspecified'),
  hasValidDriversLicense: z.enum(['yes', 'no', 'unspecified']).default('unspecified'),
  shiftAvailability: z.array(ShiftAvailabilitySchema).default([]),
  maxTravelPercent: z.number().min(0).max(100).optional(),
  availabilityDate: IsoDateSchema.optional(),
  noticePeriod: NoticePeriodSchema.default('unspecified'),
  defaultReferralSource: z.string().trim().max(120).optional(),
  defaultReferrerName: z.string().trim().max(120).optional(),
  previouslyEmployedDefault: z.enum(['no', 'yes', 'unspecified']).default('unspecified'),
  updatedAt: IsoTimestampSchema,
});
export type JobPreferences = z.infer<typeof JobPreferencesSchema>;

export function createEmptyMasterProfile(now = new Date().toISOString()): MasterProfile {
  return MasterProfileSchema.parse({
    schemaVersion: 1,
    identity: { firstName: '', lastName: '' },
    contact: {},
    links: { other: [] },
    updatedAt: now,
  });
}

export function createEmptyJobPreferences(now = new Date().toISOString()): JobPreferences {
  return JobPreferencesSchema.parse({
    schemaVersion: 1,
    updatedAt: now,
  });
}
