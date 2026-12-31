import { ZodError } from 'zod';
import {
  applyFullResumeToMasterMerge,
  applySelectedProfileMerges,
  buildFullResumeToMasterMergePreview,
  detectMasterProfileConflicts,
  type FullResumeMergePreview,
  type FullResumeMergeSelection,
  type ProfileConflictField,
  type ProfileMergePreview,
} from '../domain/resume/conflict-detector';
import {
  buildResumeDraftFromText,
  type ResumeDraftExtraction,
} from '../domain/resume/heuristic-extractor';
import { ResumeRecordSchema, type ResumeRecord } from '../domain/resume/schemas';
import {
  createEmptyMasterProfile,
  MasterProfileSchema,
  type MasterProfile,
} from '../domain/profile/schemas';
import { normalizeResumePlainText } from '../parsers/plain-text-parser';
import {
  deleteResumeRecord,
  listResumeRecords,
  loadEncryptedResumeBlob,
  loadMasterProfile,
  loadResumeRecord,
  saveEncryptedResumeBlob,
  saveMasterProfile,
  saveResumeRecord,
} from '../storage/repositories/vault-repository';
import { getSettings, updateSettings } from '../storage/settings-store';
import type { ServiceResult } from './profile-service';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

export interface ParsedResumeImportDraft {
  resumeId: string;
  suggestedName: string;
  sourceFormat: 'pdf' | 'docx' | 'plain_text' | 'manual';
  draft: ResumeDraftExtraction;
  likelyScanned: boolean;
  originalPdf?: {
    fileName: string;
    mimeType: string;
    bytes: Uint8Array;
  };
  profileMergePreview: ProfileMergePreview;
}

function formatError(err: unknown, fallback: string): string {
  if (err instanceof ZodError) {
    return err.issues.map((i) => `${i.path.join('.') || 'value'}: ${i.message}`).join('; ');
  }
  return err instanceof Error ? err.message : fallback;
}

export async function listSavedResumes(): Promise<ServiceResult<ResumeRecord[]>> {
  try {
    const resumes = await listResumeRecords();
    resumes.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { ok: true, data: resumes };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Failed to load resumes.') };
  }
}

export async function getSavedResume(
  resumeId: string,
): Promise<ServiceResult<ResumeRecord | null>> {
  try {
    const resume = await loadResumeRecord(resumeId);
    return { ok: true, data: resume };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Failed to load resume.') };
  }
}

export async function getActiveResumeId(): Promise<string | null> {
  const settings = await getSettings();
  return settings.activeResumeId;
}

export async function setActiveResumeId(resumeId: string | null): Promise<void> {
  await updateSettings({ activeResumeId: resumeId });
}

export async function parsePdfResumeFile(
  file: File,
): Promise<ServiceResult<ParsedResumeImportDraft>> {
  if (file.size === 0) {
    return { ok: false, error: 'Selected PDF file is empty.' };
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return { ok: false, error: 'PDF file exceeds the 10 MB size limit.' };
  }

  try {
    // Dynamic import keeps pdfjs-dist (~460 KB) out of the Popup bundle.
    const { extractTextFromPdfBytes } = await import('../parsers/pdf-parser');
    const arrayBuffer = await file.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    const pdfResult = await extractTextFromPdfBytes(bytes);

    const resumeId = `res_${crypto.randomUUID().slice(0, 10)}`;
    const draft = buildResumeDraftFromText(resumeId, pdfResult.extractedText, {
      pages: pdfResult.pages,
      warnings: pdfResult.warnings,
    });

    const master = (await loadMasterProfile()) ?? createEmptyMasterProfile();
    const profileMergePreview = detectMasterProfileConflicts(
      master,
      draft.detectedContact,
      draft.structured.skills,
    );

    const suggestedName = file.name.replace(/\.pdf$/i, '').trim() || 'Imported PDF Resume';

    return {
      ok: true,
      data: {
        resumeId,
        suggestedName,
        sourceFormat: 'pdf',
        draft,
        likelyScanned: pdfResult.likelyScanned,
        originalPdf: {
          fileName: file.name,
          mimeType: file.type || 'application/pdf',
          bytes,
        },
        profileMergePreview,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: formatError(
        err,
        'Could not parse PDF file. You can paste your resume text manually instead.',
      ),
    };
  }
}

export async function parseDocxResumeFile(
  file: File,
): Promise<ServiceResult<ParsedResumeImportDraft>> {
  if (file.size === 0) {
    return { ok: false, error: 'Selected DOCX file is empty.' };
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return { ok: false, error: 'DOCX file exceeds the 10 MB size limit.' };
  }

  try {
    // Dynamic import keeps mammoth + jszip out of Popup and Side Panel bundles.
    const { extractTextFromDocxBytes } = await import('../parsers/docx-parser');
    const arrayBuffer = await file.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    const docxResult = await extractTextFromDocxBytes(bytes);

    const resumeId = `res_${crypto.randomUUID().slice(0, 10)}`;
    const draft = buildResumeDraftFromText(resumeId, docxResult.extractedText, {
      warnings: docxResult.warnings,
    });

    const master = (await loadMasterProfile()) ?? createEmptyMasterProfile();
    const profileMergePreview = detectMasterProfileConflicts(
      master,
      draft.detectedContact,
      draft.structured.skills,
    );

    const suggestedName = file.name.replace(/\.docx$/i, '').trim() || 'Imported DOCX Resume';

    return {
      ok: true,
      data: {
        resumeId,
        suggestedName,
        sourceFormat: 'docx',
        draft,
        likelyScanned: docxResult.likelyImageOnly,
        profileMergePreview,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: formatError(
        err,
        'Could not parse DOCX file. You can paste your resume text manually instead.',
      ),
    };
  }
}

export async function parsePlainTextResumeDraft(
  rawText: string,
  suggestedName = 'Text Resume',
): Promise<ServiceResult<ParsedResumeImportDraft>> {
  try {
    const normalized = normalizeResumePlainText(rawText);
    const resumeId = `res_${crypto.randomUUID().slice(0, 10)}`;
    const draft = buildResumeDraftFromText(resumeId, normalized.text, {
      warnings: normalized.warnings,
    });

    const master = (await loadMasterProfile()) ?? createEmptyMasterProfile();
    const profileMergePreview = detectMasterProfileConflicts(
      master,
      draft.detectedContact,
      draft.structured.skills,
    );

    return {
      ok: true,
      data: {
        resumeId,
        suggestedName: suggestedName.trim() || 'Text Resume',
        sourceFormat: 'plain_text',
        draft,
        likelyScanned: false,
        profileMergePreview,
      },
    };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Failed to parse resume text.') };
  }
}

export async function saveVerifiedResume(options: {
  resume: ResumeRecord;
  originalPdf?: { fileName: string; mimeType: string; bytes: Uint8Array };
  setAsActive?: boolean;
  mergePreview?: ProfileMergePreview;
  selectedContactFields?: ReadonlySet<ProfileConflictField>;
  mergeNewSkills?: boolean;
}): Promise<ServiceResult<ResumeRecord>> {
  try {
    const now = new Date().toISOString();
    const blobId = options.originalPdf
      ? (options.resume.originalFileRef?.blobId ?? `blob_${options.resume.id}`)
      : undefined;

    const nextOriginalFileRef = options.originalPdf
      ? {
          blobId: blobId!,
          fileName: options.originalPdf.fileName,
          mimeType: options.originalPdf.mimeType,
          byteLength: options.originalPdf.bytes.byteLength,
        }
      : options.resume.originalFileRef;

    // Validate resume AND optional Master Profile merge BEFORE any IDB writes
    // so validation failures never orphan blobs or leave partial state.
    const verifiedResume = ResumeRecordSchema.parse({
      ...options.resume,
      schemaVersion: 1,
      originalFileRef: nextOriginalFileRef,
      evidence: options.resume.evidence.map((ev) => ({
        ...ev,
        verifiedByUser: true,
        updatedAt: now,
      })),
      updatedAt: now,
    });

    const shouldMergeMaster =
      Boolean(options.mergePreview) &&
      ((options.selectedContactFields && options.selectedContactFields.size > 0) ||
        Boolean(options.mergeNewSkills));

    let validatedMaster: MasterProfile | null = null;
    if (shouldMergeMaster && options.mergePreview) {
      const master = (await loadMasterProfile()) ?? createEmptyMasterProfile(now);
      const merged = applySelectedProfileMerges(
        master,
        options.mergePreview,
        options.selectedContactFields ?? new Set(),
        Boolean(options.mergeNewSkills),
        now,
      );
      validatedMaster = MasterProfileSchema.parse(merged);
    }

    if (options.originalPdf && blobId) {
      await saveEncryptedResumeBlob(blobId, options.originalPdf.bytes);
    }

    await saveResumeRecord(verifiedResume);

    if (validatedMaster) {
      await saveMasterProfile(validatedMaster);
    }

    const currentActive = await getActiveResumeId();
    if (options.setAsActive || !currentActive) {
      await setActiveResumeId(verifiedResume.id);
    }

    return { ok: true, data: verifiedResume };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Failed to save resume.') };
  }
}

export async function deleteSavedResume(
  resumeId: string,
): Promise<ServiceResult<{ deleted: true }>> {
  try {
    await deleteResumeRecord(resumeId);
    const activeId = await getActiveResumeId();
    if (activeId === resumeId) {
      const remaining = await listResumeRecords();
      remaining.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      await setActiveResumeId(remaining[0]?.id ?? null);
    }
    return { ok: true, data: { deleted: true } };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Failed to delete resume.') };
  }
}

export async function loadOriginalResumePdfBytes(
  blobId: string,
): Promise<ServiceResult<Uint8Array | null>> {
  try {
    const bytes = await loadEncryptedResumeBlob(blobId);
    return { ok: true, data: bytes };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Failed to load original PDF blob.') };
  }
}

export async function previewResumeSyncToMasterProfile(
  resumeId: string,
): Promise<ServiceResult<FullResumeMergePreview>> {
  try {
    const [resume, masterRaw] = await Promise.all([
      loadResumeRecord(resumeId),
      loadMasterProfile(),
    ]);
    if (!resume) {
      return { ok: false, error: 'Selected resume could not be found.' };
    }
    const master = masterRaw ?? createEmptyMasterProfile();
    const preview = buildFullResumeToMasterMergePreview(master, resume);
    return { ok: true, data: preview };
  } catch (err) {
    return {
      ok: false,
      error: formatError(err, 'Failed to compare resume against Master Profile.'),
    };
  }
}

export async function applyResumeSyncToMasterProfile(
  preview: FullResumeMergePreview,
  selection: FullResumeMergeSelection,
): Promise<ServiceResult<MasterProfile>> {
  try {
    const now = new Date().toISOString();
    const master = (await loadMasterProfile()) ?? createEmptyMasterProfile(now);
    const merged = applyFullResumeToMasterMerge(master, preview, selection, now);
    const validated = MasterProfileSchema.parse(merged);
    await saveMasterProfile(validated);
    return { ok: true, data: validated };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Failed to update Master Profile from resume.') };
  }
}
