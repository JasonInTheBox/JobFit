import { ZodError } from 'zod';
import {
  createEmptyJobPreferences,
  createEmptyMasterProfile,
  JobPreferencesSchema,
  MasterProfileSchema,
  type JobPreferences,
  type MasterProfile,
} from '../domain/profile/schemas';
import type { PlaintextExportBundle } from '../domain/backup/schemas';
import {
  exportEncryptedBackup,
  exportPlaintextBundle,
  importPlaintextBundle,
  loadJobPreferences,
  loadMasterProfile,
  saveJobPreferences,
  saveMasterProfile,
  wipeAllLocalData,
  type EncryptedBackupBundle,
} from '../storage/repositories/vault-repository';

export const MAX_IMPORT_BYTES = 10 * 1024 * 1024; // 10 MB safety cap

export type ServiceResult<T> = { ok: true; data: T } | { ok: false; error: string };

function formatError(err: unknown, fallback: string): string {
  if (err instanceof ZodError) {
    return err.issues
      .map((issue) => `${issue.path.join('.') || 'value'}: ${issue.message}`)
      .join('; ');
  }
  return err instanceof Error ? err.message : fallback;
}

export async function getOrInitMasterProfile(): Promise<ServiceResult<MasterProfile>> {
  try {
    const existing = await loadMasterProfile();
    return { ok: true, data: existing ?? createEmptyMasterProfile() };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Failed to load Master Profile.') };
  }
}

export async function updateMasterProfile(
  draft: MasterProfile,
): Promise<ServiceResult<MasterProfile>> {
  try {
    const validated = MasterProfileSchema.parse({
      ...draft,
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
    });
    await saveMasterProfile(validated);
    return { ok: true, data: validated };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Failed to save Master Profile.') };
  }
}

export async function getOrInitJobPreferences(): Promise<ServiceResult<JobPreferences>> {
  try {
    const existing = await loadJobPreferences();
    return { ok: true, data: existing ?? createEmptyJobPreferences() };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Failed to load Job Preferences.') };
  }
}

export async function updateJobPreferences(
  draft: JobPreferences,
): Promise<ServiceResult<JobPreferences>> {
  try {
    const validated = JobPreferencesSchema.parse({
      ...draft,
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
    });
    await saveJobPreferences(validated);
    return { ok: true, data: validated };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Failed to save Job Preferences.') };
  }
}

export async function createEncryptedBackupExport(): Promise<ServiceResult<EncryptedBackupBundle>> {
  try {
    const bundle = await exportEncryptedBackup();
    return { ok: true, data: bundle };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Failed to export encrypted backup.') };
  }
}

export async function createPlaintextBackupExport(): Promise<ServiceResult<PlaintextExportBundle>> {
  try {
    const bundle = await exportPlaintextBundle();
    return { ok: true, data: bundle };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Failed to export plaintext data.') };
  }
}

export async function importPlaintextBackupJson(
  jsonText: string,
): Promise<ServiceResult<PlaintextExportBundle>> {
  if (new TextEncoder().encode(jsonText).byteLength > MAX_IMPORT_BYTES) {
    return {
      ok: false,
      error: 'Import file exceeds the 10 MB size limit.',
    };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax. Please select a valid JobFit export file.' };
  }

  try {
    const imported = await importPlaintextBundle(raw);
    return { ok: true, data: imported };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Imported file failed schema validation.') };
  }
}

export async function deleteAllUserData(): Promise<ServiceResult<{ wiped: true }>> {
  try {
    await wipeAllLocalData();
    return { ok: true, data: { wiped: true } };
  } catch (err) {
    return { ok: false, error: formatError(err, 'Failed to wipe local data.') };
  }
}
