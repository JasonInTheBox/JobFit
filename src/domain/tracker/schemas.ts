import { z } from 'zod';
import { IsoDateSchema, IsoTimestampSchema } from '../shared/primitives';

export const ApplicationStatusSchema = z.enum([
  'saved',
  'applied',
  'interviewing',
  'offer',
  'rejected',
  'withdrawn',
]);
export type ApplicationStatus = z.infer<typeof ApplicationStatusSchema>;

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  saved: 'Saved',
  applied: 'Applied',
  interviewing: 'Interviewing',
  offer: 'Offer',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};

/**
 * Only permit standard http(s) URLs so untrusted schemes (`javascript:`, `data:`)
 * can never be stored or rendered as clickable links in the Application Tracker.
 */
export function isSafeHttpUrl(raw: string | undefined | null): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const SafeHttpUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((v) => isSafeHttpUrl(v), {
    message: 'Posting URL must be a valid http:// or https:// URL.',
  });

export const TrackedApplicationSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  id: z.string().min(1).max(120),
  title: z.string().trim().min(1, 'Job title is required.').max(200),
  company: z.string().trim().max(200).default(''),
  location: z.string().trim().max(200).optional(),
  workArrangement: z.enum(['remote', 'hybrid', 'onsite', 'unknown']).default('unknown'),
  sourceUrl: SafeHttpUrlSchema.optional(),
  platform: z.string().trim().max(60).default('generic'),
  status: ApplicationStatusSchema.default('saved'),
  resumeId: z.string().min(1).nullable().default(null),
  resumeName: z.string().max(200).nullable().default(null),
  resumeFitScore: z.number().min(0).max(100).nullable().default(null),
  resumeFitRange: z
    .tuple([z.number().min(0).max(100), z.number().min(0).max(100)])
    .nullable()
    .default(null),
  candidateFitScore: z.number().min(0).max(100).nullable().default(null),
  preferenceFitScore: z.number().min(0).max(100).nullable().default(null),
  eligibilityStatus: z
    .enum(['no_known_conflicts', 'potential_conflict_review', 'confirmed_conflict'])
    .default('no_known_conflicts'),
  compensationSummary: z.string().trim().max(120).optional(),
  applyByDate: IsoDateSchema.optional(),
  notes: z.string().max(4000).default(''),
  savedAt: IsoTimestampSchema,
  appliedAt: IsoTimestampSchema.optional(),
  updatedAt: IsoTimestampSchema,
});
export type TrackedApplication = z.infer<typeof TrackedApplicationSchema>;

export interface TrackerSummaryStats {
  total: number;
  byStatus: Record<ApplicationStatus, number>;
  averageResumeFit: number | null;
}

export function computeTrackerStats(entries: readonly TrackedApplication[]): TrackerSummaryStats {
  const byStatus: Record<ApplicationStatus, number> = {
    saved: 0,
    applied: 0,
    interviewing: 0,
    offer: 0,
    rejected: 0,
    withdrawn: 0,
  };

  let scoreSum = 0;
  let scoreCount = 0;

  for (const entry of entries) {
    byStatus[entry.status] += 1;
    if (entry.resumeFitScore !== null) {
      scoreSum += entry.resumeFitScore;
      scoreCount += 1;
    } else if (entry.resumeFitRange !== null) {
      scoreSum += (entry.resumeFitRange[0] + entry.resumeFitRange[1]) / 2;
      scoreCount += 1;
    }
  }

  return {
    total: entries.length,
    byStatus,
    averageResumeFit: scoreCount > 0 ? Math.round(scoreSum / scoreCount) : null,
  };
}

export function filterTrackedApplications(
  entries: readonly TrackedApplication[],
  options: { status?: ApplicationStatus | 'all'; query?: string },
): TrackedApplication[] {
  const statusFilter = options.status ?? 'all';
  const needle = (options.query ?? '').trim().toLowerCase();

  return entries.filter((entry) => {
    if (statusFilter !== 'all' && entry.status !== statusFilter) {
      return false;
    }
    if (!needle) return true;
    const haystack = [
      entry.title,
      entry.company,
      entry.location ?? '',
      entry.resumeName ?? '',
      entry.notes,
      entry.platform,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(needle);
  });
}

export function normalizeUrlForDedupe(raw: string | undefined | null): string | null {
  if (!raw || !isSafeHttpUrl(raw)) return null;
  try {
    const parsed = new URL(raw.trim());
    // Strip hash and trailing slash for reliable matching across revisits.
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return `${parsed.origin.toLowerCase()}${pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

/**
 * Neutralizes spreadsheet formula injection (CSV/Excel cells starting with
 * `=`, `+`, `-`, `@`, `\t`, `\r`) and escapes per RFC-4180.
 */
function escapeSafeCsvCell(raw: string | number | null | undefined): string {
  const str = raw === null || raw === undefined ? '' : String(raw);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function serializeTrackedApplicationsToCsv(entries: readonly TrackedApplication[]): string {
  const headers = [
    'Title',
    'Company',
    'Status',
    'Location',
    'Work Arrangement',
    'Platform',
    'Resume Used',
    'Resume Fit',
    'Candidate Fit',
    'Preference Fit',
    'Eligibility',
    'Compensation',
    'Apply By',
    'Posting URL',
    'Saved At',
    'Applied At',
    'Notes',
  ];

  const rows = entries.map((e) => {
    const resumeFitDisplay =
      e.resumeFitScore !== null
        ? `${e.resumeFitScore}%`
        : e.resumeFitRange
          ? `${e.resumeFitRange[0]}-${e.resumeFitRange[1]}%`
          : '';
    return [
      e.title,
      e.company,
      APPLICATION_STATUS_LABELS[e.status],
      e.location ?? '',
      e.workArrangement === 'unknown' ? '' : e.workArrangement,
      e.platform,
      e.resumeName ?? '',
      resumeFitDisplay,
      e.candidateFitScore !== null ? `${e.candidateFitScore}%` : '',
      e.preferenceFitScore !== null ? `${e.preferenceFitScore}%` : '',
      e.eligibilityStatus,
      e.compensationSummary ?? '',
      e.applyByDate ?? '',
      e.sourceUrl ?? '',
      e.savedAt,
      e.appliedAt ?? '',
      e.notes,
    ]
      .map(escapeSafeCsvCell)
      .join(',');
  });

  return [headers.join(','), ...rows].join('\r\n');
}
