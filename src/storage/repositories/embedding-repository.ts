import { z } from 'zod';
import {
  base64ToBytes,
  bytesToBase64,
  decryptJsonRecord,
  encryptJsonRecord,
  type EncryptedEnvelope,
} from '../encryption/vault-crypto';
import {
  idbClearStore,
  idbDeleteMulti,
  idbGetAllEntries,
  idbPutBatch,
  STORE_EMBEDDINGS,
} from '../idb/database';
import { getUnlockedDekKey } from '../vault-session';

const PREFIX_EMBEDDING = 'emb:';

/**
 * Distinct source namespaces ensure imported resumes with arbitrary IDs (even
 * `id: "master_profile"`) can never collide with Master Profile embedding keys.
 */
export const MASTER_PROFILE_EMBEDDING_SOURCE = 'master_profile';

export function resumeEmbeddingSourceId(resumeId: string): string {
  return `resume:${resumeId}`;
}

export function embeddingPrefixForSource(sourceId: string): string {
  return `${PREFIX_EMBEDDING}${sourceId}:`;
}

export const CachedEmbeddingRecordSchema = z.object({
  sourceId: z.string().min(1),
  evidenceId: z.string().min(1),
  contentHash: z.string().min(1),
  modelId: z.string().min(1),
  modelVersion: z.string().min(1),
  dimensions: z.number().int().positive(),
  vectorBase64: z.string().min(1),
  updatedAt: z.iso.datetime(),
});
export type CachedEmbeddingRecord = z.infer<typeof CachedEmbeddingRecordSchema>;

export function float32ToBase64(vec: Float32Array): string {
  const bytes = new Uint8Array(vec.buffer, vec.byteOffset, vec.byteLength);
  return bytesToBase64(bytes);
}

export function base64ToFloat32(b64: string, expectedDims: number): Float32Array | null {
  try {
    const bytes = base64ToBytes(b64);
    if (bytes.byteLength !== expectedDims * 4) return null;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return new Float32Array(copy.buffer);
  } catch {
    return null;
  }
}

export async function loadCachedEmbeddingsForSource(sourceId: string): Promise<{
  unlocked: boolean;
  records: Map<string, CachedEmbeddingRecord>;
  allSourceKeys: string[];
}> {
  const dek = await getUnlockedDekKey();
  if (!dek) {
    return { unlocked: false, records: new Map(), allSourceKeys: [] };
  }

  const sourcePrefix = embeddingPrefixForSource(sourceId);
  const records = new Map<string, CachedEmbeddingRecord>();
  const allSourceKeys: string[] = [];

  try {
    const entries = await idbGetAllEntries(STORE_EMBEDDINGS);
    for (const entry of entries) {
      if (!entry.key.startsWith(sourcePrefix)) continue;
      allSourceKeys.push(entry.key);
      try {
        const parsed = await decryptJsonRecord(
          dek,
          { storeName: STORE_EMBEDDINGS, recordId: entry.key },
          entry.value,
          CachedEmbeddingRecordSchema,
        );
        records.set(entry.key, parsed);
      } catch {
        // Corrupted or stale entry; caller will recompute and overwrite.
      }
    }
  } catch {
    // Non-fatal IDB read failure; caller recomputes in memory.
  }

  return { unlocked: true, records, allSourceKeys };
}

export async function saveCachedEmbeddings(
  entries: ReadonlyArray<{ key: string; record: CachedEmbeddingRecord }>,
): Promise<void> {
  if (entries.length === 0) return;
  const dek = await getUnlockedDekKey();
  if (!dek) return;

  const batch: Array<{ key: string; value: EncryptedEnvelope }> = [];
  for (const item of entries) {
    const envelope = await encryptJsonRecord(
      dek,
      { storeName: STORE_EMBEDDINGS, recordId: item.key },
      item.record,
    );
    batch.push({ key: item.key, value: envelope });
  }
  await idbPutBatch(STORE_EMBEDDINGS, batch);
}

export async function deleteEmbeddingKeys(keys: readonly string[]): Promise<void> {
  if (keys.length === 0) return;
  await idbDeleteMulti(
    keys.map((key) => ({ storeName: STORE_EMBEDDINGS as typeof STORE_EMBEDDINGS, key })),
  );
}

export async function deleteCachedEmbeddingsForSource(sourceId: string): Promise<void> {
  const sourcePrefix = embeddingPrefixForSource(sourceId);
  const entries = await idbGetAllEntries(STORE_EMBEDDINGS);
  const keys = entries.filter((e) => e.key.startsWith(sourcePrefix)).map((e) => e.key);
  await deleteEmbeddingKeys(keys);
}

export async function clearAllCachedEmbeddings(): Promise<void> {
  await idbClearStore(STORE_EMBEDDINGS);
}
