import { z } from 'zod';

export const ControlKindSchema = z.enum([
  'text',
  'textarea',
  'select',
  'radio_group',
  'checkbox',
  'combobox',
  'file_upload',
]);
export type ControlKind = z.infer<typeof ControlKindSchema>;

export const FormSectionKindSchema = z.enum(['general', 'experience', 'education']);
export type FormSectionKind = z.infer<typeof FormSectionKindSchema>;

export const CanonicalProfileFieldSchema = z.enum([
  'identity.firstName',
  'identity.middleName',
  'identity.lastName',
  'identity.preferredName',
  'identity.fullName',
  'identity.pronouns',
  'contact.email',
  'contact.phoneCountryCode',
  'contact.phone',
  'contact.phoneDeviceType',
  'contact.addressLine1',
  'contact.addressLine2',
  'contact.city',
  'contact.stateOrProvince',
  'contact.postalCode',
  'contact.country',
  'contact.locationFull',
  'links.linkedin',
  'links.github',
  'links.portfolio',
  'links.other',
  'preferences.willingToRelocate',
  'preferences.availabilityDate',
  'preferences.noticePeriod',
  'preferences.salaryExpectation',
  'preferences.workAuthorized',
  'preferences.requiresSponsorship',
  'preferences.workAuthStatus',
  'preferences.exportControlEligible',
  'preferences.securityClearance',
  'preferences.referralSource',
  'preferences.referrerName',
  'preferences.previouslyEmployed',
  'preferences.meetsMinimumAge',
  'experience.company',
  'experience.title',
  'experience.location',
  'experience.description',
  'experience.isCurrent',
  'experience.startDate',
  'experience.endDate',
  'experience.startMonth',
  'experience.startYear',
  'experience.endMonth',
  'experience.endYear',
  'experience.yearsTotal',
  'education.institution',
  'education.degree',
  'education.fieldOfStudy',
  'education.gpa',
  'education.startDate',
  'education.endDate',
  'education.startMonth',
  'education.startYear',
  'education.endMonth',
  'education.endYear',
]);
export type CanonicalProfileField = z.infer<typeof CanonicalProfileFieldSchema>;

export const SelectOptionSchema = z.object({
  value: z.string(),
  label: z.string(),
});
export type SelectOption = z.infer<typeof SelectOptionSchema>;

export const ScannedFieldMetadataSchema = z.object({
  fieldId: z.string().min(1),
  frameId: z.number().int().nonnegative(),
  frameOrigin: z.string().min(1),
  controlKind: ControlKindSchema,
  tagName: z.string().min(1),
  inputType: z.string(),
  nameAttr: z.string(),
  idAttr: z.string(),
  automationId: z.string().optional().default(''),
  acceptAttr: z.string().optional().default(''),
  autocompleteAttr: z.string(),
  labelText: z.string(),
  placeholder: z.string(),
  ariaLabel: z.string(),
  surroundingText: z.string(),
  sectionHeading: z.string(),
  sectionKind: FormSectionKindSchema.optional().default('general'),
  sectionIndex: z.number().int().nonnegative().optional().default(0),
  inShadowDom: z.boolean().optional().default(false),
  options: z.array(SelectOptionSchema).default([]),
  required: z.boolean(),
  currentValue: z.string(),
  checked: z.boolean().optional(),
  formActionOrigin: z.string(),
});
export type ScannedFieldMetadata = z.infer<typeof ScannedFieldMetadataSchema>;

export const FormScanResultSchema = z.object({
  tabId: z.number().int().positive().optional(),
  documentSessionToken: z.string().min(1),
  pageUrl: z.string(),
  pageOrigin: z.string(),
  frameId: z.number().int().nonnegative(),
  frameOrigin: z.string(),
  scannedAt: z.iso.datetime(),
  fields: z.array(ScannedFieldMetadataSchema),
});
export type FormScanResult = z.infer<typeof FormScanResultSchema>;

export const FileAttachmentPayloadSchema = z.object({
  fileName: z.string().min(1).max(200),
  mimeType: z.literal('application/pdf'),
  // Cap base64 payload (~10 MB binary PDF max)
  bytesBase64: z.string().min(1).max(14_000_000),
});
export type FileAttachmentPayload = z.infer<typeof FileAttachmentPayloadSchema>;

export const AutofillApprovedWriteSchema = z.object({
  fieldId: z.string().min(1),
  controlKind: ControlKindSchema,
  value: z.string(),
  expectedCurrentValue: z.string(),
  expectedChecked: z.boolean().optional(),
  fileAttachment: FileAttachmentPayloadSchema.optional(),
});
export type AutofillApprovedWrite = z.infer<typeof AutofillApprovedWriteSchema>;

export const AutofillFieldResultSchema = z.object({
  fieldId: z.string().min(1),
  status: z.enum(['VERIFIED', 'MISMATCH', 'SKIPPED', 'STALE', 'FAILED']),
  reason: z.string().optional(),
});
export type AutofillFieldResult = z.infer<typeof AutofillFieldResultSchema>;

export const AutofillExecutionReportSchema = z.object({
  documentSessionToken: z.string().min(1),
  frameId: z.number().int().nonnegative(),
  frameOrigin: z.string(),
  results: z.array(AutofillFieldResultSchema),
  undoAvailable: z.boolean(),
  submitGuardActive: z.boolean().optional(),
});
export type AutofillExecutionReport = z.infer<typeof AutofillExecutionReportSchema>;

export interface AutofillPlannedAction {
  fieldId: string;
  frameId: number;
  frameOrigin: string;
  formActionOrigin?: string;
  crossOriginFormAction?: boolean;
  controlKind: ControlKind;
  label: string;
  sectionHeading: string;
  sectionKind: FormSectionKind;
  sectionIndex: number;
  nameAttr: string;
  autocompleteAttr: string;
  inputType: string;
  options: SelectOption[];
  targetKind: 'profile_field' | 'custom_answer' | 'resume_attachment' | 'blocked' | 'unknown';
  targetKey: string | null;
  proposedValue: string;
  currentValue: string;
  currentChecked?: boolean;
  valueSource: string;
  confidence: 'high' | 'medium' | 'low';
  classificationTier:
    | 'safety_denylist'
    | 'platform_rule'
    | 'autocomplete'
    | 'site_learned'
    | 'global_learned'
    | 'alias_dictionary'
    | 'custom_answer'
    | 'semantic_custom_answer'
    | 'ai_classification'
    | 'unclassified';
  reason: string;
  requiresConfirmation: boolean;
  skipByDefault: boolean;
  skipReason?: 'EXISTING_VALUE' | 'PROHIBITED_FIELD' | 'NO_VERIFIED_VALUE' | 'UNCLASSIFIED';
  approved: boolean;
}
