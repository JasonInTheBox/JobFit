import { z } from 'zod';
import {
  CustomAnswerSchema,
  LearnedFieldMappingSchema,
  type CustomAnswer,
  type LearnedFieldMapping,
} from '../../domain/autofill/schemas';
import {
  PlaintextExportBundleSchema,
  type PlaintextExportBundle,
} from '../../domain/backup/schemas';
import {
  JobPreferencesSchema,
  MasterProfileSchema,
  type JobPreferences,
  type MasterProfile,
} from '../../domain/profile/schemas';
import { ResumeRecordSchema, type ResumeRecord } from '../../domain/resume/schemas';
import { TrackedApplicationSchema, type TrackedApplication } from '../../domain/tracker/schemas';
import {
  decryptBinaryBlob,
  decryptJsonRecord,
  encryptBinaryBlob,
  encryptJsonRecord,
  EncryptedEnvelopeSchema,
  VaultMetadataSchema,
  type EncryptedBinaryEnvelope,
  type EncryptedEnvelope,
} from '../encryption/vault-crypto';
import {
  deleteJobFitDatabase,
  idbClearStore,
  idbDelete,
  idbDeleteMulti,
  idbGet,
  idbGetAllEntries,
  idbPut,
  idbPutBatch,
  STORE_CREDENTIALS,
  STORE_EMBEDDINGS,
  STORE_RESUME_BLOBS,
  STORE_VAULT_RECORDS,
} from '../idb/database';
import { notifyVaultDataChanged } from '../data-sync';
import { getUnlockedDekKey, getVaultMetadataForBackup, lockVaultSession } from '../vault-session';
import { embeddingPrefixForSource, resumeEmbeddingSourceId } from './embedding-repository';

const RECORD_MASTER_PROFILE = 'master_profile';
const RECORD_JOB_PREFERENCES = 'job_preferences';
const PREFIX_RESUME = 'resume:';
const PREFIX_CUSTOM_ANSWER = 'custom_answer:';
const PREFIX_LEARNED_MAPPING = 'learned_mapping:';
const PREFIX_TRACKED_APP = 'tracked_app:';
const PREFIX_CREDENTIAL = 'cred:';

const StoredCredentialRecordSchema = z.object({
  secret: z.string().min(1),
  boundOrigin: z.string().optional(),
  updatedAt: z.iso.datetime(),
});

export class VaultLockedError extends Error {
  constructor() {
    super('Vault is locked. Unlock the vault before accessing personal data.');
    this.name = 'VaultLockedError';
  }
}

export const EncryptedBackupBundleSchema = z.object({
  schemaVersion: z.literal(1),
  exportKind: z.literal('encrypted'),
  exportedAt: z.iso.datetime(),
  vaultMetadata: VaultMetadataSchema,
  records: z.record(z.string(), EncryptedEnvelopeSchema),
});
export type EncryptedBackupBundle = z.infer<typeof EncryptedBackupBundleSchema>;

async function requireDek(): Promise<CryptoKey> {
  const dek = await getUnlockedDekKey();
  if (!dek) {
    throw new VaultLockedError();
  }
  return dek;
}

export async function saveMasterProfile(profile: MasterProfile): Promise<void> {
  const validated = MasterProfileSchema.parse(profile);
  const dek = await requireDek();
  const envelope = await encryptJsonRecord(
    dek,
    { storeName: STORE_VAULT_RECORDS, recordId: RECORD_MASTER_PROFILE },
    validated,
  );
  await idbPut(STORE_VAULT_RECORDS, RECORD_MASTER_PROFILE, envelope);
  await notifyVaultDataChanged('master_profile');
}

export async function loadMasterProfile(): Promise<MasterProfile | null> {
  const dek = await requireDek();
  const raw = await idbGet(STORE_VAULT_RECORDS, RECORD_MASTER_PROFILE);
  if (raw === undefined) return null;
  return decryptJsonRecord(
    dek,
    { storeName: STORE_VAULT_RECORDS, recordId: RECORD_MASTER_PROFILE },
    raw,
    MasterProfileSchema,
  );
}

export async function saveJobPreferences(prefs: JobPreferences): Promise<void> {
  const validated = JobPreferencesSchema.parse(prefs);
  const dek = await requireDek();
  const envelope = await encryptJsonRecord(
    dek,
    { storeName: STORE_VAULT_RECORDS, recordId: RECORD_JOB_PREFERENCES },
    validated,
  );
  await idbPut(STORE_VAULT_RECORDS, RECORD_JOB_PREFERENCES, envelope);
  await notifyVaultDataChanged('job_preferences');
}

export async function loadJobPreferences(): Promise<JobPreferences | null> {
  const dek = await requireDek();
  const raw = await idbGet(STORE_VAULT_RECORDS, RECORD_JOB_PREFERENCES);
  if (raw === undefined) return null;
  return decryptJsonRecord(
    dek,
    { storeName: STORE_VAULT_RECORDS, recordId: RECORD_JOB_PREFERENCES },
    raw,
    JobPreferencesSchema,
  );
}

export async function saveResumeRecord(resume: ResumeRecord): Promise<void> {
  const validated = ResumeRecordSchema.parse(resume);
  const dek = await requireDek();
  const recordId = `${PREFIX_RESUME}${validated.id}`;
  const envelope = await encryptJsonRecord(
    dek,
    { storeName: STORE_VAULT_RECORDS, recordId },
    validated,
  );
  await idbPut(STORE_VAULT_RECORDS, recordId, envelope);
  await notifyVaultDataChanged('resumes');
}

export async function loadResumeRecord(resumeId: string): Promise<ResumeRecord | null> {
  const dek = await requireDek();
  const recordId = `${PREFIX_RESUME}${resumeId}`;
  const raw = await idbGet(STORE_VAULT_RECORDS, recordId);
  if (raw === undefined) return null;
  return decryptJsonRecord(
    dek,
    { storeName: STORE_VAULT_RECORDS, recordId },
    raw,
    ResumeRecordSchema,
  );
}

export async function listResumeRecords(): Promise<ResumeRecord[]> {
  const dek = await requireDek();
  const entries = await idbGetAllEntries(STORE_VAULT_RECORDS);
  const resumes: ResumeRecord[] = [];
  for (const entry of entries) {
    if (!entry.key.startsWith(PREFIX_RESUME)) continue;
    const record = await decryptJsonRecord(
      dek,
      { storeName: STORE_VAULT_RECORDS, recordId: entry.key },
      entry.value,
      ResumeRecordSchema,
    );
    resumes.push(record);
  }
  return resumes;
}

export async function deleteResumeRecord(resumeId: string, blobId?: string): Promise<void> {
  const dek = await requireDek();
  const recordId = `${PREFIX_RESUME}${resumeId}`;
  let resolvedBlobId = blobId;

  if (!resolvedBlobId) {
    const raw = await idbGet(STORE_VAULT_RECORDS, recordId);
    if (raw !== undefined) {
      const existing = await decryptJsonRecord(
        dek,
        { storeName: STORE_VAULT_RECORDS, recordId },
        raw,
        ResumeRecordSchema,
      );
      resolvedBlobId = existing.originalFileRef?.blobId;
    }
  }

  const ops: Array<{
    storeName: typeof STORE_VAULT_RECORDS | typeof STORE_RESUME_BLOBS | typeof STORE_EMBEDDINGS;
    key: string;
  }> = [{ storeName: STORE_VAULT_RECORDS, key: recordId }];
  if (resolvedBlobId) {
    ops.push({ storeName: STORE_RESUME_BLOBS, key: resolvedBlobId });
  }
  // Clean up any cached embeddings for the deleted resume atomically in the same transaction.
  const embPrefix = embeddingPrefixForSource(resumeEmbeddingSourceId(resumeId));
  const embEntries = await idbGetAllEntries(STORE_EMBEDDINGS);
  for (const entry of embEntries) {
    if (entry.key.startsWith(embPrefix)) {
      ops.push({ storeName: STORE_EMBEDDINGS, key: entry.key });
    }
  }
  await idbDeleteMulti(ops);
  await notifyVaultDataChanged('resumes');
}

export async function saveEncryptedResumeBlob(blobId: string, bytes: Uint8Array): Promise<void> {
  const dek = await requireDek();
  const envelope = await encryptBinaryBlob(
    dek,
    { storeName: STORE_RESUME_BLOBS, recordId: blobId },
    bytes,
  );
  await idbPut(STORE_RESUME_BLOBS, blobId, envelope);
}

export async function loadEncryptedResumeBlob(blobId: string): Promise<Uint8Array | null> {
  const dek = await requireDek();
  const raw = await idbGet<EncryptedBinaryEnvelope>(STORE_RESUME_BLOBS, blobId);
  if (raw === undefined) return null;
  return decryptBinaryBlob(dek, { storeName: STORE_RESUME_BLOBS, recordId: blobId }, raw);
}

export async function saveCustomAnswer(answer: CustomAnswer): Promise<void> {
  const validated = CustomAnswerSchema.parse(answer);
  const dek = await requireDek();
  const recordId = `${PREFIX_CUSTOM_ANSWER}${validated.id}`;
  const envelope = await encryptJsonRecord(
    dek,
    { storeName: STORE_VAULT_RECORDS, recordId },
    validated,
  );
  await idbPut(STORE_VAULT_RECORDS, recordId, envelope);
  await notifyVaultDataChanged('custom_answers');
}

export async function listCustomAnswers(): Promise<CustomAnswer[]> {
  const dek = await requireDek();
  const entries = await idbGetAllEntries(STORE_VAULT_RECORDS);
  const answers: CustomAnswer[] = [];
  for (const entry of entries) {
    if (!entry.key.startsWith(PREFIX_CUSTOM_ANSWER)) continue;
    answers.push(
      await decryptJsonRecord(
        dek,
        { storeName: STORE_VAULT_RECORDS, recordId: entry.key },
        entry.value,
        CustomAnswerSchema,
      ),
    );
  }
  return answers;
}

export async function deleteCustomAnswer(answerId: string): Promise<void> {
  await requireDek();
  await idbDeleteMulti([
    { storeName: STORE_VAULT_RECORDS, key: `${PREFIX_CUSTOM_ANSWER}${answerId}` },
  ]);
  await notifyVaultDataChanged('custom_answers');
}

export async function saveLearnedFieldMapping(mapping: LearnedFieldMapping): Promise<void> {
  const validated = LearnedFieldMappingSchema.parse(mapping);
  const dek = await requireDek();
  const recordId = `${PREFIX_LEARNED_MAPPING}${validated.id}`;
  const envelope = await encryptJsonRecord(
    dek,
    { storeName: STORE_VAULT_RECORDS, recordId },
    validated,
  );
  await idbPut(STORE_VAULT_RECORDS, recordId, envelope);
  await notifyVaultDataChanged('learned_mappings');
}

export async function listLearnedFieldMappings(): Promise<LearnedFieldMapping[]> {
  const dek = await requireDek();
  const entries = await idbGetAllEntries(STORE_VAULT_RECORDS);
  const mappings: LearnedFieldMapping[] = [];
  for (const entry of entries) {
    if (!entry.key.startsWith(PREFIX_LEARNED_MAPPING)) continue;
    mappings.push(
      await decryptJsonRecord(
        dek,
        { storeName: STORE_VAULT_RECORDS, recordId: entry.key },
        entry.value,
        LearnedFieldMappingSchema,
      ),
    );
  }
  return mappings;
}

export async function deleteLearnedFieldMapping(mappingId: string): Promise<void> {
  await requireDek();
  await idbDeleteMulti([
    { storeName: STORE_VAULT_RECORDS, key: `${PREFIX_LEARNED_MAPPING}${mappingId}` },
  ]);
  await notifyVaultDataChanged('learned_mappings');
}

export async function saveTrackedApplication(application: TrackedApplication): Promise<void> {
  const validated = TrackedApplicationSchema.parse(application);
  const dek = await requireDek();
  const recordId = `${PREFIX_TRACKED_APP}${validated.id}`;
  const envelope = await encryptJsonRecord(
    dek,
    { storeName: STORE_VAULT_RECORDS, recordId },
    validated,
  );
  await idbPut(STORE_VAULT_RECORDS, recordId, envelope);
  await notifyVaultDataChanged('tracked_applications');
}

/**
 * Atomically validates, encrypts, and stores a batch of tracked applications
 * in a single IndexedDB transaction with a single change notification.
 */
export async function saveTrackedApplicationsBatch(
  applications: readonly TrackedApplication[],
): Promise<void> {
  if (applications.length === 0) return;
  const validated = applications.map((app) => TrackedApplicationSchema.parse(app));
  const dek = await requireDek();
  const batch: Array<{ key: string; value: EncryptedEnvelope }> = [];
  for (const app of validated) {
    const recordId = `${PREFIX_TRACKED_APP}${app.id}`;
    const envelope = await encryptJsonRecord(
      dek,
      { storeName: STORE_VAULT_RECORDS, recordId },
      app,
    );
    batch.push({ key: recordId, value: envelope });
  }
  await idbPutBatch(STORE_VAULT_RECORDS, batch);
  await notifyVaultDataChanged('tracked_applications');
}

export async function listTrackedApplications(): Promise<TrackedApplication[]> {
  const dek = await requireDek();
  const entries = await idbGetAllEntries(STORE_VAULT_RECORDS);
  const apps: TrackedApplication[] = [];
  for (const entry of entries) {
    if (!entry.key.startsWith(PREFIX_TRACKED_APP)) continue;
    apps.push(
      await decryptJsonRecord(
        dek,
        { storeName: STORE_VAULT_RECORDS, recordId: entry.key },
        entry.value,
        TrackedApplicationSchema,
      ),
    );
  }
  return apps;
}

export async function deleteTrackedApplication(applicationId: string): Promise<void> {
  await requireDek();
  await idbDeleteMulti([
    { storeName: STORE_VAULT_RECORDS, key: `${PREFIX_TRACKED_APP}${applicationId}` },
  ]);
  await notifyVaultDataChanged('tracked_applications');
}

/**
 * Stores an AI provider credential (companion token or BYOK API key) encrypted
 * inside the isolated `credentials` IndexedDB store.
 * Security invariant: `STORE_CREDENTIALS` is intentionally excluded from both
 * encrypted and plaintext user exports.
 */
export async function saveProviderCredential(
  providerId: string,
  secret: string,
  boundOrigin?: string,
): Promise<void> {
  const trimmed = secret.trim();
  if (!trimmed) {
    throw new Error('Credential value cannot be empty.');
  }
  const dek = await requireDek();
  const recordId = `${PREFIX_CREDENTIAL}${providerId}`;
  const normalizedOrigin = boundOrigin?.trim().toLowerCase() || undefined;
  const envelope = await encryptJsonRecord(
    dek,
    { storeName: STORE_CREDENTIALS, recordId },
    { secret: trimmed, boundOrigin: normalizedOrigin, updatedAt: new Date().toISOString() },
  );
  await idbPut(STORE_CREDENTIALS, recordId, envelope);
}

export async function loadProviderCredential(
  providerId: string,
  expectedOrigin?: string,
): Promise<string | null> {
  const dek = await requireDek();
  const recordId = `${PREFIX_CREDENTIAL}${providerId}`;
  const raw = await idbGet(STORE_CREDENTIALS, recordId);
  if (raw === undefined) return null;
  const parsed = await decryptJsonRecord(
    dek,
    { storeName: STORE_CREDENTIALS, recordId },
    raw,
    StoredCredentialRecordSchema,
  );
  if (expectedOrigin) {
    const normExpected = expectedOrigin.trim().toLowerCase();
    // Security invariant: never leak a credential bound to another origin
    // (or an unbound legacy credential over plaintext http:// loopback).
    if (parsed.boundOrigin && parsed.boundOrigin !== normExpected) {
      return null;
    }
    if (!parsed.boundOrigin && normExpected.startsWith('http://')) {
      return null;
    }
  }
  return parsed.secret;
}

export async function hasProviderCredential(
  providerId: string,
  expectedOrigin?: string,
): Promise<boolean> {
  if (expectedOrigin) {
    const secret = await loadProviderCredential(providerId, expectedOrigin);
    return secret !== null;
  }
  await requireDek();
  const recordId = `${PREFIX_CREDENTIAL}${providerId}`;
  const raw = await idbGet(STORE_CREDENTIALS, recordId);
  return raw !== undefined;
}

export async function deleteProviderCredential(providerId: string): Promise<void> {
  await requireDek();
  await idbDelete(STORE_CREDENTIALS, `${PREFIX_CREDENTIAL}${providerId}`);
}

/**
 * Exports encrypted vault records ONLY from `vault_records`.
 * Security invariant: The separate `credentials` store (API keys, companion
 * tokens) is intentionally excluded from encrypted backups.
 */
export async function exportEncryptedBackup(
  now = new Date().toISOString(),
): Promise<EncryptedBackupBundle> {
  const vaultMetadata = await getVaultMetadataForBackup();
  if (!vaultMetadata) {
    throw new Error('Vault is not initialized.');
  }

  const entries = await idbGetAllEntries<EncryptedEnvelope>(STORE_VAULT_RECORDS);
  const records: Record<string, EncryptedEnvelope> = {};
  for (const entry of entries) {
    const parsed = EncryptedEnvelopeSchema.parse(entry.value);
    records[entry.key] = parsed;
  }

  return EncryptedBackupBundleSchema.parse({
    schemaVersion: 1,
    exportKind: 'encrypted',
    exportedAt: now,
    vaultMetadata,
    records,
  });
}

/**
 * Exports decrypted user data after explicit user confirmation in the UI.
 * Security invariant: Credentials are never included in plaintext exports.
 */
export async function exportPlaintextBundle(
  now = new Date().toISOString(),
): Promise<PlaintextExportBundle> {
  const [
    masterProfile,
    jobPreferences,
    resumes,
    customAnswers,
    learnedMappings,
    trackedApplications,
  ] = await Promise.all([
    loadMasterProfile(),
    loadJobPreferences(),
    listResumeRecords(),
    listCustomAnswers(),
    listLearnedFieldMappings(),
    listTrackedApplications(),
  ]);

  return PlaintextExportBundleSchema.parse({
    schemaVersion: 1,
    exportKind: 'plaintext',
    exportedAt: now,
    masterProfile,
    jobPreferences,
    resumes,
    customAnswers,
    learnedMappings,
    trackedApplications,
  });
}

export async function importPlaintextBundle(raw: unknown): Promise<PlaintextExportBundle> {
  const parsed = PlaintextExportBundleSchema.parse(raw);
  const dek = await requireDek();

  // Encrypt all records upfront using a single DEK snapshot, then commit atomically.
  const batch: Array<{ key: string; value: EncryptedEnvelope }> = [];

  if (parsed.masterProfile) {
    batch.push({
      key: RECORD_MASTER_PROFILE,
      value: await encryptJsonRecord(
        dek,
        { storeName: STORE_VAULT_RECORDS, recordId: RECORD_MASTER_PROFILE },
        parsed.masterProfile,
      ),
    });
  }
  if (parsed.jobPreferences) {
    batch.push({
      key: RECORD_JOB_PREFERENCES,
      value: await encryptJsonRecord(
        dek,
        { storeName: STORE_VAULT_RECORDS, recordId: RECORD_JOB_PREFERENCES },
        parsed.jobPreferences,
      ),
    });
  }
  for (const resume of parsed.resumes) {
    const key = `${PREFIX_RESUME}${resume.id}`;
    batch.push({
      key,
      value: await encryptJsonRecord(
        dek,
        { storeName: STORE_VAULT_RECORDS, recordId: key },
        resume,
      ),
    });
  }
  for (const answer of parsed.customAnswers) {
    const key = `${PREFIX_CUSTOM_ANSWER}${answer.id}`;
    batch.push({
      key,
      value: await encryptJsonRecord(
        dek,
        { storeName: STORE_VAULT_RECORDS, recordId: key },
        answer,
      ),
    });
  }
  for (const mapping of parsed.learnedMappings) {
    const key = `${PREFIX_LEARNED_MAPPING}${mapping.id}`;
    batch.push({
      key,
      value: await encryptJsonRecord(
        dek,
        { storeName: STORE_VAULT_RECORDS, recordId: key },
        mapping,
      ),
    });
  }
  for (const app of parsed.trackedApplications) {
    const key = `${PREFIX_TRACKED_APP}${app.id}`;
    batch.push({
      key,
      value: await encryptJsonRecord(dek, { storeName: STORE_VAULT_RECORDS, recordId: key }, app),
    });
  }

  await idbPutBatch(STORE_VAULT_RECORDS, batch);
  // Clear cached embeddings on bulk plaintext import so replaced records recompute cleanly.
  await idbClearStore(STORE_EMBEDDINGS);
  await notifyVaultDataChanged('all');
  return parsed;
}

export async function wipeAllLocalData(): Promise<void> {
  // Erase session & local vault metadata FIRST for immediate cryptographic erasure,
  // even if IndexedDB deletion encounters a blocked connection.
  await lockVaultSession();
  await chrome.storage.session.clear();
  await chrome.storage.local.clear();
  await deleteJobFitDatabase();
}
