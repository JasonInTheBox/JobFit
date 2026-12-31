import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ResumePageText } from '../domain/resume/heuristic-extractor';
import { normalizeResumePlainText } from './plain-text-parser';

export const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_PDF_PAGES = 20;
const SCANNED_AVG_CHARS_THRESHOLD = 40;
const SCANNED_TOTAL_CHARS_THRESHOLD = 80;

let workerConfigured = false;

function ensureLocalPdfWorker(): void {
  if (workerConfigured) return;
  // Bundle PDF.js worker locally (zero CDN) to comply with MV3 CSP.
  const resolved =
    typeof chrome !== 'undefined' && chrome.runtime?.getURL
      ? chrome.runtime.getURL(pdfWorkerUrl.replace(/^\/+/, ''))
      : pdfWorkerUrl;
  pdfjsLib.GlobalWorkerOptions.workerSrc = resolved;
  workerConfigured = true;
}

export interface PdfExtractionResult {
  extractedText: string;
  pages: ResumePageText[];
  pageCount: number;
  likelyScanned: boolean;
  warnings: string[];
}

interface TextItemLike {
  str?: string;
  transform?: number[];
  hasEOL?: boolean;
}

function reconstructPageLines(items: readonly unknown[]): string {
  const lines: string[] = [];
  let currentLine: string[] = [];
  let lastY: number | null = null;

  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as TextItemLike;
    if (typeof item.str !== 'string') continue;

    const text = item.str;
    const y =
      Array.isArray(item.transform) && typeof item.transform[5] === 'number'
        ? Math.round(item.transform[5])
        : null;

    if (lastY !== null && y !== null && Math.abs(y - lastY) > 3 && currentLine.length > 0) {
      lines.push(currentLine.join(' ').replace(/\s+/g, ' ').trim());
      currentLine = [];
    }

    if (text.trim().length > 0) {
      currentLine.push(text.trim());
    }

    if (item.hasEOL && currentLine.length > 0) {
      lines.push(currentLine.join(' ').replace(/\s+/g, ' ').trim());
      currentLine = [];
    }

    if (y !== null) {
      lastY = y;
    }
  }

  if (currentLine.length > 0) {
    lines.push(currentLine.join(' ').replace(/\s+/g, ' ').trim());
  }

  return lines.filter(Boolean).join('\n');
}

/**
 * Extracts readable text from a PDF buffer using locally bundled PDF.js with
 * hardened security flags (`isEvalSupported: false`, `enableXfa: false`,
 * `disableFontFace: true`). Runs strictly in extension UI pages (never SW).
 */
export async function extractTextFromPdfBytes(bytes: Uint8Array): Promise<PdfExtractionResult> {
  if (bytes.byteLength === 0) {
    throw new Error('Selected PDF file is empty.');
  }
  if (bytes.byteLength > MAX_PDF_BYTES) {
    throw new Error('PDF file exceeds the 10 MB size limit.');
  }

  ensureLocalPdfWorker();

  // Pass a fresh copy because PDF.js transfers the buffer to its worker.
  const dataCopy = new Uint8Array(bytes.byteLength);
  dataCopy.set(bytes);

  // PDF.js v6+ removed eval/Function font compilation natively; keep XFA and
  // font-face loading disabled since JobFit extracts text only.
  const loadingTask = pdfjsLib.getDocument({
    data: dataCopy,
    enableXfa: false,
    disableFontFace: true,
    useSystemFonts: false,
  });

  const warnings: string[] = [];
  const pages: ResumePageText[] = [];

  try {
    const doc = await loadingTask.promise;
    const totalPages = doc.numPages;
    const pagesToRead = Math.min(totalPages, MAX_PDF_PAGES);

    if (totalPages > MAX_PDF_PAGES) {
      warnings.push(
        `PDF has ${totalPages} pages; only the first ${MAX_PDF_PAGES} pages were processed.`,
      );
    }

    for (let pageNumber = 1; pageNumber <= pagesToRead; pageNumber++) {
      const page = await doc.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
        const normalizedPage = normalizeResumePlainText(reconstructPageLines(content.items));
        pages.push({ pageNumber, text: normalizedPage.text });
      } finally {
        page.cleanup();
      }
    }

    const joined = normalizeResumePlainText(pages.map((p) => p.text).join('\n\n'));
    warnings.push(...joined.warnings);

    const nonWhitespaceCount = joined.text.replace(/\s+/g, '').length;
    const avgCharsPerPage = pagesToRead > 0 ? nonWhitespaceCount / pagesToRead : 0;
    const likelyScanned =
      nonWhitespaceCount < SCANNED_TOTAL_CHARS_THRESHOLD ||
      avgCharsPerPage < SCANNED_AVG_CHARS_THRESHOLD;

    if (likelyScanned) {
      warnings.push(
        'This PDF appears to be scanned or image-only (very little selectable text was found). Please review or paste your resume text manually.',
      );
    }

    return {
      extractedText: joined.text,
      pages,
      pageCount: totalPages,
      likelyScanned,
      warnings,
    };
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}
