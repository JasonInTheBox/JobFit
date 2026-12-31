import { z } from 'zod';

const ISO_DATE_RE = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;

/**
 * Validates YYYY, YYYY-MM, or YYYY-MM-DD with real calendar checks
 * (rejecting invalid months/days such as 2025-02-31 or 2025-99-99).
 */
export function isValidIsoPartialDate(value: string): boolean {
  const match = ISO_DATE_RE.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = match[2] !== undefined ? Number(match[2]) : null;
  const day = match[3] !== undefined ? Number(match[3]) : null;

  if (year < 1900 || year > 2100) return false;
  if (month !== null && (month < 1 || month > 12)) return false;

  if (month !== null && day !== null) {
    const dt = new Date(Date.UTC(year, month - 1, day));
    return (
      dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day
    );
  }

  return true;
}

export const IsoDateSchema = z
  .string()
  .refine(isValidIsoPartialDate, 'Expected a valid calendar date (YYYY, YYYY-MM, or YYYY-MM-DD)');

export const IsoTimestampSchema = z.iso.datetime();

export const NonEmptyStringSchema = z.string().trim().min(1);

/**
 * Restricts URLs strictly to http:// and https:// schemes to prevent
 * javascript: or data: XSS vectors when rendering imported or scraped links.
 */
export const SafeHttpUrlSchema = z
  .string()
  .trim()
  .pipe(
    z.url().refine((value) => {
      try {
        const protocol = new URL(value).protocol;
        return protocol === 'https:' || protocol === 'http:';
      } catch {
        return false;
      }
    }, 'Only http:// and https:// URLs are permitted'),
  );

export const OptionalSafeHttpUrlSchema = z.union([SafeHttpUrlSchema, z.literal('')]).optional();

export const EvidenceProvenanceSchema = z.enum([
  'explicit_skill',
  'demonstrated_in_experience',
  'currently_learning',
  'user_confirmed',
  'ai_unverified',
]);
export type EvidenceProvenance = z.infer<typeof EvidenceProvenanceSchema>;

export const EvidenceSectionSchema = z.enum([
  'summary',
  'experience',
  'education',
  'skills',
  'projects',
  'certifications',
  'licenses',
  'languages',
  'achievements',
  'other',
]);
export type EvidenceSection = z.infer<typeof EvidenceSectionSchema>;

export const EvidenceRecordSchema = z.object({
  id: NonEmptyStringSchema,
  sourceKind: z.enum(['resume', 'master_profile']),
  sourceId: NonEmptyStringSchema,
  section: EvidenceSectionSchema,
  entryId: z.string().trim().min(1).optional(),
  pageNumber: z.number().int().positive().optional(),
  excerpt: NonEmptyStringSchema,
  provenance: EvidenceProvenanceSchema,
  verifiedByUser: z.boolean(),
  updatedAt: IsoTimestampSchema,
});
export type EvidenceRecord = z.infer<typeof EvidenceRecordSchema>;
