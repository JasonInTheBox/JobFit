import {
  extractJobMetadataHints,
  extractJobRequirementsWithContext,
} from '../../domain/job/requirement-extractor';
import type { JobSnapshot } from '../../domain/job/schemas';
import { collectVisibleText, extractVisiblePageSnapshot } from '../dom/extract-page-text';
import { extractJobFromJsonLd } from './json-ld-extractor';
import { extractWithPlatformAdapter } from './platform-adapters';

const MAX_JOB_DESC_CHARS = 50_000;

const GENERIC_JOB_CONTAINER_SELECTOR = [
  '[itemprop="description"]',
  '[data-testid*="job-description"]',
  '[data-testid*="jobDescription"]',
  '[id*="job-description"]',
  '[id*="jobDescription"]',
  '[class*="job-description"]',
  '[class*="jobDescription"]',
].join(', ');

function capText(text: string): { text: string; truncated: boolean } {
  if (text.length <= MAX_JOB_DESC_CHARS) return { text, truncated: false };
  return { text: text.slice(0, MAX_JOB_DESC_CHARS), truncated: true };
}

function extractGenericJobContainerText(doc: Document): string {
  const candidates = Array.from(doc.querySelectorAll(GENERIC_JOB_CONTAINER_SELECTOR));
  let best = '';
  for (const el of candidates) {
    const text = collectVisibleText(el);
    if (text.length > best.length) {
      best = text;
    }
  }
  return best;
}

/**
 * 6-stage job description extraction pipeline (stages 1–5 in page-agent;
 * stage 6 is manual paste in the Side Panel):
 *   1. Structured JobPosting JSON-LD
 *   2. Platform-specific adapters (18 major ATS & job boards)
 *   3. Known semantic HTML job containers
 *   4. Visible page text heuristic
 *   5. User-selected text (prioritized if user explicitly highlighted a block)
 */
export function extractJobSnapshotFromDocument(doc: Document = document): JobSnapshot {
  const now = new Date().toISOString();
  const sourceUrl = doc.location?.href ?? '';
  const visible = extractVisiblePageSnapshot(doc);
  const warnings: string[] = [];

  // Stage 5 override: if user explicitly highlighted substantial text (>= 60 chars), honor selection.
  if (visible.selectedText.length >= 60) {
    const capped = capText(visible.selectedText);
    if (capped.truncated) {
      warnings.push('Selected text exceeded 50,000 characters and was truncated.');
    }
    const hints = extractJobMetadataHints(capped.text, visible.title);
    const extracted = extractJobRequirementsWithContext(capped.text);
    return {
      schemaVersion: 1,
      id: `job_${crypto.randomUUID().slice(0, 10)}`,
      sourceUrl: /^https?:\/\//i.test(sourceUrl) ? sourceUrl : undefined,
      platform: 'generic',
      extractionMethod: 'selection',
      title: visible.title || undefined,
      workArrangement: hints.workArrangement,
      employmentType: hints.employmentType,
      seniority: hints.seniority,
      travelPercent: hints.travelPercent,
      applyByDate: hints.applyByDate,
      compensation: hints.compensation,
      rawDescription: capped.text,
      requirements: extracted.requirements,
      unscoredContext: extracted.unscoredContext,
      extractionWarnings: warnings,
      extractedAt: now,
    };
  }

  // Stage 1: Structured JSON-LD JobPosting
  const jsonLd = extractJobFromJsonLd(doc);
  const adapter = extractWithPlatformAdapter(doc, sourceUrl);

  if (jsonLd && jsonLd.description && jsonLd.description.length >= 80) {
    const capped = capText(jsonLd.description);
    if (capped.truncated)
      warnings.push('Job description exceeded 50,000 characters and was truncated.');
    const hintSource = adapter?.metadataHintsText
      ? `${adapter.metadataHintsText}\n${capped.text}`
      : capped.text;
    const hints = extractJobMetadataHints(hintSource, jsonLd.title ?? visible.title);
    const extracted = extractJobRequirementsWithContext(capped.text);
    return {
      schemaVersion: 1,
      id: `job_${crypto.randomUUID().slice(0, 10)}`,
      sourceUrl: /^https?:\/\//i.test(sourceUrl) ? sourceUrl : undefined,
      platform: adapter?.platform ?? 'generic',
      extractionMethod: 'json_ld',
      title: jsonLd.title ?? adapter?.title ?? (visible.title || undefined),
      company: jsonLd.company ?? adapter?.company,
      location: jsonLd.location ?? adapter?.location,
      workArrangement:
        jsonLd.workArrangement && jsonLd.workArrangement !== 'unknown'
          ? jsonLd.workArrangement
          : hints.workArrangement,
      employmentType:
        jsonLd.employmentType && jsonLd.employmentType !== 'unknown'
          ? jsonLd.employmentType
          : hints.employmentType,
      seniority: hints.seniority,
      travelPercent: hints.travelPercent,
      applyByDate: jsonLd.applyByDate ?? hints.applyByDate,
      compensation: jsonLd.compensation ?? hints.compensation,
      rawDescription: capped.text,
      requirements: extracted.requirements,
      unscoredContext: extracted.unscoredContext,
      extractionWarnings: warnings,
      extractedAt: now,
    };
  }

  // Stage 2: Platform-specific adapter (18 ATS & job board adapters)
  if (adapter && adapter.description.length >= 80) {
    const capped = capText(adapter.description);
    if (capped.truncated)
      warnings.push('Job description exceeded 50,000 characters and was truncated.');
    const hintSource = adapter.metadataHintsText
      ? `${adapter.metadataHintsText}\n${capped.text}`
      : capped.text;
    const hints = extractJobMetadataHints(hintSource, adapter.title ?? visible.title);
    const extracted = extractJobRequirementsWithContext(capped.text);
    return {
      schemaVersion: 1,
      id: `job_${crypto.randomUUID().slice(0, 10)}`,
      sourceUrl: /^https?:\/\//i.test(sourceUrl) ? sourceUrl : undefined,
      platform: adapter.platform,
      extractionMethod: 'platform_adapter',
      title: adapter.title ?? jsonLd?.title ?? (visible.title || undefined),
      company: adapter.company ?? jsonLd?.company,
      location: adapter.location ?? jsonLd?.location,
      workArrangement: hints.workArrangement,
      employmentType: hints.employmentType,
      seniority: hints.seniority,
      travelPercent: hints.travelPercent,
      applyByDate: jsonLd?.applyByDate ?? hints.applyByDate,
      compensation: jsonLd?.compensation ?? hints.compensation,
      rawDescription: capped.text,
      requirements: extracted.requirements,
      unscoredContext: extracted.unscoredContext,
      extractionWarnings: warnings,
      extractedAt: now,
    };
  }

  // Stages 3 & 4: Dedicated generic job container -> Semantic HTML container -> Visible page text
  const genericJobText = extractGenericJobContainerText(doc);
  const useGenericContainer = genericJobText.length >= 120;
  const hasSemanticContainer =
    useGenericContainer || Boolean(doc.querySelector('main, [role="main"], article'));
  const rawFallbackText = useGenericContainer ? genericJobText : visible.extractedText;
  const capped = capText(rawFallbackText);
  if (visible.truncated || capped.truncated) {
    warnings.push('Extracted page text exceeded 50,000 characters and was truncated.');
  }
  if (capped.text.length < 150) {
    warnings.push(
      'Limited text was extracted from this page. Review or paste the full job description below for accurate scoring.',
    );
  }

  const hints = extractJobMetadataHints(capped.text, jsonLd?.title ?? visible.title);
  const extracted = extractJobRequirementsWithContext(capped.text);
  return {
    schemaVersion: 1,
    id: `job_${crypto.randomUUID().slice(0, 10)}`,
    sourceUrl: /^https?:\/\//i.test(sourceUrl) ? sourceUrl : undefined,
    platform: 'generic',
    extractionMethod: hasSemanticContainer ? 'semantic_dom' : 'visible_text',
    title: jsonLd?.title ?? (visible.title || undefined),
    company: jsonLd?.company,
    location: jsonLd?.location,
    workArrangement: hints.workArrangement,
    employmentType: hints.employmentType,
    seniority: hints.seniority,
    travelPercent: hints.travelPercent,
    applyByDate: jsonLd?.applyByDate ?? hints.applyByDate,
    compensation: jsonLd?.compensation ?? hints.compensation,
    rawDescription: capped.text,
    requirements: extracted.requirements,
    unscoredContext: extracted.unscoredContext,
    extractionWarnings: warnings,
    extractedAt: now,
  };
}
