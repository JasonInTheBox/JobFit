import { ZodError } from 'zod';
import type { JobSnapshot } from '../domain/job/schemas';
import type { JobFitAnalysisReport } from '../domain/scoring/fit-scorer';
import {
  isSafeHttpUrl,
  normalizeUrlForDedupe,
  parseTrackedApplicationsCsv,
  TrackedApplicationSchema,
  type ApplicationStatus,
  type TrackedApplication,
} from '../domain/tracker/schemas';
import {
  deleteTrackedApplication,
  listTrackedApplications,
  saveTrackedApplication,
  saveTrackedApplicationsBatch,
} from '../storage/repositories/vault-repository';
import type { ServiceResult } from './profile-service';

function formatError(err: unknown, fallback: string): string {
  if (err instanceof ZodError) {
    return err.issues.map((i) => `${i.path.join('.') || 'value'}: ${i.message}`).join('; ');
  }
  return err instanceof Error ? err.message : fallback;
}

function formatCompensationSummary(job: JobSnapshot): string | undefined {
  const c = job.compensation;
  if (!c) return undefined;
  if (c.rawText && c.rawText.trim().length > 0) return c.rawText.trim().slice(0, 120);
  const currencyPrefix = c.currency ? `${c.currency} ` : '';
  if (c.minAmount !== undefined && c.maxAmount !== undefined) {
    return `${currencyPrefix}${c.minAmount.toLocaleString()}–${c.maxAmount.toLocaleString()} (${c.period})`.slice(
      0,
      120,
    );
  }
  if (c.minAmount !== undefined) {
    return `${currencyPrefix}${c.minAmount.toLocaleString()}+ (${c.period})`.slice(0, 120);
  }
  return undefined;
}

function matchesSameJob(existing: TrackedApplication, job: JobSnapshot): boolean {
  const jobNormUrl = normalizeUrlForDedupe(job.sourceUrl);
  const existingNormUrl = normalizeUrlForDedupe(existing.sourceUrl);
  if (jobNormUrl && existingNormUrl && jobNormUrl === existingNormUrl) {
    return true;
  }
  const jobTitle = (job.title ?? '').trim().toLowerCase();
  const jobCompany = (job.company ?? '').trim().toLowerCase();
  if (
    jobTitle &&
    jobCompany &&
    existing.title.trim().toLowerCase() === jobTitle &&
    existing.company.trim().toLowerCase() === jobCompany
  ) {
    return true;
  }
  return false;
}

export async function getAllTrackedApplications(): Promise<ServiceResult<TrackedApplication[]>> {
  try {
    const items = await listTrackedApplications();
    items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { ok: true, data: items };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Failed to load tracked applications.') };
  }
}

export async function findTrackedApplicationForJob(
  job: JobSnapshot,
): Promise<ServiceResult<TrackedApplication | null>> {
  try {
    const items = await listTrackedApplications();
    const match = items.find((item) => matchesSameJob(item, job)) ?? null;
    return { ok: true, data: match };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Failed to look up tracked application.') };
  }
}

/**
 * Saves (or updates an existing matching entry for) an analyzed job in the
 * encrypted local vault with a snapshot of the active resume and fit scores.
 */
export async function saveTrackedJobFromAnalysis(params: {
  job: JobSnapshot;
  report?: JobFitAnalysisReport | null;
  status?: ApplicationStatus;
  notes?: string;
}): Promise<ServiceResult<TrackedApplication>> {
  try {
    const existingList = await listTrackedApplications();
    const existing = existingList.find((item) => matchesSameJob(item, params.job)) ?? null;
    const now = new Date().toISOString();
    const nextStatus = params.status ?? existing?.status ?? 'saved';
    const candidateUrl = params.job.sourceUrl?.trim();
    const safeUrl =
      candidateUrl && candidateUrl.length <= 2048 && isSafeHttpUrl(candidateUrl)
        ? candidateUrl
        : existing?.sourceUrl;

    const resumeFit = params.report?.resumeFit ?? null;
    const candidateFit = params.report?.candidateFit ?? null;
    const preferenceFit = params.report?.preferenceFit ?? null;

    const appliedAt = nextStatus === 'applied' ? (existing?.appliedAt ?? now) : existing?.appliedAt;

    const validated = TrackedApplicationSchema.parse({
      schemaVersion: 1,
      id: existing?.id ?? `app_${crypto.randomUUID().slice(0, 10)}`,
      title: (params.job.title?.trim() || existing?.title || 'Untitled Job Posting').slice(0, 200),
      company: (params.job.company?.trim() ?? existing?.company ?? '').slice(0, 200),
      location: (params.job.location?.trim() || existing?.location)?.slice(0, 200),
      workArrangement:
        params.job.workArrangement !== 'unknown'
          ? params.job.workArrangement
          : (existing?.workArrangement ?? 'unknown'),
      sourceUrl: safeUrl,
      platform: params.job.platform || existing?.platform || 'generic',
      status: nextStatus,
      resumeId: params.report ? params.report.activeResumeId : (existing?.resumeId ?? null),
      resumeName: params.report
        ? (params.report.activeResumeName?.slice(0, 200) ?? null)
        : (existing?.resumeName ?? null),
      resumeFitScore: resumeFit
        ? resumeFit.status === 'scored'
          ? resumeFit.pointScore
          : null
        : (existing?.resumeFitScore ?? null),
      resumeFitRange: resumeFit
        ? resumeFit.status === 'low_coverage'
          ? resumeFit.scoreRange
          : null
        : (existing?.resumeFitRange ?? null),
      candidateFitScore: candidateFit
        ? candidateFit.status === 'scored'
          ? candidateFit.pointScore
          : null
        : (existing?.candidateFitScore ?? null),
      preferenceFitScore: preferenceFit
        ? preferenceFit.score
        : (existing?.preferenceFitScore ?? null),
      eligibilityStatus:
        params.report?.eligibility.status ?? existing?.eligibilityStatus ?? 'no_known_conflicts',
      compensationSummary: formatCompensationSummary(params.job) ?? existing?.compensationSummary,
      applyByDate: params.job.applyByDate ?? existing?.applyByDate,
      notes: params.notes !== undefined ? params.notes : (existing?.notes ?? ''),
      savedAt: existing?.savedAt ?? now,
      appliedAt,
      updatedAt: now,
    });

    await saveTrackedApplication(validated);
    return { ok: true, data: validated };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Failed to save tracked application.') };
  }
}

export async function upsertTrackedApplication(input: {
  id?: string;
  title: string;
  company?: string;
  location?: string;
  workArrangement?: TrackedApplication['workArrangement'];
  sourceUrl?: string;
  applyByDate?: string;
  status: ApplicationStatus;
  notes?: string;
  existing?: TrackedApplication | null;
}): Promise<ServiceResult<TrackedApplication>> {
  try {
    const now = new Date().toISOString();
    const existing = input.existing ?? null;
    const trimmedUrl = input.sourceUrl?.trim();
    const trimmedApplyBy =
      input.applyByDate !== undefined
        ? input.applyByDate.trim() || undefined
        : existing?.applyByDate;
    const appliedAt =
      input.status === 'applied' ? (existing?.appliedAt ?? now) : existing?.appliedAt;

    const validated = TrackedApplicationSchema.parse({
      schemaVersion: 1,
      id: input.id ?? existing?.id ?? `app_${crypto.randomUUID().slice(0, 10)}`,
      title: input.title,
      company: input.company ?? '',
      location: input.location?.trim() || undefined,
      workArrangement: input.workArrangement ?? existing?.workArrangement ?? 'unknown',
      sourceUrl: trimmedUrl || undefined,
      platform: existing?.platform ?? 'manual',
      status: input.status,
      resumeId: existing?.resumeId ?? null,
      resumeName: existing?.resumeName ?? null,
      resumeFitScore: existing?.resumeFitScore ?? null,
      resumeFitRange: existing?.resumeFitRange ?? null,
      candidateFitScore: existing?.candidateFitScore ?? null,
      preferenceFitScore: existing?.preferenceFitScore ?? null,
      eligibilityStatus: existing?.eligibilityStatus ?? 'no_known_conflicts',
      compensationSummary: existing?.compensationSummary,
      applyByDate: trimmedApplyBy,
      notes: input.notes ?? existing?.notes ?? '',
      savedAt: existing?.savedAt ?? now,
      appliedAt,
      updatedAt: now,
    });

    await saveTrackedApplication(validated);
    return { ok: true, data: validated };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Failed to save application.') };
  }
}

export async function updateTrackedApplicationStatus(
  application: TrackedApplication,
  status: ApplicationStatus,
): Promise<ServiceResult<TrackedApplication>> {
  return upsertTrackedApplication({
    id: application.id,
    title: application.title,
    company: application.company,
    location: application.location,
    workArrangement: application.workArrangement,
    sourceUrl: application.sourceUrl,
    status,
    notes: application.notes,
    existing: application,
  });
}

export async function removeTrackedApplication(
  applicationId: string,
): Promise<ServiceResult<{ deleted: true }>> {
  try {
    await deleteTrackedApplication(applicationId);
    return { ok: true, data: { deleted: true } };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Failed to delete tracked application.') };
  }
}

export interface CsvImportServiceSummary {
  importedCount: number;
  duplicateCount: number;
  skippedCount: number;
  truncatedCount: number;
  errors: string[];
}

function makeTitleCompanyKey(title: string, company: string): string | null {
  const t = title.trim().toLowerCase();
  const c = company.trim().toLowerCase();
  if (!t || !c) return null;
  return `${t}::${c}`;
}

/**
 * Parses a CSV file locally, deduplicates against existing vault entries and
 * within the CSV batch (by normalized URL or `(title, company)`), and stores
 * newly validated entries in the encrypted vault.
 */
export async function importTrackedApplicationsFromCsv(
  csvText: string,
): Promise<ServiceResult<CsvImportServiceSummary>> {
  try {
    const parsed = parseTrackedApplicationsCsv(csvText);
    if (parsed.fatalError) {
      return { ok: false, error: parsed.fatalError };
    }

    const existing = await listTrackedApplications();
    const seenUrls = new Set<string>();
    const seenTitleCompany = new Set<string>();

    for (const item of existing) {
      const normUrl = normalizeUrlForDedupe(item.sourceUrl);
      if (normUrl) seenUrls.add(normUrl);
      const tcKey = makeTitleCompanyKey(item.title, item.company);
      if (tcKey) seenTitleCompany.add(tcKey);
    }

    const toSave: TrackedApplication[] = [];
    let duplicateCount = 0;

    for (const candidate of parsed.applications) {
      const normUrl = normalizeUrlForDedupe(candidate.sourceUrl);
      const tcKey = makeTitleCompanyKey(candidate.title, candidate.company);

      if ((normUrl && seenUrls.has(normUrl)) || (tcKey && seenTitleCompany.has(tcKey))) {
        duplicateCount += 1;
        continue;
      }

      toSave.push(candidate);
      if (normUrl) seenUrls.add(normUrl);
      if (tcKey) seenTitleCompany.add(tcKey);
    }

    // Commit all new records atomically in a single IndexedDB transaction & single sync event.
    await saveTrackedApplicationsBatch(toSave);

    return {
      ok: true,
      data: {
        importedCount: toSave.length,
        duplicateCount,
        skippedCount: parsed.skippedCount,
        truncatedCount: parsed.truncatedCount,
        errors: parsed.errors,
      },
    };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Failed to import applications from CSV.') };
  }
}
