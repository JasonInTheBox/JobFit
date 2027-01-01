import type { JobSnapshot, RequirementCategory, RequirementPriority } from '../job/schemas';
import type {
  MatchStatus,
  RequirementEvaluation,
  SupportingEvidenceSnippet,
} from '../matching/deterministic-matcher';
import type { JobFitAnalysisReport } from '../scoring/fit-scorer';

export interface VerifiedProfileAddition {
  requirementId: string;
  requirementText: string;
  category: RequirementCategory;
  priority: RequirementPriority;
  resumeStatus: MatchStatus;
  candidateStatus: MatchStatus;
  recommendedAction: string;
  masterProfileEvidence: SupportingEvidenceSnippet[];
}

export interface TerminologyAlignmentSuggestion {
  requirementId: string;
  requirementText: string;
  category: RequirementCategory;
  priority: RequirementPriority;
  resumeStatus: MatchStatus;
  reason: string;
  suggestion: string;
  resumeEvidence: SupportingEvidenceSnippet[];
}

export interface HonestGapItem {
  requirementId: string;
  requirementText: string;
  category: RequirementCategory;
  priority: RequirementPriority;
  guidance: string;
}

export interface ResumeTailoringPlan {
  jobTitle: string;
  company: string;
  activeResumeName: string;
  potentialScoreLift: number | null;
  verifiedProfileAdditions: VerifiedProfileAddition[];
  terminologyAlignments: TerminologyAlignmentSuggestion[];
  honestGaps: HonestGapItem[];
  checklistMarkdown: string;
}

const STATUS_RANK: Record<MatchStatus, number> = {
  fully_supported: 3,
  partially_supported: 2,
  unknown: 1,
  not_evidenced: 0,
  contradicted: 0,
};

const PRIORITY_RANK: Record<RequirementPriority, number> = {
  required: 3,
  preferred: 2,
  unspecified: 1,
};

function compareByPriorityAndImpact(
  a: { priority: RequirementPriority; resumeStatus?: MatchStatus },
  b: { priority: RequirementPriority; resumeStatus?: MatchStatus },
): number {
  const priDiff = PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
  if (priDiff !== 0) return priDiff;
  if (a.resumeStatus && b.resumeStatus) {
    return STATUS_RANK[a.resumeStatus] - STATUS_RANK[b.resumeStatus];
  }
  return 0;
}

const SOFT_SKILL_OR_NON_ACTIONABLE_RE =
  /\b(verbal\s+and\s+written\s+communication|communication\s+skills|highly\s+curious|rapid\s+learner|startup\s+mindset|self-motivated|self-starter|team\s+player|fast-paced|detail-oriented|passion\s+for|high\s+satisfaction\s+scores|demonstrate\s+autonomy|within\s+the\s+first\s+\d+\s+days|co-delivering\s+at\s+least)\b/i;

function isImpliedOrAliasMatch(ev: RequirementEvaluation): boolean {
  const lower = ev.explanation.toLowerCase();
  return (
    lower.includes('specific specialization') ||
    lower.includes('evidenced via ') ||
    lower.includes('evidenced across ') ||
    lower.includes('implied by') ||
    lower.includes('via alias')
  );
}

function isTransferableSiblingMatch(ev: RequirementEvaluation): boolean {
  return ev.explanation.toLowerCase().includes('transferable partial match');
}

function buildClarifyPhrasingSuggestion(
  resEv: RequirementEvaluation,
  requirementText: string,
): string {
  if (isTransferableSiblingMatch(resEv)) {
    return `${resEv.explanation} Emphasize the transferable fundamentals from your existing work; only list "${requirementText}" if you have genuinely used it.`;
  }
  if (resEv.status === 'fully_supported' && isImpliedOrAliasMatch(resEv)) {
    return `Your resume already proves "${requirementText}" via a related tool (${resEv.explanation}). Name "${requirementText}" explicitly alongside your tool so reviewers spot it immediately.`;
  }
  const lowerExp = resEv.explanation.toLowerCase();
  if (lowerExp.includes('currently learning')) {
    return `"${requirementText}" is currently marked as learning. If you have completed a verified project using it, add a brief concrete outcome bullet.`;
  }
  if (lowerExp.includes('expired')) {
    return `${resEv.explanation} Update the renewal date on your resume if this credential is currently active.`;
  }
  if (resEv.method === 'llm_verified' && resEv.explanation.trim().length > 0) {
    return `${resEv.explanation} Add concrete scope or measurable outcomes from your verified work if applicable.`;
  }
  return `${resEv.explanation} Add concrete scope, tools, or dates from your verified work where accurate.`;
}

function buildChecklistMarkdown(plan: Omit<ResumeTailoringPlan, 'checklistMarkdown'>): string {
  const lines: string[] = [
    `# Grounded Resume Tailoring Plan`,
    `Target Role: ${plan.jobTitle} at ${plan.company}`,
    `Active Resume: ${plan.activeResumeName}`,
    '',
    '> Grounded strictly in your verified Master Profile and resume evidence. Never add qualifications you do not genuinely possess.',
    '',
  ];

  if (plan.verifiedProfileAdditions.length > 0) {
    lines.push('## 1. Add Verified Qualifications from Your Master Profile');
    for (const item of plan.verifiedProfileAdditions) {
      const priorityTag =
        item.priority === 'required'
          ? '[Required]'
          : item.priority === 'preferred'
            ? '[Preferred]'
            : '[General]';
      lines.push(`- [ ] ${priorityTag} **${item.requirementText}**`);
      lines.push(`  - Action: ${item.recommendedAction}`);
      for (const ev of item.masterProfileEvidence.slice(0, 2)) {
        lines.push(`  - Verified Source [${ev.evidenceId} / ${ev.section}]: "${ev.excerpt}"`);
      }
    }
    lines.push('');
  }

  if (plan.terminologyAlignments.length > 0) {
    lines.push('## 2. Align Terminology for Already-Proven Qualifications');
    for (const item of plan.terminologyAlignments) {
      lines.push(`- [ ] **${item.requirementText}** — ${item.suggestion}`);
      const firstEv = item.resumeEvidence[0];
      if (firstEv) {
        lines.push(`  - Current Resume Evidence [${firstEv.evidenceId}]: "${firstEv.excerpt}"`);
      }
    }
    lines.push('');
  }

  if (plan.honestGaps.length > 0) {
    lines.push('## 3. Unaddressed Gaps (Do NOT Fabricate)');
    for (const gap of plan.honestGaps) {
      const priorityTag =
        gap.priority === 'required'
          ? '[Required]'
          : gap.priority === 'preferred'
            ? '[Preferred]'
            : '[General]';
      lines.push(`- ${priorityTag} ${gap.requirementText} — ${gap.guidance}`);
    }
    lines.push('');
  }

  if (
    plan.verifiedProfileAdditions.length === 0 &&
    plan.terminologyAlignments.length === 0 &&
    plan.honestGaps.length === 0
  ) {
    lines.push(
      'Your active resume already covers all extracted job requirements with direct evidence.',
    );
  }

  return lines.join('\n').trim();
}

/**
 * Pure deterministic tailoring planner (zero Chrome/React/AI dependencies).
 *
 * Cross-references active resume evaluations against verified Master Profile
 * evaluations to surface:
 * 1. Verified Master Profile qualifications absent or weaker on the active resume.
 * 2. Terminology alignment opportunities where the resume already proves a
 *    capability via a specific tool/alias or partial match.
 * 3. Honest gaps not evidenced anywhere (explicitly flagged never to fabricate).
 */
export function buildGroundedTailoringPlan(
  report: JobFitAnalysisReport,
  job: JobSnapshot,
): ResumeTailoringPlan | null {
  if (!report.resumeFit || !report.activeResumeName) {
    return null;
  }

  const reqById = new Map(job.requirements.map((r) => [r.id, r]));
  const candidateById = new Map(
    report.candidateFit.evaluations.map((ev) => [ev.requirementId, ev]),
  );

  const verifiedProfileAdditions: VerifiedProfileAddition[] = [];
  const terminologyAlignments: TerminologyAlignmentSuggestion[] = [];
  const honestGaps: HonestGapItem[] = [];
  // Prevent recycling the exact same resume bullet across multiple narrative
  // "Clarify Phrasing" cards (Q5).
  const narrativeEvidenceReuseCount = new Map<string, number>();

  for (const resEv of report.resumeFit.evaluations) {
    if (resEv.category === 'eligibility') continue;
    const candEv = candidateById.get(resEv.requirementId);
    const req = reqById.get(resEv.requirementId);
    const priority: RequirementPriority = req?.priority ?? resEv.priority ?? 'unspecified';
    const requirementText = req?.normalizedDescription ?? resEv.description;
    const isSoftSkill = SOFT_SKILL_OR_NON_ACTIONABLE_RE.test(requirementText);

    const resumeRank = STATUS_RANK[resEv.status];
    const candRank = candEv ? STATUS_RANK[candEv.status] : 0;

    // 1. Verified in Master Profile, missing or weaker on the active resume.
    if (
      !isSoftSkill &&
      candEv &&
      candRank >= STATUS_RANK.partially_supported &&
      candRank > resumeRank &&
      candEv.supportingExcerpts.length > 0
    ) {
      const actionVerb =
        resEv.status === 'partially_supported'
          ? 'Strengthen this qualification on your resume using fuller verified evidence from your Master Profile.'
          : 'Surface this verified qualification from your Master Profile on your active resume.';
      verifiedProfileAdditions.push({
        requirementId: resEv.requirementId,
        requirementText,
        category: resEv.category,
        priority,
        resumeStatus: resEv.status,
        candidateStatus: candEv.status,
        recommendedAction: actionVerb,
        masterProfileEvidence: candEv.supportingExcerpts.slice(0, 3),
      });
      continue;
    }

    // 2. High-signal Clarify Phrasing opportunities only (Q5):
    //    - Implied capability / alias match (e.g. GitHub Actions -> CI/CD)
    //    - Transferable sibling match (e.g. PyTorch -> TensorFlow)
    //    - Concrete structured partial match (currently learning, expired cert, partial years/full-stack)
    //    - AI-verified partial match on a concrete non-soft-skill requirement (with snippet dedupe)
    //    Never surface generic soft-skill clichés or weak local-semantic narrative hits.
    if (
      !isSoftSkill &&
      (resEv.status === 'fully_supported' || resEv.status === 'partially_supported') &&
      resEv.supportingExcerpts.length > 0
    ) {
      const isImpliedFull = resEv.status === 'fully_supported' && isImpliedOrAliasMatch(resEv);
      const isTransferable =
        resEv.status === 'partially_supported' && isTransferableSiblingMatch(resEv);
      const isStructuredPartial =
        resEv.status === 'partially_supported' && !resEv.isNarrativeResponsibility;
      const isAiVerifiedNarrativePartial =
        resEv.status === 'partially_supported' &&
        resEv.isNarrativeResponsibility &&
        resEv.method === 'llm_verified';

      if (isImpliedFull || isTransferable || isStructuredPartial || isAiVerifiedNarrativePartial) {
        if (isAiVerifiedNarrativePartial) {
          const primaryEvId = resEv.supportingExcerpts[0]!.evidenceId;
          const usedCount = narrativeEvidenceReuseCount.get(primaryEvId) ?? 0;
          if (usedCount >= 2) {
            continue;
          }
          narrativeEvidenceReuseCount.set(primaryEvId, usedCount + 1);
        }

        terminologyAlignments.push({
          requirementId: resEv.requirementId,
          requirementText,
          category: resEv.category,
          priority,
          resumeStatus: resEv.status,
          reason: resEv.explanation,
          suggestion: buildClarifyPhrasingSuggestion(resEv, requirementText),
          resumeEvidence: resEv.supportingExcerpts.slice(0, 2),
        });
        continue;
      }
    }

    // 3. Missing from both active resume and Master Profile — never fabricate.
    if (
      !isSoftSkill &&
      (resEv.status === 'not_evidenced' || resEv.status === 'contradicted') &&
      (!candEv || candEv.status === 'not_evidenced' || candEv.status === 'contradicted')
    ) {
      honestGaps.push({
        requirementId: resEv.requirementId,
        requirementText,
        category: resEv.category,
        priority,
        guidance:
          'Not evidenced in your active resume or Master Profile. Do not invent this — only add if you have real, unrecorded experience, or address transferable strengths in your cover letter.',
      });
    }
  }

  verifiedProfileAdditions.sort(compareByPriorityAndImpact);
  terminologyAlignments.sort(compareByPriorityAndImpact);
  honestGaps.sort(compareByPriorityAndImpact);

  const potentialScoreLift =
    verifiedProfileAdditions.length > 0 &&
    report.resumeFit.status === 'scored' &&
    report.candidateFit.status === 'scored' &&
    report.resumeFit.pointScore !== null &&
    report.candidateFit.pointScore !== null &&
    report.candidateFit.pointScore > report.resumeFit.pointScore
      ? report.candidateFit.pointScore - report.resumeFit.pointScore
      : null;

  const basePlan = {
    jobTitle: job.title?.trim() || 'Target Role',
    company: job.company?.trim() || 'Company',
    activeResumeName: report.activeResumeName,
    potentialScoreLift,
    verifiedProfileAdditions,
    terminologyAlignments,
    honestGaps,
  };

  return {
    ...basePlan,
    checklistMarkdown: buildChecklistMarkdown(basePlan),
  };
}

export interface GroundedCoverLetterOutline {
  jobTitle: string;
  company: string;
  verifiedHighlights: Array<{
    requirementText: string;
    evidenceExcerpt: string;
    evidenceSection: string;
  }>;
  transferablePoints: string[];
  outlineMarkdown: string;
}

/**
 * Pure 100%-offline grounded cover letter / "Why This Role?" outline builder.
 * Uses ONLY verified evidence from the candidate's active resume or Master Profile
 * and inserts explicit `[Fill in ...]` placeholders for personal motivation so
 * nothing is ever fabricated.
 */
export function buildOfflineCoverLetterOutline(
  report: JobFitAnalysisReport,
  job: JobSnapshot,
): GroundedCoverLetterOutline {
  const cleanInline = (s: string) => s.replace(/\s+/g, ' ').trim();
  const jobTitle = cleanInline(job.title ?? '') || 'Target Role';
  const company = cleanInline(job.company ?? '') || 'the company';
  const evals = [...(report.resumeFit?.evaluations ?? report.candidateFit.evaluations)];
  const reqById = new Map(job.requirements.map((r) => [r.id, r]));

  // Sort by requirement priority so required qualifications always surface first within the 5-item cap.
  evals.sort((a, b) => {
    const pA = PRIORITY_RANK[reqById.get(a.requirementId)?.priority ?? a.priority ?? 'unspecified'];
    const pB = PRIORITY_RANK[reqById.get(b.requirementId)?.priority ?? b.priority ?? 'unspecified'];
    return pA - pB;
  });

  const verifiedHighlights: GroundedCoverLetterOutline['verifiedHighlights'] = [];
  const transferablePoints: string[] = [];
  const seenExcerpts = new Set<string>();

  for (const ev of evals) {
    if (ev.category === 'eligibility') continue;
    const reqText = cleanInline(
      reqById.get(ev.requirementId)?.normalizedDescription ?? ev.description,
    );
    if (SOFT_SKILL_OR_NON_ACTIONABLE_RE.test(reqText)) continue;

    if (ev.status === 'fully_supported' && ev.supportingExcerpts.length > 0) {
      const topSnippet = ev.supportingExcerpts[0]!;
      const cleanExcerpt = cleanInline(topSnippet.excerpt);
      const dedupeKey = `${reqText.toLowerCase()}|${cleanExcerpt.slice(0, 60).toLowerCase()}`;
      if (!seenExcerpts.has(dedupeKey) && verifiedHighlights.length < 5) {
        seenExcerpts.add(dedupeKey);
        verifiedHighlights.push({
          requirementText: reqText,
          evidenceExcerpt: cleanExcerpt,
          evidenceSection: topSnippet.section,
        });
      }
    } else if (
      ev.status === 'partially_supported' &&
      isTransferableSiblingMatch(ev) &&
      transferablePoints.length < 3
    ) {
      transferablePoints.push(`${reqText} — ${cleanInline(ev.explanation)}`);
    }
  }

  const lines: string[] = [
    `# Grounded Cover Letter Outline — ${jobTitle} at ${company}`,
    '',
    `## 1. Opening & Genuine Motivation`,
    `- [Add 1–2 sentences on why ${company}'s product, team, or mission genuinely interests you]`,
    '',
    `## 2. Verified Qualifications to Highlight`,
  ];

  if (verifiedHighlights.length > 0) {
    for (const h of verifiedHighlights) {
      lines.push(
        `- **${h.requirementText}:** Draw directly from [${h.evidenceSection}] "${h.evidenceExcerpt}"`,
      );
    }
  } else {
    lines.push(
      '- [Add 2–3 verified projects or accomplishments from your resume that match this role]',
    );
  }

  if (transferablePoints.length > 0) {
    lines.push('', '## 3. Transferable Strengths (Frame Honestly)');
    for (const tp of transferablePoints) {
      lines.push(`- ${tp}`);
    }
  }

  lines.push(
    '',
    '## Closing',
    `- Reiterate enthusiasm for contributing to ${company} as a ${jobTitle} and thank the team for reviewing your application.`,
  );

  return {
    jobTitle,
    company,
    verifiedHighlights,
    transferablePoints,
    outlineMarkdown: lines.join('\n').trim(),
  };
}
