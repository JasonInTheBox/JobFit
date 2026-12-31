import { describe, expect, it } from 'vitest';
import type { QualificationFitScore } from '../../src/domain/scoring/fit-scorer';
import { buildMultiResumeComparisonReport } from '../../src/domain/scoring/resume-comparator';

function makeScore(params: {
  status?: QualificationFitScore['status'];
  pointScore: number | null;
  scoreRange?: [number, number] | null;
  coverage?: number;
  evals: Array<{
    id: string;
    desc: string;
    status: 'fully_supported' | 'partially_supported' | 'not_evidenced' | 'unknown';
    priority?: 'required' | 'preferred';
  }>;
}): QualificationFitScore {
  return {
    status: params.status ?? 'scored',
    pointScore: params.pointScore,
    scoreRange: params.scoreRange ?? null,
    coverage: params.coverage ?? 1,
    categoryBreakdown: [],
    evaluations: params.evals.map((e) => ({
      requirementId: e.id,
      category: e.priority === 'preferred' ? 'preferred_qualifications' : 'required_skills',
      priority: e.priority ?? 'required',
      description: e.desc,
      sourceText: e.desc,
      status: e.status,
      supportingEvidenceIds: e.status === 'fully_supported' ? [`ev_${e.id}`] : [],
      supportingExcerpts: [],
      explanation: e.desc,
      method: 'deterministic',
    })),
  };
}

describe('buildMultiResumeComparisonReport', () => {
  it('ranks resumes deterministically, flags best match, and computes unique strengths per resume', () => {
    const frontendScore = makeScore({
      pointScore: 88,
      coverage: 1,
      evals: [
        { id: 'r1', desc: 'React', status: 'fully_supported' },
        { id: 'r2', desc: 'TypeScript', status: 'fully_supported' },
        { id: 'r3', desc: 'Kubernetes', status: 'not_evidenced', priority: 'preferred' },
      ],
    });
    const backendScore = makeScore({
      pointScore: 55,
      coverage: 1,
      evals: [
        { id: 'r1', desc: 'React', status: 'not_evidenced' },
        { id: 'r2', desc: 'TypeScript', status: 'fully_supported' },
        { id: 'r3', desc: 'Kubernetes', status: 'fully_supported', priority: 'preferred' },
      ],
    });

    const report = buildMultiResumeComparisonReport({
      jobId: 'job_1',
      activeResumeId: 'res_be',
      analyzedAt: '2026-12-30T00:00:00.000Z',
      resumes: [
        {
          resumeId: 'res_be',
          resumeName: 'Backend & Cloud',
          updatedAt: '2026-12-29T00:00:00.000Z',
          score: backendScore,
        },
        {
          resumeId: 'res_fe',
          resumeName: 'Frontend Specialist',
          updatedAt: '2026-12-29T00:00:00.000Z',
          score: frontendScore,
        },
      ],
    });

    expect(report.comparedCount).toBe(2);
    expect(report.bestResumeId).toBe('res_fe');
    expect(report.entries[0]?.resumeId).toBe('res_fe');
    expect(report.entries[0]?.rank).toBe(1);
    expect(report.entries[0]?.isBestMatch).toBe(true);
    expect(report.entries[0]?.isActive).toBe(false);
    expect(report.entries[0]?.uniqueStrengths).toEqual(['React']);

    expect(report.entries[1]?.resumeId).toBe('res_be');
    expect(report.entries[1]?.rank).toBe(2);
    expect(report.entries[1]?.isBestMatch).toBe(false);
    expect(report.entries[1]?.isActive).toBe(true);
    expect(report.entries[1]?.uniqueStrengths).toEqual(['Kubernetes']);
  });

  it('breaks score ties using coverage, then fewer missing required items, then name', () => {
    const highCov = makeScore({
      status: 'low_coverage',
      pointScore: 70,
      scoreRange: [50, 90],
      coverage: 0.75,
      evals: [{ id: 'r1', desc: 'SQL', status: 'fully_supported' }],
    });
    const lowCov = makeScore({
      status: 'low_coverage',
      pointScore: 70,
      scoreRange: [50, 90],
      coverage: 0.5,
      evals: [{ id: 'r1', desc: 'SQL', status: 'fully_supported' }],
    });

    const report = buildMultiResumeComparisonReport({
      jobId: 'job_tie',
      activeResumeId: null,
      analyzedAt: '2026-12-30T00:00:00.000Z',
      resumes: [
        {
          resumeId: 'r_low',
          resumeName: 'A Resume',
          updatedAt: '2026-12-29T00:00:00.000Z',
          score: lowCov,
        },
        {
          resumeId: 'r_high',
          resumeName: 'Z Resume',
          updatedAt: '2026-12-29T00:00:00.000Z',
          score: highCov,
        },
      ],
    });

    expect(report.entries[0]?.resumeId).toBe('r_high');
    expect(report.bestResumeId).toBe('r_high');
  });

  it('returns bestResumeId = null when every resume has insufficient_data', () => {
    const empty = makeScore({
      status: 'insufficient_data',
      pointScore: null,
      coverage: 0,
      evals: [],
    });
    const report = buildMultiResumeComparisonReport({
      jobId: 'job_empty',
      activeResumeId: null,
      analyzedAt: '2026-12-30T00:00:00.000Z',
      resumes: [
        {
          resumeId: 'r1',
          resumeName: 'Resume 1',
          updatedAt: '2026-12-29T00:00:00.000Z',
          score: empty,
        },
      ],
    });
    expect(report.bestResumeId).toBeNull();
    expect(report.entries[0]?.isBestMatch).toBe(false);
  });
});
