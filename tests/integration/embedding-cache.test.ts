import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { localSubwordEmbeddingProvider } from '../../src/ai/embeddings/local-subword-embedding-provider';
import type { EmbeddingProvider } from '../../src/ai/embeddings/provider-interface';
import {
  getOrComputeEvidenceEmbeddings,
  resumeEmbeddingSourceId,
} from '../../src/application/embedding-service';
import { runLocalJobFitAnalysis } from '../../src/application/job-fit-service';
import { extractAtomicRequirements } from '../../src/domain/job/requirement-extractor';
import type { JobSnapshot } from '../../src/domain/job/schemas';
import type { EvidenceDocumentItem } from '../../src/domain/matching/hybrid-matcher';
import { createEmptyMasterProfile } from '../../src/domain/profile/schemas';
import type { ResumeRecord } from '../../src/domain/resume/schemas';
import {
  deleteJobFitDatabase,
  idbGetAllEntries,
  STORE_EMBEDDINGS,
} from '../../src/storage/idb/database';
import {
  deleteResumeRecord,
  saveMasterProfile,
  saveResumeRecord,
} from '../../src/storage/repositories/vault-repository';
import { setupVaultSession } from '../../src/storage/vault-session';

function installChromeMocks() {
  const localData: Record<string, unknown> = {};
  const sessionData: Record<string, unknown> = {};

  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: vi.fn(async (key?: string | string[]) => {
          if (!key) return { ...localData };
          if (typeof key === 'string') return { [key]: localData[key] };
          const out: Record<string, unknown> = {};
          for (const k of key) out[k] = localData[k];
          return out;
        }),
        set: vi.fn(async (obj: Record<string, unknown>) => {
          Object.assign(localData, obj);
        }),
        remove: vi.fn(async (key: string | string[]) => {
          for (const k of Array.isArray(key) ? key : [key]) delete localData[k];
        }),
        clear: vi.fn(async () => {
          for (const k of Object.keys(localData)) delete localData[k];
        }),
      },
      session: {
        get: vi.fn(async (key?: string | string[]) => {
          if (!key) return { ...sessionData };
          if (typeof key === 'string') return { [key]: sessionData[key] };
          const out: Record<string, unknown> = {};
          for (const k of key) out[k] = sessionData[k];
          return out;
        }),
        set: vi.fn(async (obj: Record<string, unknown>) => {
          Object.assign(sessionData, obj);
        }),
        remove: vi.fn(async (key: string | string[]) => {
          for (const k of Array.isArray(key) ? key : [key]) delete sessionData[k];
        }),
        clear: vi.fn(async () => {
          for (const k of Object.keys(sessionData)) delete sessionData[k];
        }),
      },
    },
    alarms: { create: vi.fn(), clear: vi.fn() },
    runtime: { id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', sendMessage: vi.fn(async () => {}) },
  });
}

describe('Encrypted IndexedDB embedding cache & Level 2 hybrid job fit integration', () => {
  beforeEach(async () => {
    installChromeMocks();
    await deleteJobFitDatabase();
    await setupVaultSession('CorrectHorseBatteryStaple!2026');
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await deleteJobFitDatabase();
  });

  it('caches encrypted embeddings, invalidates on text or modelVersion change, and deletes with resume', async () => {
    const docs: EvidenceDocumentItem[] = [
      { id: 'ev_1', section: 'experience', text: 'Led agile product delivery across engineering.' },
      { id: 'ev_2', section: 'skills', text: 'TypeScript, PostgreSQL' },
    ];

    const sourceId = resumeEmbeddingSourceId('res_cache_1');
    const first = await getOrComputeEvidenceEmbeddings({
      sourceId,
      documents: docs,
      provider: localSubwordEmbeddingProvider,
    });
    expect(first.cacheHits).toBe(0);
    expect(first.cacheMisses).toBe(2);

    // Raw IndexedDB records must be encrypted envelopes (no plaintext vectorBase64/text)
    const rawEntries = await idbGetAllEntries(STORE_EMBEDDINGS);
    expect(rawEntries).toHaveLength(2);
    expect(JSON.stringify(rawEntries)).not.toContain('Led agile product delivery');

    // Second call with identical text & modelVersion -> 100% cache hit
    const second = await getOrComputeEvidenceEmbeddings({
      sourceId,
      documents: docs,
      provider: localSubwordEmbeddingProvider,
    });
    expect(second.cacheHits).toBe(2);
    expect(second.cacheMisses).toBe(0);
    expect(Array.from(second.vectors.get('ev_1')!)).toEqual(Array.from(first.vectors.get('ev_1')!));

    // Edit one document & remove the second -> 1 miss + 1 orphan pruned
    const third = await getOrComputeEvidenceEmbeddings({
      sourceId,
      documents: [
        {
          id: 'ev_1',
          section: 'experience',
          text: 'Led agile product delivery and roadmap planning.',
        },
      ],
      provider: localSubwordEmbeddingProvider,
    });
    expect(third.cacheHits).toBe(0);
    expect(third.cacheMisses).toBe(1);
    expect(third.prunedCount).toBe(1);

    // Model ID or version bump -> invalidates all stale vectors
    const v2Provider: EmbeddingProvider = {
      ...localSubwordEmbeddingProvider,
      modelId: 'local-subword-concept-alt',
      modelVersion: 'local-subword-concept-v2',
    };
    const fourth = await getOrComputeEvidenceEmbeddings({
      sourceId,
      documents: docs,
      provider: v2Provider,
    });
    expect(fourth.cacheHits).toBe(0);
    expect(fourth.cacheMisses).toBe(2);

    // Save & delete the resume -> cached embeddings are cleaned up atomically
    const resume: ResumeRecord = {
      schemaVersion: 1,
      id: 'res_cache_1',
      name: 'Test Resume',
      sourceFormat: 'plain_text',
      extractedText: 'TypeScript',
      extractionWarnings: [],
      structured: {
        education: [],
        experience: [],
        projects: [],
        skills: [],
        credentials: [],
        languages: [],
        achievements: [],
      },
      evidence: [],
      createdAt: '2026-12-29T00:00:00.000Z',
      updatedAt: '2026-12-29T00:00:00.000Z',
    };
    await saveResumeRecord(resume);
    await deleteResumeRecord('res_cache_1');

    const remaining = await idbGetAllEntries(STORE_EMBEDDINGS);
    expect(remaining.filter((e) => e.key.startsWith(`emb:${sourceId}:`))).toHaveLength(0);
  });

  it('runs Level 2 hybrid local job fit end-to-end while isolating Active Resume from Master Profile', async () => {
    const profile = createEmptyMasterProfile('2026-12-29T00:00:00.000Z');
    profile.experience = [
      {
        id: 'exp_m1',
        company: 'FinCorp',
        title: 'Senior FP&A Analyst',
        startDate: '2021-01',
        isCurrent: true,
        highlights: [
          'Owned annual budget forecasting, variance reporting, and executive board decks.',
        ],
        skillsUsed: ['Excel'],
        evidenceIds: [],
      },
    ];
    await saveMasterProfile(profile);

    const resume: ResumeRecord = {
      schemaVersion: 1,
      id: 'res_empty_exp',
      name: 'Minimal Resume',
      sourceFormat: 'plain_text',
      extractedText: 'Excel analyst.',
      extractionWarnings: [],
      structured: {
        education: [],
        experience: [],
        projects: [],
        skills: [
          {
            id: 's1',
            name: 'Excel',
            normalizedKey: 'excel',
            provenance: 'explicit_skill',
            evidenceIds: ['ev_s1'],
          },
        ],
        credentials: [],
        languages: [],
        achievements: [],
      },
      evidence: [
        {
          id: 'ev_s1',
          sourceKind: 'resume',
          sourceId: 'res_empty_exp',
          section: 'skills',
          excerpt: 'Excel',
          provenance: 'explicit_skill',
          verifiedByUser: true,
          updatedAt: '2026-12-29T00:00:00.000Z',
        },
      ],
      createdAt: '2026-12-29T00:00:00.000Z',
      updatedAt: '2026-12-29T00:00:00.000Z',
    };
    await saveResumeRecord(resume);

    const jd = `
Responsibilities
- Lead annual budgeting, financial forecasting, and monthly variance analysis for leadership.
Requirements
- Excel required
`;
    const job: JobSnapshot = {
      schemaVersion: 1,
      id: 'job_fpa',
      platform: 'generic',
      extractionMethod: 'manual_paste',
      title: 'FP&A Manager',
      workArrangement: 'remote',
      employmentType: 'full_time',
      rawDescription: jd,
      requirements: extractAtomicRequirements(jd),
      extractionWarnings: [],
      extractedAt: '2026-12-29T00:00:00.000Z',
    };

    const res = await runLocalJobFitAnalysis(job, 'res_empty_exp');
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.data.mode).toBe('semantic_hybrid');
    expect(res.data.embeddingModelVersion).toBe(localSubwordEmbeddingProvider.modelVersion);

    // Master Profile matches the budgeting/forecasting narrative via hybrid semantic retrieval,
    // while Active Resume (which lacks that bullet) does NOT leak Master Profile evidence!
    const candNarrative = res.data.candidateFit.evaluations.find(
      (e) => e.category === 'experience_responsibilities',
    );
    const resNarrative = res.data.resumeFit?.evaluations.find(
      (e) => e.category === 'experience_responsibilities',
    );

    expect(candNarrative?.status).toBe('partially_supported');
    expect(candNarrative?.method).toBe('semantic_hybrid');
    expect(resNarrative?.status).toBe('unknown');
  });
});
