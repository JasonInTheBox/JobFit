import type { EmbeddingProvider } from '../ai/embeddings/provider-interface';
import type { EvidenceDocumentItem } from '../domain/matching/hybrid-matcher';
import { computeDeterministicTextHash } from '../domain/matching/vector-math';
import {
  base64ToFloat32,
  deleteEmbeddingKeys,
  embeddingPrefixForSource,
  float32ToBase64,
  loadCachedEmbeddingsForSource,
  MASTER_PROFILE_EMBEDDING_SOURCE,
  resumeEmbeddingSourceId,
  saveCachedEmbeddings,
  type CachedEmbeddingRecord,
} from '../storage/repositories/embedding-repository';

export { MASTER_PROFILE_EMBEDDING_SOURCE, resumeEmbeddingSourceId };

export interface EmbeddingCacheResult {
  vectors: Map<string, Float32Array>;
  cacheHits: number;
  cacheMisses: number;
  prunedCount: number;
  modelVersion: string;
}

/**
 * Application-layer orchestrator coordinating encrypted IndexedDB embedding
 * persistence (`src/storage/`) with an interchangeable `EmbeddingProvider`
 * (`src/ai/embeddings/`).
 *
 * Security & privacy invariants:
 * - Validates `contentHash`, `modelId`, `modelVersion`, and `dimensions` on every cache hit.
 * - Prunes orphaned embedding records under `sourceId` when documents are edited
 *   or removed (including when `documents` becomes empty).
 * - If the vault is locked, falls back cleanly to ephemeral in-memory computation.
 */
export async function getOrComputeEvidenceEmbeddings(params: {
  sourceId: string;
  documents: readonly EvidenceDocumentItem[];
  provider: EmbeddingProvider;
}): Promise<EmbeddingCacheResult> {
  const vectors = new Map<string, Float32Array>();
  const sourcePrefix = embeddingPrefixForSource(params.sourceId);
  const loaded = await loadCachedEmbeddingsForSource(params.sourceId);

  const activeKeys = new Set(params.documents.map((d) => `${sourcePrefix}${d.id}`));
  const orphanKeys = loaded.allSourceKeys.filter((k) => !activeKeys.has(k));
  if (loaded.unlocked && orphanKeys.length > 0) {
    try {
      await deleteEmbeddingKeys(orphanKeys);
    } catch {
      // Non-fatal orphan cleanup failure.
    }
  }

  if (params.documents.length === 0) {
    return {
      vectors,
      cacheHits: 0,
      cacheMisses: 0,
      prunedCount: orphanKeys.length,
      modelVersion: params.provider.modelVersion,
    };
  }

  let cacheHits = 0;
  const misses: Array<{ doc: EvidenceDocumentItem; key: string; contentHash: string }> = [];

  for (const doc of params.documents) {
    const key = `${sourcePrefix}${doc.id}`;
    const contentHash = computeDeterministicTextHash(doc.text);
    const cached = loaded.records.get(key);

    if (
      cached &&
      cached.contentHash === contentHash &&
      cached.modelId === params.provider.modelId &&
      cached.modelVersion === params.provider.modelVersion &&
      cached.dimensions === params.provider.dimensions
    ) {
      const vec = base64ToFloat32(cached.vectorBase64, params.provider.dimensions);
      if (vec) {
        vectors.set(doc.id, vec);
        cacheHits += 1;
        continue;
      }
    }

    misses.push({ doc, key, contentHash });
  }

  if (misses.length > 0) {
    const computed = await params.provider.embed(misses.map((m) => m.doc.text));
    const now = new Date().toISOString();
    const toSave: Array<{ key: string; record: CachedEmbeddingRecord }> = [];

    for (let i = 0; i < misses.length; i++) {
      const miss = misses[i]!;
      const vec = computed[i];
      if (!vec || vec.length !== params.provider.dimensions) continue;
      vectors.set(miss.doc.id, vec);

      if (loaded.unlocked) {
        toSave.push({
          key: miss.key,
          record: {
            sourceId: params.sourceId,
            evidenceId: miss.doc.id,
            contentHash: miss.contentHash,
            modelId: params.provider.modelId,
            modelVersion: params.provider.modelVersion,
            dimensions: params.provider.dimensions,
            vectorBase64: float32ToBase64(vec),
            updatedAt: now,
          },
        });
      }
    }

    if (toSave.length > 0) {
      try {
        await saveCachedEmbeddings(toSave);
      } catch {
        // Non-fatal cache write failure; computed vectors remain usable.
      }
    }
  }

  return {
    vectors,
    cacheHits,
    cacheMisses: misses.length,
    prunedCount: orphanKeys.length,
    modelVersion: params.provider.modelVersion,
  };
}
