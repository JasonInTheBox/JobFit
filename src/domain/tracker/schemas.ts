import { z } from 'zod';
import { IsoTimestampSchema } from '../shared/primitives';

export const StrictCalendarDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD calendar date format.')
  .refine((val) => parseIsoDateUtcMs(val) !== null, {
    message: 'Enter a valid calendar date between 1900 and 2100.',
  });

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
  applyByDate: StrictCalendarDateSchema.optional(),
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
  options: {
    status?: ApplicationStatus | 'all';
    query?: string;
    dueSoonOnly?: boolean;
    withinDays?: number;
    todayLocalIso?: string;
  },
): TrackedApplication[] {
  const statusFilter = options.status ?? 'all';
  const needle = (options.query ?? '').trim().toLowerCase();
  const dueSoonOnly = options.dueSoonOnly ?? false;

  return entries.filter((entry) => {
    if (statusFilter !== 'all' && entry.status !== statusFilter) {
      return false;
    }
    if (
      dueSoonOnly &&
      !isApplicationDueSoon(entry, options.withinDays ?? 7, options.todayLocalIso)
    ) {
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

export type TrackerSortMode = 'updated_desc' | 'apply_by_asc' | 'fit_desc';

const ACTIVE_DEADLINE_STATUSES = new Set<ApplicationStatus>(['saved', 'applied', 'interviewing']);

function getLocalTodayIso(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseIsoDateUtcMs(isoDate: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

/**
 * Returns the integer number of calendar days from today (local date) until
 * `applyByDate`, or `null` if missing/invalid. Negative means past deadline.
 */
export function getApplicationDeadlineDays(
  applyByDate: string | undefined,
  todayLocalIso?: string,
): number | null {
  if (!applyByDate) return null;
  const targetMs = parseIsoDateUtcMs(applyByDate);
  const todayMs = parseIsoDateUtcMs(todayLocalIso ?? getLocalTodayIso());
  if (targetMs === null || todayMs === null) return null;
  return Math.round((targetMs - todayMs) / 86_400_000);
}

/**
 * Returns true if the application is still active (`saved`, `applied`, or
 * `interviewing`) and has a valid deadline between today and `withinDays` ahead.
 */
export function isApplicationDueSoon(
  entry: TrackedApplication,
  withinDays = 7,
  todayLocalIso?: string,
): boolean {
  if (!ACTIVE_DEADLINE_STATUSES.has(entry.status)) return false;
  const diffDays = getApplicationDeadlineDays(entry.applyByDate, todayLocalIso);
  if (diffDays === null) return false;
  return diffDays >= 0 && diffDays <= withinDays;
}

function getNumericFitScore(entry: TrackedApplication): number | null {
  if (entry.resumeFitScore !== null) return entry.resumeFitScore;
  if (entry.resumeFitRange !== null) {
    return (entry.resumeFitRange[0] + entry.resumeFitRange[1]) / 2;
  }
  return null;
}

export function sortTrackedApplications(
  entries: readonly TrackedApplication[],
  sortMode: TrackerSortMode,
): TrackedApplication[] {
  const copy = [...entries];
  copy.sort((a, b) => {
    if (sortMode === 'apply_by_asc') {
      const aDate = a.applyByDate ?? null;
      const bDate = b.applyByDate ?? null;
      if (aDate && bDate) {
        const cmp = aDate.localeCompare(bDate);
        if (cmp !== 0) return cmp;
      } else if (aDate && !bDate) {
        return -1;
      } else if (!aDate && bDate) {
        return 1;
      }
      return b.updatedAt.localeCompare(a.updatedAt);
    }

    if (sortMode === 'fit_desc') {
      const aScore = getNumericFitScore(a);
      const bScore = getNumericFitScore(b);
      if (aScore !== null && bScore !== null) {
        if (bScore !== aScore) return bScore - aScore;
      } else if (aScore !== null && bScore === null) {
        return -1;
      } else if (aScore === null && bScore !== null) {
        return 1;
      }
      return b.updatedAt.localeCompare(a.updatedAt);
    }

    return b.updatedAt.localeCompare(a.updatedAt);
  });
  return copy;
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
 * Neutralizes spreadsheet formula injection (CSV/Excel/Calc cells starting with
 * leading whitespace + `=`, `+`, `-`, `@`, or control chars `\t`, `\r`, `\n`)
 * and escapes per RFC-4180.
 */
const FORMULA_PREFIX_RE = /^[\t\r\n]|^\s*[=+\-@]/;

function escapeSafeCsvCell(raw: string | number | null | undefined): string {
  const str = raw === null || raw === undefined ? '' : String(raw);
  const safe = FORMULA_PREFIX_RE.test(str) ? `'${str}` : str;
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

export const MAX_CSV_IMPORT_ROWS = 500;
export const MAX_CSV_IMPORT_BYTES = 2 * 1024 * 1024;

export interface CsvImportParseResult {
  applications: TrackedApplication[];
  skippedCount: number;
  truncatedCount: number;
  fatalError?: string;
  errors: string[];
}

/**
 * Unwraps spreadsheet formula-injection neutralization (`'` preceding
 * formula triggers or control characters) written by `escapeSafeCsvCell`.
 */
function unwrapSafeCsvCell(value: string): string {
  if (value.length >= 2 && value.startsWith("'") && FORMULA_PREFIX_RE.test(value.slice(1))) {
    return value.slice(1);
  }
  return value;
}

/**
 * Strict RFC-4180 CSV parser supporting quoted fields, escaped quotes (`""`),
 * and embedded CRLF/LF newlines inside quoted cells.
 * Streams up to `maxRows` non-empty rows to prevent unbounded array allocation
 * on large inputs and rejects malformed/unclosed quotes.
 */
function parseRfc4180CsvRows(
  rawText: string,
  maxStoredRows: number,
): { rows: string[][]; truncatedCount: number; fatalError?: string } {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let truncatedCount = 0;
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let justClosedQuote = false;

  const commitRow = () => {
    row.push(cell);
    cell = '';
    justClosedQuote = false;
    const hasContent = row.some((c) => c.trim().length > 0);
    if (hasContent) {
      if (rows.length < maxStoredRows) {
        rows.push(row);
      } else {
        truncatedCount += 1;
      }
    }
    row = [];
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
          justClosedQuote = true;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (justClosedQuote) {
      if (ch === ',') {
        row.push(cell);
        cell = '';
        justClosedQuote = false;
        continue;
      }
      if (ch === '\r') {
        if (text[i + 1] === '\n') i += 1;
        commitRow();
        continue;
      }
      if (ch === '\n') {
        commitRow();
        continue;
      }
      if (ch === ' ' || ch === '\t') {
        continue;
      }
      return {
        rows: [],
        truncatedCount: 0,
        fatalError: 'Malformed CSV: unexpected character after closing quote.',
      };
    }

    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      commitRow();
    } else if (ch === '\n') {
      commitRow();
    } else {
      cell += ch;
    }
  }

  if (inQuotes) {
    return {
      rows: [],
      truncatedCount: 0,
      fatalError: 'Malformed CSV: unclosed quoted field before end of file.',
    };
  }

  if (cell.length > 0 || row.length > 0) {
    commitRow();
  }

  return { rows, truncatedCount };
}

function normalizeCsvHeader(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function parseCsvStatus(raw: string): ApplicationStatus {
  const norm = raw.trim().toLowerCase();
  if (norm === 'applied' || norm === 'submitted') return 'applied';
  if (norm === 'interviewing' || norm === 'interview' || norm === 'in progress') {
    return 'interviewing';
  }
  if (norm === 'offer' || norm === 'accepted') return 'offer';
  if (norm === 'rejected' || norm === 'declined by employer') return 'rejected';
  if (norm === 'withdrawn' || norm === 'declined') return 'withdrawn';
  return 'saved';
}

function parseCsvWorkArrangement(raw: string): TrackedApplication['workArrangement'] {
  const norm = raw.trim().toLowerCase();
  if (norm === 'remote') return 'remote';
  if (norm === 'hybrid') return 'hybrid';
  if (norm === 'onsite' || norm === 'on-site' || norm === 'in-person') return 'onsite';
  return 'unknown';
}

function parseCsvSingleScore(raw: string): number | null {
  const trimmed = raw.trim().replace(/%$/, '');
  if (!trimmed || trimmed.includes('-')) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > 100) return null;
  return Math.round(num);
}

function parseCsvScoreRange(raw: string): [number, number] | null {
  const m = /^\s*(\d{1,3})\s*[-–]\s*(\d{1,3})\s*%?\s*$/.exec(raw);
  if (!m) return null;
  const lo = Number(m[1]);
  const hi = Number(m[2]);
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo < 0 || hi > 100 || lo > hi) {
    return null;
  }
  return [lo, hi];
}

function parseCsvIsoDate(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return parseIsoDateUtcMs(trimmed) !== null ? trimmed : undefined;
  }
  const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (slashMatch) {
    const candidate = `${slashMatch[3]}-${slashMatch[1]!.padStart(2, '0')}-${slashMatch[2]!.padStart(2, '0')}`;
    return parseIsoDateUtcMs(candidate) !== null ? candidate : undefined;
  }
  return undefined;
}

function parseCsvIsoTimestamp(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (IsoTimestampSchema.safeParse(trimmed).success) return trimmed;
  const dateOnly = parseCsvIsoDate(trimmed);
  if (dateOnly) return `${dateOnly}T00:00:00.000Z`;
  // Only attempt Date.parse when a plausible 4-digit calendar year (1900-2100) is present,
  // and verify the output satisfies IsoTimestampSchema so malformed strings fall back cleanly.
  if (!/\b(?:19\d{2}|20\d{2}|2100)\b/.test(trimmed)) return undefined;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return undefined;
  const iso = new Date(parsed).toISOString();
  return IsoTimestampSchema.safeParse(iso).success ? iso : undefined;
}

function parseCsvEligibility(raw: string): TrackedApplication['eligibilityStatus'] {
  const norm = raw.trim().toLowerCase();
  if (norm === 'confirmed_conflict') return 'confirmed_conflict';
  if (norm === 'potential_conflict_review') return 'potential_conflict_review';
  return 'no_known_conflicts';
}

/**
 * Parses and validates tracked applications from a CSV string (including files
 * previously exported by JobFit or spreadsheets from external job trackers).
 * Enforces row caps, formula-prefix unwrapping, and strict Zod + http(s) URL validation.
 */
export function parseTrackedApplicationsCsv(
  csvText: string,
  nowIso: string = new Date().toISOString(),
): CsvImportParseResult {
  const byteLength = new TextEncoder().encode(csvText).byteLength;
  if (byteLength > MAX_CSV_IMPORT_BYTES) {
    const fatalError = 'CSV file exceeds the 2 MB local import limit.';
    return {
      applications: [],
      skippedCount: 0,
      truncatedCount: 0,
      fatalError,
      errors: [fatalError],
    };
  }

  const parsedCsv = parseRfc4180CsvRows(csvText, MAX_CSV_IMPORT_ROWS + 1);
  if (parsedCsv.fatalError) {
    return {
      applications: [],
      skippedCount: 0,
      truncatedCount: 0,
      fatalError: parsedCsv.fatalError,
      errors: [parsedCsv.fatalError],
    };
  }

  const { rows, truncatedCount } = parsedCsv;
  if (rows.length < 2) {
    const fatalError = 'CSV must include a header row and at least one application row.';
    return {
      applications: [],
      skippedCount: 0,
      truncatedCount: 0,
      fatalError,
      errors: [fatalError],
    };
  }

  const headerRow = rows[0]!.map(normalizeCsvHeader);
  const colIndex = (aliases: readonly string[]): number =>
    headerRow.findIndex((h) => aliases.includes(h));

  const idxTitle = colIndex(['title', 'jobtitle', 'role', 'position']);
  if (idxTitle === -1) {
    const fatalError = 'CSV is missing a required "Title" (or "Job Title" / "Role") column.';
    return {
      applications: [],
      skippedCount: 0,
      truncatedCount: 0,
      fatalError,
      errors: [fatalError],
    };
  }

  const idxCompany = colIndex(['company', 'employer', 'organization']);
  const idxStatus = colIndex(['status', 'stage']);
  const idxLocation = colIndex(['location', 'city']);
  const idxWork = colIndex(['workarrangement', 'workmode', 'remote']);
  const idxPlatform = colIndex(['platform', 'source', 'board']);
  const idxResume = colIndex(['resumeused', 'resumename', 'resume']);
  const idxResumeFit = colIndex(['resumefit', 'fitscore', 'score']);
  const idxCandidateFit = colIndex(['candidatefit']);
  const idxPrefFit = colIndex(['preferencefit']);
  const idxEligibility = colIndex(['eligibility', 'eligibilitystatus']);
  const idxComp = colIndex(['compensation', 'salary', 'pay']);
  const idxApplyBy = colIndex(['applyby', 'applybydate', 'deadline', 'closingdate']);
  const idxUrl = colIndex(['postingurl', 'url', 'joburl', 'link', 'sourceurl']);
  const idxSavedAt = colIndex(['savedat', 'createdat', 'dateadded']);
  const idxAppliedAt = colIndex(['appliedat', 'dateapplied']);
  const idxNotes = colIndex(['notes', 'comments', 'memo']);

  const cappedRows = rows.slice(1);

  const applications: TrackedApplication[] = [];
  const errors: string[] = [];
  let skippedCount = 0;

  const readCell = (r: readonly string[], idx: number): string => {
    if (idx < 0 || idx >= r.length) return '';
    return unwrapSafeCsvCell(r[idx] ?? '');
  };

  for (let i = 0; i < cappedRows.length; i += 1) {
    const rowNum = i + 2;
    const r = cappedRows[i]!;
    const title = readCell(r, idxTitle).trim();
    if (!title) {
      skippedCount += 1;
      if (errors.length < 10) errors.push(`Row ${rowNum}: missing job title.`);
      continue;
    }

    const rawUrl = readCell(r, idxUrl).trim();
    if (rawUrl && !isSafeHttpUrl(rawUrl)) {
      skippedCount += 1;
      if (errors.length < 10) {
        errors.push(`Row ${rowNum} ("${title.slice(0, 40)}"): rejected non-http(s) URL.`);
      }
      continue;
    }

    const status = parseCsvStatus(readCell(r, idxStatus));
    const rawResumeFit = readCell(r, idxResumeFit);
    const resumeFitRange = parseCsvScoreRange(rawResumeFit);
    const resumeFitScore = resumeFitRange ? null : parseCsvSingleScore(rawResumeFit);
    const savedAt = parseCsvIsoTimestamp(readCell(r, idxSavedAt)) ?? nowIso;
    const appliedAtRaw = parseCsvIsoTimestamp(readCell(r, idxAppliedAt));
    const appliedAt = appliedAtRaw ?? (status === 'applied' ? savedAt : undefined);

    const parsed = TrackedApplicationSchema.safeParse({
      schemaVersion: 1,
      id: `app_${crypto.randomUUID().slice(0, 10)}`,
      title: title.slice(0, 200),
      company: readCell(r, idxCompany).trim().slice(0, 200),
      location: readCell(r, idxLocation).trim().slice(0, 200) || undefined,
      workArrangement: parseCsvWorkArrangement(readCell(r, idxWork)),
      sourceUrl: rawUrl ? rawUrl.slice(0, 2048) : undefined,
      platform: readCell(r, idxPlatform).trim().slice(0, 60) || 'csv-import',
      status,
      resumeId: null,
      resumeName: readCell(r, idxResume).trim().slice(0, 200) || null,
      resumeFitScore,
      resumeFitRange,
      candidateFitScore: parseCsvSingleScore(readCell(r, idxCandidateFit)),
      preferenceFitScore: parseCsvSingleScore(readCell(r, idxPrefFit)),
      eligibilityStatus: parseCsvEligibility(readCell(r, idxEligibility)),
      compensationSummary: readCell(r, idxComp).trim().slice(0, 120) || undefined,
      applyByDate: parseCsvIsoDate(readCell(r, idxApplyBy)),
      notes: readCell(r, idxNotes).slice(0, 4000),
      savedAt,
      appliedAt,
      updatedAt: nowIso,
    });

    if (parsed.success) {
      applications.push(parsed.data);
    } else {
      skippedCount += 1;
      if (errors.length < 10) {
        errors.push(`Row ${rowNum}: ${parsed.error.issues[0]?.message ?? 'invalid row data'}`);
      }
    }
  }

  return { applications, skippedCount, truncatedCount, errors };
}
