import { describe, expect, it } from 'vitest';
import { LearnedFieldMappingSchema } from '../../src/domain/autofill/schemas';
import {
  createEmptyJobPreferences,
  createEmptyMasterProfile,
  JobPreferencesSchema,
  MasterProfileSchema,
} from '../../src/domain/profile/schemas';
import { ResumeRecordSchema } from '../../src/domain/resume/schemas';
import { IsoDateSchema, SafeHttpUrlSchema } from '../../src/domain/shared/primitives';

describe('domain shared primitives', () => {
  it('validates real calendar partial ISO dates and rejects invalid calendar dates', () => {
    expect(IsoDateSchema.safeParse('2024').success).toBe(true);
    expect(IsoDateSchema.safeParse('2024-02').success).toBe(true);
    expect(IsoDateSchema.safeParse('2024-02-29').success).toBe(true); // Leap year

    expect(IsoDateSchema.safeParse('2025-02-29').success).toBe(false);
    expect(IsoDateSchema.safeParse('2025-02-31').success).toBe(false);
    expect(IsoDateSchema.safeParse('2025-99-99').success).toBe(false);
    expect(IsoDateSchema.safeParse('not-a-date').success).toBe(false);
  });

  it('allows http/https URLs and rejects javascript: and data: XSS URLs', () => {
    expect(SafeHttpUrlSchema.safeParse('https://linkedin.com/in/alex').success).toBe(true);
    expect(SafeHttpUrlSchema.safeParse('http://localhost:3000/jobs').success).toBe(true);

    expect(SafeHttpUrlSchema.safeParse('javascript:alert(1)').success).toBe(false);
    expect(SafeHttpUrlSchema.safeParse('data:text/html,<script>alert(1)</script>').success).toBe(
      false,
    );
    expect(SafeHttpUrlSchema.safeParse('file:///etc/passwd').success).toBe(false);
  });
});

describe('profile, preferences, resume, and autofill schemas', () => {
  it('creates valid empty master profile and job preferences', () => {
    const profile = createEmptyMasterProfile('2026-12-25T00:00:00.000Z');
    const prefs = createEmptyJobPreferences('2026-12-25T00:00:00.000Z');

    expect(MasterProfileSchema.safeParse(profile).success).toBe(true);
    expect(JobPreferencesSchema.safeParse(prefs).success).toBe(true);
  });

  it('supports hourly and monthly compensation preferences across industries', () => {
    const prefs = JobPreferencesSchema.parse({
      schemaVersion: 1,
      compensation: { currency: 'USD', period: 'hourly', minimum: 45, preferred: 55 },
      workArrangements: ['onsite', 'hybrid'],
      updatedAt: '2026-12-25T00:00:00.000Z',
    });

    expect(prefs.compensation?.period).toBe('hourly');
    expect(prefs.compensation?.minimum).toBe(45);
  });

  it('normalizes site-scoped LearnedFieldMapping origin and rejects missing origin', () => {
    const missingOrigin = LearnedFieldMappingSchema.safeParse({
      schemaVersion: 1,
      id: 'map_1',
      scope: 'site',
      fieldSignature: { normalizedLabel: 'phone number' },
      targetKind: 'profile_field',
      targetKey: 'contact.phone',
      updatedAt: '2026-12-25T00:00:00.000Z',
    });
    expect(missingOrigin.success).toBe(false);

    const validSite = LearnedFieldMappingSchema.parse({
      schemaVersion: 1,
      id: 'map_2',
      scope: 'site',
      origin: 'https://boards.greenhouse.io/acme/jobs/123?utm=test',
      fieldSignature: { normalizedLabel: 'phone number' },
      targetKind: 'profile_field',
      targetKey: 'contact.phone',
      updatedAt: '2026-12-25T00:00:00.000Z',
    });
    expect(validSite.origin).toBe('https://boards.greenhouse.io');
  });

  it('validates a resume record with isolated evidence records', () => {
    const parsed = ResumeRecordSchema.safeParse({
      schemaVersion: 1,
      id: 'res_1',
      name: 'Clinical Nurse — 2026',
      sourceFormat: 'pdf',
      extractedText: 'Registered Nurse (RN), California Board of Registered Nursing.',
      pageCount: 2,
      structured: {
        credentials: [
          {
            id: 'cred_1',
            kind: 'license',
            name: 'Registered Nurse (RN)',
            jurisdiction: 'CA',
            evidenceIds: ['ev_1'],
          },
        ],
      },
      evidence: [
        {
          id: 'ev_1',
          sourceKind: 'resume',
          sourceId: 'res_1',
          section: 'licenses',
          pageNumber: 1,
          excerpt: 'Registered Nurse (RN), California Board of Registered Nursing.',
          provenance: 'user_confirmed',
          verifiedByUser: true,
          updatedAt: '2026-12-25T00:00:00.000Z',
        },
      ],
      createdAt: '2026-12-25T00:00:00.000Z',
      updatedAt: '2026-12-25T00:00:00.000Z',
    });
    expect(parsed.success).toBe(true);
  });
});
