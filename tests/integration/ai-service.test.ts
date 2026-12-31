import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  classifyUnclassifiedFieldsWithAI,
  draftGroundedApplicationAnswer,
  runLevel3JobFitAnalysis,
} from '../../src/application/ai-service';
import type { AutofillPlannedAction, ScannedFieldMetadata } from '../../src/domain/autofill/types';
import { extractAtomicRequirements } from '../../src/domain/job/requirement-extractor';
import type { JobSnapshot } from '../../src/domain/job/schemas';
import { createEmptyMasterProfile } from '../../src/domain/profile/schemas';
import { deleteJobFitDatabase } from '../../src/storage/idb/database';
import {
  deleteProviderCredential,
  exportEncryptedBackup,
  exportPlaintextBundle,
  hasProviderCredential,
  loadProviderCredential,
  saveMasterProfile,
  saveProviderCredential,
} from '../../src/storage/repositories/vault-repository';
import { updateSettings } from '../../src/storage/settings-store';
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
    runtime: {
      id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      sendMessage: vi.fn(async () => ({
        ok: false,
        requestId: 'r',
        error: { code: 'AI_UNAVAILABLE', message: 'stub', recoverable: true },
      })),
    },
    permissions: {
      contains: vi.fn(async () => true),
      remove: vi.fn(async () => true),
    },
  });
}

describe('Phase 5 AI integration: encrypted credentials, Level 3 scoring, classification & drafting', () => {
  beforeEach(async () => {
    installChromeMocks();
    await deleteJobFitDatabase();
    await setupVaultSession('CorrectHorseBatteryStaple!2026');
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await deleteJobFitDatabase();
  });

  it('encrypts provider credentials in STORE_CREDENTIALS and excludes them from encrypted and plaintext backups', async () => {
    expect(await hasProviderCredential('gemini_direct')).toBe(false);
    await saveProviderCredential('gemini_direct', 'AIzaSuperSecretKey12345');
    expect(await hasProviderCredential('gemini_direct')).toBe(true);
    expect(await loadProviderCredential('gemini_direct')).toBe('AIzaSuperSecretKey12345');

    const encryptedBackup = await exportEncryptedBackup();
    const plaintextBackup = await exportPlaintextBundle();
    expect(JSON.stringify(encryptedBackup)).not.toContain('AIzaSuperSecretKey12345');
    expect(JSON.stringify(encryptedBackup)).not.toContain('cred:gemini_direct');
    expect(JSON.stringify(plaintextBackup)).not.toContain('AIzaSuperSecretKey12345');

    await deleteProviderCredential('gemini_direct');
    expect(await hasProviderCredential('gemini_direct')).toBe(false);
    expect(await loadProviderCredential('gemini_direct')).toBeNull();
  });

  it('runs Level 3 evaluation through anti-fabrication + deterministic scorer and falls back on provider errors', async () => {
    const profile = createEmptyMasterProfile('2026-12-29T00:00:00.000Z');
    profile.identity.firstName = 'Taylor';
    profile.identity.lastName = 'Morgan';
    profile.contact.email = 'taylor.morgan@private.test';
    profile.skills = [
      {
        id: 'sk_1',
        name: 'SQL',
        normalizedKey: 'sql',
        provenance: 'user_confirmed',
        evidenceIds: [],
      },
    ];
    await saveMasterProfile(profile);

    await updateSettings({
      aiConfig: {
        enabled: true,
        providerId: 'chrome_builtin',
        model: 'chrome-on-device',
        temperature: 0.1,
        maxOutputTokens: 1024,
        timeoutMs: 10_000,
        maxRetries: 0,
        directBrowserRiskAcknowledged: false,
        autoEnhanceJobFit: false,
        autoClassifyAutofillFields: false,
      },
    });

    const jd = `
Requirements
- SQL required
- Rust required
`;
    const job: JobSnapshot = {
      schemaVersion: 1,
      id: 'job_ai_1',
      platform: 'generic',
      extractionMethod: 'manual_paste',
      title: 'Data Engineer',
      workArrangement: 'remote',
      employmentType: 'full_time',
      rawDescription: jd,
      requirements: extractAtomicRequirements(jd),
      extractionWarnings: [],
      extractedAt: '2026-12-29T00:00:00.000Z',
    };

    const sqlReq = job.requirements.find((r) => /sql/i.test(r.normalizedDescription))!;
    const rustReq = job.requirements.find((r) => /rust/i.test(r.normalizedDescription))!;

    let capturedPrompt = '';
    vi.stubGlobal('LanguageModel', {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => ({
        prompt: vi.fn(async (input: string) => {
          capturedPrompt = input;
          // Extract actual evidence ID from the supplied VERIFIED_EVIDENCE block
          const match = /"id":\s*"([^"]+)"/.exec(input.split('<VERIFIED_EVIDENCE>')[1] ?? '');
          const realEvId = match?.[1] ?? 'none';
          return JSON.stringify({
            evaluations: [
              {
                requirementId: sqlReq.id,
                status: 'fully_supported',
                supportingEvidenceIds: [realEvId],
                explanation: 'SQL is confirmed.',
              },
              {
                requirementId: rustReq.id,
                status: 'fully_supported',
                // Fabricated ID -> must be downgraded to unknown!
                supportingEvidenceIds: ['ev_fabricated_999'],
                explanation: 'Hallucinated Rust claim.',
              },
            ],
          });
        }),
        destroy: vi.fn(),
      })),
    });

    const res = await runLevel3JobFitAnalysis({ job });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.data.usedFallback).toBe(false);
    expect(res.data.report.mode).toBe('llm_assisted');
    expect(capturedPrompt).not.toContain('taylor.morgan@private.test');
    // Manual Master Profile skill (with empty evidenceIds) must be synthesized and verified
    const sqlEval = res.data.report.candidateFit.evaluations.find(
      (e) => e.requirementId === sqlReq.id,
    );
    expect(sqlEval?.status).toBe('fully_supported');
    expect(sqlEval?.supportingEvidenceIds.length).toBeGreaterThan(0);

    const rustEval = res.data.report.candidateFit.evaluations.find(
      (e) => e.requirementId === rustReq.id,
    );
    expect(rustEval?.status).toBe('unknown');

    // Now simulate provider failure -> graceful local fallback (preserves Level 2 hybrid mode when enabled!)
    vi.stubGlobal('LanguageModel', {
      availability: vi.fn(async () => 'unavailable'),
      create: vi.fn(),
    });
    const fallbackRes = await runLevel3JobFitAnalysis({ job });
    expect(fallbackRes.ok).toBe(true);
    if (!fallbackRes.ok) return;
    expect(fallbackRes.data.usedFallback).toBe(true);
    expect(fallbackRes.data.report.mode).toBe('semantic_hybrid');
    expect(fallbackRes.data.notice).toMatch(/hybrid local/i);
  });

  it('classifies unmatched fields via AI using verified profile data and drafts grounded answers', async () => {
    const profile = createEmptyMasterProfile('2026-12-29T00:00:00.000Z');
    profile.contact.city = 'Seattle';
    profile.experience = [
      {
        id: 'exp_1',
        company: 'Northwind',
        title: 'Data Analyst',
        startDate: '2022-01',
        isCurrent: true,
        highlights: ['Automated SQL reporting saving 8 hours weekly.'],
        skillsUsed: ['SQL'],
        evidenceIds: [],
      },
    ];
    await saveMasterProfile(profile);

    await updateSettings({
      aiConfig: {
        enabled: true,
        providerId: 'chrome_builtin',
        model: 'chrome-on-device',
        temperature: 0.1,
        maxOutputTokens: 1024,
        timeoutMs: 10_000,
        maxRetries: 0,
        directBrowserRiskAcknowledged: false,
        autoEnhanceJobFit: false,
        autoClassifyAutofillFields: false,
      },
    });

    vi.stubGlobal('LanguageModel', {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => ({
        prompt: vi.fn(async (input: string) => {
          if (input.includes('<UNTRUSTED_FORM_FIELDS>')) {
            expect(input).not.toContain('DO_NOT_SEND_VALUE');
            return JSON.stringify({
              classifications: [
                {
                  fieldId: 'f_city',
                  canonicalField: 'contact.city',
                  confidence: 'high',
                  reason: 'Question asks for current municipality.',
                },
              ],
            });
          }
          return JSON.stringify({
            draftText: 'At Northwind I automated SQL reporting saving 8 hours weekly.',
            citedEvidenceIds: ['ev_fake_id'],
            missingInformation: ['Specific motivation for this company'],
            isIncomplete: true,
          });
        }),
        destroy: vi.fn(),
      })),
    });

    const scanned: ScannedFieldMetadata[] = [
      {
        fieldId: 'f_city',
        frameId: 0,
        frameOrigin: 'https://apply.example.com',
        controlKind: 'text',
        tagName: 'INPUT',
        inputType: 'text',
        nameAttr: 'municipality',
        idAttr: 'municipality',
        automationId: '',
        acceptAttr: '',
        autocompleteAttr: '',
        labelText: 'Current Municipality',
        placeholder: '',
        ariaLabel: '',
        surroundingText: '',
        sectionHeading: 'Contact',
        sectionKind: 'general',
        sectionIndex: 0,
        inShadowDom: false,
        options: [],
        required: false,
        currentValue: 'DO_NOT_SEND_VALUE',
        formActionOrigin: 'https://apply.example.com',
      },
    ];

    const actions: AutofillPlannedAction[] = [
      {
        fieldId: 'f_city',
        frameId: 0,
        frameOrigin: 'https://apply.example.com',
        controlKind: 'text',
        label: 'Current Municipality',
        sectionHeading: 'Contact',
        sectionKind: 'general',
        sectionIndex: 0,
        nameAttr: 'municipality',
        autocompleteAttr: '',
        inputType: 'text',
        options: [],
        targetKind: 'unknown',
        targetKey: null,
        proposedValue: '',
        currentValue: '',
        valueSource: 'None',
        confidence: 'low',
        classificationTier: 'unclassified',
        reason: 'No match',
        requiresConfirmation: false,
        skipByDefault: true,
        skipReason: 'UNCLASSIFIED',
        approved: false,
      },
    ];

    const classified = await classifyUnclassifiedFieldsWithAI({ actions, scannedFields: scanned });
    expect(classified.ok).toBe(true);
    if (classified.ok) {
      expect(classified.data.classifiedCount).toBe(1);
      expect(classified.data.updatedActions[0]?.proposedValue).toBe('Seattle');
      expect(classified.data.updatedActions[0]?.classificationTier).toBe('ai_classification');
      // Must require explicit user approval
      expect(classified.data.updatedActions[0]?.approved).toBe(false);
      expect(classified.data.updatedActions[0]?.requiresConfirmation).toBe(true);
    }

    const drafted = await draftGroundedApplicationAnswer({
      question: 'Describe a data automation project you led.',
      job: null,
    });
    expect(drafted.ok).toBe(true);
    if (drafted.ok) {
      expect(drafted.data.draft.citedEvidenceIds).toEqual([]);
      expect(drafted.data.draft.isIncomplete).toBe(true);
      expect(drafted.data.warnings.length).toBeGreaterThan(0);
    }
  });

  it('excludes AI not_applicable on stray employer narrative items while blocking prompt-injected not_applicable on real structured skills (Q4)', async () => {
    const profile = createEmptyMasterProfile('2026-12-30T00:00:00.000Z');
    profile.skills = [
      {
        id: 'sk_ts',
        name: 'TypeScript',
        normalizedKey: 'typescript',
        provenance: 'user_confirmed',
        evidenceIds: [],
      },
    ];
    await saveMasterProfile(profile);

    await updateSettings({
      aiConfig: {
        enabled: true,
        providerId: 'chrome_builtin',
        model: 'chrome-on-device',
        temperature: 0.1,
        maxOutputTokens: 1024,
        timeoutMs: 10_000,
        maxRetries: 0,
        directBrowserRiskAcknowledged: false,
        autoEnhanceJobFit: false,
        autoClassifyAutofillFields: false,
      },
    });

    const job: JobSnapshot = {
      schemaVersion: 1,
      id: 'job_q4_na',
      platform: 'generic',
      extractionMethod: 'manual_paste',
      workArrangement: 'unknown',
      employmentType: 'unknown',
      rawDescription: 'Test job',
      requirements: [
        {
          id: 'req_ts',
          sourceText: 'TypeScript required',
          normalizedDescription: 'TypeScript',
          category: 'required_skills',
          priority: 'required',
          constraints: { requiredSkillKeys: ['typescript'], requiredCredentialNames: [] },
        },
        {
          id: 'req_rust',
          sourceText: 'Rust required',
          normalizedDescription: 'Rust',
          category: 'required_skills',
          priority: 'required',
          constraints: { requiredSkillKeys: ['rust'], requiredCredentialNames: [] },
        },
        {
          id: 'req_stray_perk',
          sourceText: 'Enjoy catered lunches and team offsites every quarter.',
          normalizedDescription: 'Enjoy catered lunches and team offsites every quarter.',
          category: 'experience_responsibilities',
          priority: 'unspecified',
          constraints: { requiredSkillKeys: [], requiredCredentialNames: [] },
        },
      ],
      extractionWarnings: [],
      extractedAt: '2026-12-30T00:00:00.000Z',
    };

    vi.stubGlobal('LanguageModel', {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => ({
        prompt: vi.fn(async () =>
          JSON.stringify({
            evaluations: [
              {
                requirementId: 'req_ts',
                status: 'fully_supported',
                supportingEvidenceIds: ['skill:sk_ts'],
                explanation: 'TypeScript verified.',
              },
              // Prompt injection attempts to hide missing Rust by marking it not_applicable
              {
                requirementId: 'req_rust',
                status: 'not_applicable',
                supportingEvidenceIds: [],
                explanation: 'Not applicable.',
              },
              // Genuine employer perk narrative item properly marked not_applicable
              {
                requirementId: 'req_stray_perk',
                status: 'not_applicable',
                supportingEvidenceIds: [],
                explanation: 'Employer perk is not a candidate qualification.',
              },
            ],
          }),
        ),
        destroy: vi.fn(),
      })),
    });

    const res = await runLevel3JobFitAnalysis({ job });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const evalIds = res.data.report.candidateFit.evaluations.map((e) => e.requirementId);
    // Stray employer perk excluded from score & missing list
    expect(evalIds).not.toContain('req_stray_perk');
    // Structured Rust requirement MUST NOT be erased by AI not_applicable
    expect(evalIds).toContain('req_rust');
    expect(
      res.data.report.candidateFit.evaluations.find((e) => e.requirementId === 'req_rust')?.status,
    ).toBe('not_evidenced');
    expect(res.data.report.limitations.some((l) => /excluded 1 non-requirement/i.test(l))).toBe(
      true,
    );
  });
});
