import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteAllUserData, getOrInitMasterProfile } from '../../src/application/profile-service';
import {
  listSavedResumes,
  parseDocxResumeFile,
  saveVerifiedResume,
} from '../../src/application/resume-service';
import { extractTextFromDocxBytes, MAX_DOCX_BYTES } from '../../src/parsers/docx-parser';
import { MIN_PBKDF2_ITERATIONS } from '../../src/storage/encryption/vault-crypto';
import { resetStorageAccessCacheForTests } from '../../src/storage/storage-access';
import { setupVaultSession } from '../../src/storage/vault-session';

// Minimal IEEE 802.3 CRC-32 for building spec-compliant stored-mode ZIP (.docx) test fixtures.
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i]!;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildStoredZip(entries: ReadonlyArray<{ name: string; content: string }>): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes = encoder.encode(entry.content);
    const crc = crc32(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed
    lv.setUint16(6, 0, true); // Flags
    lv.setUint16(8, 0, true); // Compression: stored (0)
    lv.setUint16(10, 0, true); // Mod time
    lv.setUint16(12, 0, true); // Mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // Extra length
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory header signature
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); // End of central directory signature
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildMinimalDocxBytes(paragraphs: readonly string[]): Uint8Array {
  const bodyXml = paragraphs
    .map((p) => `<w:p><w:r><w:t>${escapeXml(p)}</w:t></w:r></w:p>`)
    .join('');

  return buildStoredZip([
    {
      name: '[Content_Types].xml',
      content:
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '</Types>',
    },
    {
      name: '_rels/.rels',
      content:
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        '</Relationships>',
    },
    {
      name: 'word/document.xml',
      content:
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        `<w:body>${bodyXml}</w:body>` +
        '</w:document>',
    },
  ]);
}

function createMemoryStorageArea() {
  const data = new Map<string, unknown>();
  return {
    setAccessLevel: vi.fn(async () => {}),
    get: vi.fn(async (keys?: string | string[] | null) => {
      if (!keys) return Object.fromEntries(data.entries());
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const k of list) {
        if (data.has(k)) out[k] = data.get(k);
      }
      return out;
    }),
    set: vi.fn(async (items: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(items)) data.set(k, v);
    }),
    remove: vi.fn(async (keys: string | string[]) => {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) data.delete(k);
    }),
    clear: vi.fn(async () => {
      data.clear();
    }),
  };
}

describe('DOCX parser & resume import integration', () => {
  beforeEach(async () => {
    vi.stubGlobal('chrome', {
      storage: {
        local: createMemoryStorageArea(),
        session: createMemoryStorageArea(),
      },
      alarms: {
        create: vi.fn(async () => {}),
        clear: vi.fn(async () => true),
      },
      runtime: {
        sendMessage: vi.fn(async () => {}),
      },
    });
    await setupVaultSession('docx-import-test-passphrase-2026', {
      iterations: MIN_PBKDF2_ITERATIONS,
    });
  });

  afterEach(async () => {
    await deleteAllUserData();
    resetStorageAccessCacheForTests();
    vi.unstubAllGlobals();
  });

  it('extracts plain text cleanly from a valid .docx archive and flags image-only docs', async () => {
    const docxBytes = buildMinimalDocxBytes([
      'Jordan Patel',
      'jordan.patel@example.com | (415) 555-0192',
      'Skills',
      'TypeScript, React, GitHub Actions, PostgreSQL',
      'Experience',
      'Senior Software Engineer at Northwind Labs (2022 - Present)',
      '- Built CI/CD deployment pipelines and frontend design systems.',
    ]);

    const result = await extractTextFromDocxBytes(docxBytes);
    expect(result.likelyImageOnly).toBe(false);
    expect(result.extractedText).toContain('Jordan Patel');
    expect(result.extractedText).toContain('TypeScript, React, GitHub Actions, PostgreSQL');
    expect(result.extractedText).toContain('Senior Software Engineer at Northwind Labs');

    const emptyDocx = buildMinimalDocxBytes(['Resume']);
    const imageOnlyResult = await extractTextFromDocxBytes(emptyDocx);
    expect(imageOnlyResult.likelyImageOnly).toBe(true);
    expect(imageOnlyResult.warnings.some((w) => w.includes('Very little selectable text'))).toBe(
      true,
    );
  });

  it('rejects empty, oversized, legacy .doc, non-ZIP, and corrupted files safely', async () => {
    await expect(extractTextFromDocxBytes(new Uint8Array())).rejects.toThrow(/empty/i);
    await expect(extractTextFromDocxBytes(new Uint8Array(MAX_DOCX_BYTES + 1))).rejects.toThrow(
      /10 MB/i,
    );

    const legacyOleDoc = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    await expect(extractTextFromDocxBytes(legacyOleDoc)).rejects.toThrow(/Legacy binary \.doc/i);

    const fakeHtml = new TextEncoder().encode(
      '<html><body><script>alert(1)</script></body></html>',
    );
    await expect(extractTextFromDocxBytes(fakeHtml)).rejects.toThrow(/not a valid \.docx/i);

    const corruptZip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff, 0xff, 0x00, 0x00]);
    await expect(extractTextFromDocxBytes(corruptZip)).rejects.toThrow(/Could not read/i);
  });

  it('imports a .docx File through parseDocxResumeFile and persists it in the encrypted vault', async () => {
    const docxBytes = buildMinimalDocxBytes([
      'Elena Morales',
      'elena.morales@example.com',
      'Skills',
      'Python, Django, SQL, Docker',
      'Experience',
      'Backend Engineer at Horizon Systems 2021 - Present',
      '- Designed REST APIs serving 2M daily requests.',
    ]);

    const file = {
      name: 'Elena_Backend_2026.docx',
      size: docxBytes.byteLength,
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      arrayBuffer: async () => docxBytes.buffer.slice(0),
    } as unknown as File;

    const parsed = await parseDocxResumeFile(file);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.data.sourceFormat).toBe('docx');
    expect(parsed.data.suggestedName).toBe('Elena_Backend_2026');
    expect(parsed.data.originalPdf).toBeUndefined();
    expect(parsed.data.draft.structured.skills.map((s) => s.normalizedKey)).toEqual(
      expect.arrayContaining(['python', 'django', 'sql', 'docker']),
    );

    const saved = await saveVerifiedResume({
      resume: {
        schemaVersion: 1,
        id: parsed.data.resumeId,
        name: parsed.data.suggestedName,
        sourceFormat: 'docx',
        extractedText: parsed.data.draft.extractedText,
        extractionWarnings: parsed.data.draft.warnings,
        structured: parsed.data.draft.structured,
        evidence: parsed.data.draft.evidence,
        createdAt: '2026-12-30T12:00:00.000Z',
        updatedAt: '2026-12-30T12:00:00.000Z',
      },
      mergePreview: parsed.data.profileMergePreview,
      selectedContactFields: new Set(['contact.email']),
      mergeNewSkills: true,
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    const allResumes = await listSavedResumes();
    expect(allResumes.ok).toBe(true);
    if (allResumes.ok) {
      expect(allResumes.data).toHaveLength(1);
      expect(allResumes.data[0]?.sourceFormat).toBe('docx');
      expect(allResumes.data[0]?.originalFileRef).toBeUndefined();
    }

    const master = await getOrInitMasterProfile();
    expect(master.ok && master.data.contact.email).toBe('elena.morales@example.com');
  });
});
