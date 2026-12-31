export const MAX_RESUME_TEXT_CHARS = 100_000;

// Strip zero-width, soft-hyphen, bidi-override, and Unicode Tag characters.
const INVISIBLE_UNICODE_RE =
  /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u{E0000}-\u{E007F}]/gu;

export interface NormalizedResumeText {
  text: string;
  truncated: boolean;
  warnings: string[];
}

export function normalizeResumePlainText(raw: string): NormalizedResumeText {
  const cleaned = raw
    .replace(INVISIBLE_UNICODE_RE, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const warnings: string[] = [];
  let text = cleaned;
  let truncated = false;

  if (text.length > MAX_RESUME_TEXT_CHARS) {
    text = text.slice(0, MAX_RESUME_TEXT_CHARS);
    truncated = true;
    warnings.push(
      `Resume text exceeded ${MAX_RESUME_TEXT_CHARS.toLocaleString()} characters and was truncated.`,
    );
  }

  return { text, truncated, warnings };
}
