import type { JobCompensation, JobSnapshot } from '../../domain/job/schemas';
import { collectVisibleText, normalizeWhitespace } from '../dom/extract-page-text';

export interface RawJsonLdJob {
  title?: string;
  company?: string;
  location?: string;
  workArrangement?: JobSnapshot['workArrangement'];
  employmentType?: JobSnapshot['employmentType'];
  applyByDate?: string;
  compensation?: JobCompensation;
  description?: string;
}

function parseJsonLdValidThrough(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw.trim());
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 2020 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return undefined;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return undefined;
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function stripHtmlTags(html: string): string {
  // Parse safely using a detached DOMParser (scripts do not execute) and walk
  // block elements so headings and <li> bullets preserve line breaks + strip
  // invisible prompt-injection Unicode characters.
  if (typeof DOMParser !== 'undefined') {
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    if (parsed.body) {
      return collectVisibleText(parsed.body);
    }
  }
  return normalizeWhitespace(
    html.replace(/<\/?(?:p|div|li|h[1-6]|br|tr)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' '),
  );
}

function isJobPostingNode(node: unknown): node is Record<string, unknown> {
  if (!node || typeof node !== 'object') return false;
  const typeField = (node as Record<string, unknown>)['@type'];
  if (typeof typeField === 'string') return typeField === 'JobPosting';
  if (Array.isArray(typeField)) return typeField.includes('JobPosting');
  return false;
}

function findJobPostingInJson(data: unknown): Record<string, unknown> | null {
  if (isJobPostingNode(data)) return data;
  if (Array.isArray(data)) {
    for (const item of data) {
      const found = findJobPostingInJson(item);
      if (found) return found;
    }
  }
  if (data && typeof data === 'object' && '@graph' in data) {
    return findJobPostingInJson((data as Record<string, unknown>)['@graph']);
  }
  return null;
}

function mapEmploymentType(raw: unknown): JobSnapshot['employmentType'] {
  const val = Array.isArray(raw) ? String(raw[0] ?? '') : String(raw ?? '');
  const upper = val.toUpperCase();
  if (upper.includes('FULL')) return 'full_time';
  if (upper.includes('PART')) return 'part_time';
  if (upper.includes('CONTRACT') || upper.includes('TEMP')) return 'contract';
  if (upper.includes('INTERN')) return 'internship';
  return 'unknown';
}

function extractLocation(raw: unknown): string | undefined {
  const loc = Array.isArray(raw) ? raw[0] : raw;
  if (!loc || typeof loc !== 'object') return undefined;
  const addr = (loc as Record<string, unknown>).address;
  if (typeof addr === 'string') return addr.trim() || undefined;
  if (addr && typeof addr === 'object') {
    const a = addr as Record<string, unknown>;
    const parts = [a.addressLocality, a.addressRegion, a.addressCountry]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map((v) => v.trim());
    if (parts.length > 0) return parts.join(', ');
  }
  return undefined;
}

function extractCompensation(raw: unknown): JobCompensation | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const salary = raw as Record<string, unknown>;
  const currency = typeof salary.currency === 'string' ? salary.currency.toUpperCase() : undefined;
  const value = salary.value as Record<string, unknown> | undefined;
  if (!value || typeof value !== 'object') return undefined;

  const minAmount = typeof value.minValue === 'number' ? value.minValue : undefined;
  const maxAmount = typeof value.maxValue === 'number' ? value.maxValue : undefined;
  const unit = String(value.unitText ?? 'YEAR').toUpperCase();
  const period: JobCompensation['period'] = unit.includes('HOUR')
    ? 'hourly'
    : unit.includes('MONTH')
      ? 'monthly'
      : 'annual';

  if (minAmount === undefined && maxAmount === undefined) return undefined;
  return {
    currency: currency && currency.length === 3 ? currency : undefined,
    period,
    minAmount,
    maxAmount,
  };
}

export function extractJobFromJsonLd(doc: Document): RawJsonLdJob | null {
  const scripts = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'));
  for (const script of scripts) {
    const rawText = script.textContent?.trim();
    if (!rawText) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      continue;
    }

    const posting = findJobPostingInJson(parsed);
    if (!posting) continue;

    const title =
      typeof posting.title === 'string'
        ? normalizeWhitespace(posting.title) || undefined
        : undefined;
    const org = posting.hiringOrganization as Record<string, unknown> | undefined;
    const company =
      org && typeof org.name === 'string' ? normalizeWhitespace(org.name) || undefined : undefined;
    const rawLocation = extractLocation(posting.jobLocation);
    const location = rawLocation ? normalizeWhitespace(rawLocation) || undefined : undefined;
    const workArrangement: JobSnapshot['workArrangement'] =
      posting.jobLocationType === 'TELECOMMUTE' ? 'remote' : 'unknown';
    const employmentType = mapEmploymentType(posting.employmentType);
    const applyByDate = parseJsonLdValidThrough(posting.validThrough);
    const compensation = extractCompensation(posting.baseSalary);
    const description =
      typeof posting.description === 'string' ? stripHtmlTags(posting.description) : undefined;

    return {
      title,
      company,
      location,
      workArrangement,
      employmentType,
      applyByDate,
      compensation,
      description,
    };
  }

  return null;
}
