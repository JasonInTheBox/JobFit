import mammoth from 'mammoth';
import { normalizeResumePlainText } from './plain-text-parser';

export const MAX_DOCX_BYTES = 10 * 1024 * 1024; // 10 MB
const IMAGE_ONLY_CHAR_THRESHOLD = 40;

export interface DocxExtractionResult {
  extractedText: string;
  likelyImageOnly: boolean;
  warnings: string[];
}

function hasZipMagicBytes(bytes: Uint8Array): boolean {
  // Standard ZIP local file header (PK\x03\x04) or empty archive (PK\x05\x06).
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06))
  );
}

function hasLegacyOleDocMagicBytes(bytes: Uint8Array): boolean {
  // Legacy Word 97-2003 binary .doc (OLE2 Compound Document: D0 CF 11 E0).
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  );
}

/**
 * Extracts plain text from a Word (.docx / OOXML) buffer locally via Mammoth.js.
 * Uses `extractRawText` exclusively (never converting or injecting raw HTML) so
 * untrusted resume markup cannot introduce XSS or layout injection.
 */
export async function extractTextFromDocxBytes(bytes: Uint8Array): Promise<DocxExtractionResult> {
  if (bytes.byteLength === 0) {
    throw new Error('Selected DOCX file is empty.');
  }
  if (bytes.byteLength > MAX_DOCX_BYTES) {
    throw new Error('DOCX file exceeds the 10 MB size limit.');
  }
  if (hasLegacyOleDocMagicBytes(bytes)) {
    throw new Error(
      'Legacy binary .doc files are not supported. Please save the document as .docx or .pdf, or paste the text manually.',
    );
  }
  if (!hasZipMagicBytes(bytes)) {
    throw new Error('Selected file is not a valid .docx document.');
  }

  // Copy into a clean standalone ArrayBuffer slice so offset/length views work identically
  // across browser and Node test environments.
  const arrayBuffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(arrayBuffer).set(bytes);

  // Mammoth's browser entrypoint reads `{ arrayBuffer }`, while its Node entrypoint
  // (used under Vitest) reads `{ buffer }`. Guarding `Buffer` via `globalThis` avoids
  // bundling any Node Buffer polyfill in extension builds.
  const globalBuffer = (
    globalThis as unknown as {
      Buffer?: { from(input: Uint8Array): Buffer };
    }
  ).Buffer;
  const input =
    typeof globalBuffer?.from === 'function'
      ? { arrayBuffer, buffer: globalBuffer.from(bytes) }
      : { arrayBuffer };

  let rawResult: { value: string; messages: Array<{ type: string; message: string }> };
  try {
    rawResult = await mammoth.extractRawText(input);
  } catch {
    throw new Error(
      'Could not read this .docx archive. Ensure the file is not password-protected or corrupted, or paste your resume text manually.',
    );
  }

  const normalized = normalizeResumePlainText(rawResult.value ?? '');
  const warnings: string[] = [...normalized.warnings];

  for (const msg of rawResult.messages ?? []) {
    if (msg.type === 'warning' || msg.type === 'error') {
      const clean = msg.message?.trim();
      if (clean && warnings.length < 10) {
        warnings.push(`DOCX parser notice: ${clean}`);
      }
    }
  }

  const nonWhitespaceCount = normalized.text.replace(/\s+/g, '').length;
  const likelyImageOnly = nonWhitespaceCount < IMAGE_ONLY_CHAR_THRESHOLD;
  if (likelyImageOnly) {
    warnings.push(
      'Very little selectable text was found in this .docx file (it may contain embedded images or text boxes). Please review or paste your resume text manually.',
    );
  }

  return {
    extractedText: normalized.text,
    likelyImageOnly,
    warnings,
  };
}
