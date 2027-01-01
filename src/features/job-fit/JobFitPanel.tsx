import { useCallback, useEffect, useRef, useState } from 'react';
import type { AIProviderConfig } from '../../ai/schemas';
import {
  clearAIExtractionCache,
  draftGroundedApplicationAnswer,
  runLevel3JobFitAnalysis,
  saveAIConfig,
  type GroundedAnswerDraftResult,
} from '../../application/ai-service';
import {
  buildManualJobSnapshot,
  compareAllResumesForJob,
  extractJobFromActiveTab,
  runLocalJobFitAnalysis,
  type JobFitAnalysisReport,
  type MultiResumeComparisonReport,
} from '../../application/job-fit-service';
import {
  getActiveResumeId,
  listSavedResumes,
  setActiveResumeId,
} from '../../application/resume-service';
import {
  settingsService,
  subscribeExtensionSettings,
  subscribeVaultDataChanges,
} from '../../application/settings-service';
import {
  findTrackedApplicationForJob,
  saveTrackedJobFromAnalysis,
} from '../../application/tracker-service';
import type { ExtensionError } from '../../browser/messaging/protocol';
import {
  requestAllHttpsPermission,
  requestSupportedJobBoardsPermission,
  resolveRememberOriginPattern,
} from '../../browser/permissions/site-permissions';
import {
  AlertTriangleIcon,
  BookmarkIcon,
  BugIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  EditIcon,
  SearchIcon,
  SparklesIcon,
} from '../../components/Icons';
import { ReportProblemModal } from '../../components/ReportProblemModal';
import type { JobSnapshot, RequirementCategory } from '../../domain/job/schemas';
import type { RequirementEvaluation } from '../../domain/matching/deterministic-matcher';
import type { ResumeRecord } from '../../domain/resume/schemas';
import type { QualificationFitScore } from '../../domain/scoring/fit-scorer';
import {
  APPLICATION_STATUS_LABELS,
  type ApplicationStatus,
  type TrackedApplication,
} from '../../domain/tracker/schemas';
import { useActiveTabAccess } from '../../hooks/useActiveTabAccess';
import { ResumeTailoringPanel } from './ResumeTailoringPanel';

type EvidenceFilter = 'all' | 'matched' | 'missing' | 'unknown';
type JobFitSubView = 'overview' | 'evidence' | 'tailor';

const CATEGORY_LABELS: Record<RequirementCategory, string> = {
  required_skills: 'Required Skill',
  experience_responsibilities: 'Experience',
  preferred_qualifications: 'Preferred',
  education_certifications: 'Education / Cert',
  other_required: 'Required',
  eligibility: 'Eligibility',
};

const PRIORITY_RANK: Record<RequirementEvaluation['priority'], number> = {
  required: 0,
  preferred: 1,
  unspecified: 2,
};

function sortEvaluationsForDisplay(
  items: readonly RequirementEvaluation[],
): RequirementEvaluation[] {
  return [...items].sort((a, b) => {
    const pDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (pDiff !== 0) return pDiff;
    if (a.status === 'fully_supported' && b.status === 'partially_supported') return -1;
    if (a.status === 'partially_supported' && b.status === 'fully_supported') return 1;
    if (a.status === 'contradicted' && b.status === 'not_evidenced') return -1;
    if (a.status === 'not_evidenced' && b.status === 'contradicted') return 1;
    return a.description.localeCompare(b.description);
  });
}

function statusDotClass(status: RequirementEvaluation['status']): string {
  switch (status) {
    case 'fully_supported':
      return 'bg-emerald-500';
    case 'partially_supported':
      return 'bg-amber-500';
    case 'unknown':
      return 'bg-slate-400 dark:bg-slate-500';
    default:
      return 'bg-rose-500';
  }
}

function statusShortLabel(status: RequirementEvaluation['status']): string {
  switch (status) {
    case 'fully_supported':
      return 'Matched';
    case 'partially_supported':
      return 'Partial';
    case 'unknown':
      return 'Review';
    case 'contradicted':
      return 'Conflict';
    default:
      return 'Missing';
  }
}

function ExpandableRequirementRow({
  ev,
  expanded,
  onToggle,
}: {
  ev: RequirementEvaluation;
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="min-w-0">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs transition-colors hover:bg-[var(--jf-surface-subtle)]"
      >
        <span
          aria-hidden="true"
          className={`h-2 w-2 shrink-0 rounded-full ${statusDotClass(ev.status)}`}
        />
        <span className="min-w-0 flex-1 truncate font-medium">{ev.description}</span>
        <span className="jf-muted shrink-0 text-xs">{statusShortLabel(ev.status)}</span>
        {expanded ? (
          <ChevronDownIcon className="jf-muted h-3.5 w-3.5 shrink-0" />
        ) : (
          <ChevronRightIcon className="jf-muted h-3.5 w-3.5 shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="border-t jf-divider bg-[var(--jf-surface-subtle)]/50 px-3.5 py-2.5 text-xs leading-relaxed">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-full bg-[var(--jf-surface)] px-2 py-0.5 text-xs font-medium shadow-2xs">
              {CATEGORY_LABELS[ev.category]}
            </span>
            {ev.method === 'semantic_hybrid' && (
              <span className="rounded-full bg-teal-500/15 px-2 py-0.5 text-xs font-medium text-teal-800 dark:text-teal-300">
                Hybrid semantic
              </span>
            )}
            {ev.method === 'llm_verified' && (
              <span className="rounded-full bg-[var(--jf-accent-soft)] px-2 py-0.5 text-xs font-medium text-[var(--jf-accent)]">
                AI verified
              </span>
            )}
          </div>
          <p className="mt-1.5">{ev.explanation}</p>
          {ev.limitations && <p className="jf-muted mt-1 italic">{ev.limitations}</p>}
          {ev.supportingExcerpts.length > 0 && (
            <div className="mt-2 space-y-1.5 border-l-2 border-[var(--jf-accent)]/40 pl-2.5">
              {ev.supportingExcerpts.map((snip) => (
                <div key={snip.evidenceId} className="jf-muted">
                  <span className="font-medium text-[var(--jf-fg)]">
                    [{snip.section}
                    {snip.pageNumber ? ` p.${snip.pageNumber}` : ''}]
                  </span>{' '}
                  {snip.excerpt}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface AtAGlanceSummary {
  verdictLabel: string;
  verdictTone: 'emerald' | 'amber' | 'rose' | 'slate';
  verdictDetail: string;
  blockers: Array<{ kind: 'eligibility' | 'qualification' | 'preference'; text: string }>;
  experienceReqText: string | null;
}

function buildAtAGlanceSummary(
  report: JobFitAnalysisReport,
  job: JobSnapshot | null,
): AtAGlanceSummary {
  const primary = report.resumeFit ?? report.candidateFit;
  const candidate = report.candidateFit;
  const blockers: AtAGlanceSummary['blockers'] = [];

  for (const f of report.eligibility.findings) {
    blockers.push({ kind: 'eligibility', text: `${f.summary}: ${f.reason}` });
  }

  for (const ev of candidate.evaluations) {
    if (ev.status !== 'not_evidenced' && ev.status !== 'contradicted') continue;
    if (ev.category === 'education_certifications' && ev.priority !== 'preferred') {
      blockers.push({
        kind: 'qualification',
        text: `Required credential/education gap — ${ev.description}`,
      });
    } else if (
      ev.category === 'experience_responsibilities' &&
      /\byears?\b/i.test(ev.description) &&
      ev.priority !== 'preferred'
    ) {
      blockers.push({
        kind: 'qualification',
        text: `Experience duration gap — ${ev.description}`,
      });
    }
  }

  for (const dim of report.preferenceFit.breakdown) {
    if (dim.status === 'mismatch') {
      blockers.push({
        kind: 'preference',
        text: `${dim.label}: ${dim.detail}`,
      });
    }
  }

  const expReq =
    job?.requirements.find((r) => r.constraints.minYearsExperience !== undefined)
      ?.normalizedDescription ?? null;

  const evalCount = primary.evaluations.filter((e) => e.status !== 'unknown').length;
  const totalCount = primary.evaluations.length;
  const unknownCount = totalCount - evalCount;

  if (report.eligibility.status === 'confirmed_conflict') {
    return {
      verdictLabel: 'Eligibility Conflict',
      verdictTone: 'rose',
      verdictDetail: 'A required eligibility constraint conflicts with your saved preferences.',
      blockers,
      experienceReqText: expReq,
    };
  }

  if (blockers.some((b) => b.kind === 'eligibility' || b.kind === 'qualification')) {
    return {
      verdictLabel: 'Review Blockers First',
      verdictTone: 'amber',
      verdictDetail: 'One or more required eligibility, credential, or experience checks failed.',
      blockers,
      experienceReqText: expReq,
    };
  }

  if (primary.status === 'insufficient_data') {
    return {
      verdictLabel: 'More Details Needed',
      verdictTone: 'slate',
      verdictDetail: 'Too few concrete requirements parsed — use Paste / Edit for full text.',
      blockers,
      experienceReqText: expReq,
    };
  }

  if (primary.status === 'low_coverage' && primary.scoreRange) {
    return {
      verdictLabel: `Partial Review (${primary.scoreRange[0]}–${primary.scoreRange[1]})`,
      verdictTone: 'amber',
      verdictDetail: `Verified ${evalCount} of ${totalCount} items locally (${unknownCount} open-ended).`,
      blockers,
      experienceReqText: expReq,
    };
  }

  const pts = primary.pointScore ?? 0;
  if (pts >= 75) {
    return {
      verdictLabel: 'Strong Alignment',
      verdictTone: 'emerald',
      verdictDetail: `Directly evidences most parsed requirements with no blockers detected.`,
      blockers,
      experienceReqText: expReq,
    };
  }

  if (pts >= 50) {
    return {
      verdictLabel: 'Moderate Alignment',
      verdictTone: 'amber',
      verdictDetail: 'Solid partial match — check Tailor to surface relevant Master Profile proof.',
      blockers,
      experienceReqText: expReq,
    };
  }

  return {
    verdictLabel: 'Low Alignment',
    verdictTone: 'rose',
    verdictDetail: 'Limited overlap with the extracted requirements for this posting.',
    blockers,
    experienceReqText: expReq,
  };
}

function progressToneClass(value: number | null): string {
  if (value === null) return 'bg-slate-400/50';
  if (value >= 75) return 'bg-emerald-500';
  if (value >= 50) return 'bg-amber-500';
  return 'bg-rose-500';
}

function MetricRow({
  label,
  subtitle,
  displayValue,
  barPercent,
  badge,
}: {
  label: string;
  subtitle: string;
  displayValue: string;
  barPercent: number | null;
  badge?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-xs font-semibold">{label}</span>
          {badge && (
            <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300">
              {badge}
            </span>
          )}
        </div>
        <div className="jf-muted truncate text-xs">{subtitle}</div>
      </div>

      <div className="flex shrink-0 items-center gap-2.5">
        <div
          aria-hidden="true"
          className="h-1.5 w-14 overflow-hidden rounded-full bg-[var(--jf-surface-subtle)]"
        >
          <div
            className={`h-full rounded-full transition-all ${progressToneClass(barPercent)}`}
            style={{ width: `${Math.max(0, Math.min(100, barPercent ?? 0))}%` }}
          />
        </div>
        <span className="min-w-14 whitespace-nowrap text-right text-sm font-bold tabular-nums">
          {displayValue}
        </span>
      </div>
    </div>
  );
}

function formatQualMetric(score: QualificationFitScore | null, fallbackSubtitle: string) {
  if (!score) {
    return {
      subtitle: fallbackSubtitle,
      displayValue: '—',
      barPercent: null,
      badge: undefined,
    };
  }
  const covPct = Math.round(score.coverage * 100);
  if (score.status === 'insufficient_data') {
    return {
      subtitle: `${fallbackSubtitle} · insufficient data`,
      displayValue: '—',
      barPercent: null,
      badge: undefined,
    };
  }
  if (score.status === 'low_coverage' && score.scoreRange) {
    const mid = Math.round((score.scoreRange[0] + score.scoreRange[1]) / 2);
    return {
      subtitle: `${fallbackSubtitle} · ${covPct}% checked`,
      displayValue: `${score.scoreRange[0]}–${score.scoreRange[1]}`,
      barPercent: mid,
      badge: 'Range',
    };
  }
  const pts = score.pointScore ?? 0;
  return {
    subtitle: `${fallbackSubtitle} · ${covPct}% checked`,
    displayValue: `${pts}%`,
    barPercent: pts,
    badge: undefined,
  };
}

interface JobFitPanelProps {
  vaultUnlocked: boolean;
  vaultInitialized: boolean;
  onJobChanged?: (job: JobSnapshot | null) => void;
}

export function JobFitPanel({ vaultUnlocked, onJobChanged }: JobFitPanelProps) {
  const mountedRef = useRef(true);
  const vaultUnlockedRef = useRef(vaultUnlocked);
  const evalGenRef = useRef(0);
  const draftGenRef = useRef(0);
  const compareGenRef = useRef(0);
  const jobRef = useRef<JobSnapshot | null>(null);
  const activeResumeIdRef = useRef<string | null>(null);
  const aiConfigRef = useRef<AIProviderConfig | null>(null);

  const [resumes, setResumes] = useState<ResumeRecord[]>([]);
  const [activeResumeId, setActiveResumeIdState] = useState<string | null>(null);
  const [job, setJob] = useState<JobSnapshot | null>(null);
  const [report, setReport] = useState<JobFitAnalysisReport | null>(null);
  const [comparison, setComparison] = useState<MultiResumeComparisonReport | null>(null);
  const [compareBusy, setCompareBusy] = useState(false);
  const [trackedApp, setTrackedApp] = useState<TrackedApplication | null>(null);
  const [trackerBusy, setTrackerBusy] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  const [editTitle, setEditTitle] = useState('');
  const [editCompany, setEditCompany] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [showEditor, setShowEditor] = useState(false);

  const [busy, setBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiConfig, setAiConfig] = useState<AIProviderConfig | null>(null);
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [downloadPct, setDownloadPct] = useState<number | null>(null);

  const [showDraftTool, setShowDraftTool] = useState(false);
  const [draftQuestion, setDraftQuestion] = useState('');
  const [draftInstructions, setDraftInstructions] = useState('');
  const [draftResult, setDraftResult] = useState<GroundedAnswerDraftResult | null>(null);
  const [draftText, setDraftText] = useState('');
  const [draftBusy, setDraftBusy] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [copiedDraft, setCopiedDraft] = useState(false);

  const [error, setError] = useState<ExtensionError | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [grantableOrigin, setGrantableOrigin] = useState<string | null>(null);
  const [dismissedOriginGrant, setDismissedOriginGrant] = useState<string | null>(null);
  const { tabStatus, hasSupportedBoards, hasAllHttps, refreshTabAccess } = useActiveTabAccess();
  const prevTabIdRef = useRef<number | null | undefined>(undefined);
  const pendingAnalyzeAfterAccessRef = useRef(false);
  const analyzeActiveTabRef = useRef<() => Promise<void>>(async () => {});

  // Sync permission UI cleanly when user switches tabs or grants activeTab access.
  useEffect(() => {
    if (!tabStatus) return;
    const prevTabId = prevTabIdRef.current;
    prevTabIdRef.current = tabStatus.tabId;

    if (prevTabId !== undefined && prevTabId !== tabStatus.tabId) {
      pendingAnalyzeAfterAccessRef.current = false;
      setGrantableOrigin(null);
      setError((prev) =>
        prev?.code === 'PERMISSION_REQUIRED' || prev?.code === 'RESTRICTED_PAGE' ? null : prev,
      );
    } else if (tabStatus.accessState === 'scriptable') {
      setError((prev) => (prev?.code === 'PERMISSION_REQUIRED' ? null : prev));
      if (pendingAnalyzeAfterAccessRef.current && vaultUnlockedRef.current) {
        pendingAnalyzeAfterAccessRef.current = false;
        void analyzeActiveTabRef.current();
      }
    } else if (tabStatus.accessState === 'permission_required') {
      setGrantableOrigin(null);
    }
  }, [tabStatus]);
  const [subView, setSubView] = useState<JobFitSubView>('overview');
  const overviewTabRef = useRef<HTMLButtonElement>(null);
  const evidenceTabRef = useRef<HTMLButtonElement>(null);
  const tailorTabRef = useRef<HTMLButtonElement>(null);
  const [scoreView, setScoreView] = useState<'resume' | 'candidate'>('resume');
  const [evidenceFilter, setEvidenceFilter] = useState<EvidenceFilter>('all');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [showUnscoredContext, setShowUnscoredContext] = useState(false);
  const [showRangeInfo, setShowRangeInfo] = useState(false);
  const [showMetaFooter, setShowMetaFooter] = useState(false);

  const lastScoringKeyRef = useRef<string | null>(null);

  useEffect(() => {
    onJobChanged?.(job);
  }, [job, onJobChanged]);

  useEffect(() => {
    mountedRef.current = true;
    void settingsService.getSettings().then((s) => {
      if (!mountedRef.current) return;
      setAiConfig(s.aiConfig);
      aiConfigRef.current = s.aiConfig;
      lastScoringKeyRef.current = JSON.stringify({
        activeResumeId: s.activeResumeId,
        scoringWeights: s.scoringWeights,
        semanticConfig: s.semanticConfig,
      });
    });
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    jobRef.current = job;
  }, [job]);

  useEffect(() => {
    activeResumeIdRef.current = activeResumeId;
  }, [activeResumeId]);

  const refreshResumes = useCallback(async (): Promise<string | null> => {
    if (!vaultUnlockedRef.current) return null;
    const [listRes, curActive] = await Promise.all([listSavedResumes(), getActiveResumeId()]);
    if (!mountedRef.current || !vaultUnlockedRef.current) return null;
    if (listRes.ok) {
      setResumes(listRes.data);
      const valid = listRes.data.some((r) => r.id === curActive)
        ? curActive
        : (listRes.data[0]?.id ?? null);
      setActiveResumeIdState(valid);
      activeResumeIdRef.current = valid;
      return valid;
    }
    return activeResumeIdRef.current;
  }, []);

  const checkOriginPermission = async (url?: string): Promise<void> => {
    if (!url || !chrome.permissions?.contains) {
      setGrantableOrigin(null);
      return;
    }
    const pattern = resolveRememberOriginPattern(url);
    if (!pattern) {
      setGrantableOrigin(null);
      return;
    }
    try {
      const granted = await chrome.permissions.contains({ origins: [pattern] });
      if (mountedRef.current) setGrantableOrigin(granted ? null : pattern);
    } catch {
      if (mountedRef.current) setGrantableOrigin(null);
    }
  };

  const runAIEnhancement = useCallback(
    async (
      targetJob: JobSnapshot,
      resumeIdOverride: string | null | undefined,
      gen: number,
      precomputedLocalReport?: JobFitAnalysisReport,
    ) => {
      if (!mountedRef.current || !vaultUnlockedRef.current || evalGenRef.current !== gen) {
        return;
      }
      setAiBusy(true);
      setAiNotice(null);
      setDownloadPct(null);
      try {
        const res = await runLevel3JobFitAnalysis({
          job: targetJob,
          overrideResumeId: resumeIdOverride,
          precomputedLocalReport,
          onDownloadProgress: (loaded, total) => {
            if (
              mountedRef.current &&
              vaultUnlockedRef.current &&
              evalGenRef.current === gen &&
              total > 0
            ) {
              setDownloadPct(Math.round((loaded / total) * 100));
            }
          },
        });
        if (!mountedRef.current || !vaultUnlockedRef.current || evalGenRef.current !== gen) {
          return;
        }
        if (res.ok) {
          setReport(res.data.report);
          if (res.data.notice) setAiNotice(res.data.notice);
        } else {
          setAiNotice(`AI evaluation failed (${res.error}). Deterministic scores remain active.`);
        }
      } finally {
        if (mountedRef.current && evalGenRef.current === gen) {
          setAiBusy(false);
          setDownloadPct(null);
        }
      }
    },
    [],
  );

  const evaluateJob = useCallback(
    async (
      targetJob: JobSnapshot,
      resumeIdOverride?: string | null,
      options?: { allowAutoAI?: boolean },
    ) => {
      if (!vaultUnlockedRef.current) {
        setReport(null);
        return;
      }
      const gen = ++evalGenRef.current;
      setAiBusy(false);
      setDownloadPct(null);
      setAiNotice(null);
      setEvidenceFilter('all');
      setExpandedIds(new Set());
      setShowUnscoredContext(false);
      const res = await runLocalJobFitAnalysis(targetJob, resumeIdOverride);
      if (!mountedRef.current || !vaultUnlockedRef.current || evalGenRef.current !== gen) {
        return;
      }
      if (res.ok) {
        setReport(res.data);
        void findTrackedApplicationForJob(targetJob).then((trackRes) => {
          if (mountedRef.current && vaultUnlockedRef.current && evalGenRef.current === gen) {
            setTrackedApp(trackRes.ok ? trackRes.data : null);
          }
        });
        const cfg = aiConfigRef.current;
        if (
          options?.allowAutoAI &&
          cfg?.enabled &&
          cfg.providerId !== 'disabled' &&
          cfg.autoEnhanceJobFit
        ) {
          void runAIEnhancement(targetJob, resumeIdOverride, gen, res.data);
        }
      } else {
        setError({
          code: 'INTERNAL_ERROR',
          message: res.error,
          recoverable: true,
        });
      }
    },
    [runAIEnhancement],
  );

  useEffect(() => {
    vaultUnlockedRef.current = vaultUnlocked;
    if (!vaultUnlocked) {
      evalGenRef.current += 1;
      draftGenRef.current += 1;
      compareGenRef.current += 1;
      setResumes([]);
      setActiveResumeIdState(null);
      activeResumeIdRef.current = null;
      setReport(null);
      setComparison(null);
      setCompareBusy(false);
      setTrackedApp(null);
      setTrackerBusy(false);
      setSyncNotice(null);
      setBusy(false);
      setAiBusy(false);
      setDownloadPct(null);
      setAiNotice(null);
      setDraftBusy(false);
      setDraftQuestion('');
      setDraftInstructions('');
      setDraftResult(null);
      setDraftText('');
      setDraftError(null);
      setEvidenceFilter('all');
      setExpandedIds(new Set());
      setShowUnscoredContext(false);
      clearAIExtractionCache();
      return;
    }

    void refreshResumes().then((latestResumeId) => {
      if (mountedRef.current && vaultUnlockedRef.current && jobRef.current) {
        void evaluateJob(jobRef.current, latestResumeId);
      }
    });
  }, [vaultUnlocked, refreshResumes, evaluateJob]);

  useEffect(() => {
    const unsubSettings = subscribeExtensionSettings((next) => {
      if (!mountedRef.current) return;
      setAiConfig(next.aiConfig);
      aiConfigRef.current = next.aiConfig;
      const scoringKey = JSON.stringify({
        activeResumeId: next.activeResumeId,
        scoringWeights: next.scoringWeights,
        semanticConfig: next.semanticConfig,
      });
      const prevKey = lastScoringKeyRef.current;
      lastScoringKeyRef.current = scoringKey;
      if (prevKey !== null && prevKey !== scoringKey && vaultUnlockedRef.current) {
        setActiveResumeIdState(next.activeResumeId);
        activeResumeIdRef.current = next.activeResumeId;
        setComparison(null);
        if (jobRef.current) {
          void evaluateJob(jobRef.current, next.activeResumeId).then(() => {
            if (mountedRef.current) {
              setSyncNotice('Job Fit scores updated from your latest settings.');
            }
          });
        }
      }
    });

    const unsubData = subscribeVaultDataChanges((ev) => {
      if (!mountedRef.current || !vaultUnlockedRef.current) return;
      if (ev.scope === 'tracked_applications') {
        if (jobRef.current) {
          void findTrackedApplicationForJob(jobRef.current).then((res) => {
            if (mountedRef.current && vaultUnlockedRef.current) {
              setTrackedApp(res.ok ? res.data : null);
            }
          });
        }
        return;
      }
      if (
        ev.scope !== 'master_profile' &&
        ev.scope !== 'job_preferences' &&
        ev.scope !== 'resumes' &&
        ev.scope !== 'all'
      ) {
        return;
      }
      void (async () => {
        if (ev.scope === 'resumes' || ev.scope === 'all') setComparison(null);
        const latestResumeId =
          ev.scope === 'resumes' || ev.scope === 'all'
            ? await refreshResumes()
            : activeResumeIdRef.current;
        if (!mountedRef.current || !vaultUnlockedRef.current) return;
        if (jobRef.current) {
          await evaluateJob(jobRef.current, latestResumeId);
          if (mountedRef.current) {
            setSyncNotice('Job Fit scores updated from your latest Master Profile / resume data.');
          }
        }
      })();
    });

    return () => {
      unsubSettings();
      unsubData();
    };
  }, [evaluateJob, refreshResumes]);

  const executeAnalyzeActiveTab = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setSyncNotice(null);
    const extracted = await extractJobFromActiveTab();
    if (!mountedRef.current) return;
    if (!extracted.ok) {
      setBusy(false);
      setError(extracted.error);
      if (extracted.error.code === 'PERMISSION_REQUIRED') {
        // Auto-resume analysis the instant the user clicks the toolbar icon or grants access.
        pendingAnalyzeAfterAccessRef.current = true;
      } else {
        setShowEditor(true);
      }
      void refreshTabAccess();
      return;
    }

    pendingAnalyzeAfterAccessRef.current = false;
    setJob(extracted.data);
    setComparison(null);
    setTrackedApp(null);
    setSubView('overview');
    setEditTitle(extracted.data.title ?? '');
    setEditCompany(extracted.data.company ?? '');
    setEditDescription(extracted.data.rawDescription);
    setShowEditor(extracted.data.extractionWarnings.length > 0);
    await checkOriginPermission(extracted.data.sourceUrl);
    void refreshTabAccess();
    await evaluateJob(extracted.data, activeResumeId ?? undefined, { allowAutoAI: true });
    if (mountedRef.current) setBusy(false);
  };
  analyzeActiveTabRef.current = executeAnalyzeActiveTab;

  const handleAnalyzeClick = (): void => {
    // Call chrome.permissions.request() SYNCHRONOUSLY inside the user click gesture
    // when on a new un-permitted tab so Chrome pops up its Allow prompt immediately
    // on the very first click (zero extra clicks needed on all 18 supported job boards).
    if (tabStatus?.accessState === 'permission_required' && !hasSupportedBoards) {
      void requestSupportedJobBoardsPermission().then(async () => {
        if (!mountedRef.current) return;
        await refreshTabAccess();
        await executeAnalyzeActiveTab();
      });
      return;
    }
    void executeAnalyzeActiveTab();
  };

  const handleGrantAllHttps = (): void => {
    void requestAllHttpsPermission().then(async (granted) => {
      if (!mountedRef.current) return;
      await refreshTabAccess();
      if (granted) {
        setGrantableOrigin(null);
        await executeAnalyzeActiveTab();
      }
    });
  };

  const handleAnalyzeManualText = async (): Promise<void> => {
    if (!editDescription.trim()) return;
    setBusy(true);
    setError(null);
    const snapshot = buildManualJobSnapshot({
      rawDescription: editDescription,
      title: editTitle,
      company: editCompany,
      existing: job,
    });
    setJob(snapshot);
    setComparison(null);
    setTrackedApp(null);
    setSubView('overview');
    await evaluateJob(snapshot, activeResumeId ?? undefined, { allowAutoAI: true });
    if (mountedRef.current) {
      setShowEditor(false);
      setBusy(false);
    }
  };

  const handleSwitchResume = async (nextId: string | null): Promise<void> => {
    setActiveResumeIdState(nextId);
    setScoreView(nextId ? 'resume' : 'candidate');
    setComparison((prev) =>
      prev
        ? {
            ...prev,
            entries: prev.entries.map((entry) => ({
              ...entry,
              isActive: entry.resumeId === nextId,
            })),
          }
        : null,
    );
    await setActiveResumeId(nextId);
    if (job && vaultUnlockedRef.current) {
      await evaluateJob(job, nextId, { allowAutoAI: true });
    }
  };

  const handleCompareResumes = async (): Promise<void> => {
    if (!job || !vaultUnlockedRef.current) return;
    const gen = ++compareGenRef.current;
    setCompareBusy(true);
    setError(null);
    setSubView('overview');
    try {
      const res = await compareAllResumesForJob(job, activeResumeId);
      if (!mountedRef.current || !vaultUnlockedRef.current || compareGenRef.current !== gen) {
        return;
      }
      if (res.ok) {
        setComparison(res.data);
      } else {
        setError({ code: 'INTERNAL_ERROR', message: res.error, recoverable: true });
      }
    } finally {
      if (mountedRef.current && compareGenRef.current === gen) {
        setCompareBusy(false);
      }
    }
  };

  const handleSaveToTracker = async (status: ApplicationStatus): Promise<void> => {
    if (!job || !vaultUnlockedRef.current) return;
    setTrackerBusy(true);
    setError(null);
    try {
      const res = await saveTrackedJobFromAnalysis({ job, report, status });
      if (!mountedRef.current || !vaultUnlockedRef.current) return;
      if (res.ok) {
        setTrackedApp(res.data);
        setSyncNotice(
          `Saved to Application Tracker as "${APPLICATION_STATUS_LABELS[res.data.status]}".`,
        );
      } else {
        setError({ code: 'INTERNAL_ERROR', message: res.error, recoverable: true });
      }
    } finally {
      if (mountedRef.current) setTrackerBusy(false);
    }
  };

  const handleGrantOrigin = (originPattern: string): void => {
    void chrome.permissions
      .request({ origins: [originPattern] })
      .then(async (granted) => {
        if (!mountedRef.current) return;
        await refreshTabAccess();
        if (granted) {
          setGrantableOrigin(null);
          await executeAnalyzeActiveTab();
        }
      })
      .catch(() => {
        // Ignore permission cancel
      });
  };

  const handleEnhanceWithAI = async (): Promise<void> => {
    if (!job || !vaultUnlockedRef.current) return;
    const gen = ++evalGenRef.current;
    await runAIEnhancement(job, activeResumeId, gen);
  };

  const handleToggleAutoEnhance = async (checked: boolean): Promise<void> => {
    if (!aiConfig) return;
    const prevConfig = aiConfig;
    const nextConfig: AIProviderConfig = { ...aiConfig, autoEnhanceJobFit: checked };
    setAiConfig(nextConfig);
    aiConfigRef.current = nextConfig;
    const res = await saveAIConfig(nextConfig);
    if (!mountedRef.current) return;
    if (!res.ok) {
      setAiConfig(prevConfig);
      aiConfigRef.current = prevConfig;
      setAiNotice(`Could not update auto-AI preference: ${res.error}`);
    }
  };

  const handleGenerateDraft = async (): Promise<void> => {
    if (!vaultUnlockedRef.current || !draftQuestion.trim()) return;
    const gen = ++draftGenRef.current;
    setDraftBusy(true);
    setDraftError(null);
    setCopiedDraft(false);
    try {
      const res = await draftGroundedApplicationAnswer({
        question: draftQuestion,
        job,
        overrideResumeId: activeResumeId,
        userInstructions: draftInstructions,
      });
      if (!mountedRef.current || !vaultUnlockedRef.current || draftGenRef.current !== gen) {
        return;
      }
      if (res.ok) {
        setDraftResult(res.data);
        setDraftText(res.data.draft.draftText);
      } else {
        setDraftError(res.error);
      }
    } finally {
      if (mountedRef.current && draftGenRef.current === gen) {
        setDraftBusy(false);
      }
    }
  };

  const aiEnabled = Boolean(aiConfig?.enabled && aiConfig.providerId !== 'disabled');
  const activeQualification =
    scoreView === 'resume' && report?.resumeFit ? report.resumeFit : (report?.candidateFit ?? null);

  return (
    <div className="flex min-w-0 flex-col gap-3.5">
      {/* Compact, Borderless Action Toolbar */}
      <section className="flex flex-col gap-2">
        {syncNotice && (
          <div
            role="status"
            className="flex items-center justify-between gap-2 rounded-xl bg-emerald-500/12 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300"
          >
            <span className="min-w-0 flex-1">{syncNotice}</span>
            <button
              type="button"
              onClick={() => setSyncNotice(null)}
              className="shrink-0 font-semibold hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Proactive notice when browsing to a new un-permitted site */}
        {tabStatus?.accessState === 'permission_required' && !error && (
          <div
            role="status"
            className="flex flex-col gap-2 rounded-xl bg-amber-500/12 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
          >
            <div className="flex items-start gap-2">
              <AlertTriangleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 leading-snug">
                {!hasSupportedBoards ? (
                  <>
                    <strong>New site:</strong> Click <strong>Analyze Current Job</strong> to enable
                    1-click access on 18 major job boards (or click the JobFit toolbar icon for
                    one-time access).
                  </>
                ) : (
                  <>
                    <strong>Custom career site:</strong> Click the{' '}
                    <strong>JobFit toolbar icon</strong> for one-time access, or enable 1-click
                    access on all HTTPS career sites.
                  </>
                )}
              </span>
            </div>
            {hasSupportedBoards && !hasAllHttps && (
              <div className="flex flex-wrap items-center gap-2 pl-5">
                <button
                  type="button"
                  onClick={handleGrantAllHttps}
                  className="jf-btn-primary px-2.5 py-1 text-xs"
                >
                  Enable 1-click on all HTTPS sites
                </button>
              </div>
            )}
          </div>
        )}

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy || !vaultUnlocked}
            onClick={handleAnalyzeClick}
            className="jf-btn-primary min-w-0 flex-1 px-3 py-2 text-sm"
          >
            <SearchIcon className="h-4 w-4 shrink-0" />
            <span className="truncate">{busy ? 'Analyzing...' : 'Analyze Current Job'}</span>
          </button>
          <button
            type="button"
            disabled={!vaultUnlocked}
            onClick={() => setShowEditor((v) => !v)}
            className="jf-btn-secondary shrink-0 px-2.5 py-2 text-xs"
          >
            <EditIcon className="h-3.5 w-3.5" />
            <span>{showEditor ? 'Hide' : 'Paste / Edit'}</span>
          </button>
        </div>

        {vaultUnlocked && resumes.length > 0 && (
          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="sidepanel-resume-select" className="sr-only">
              Active Resume
            </label>
            <select
              id="sidepanel-resume-select"
              value={activeResumeId ?? ''}
              onChange={(e) => void handleSwitchResume(e.target.value || null)}
              className="jf-input min-w-0 flex-1 py-1.5 text-xs"
            >
              {resumes.map((r) => (
                <option key={r.id} value={r.id}>
                  Resume: {r.name}
                </option>
              ))}
            </select>
            {job && resumes.length >= 2 && (
              <button
                type="button"
                disabled={compareBusy}
                onClick={() => void handleCompareResumes()}
                className="jf-btn-secondary shrink-0 px-2.5 py-1.5 text-xs"
              >
                {compareBusy ? 'Comparing...' : `Compare (${resumes.length})`}
              </button>
            )}
          </div>
        )}

        {grantableOrigin && !hasAllHttps && dismissedOriginGrant !== grantableOrigin && (
          <div className="jf-group-padded flex flex-col gap-2 py-2.5 text-xs">
            <span className="jf-muted min-w-0 break-all leading-snug">
              Enable 1-click access for{' '}
              <strong className="text-[var(--jf-fg)]">
                {grantableOrigin.replace(/^https?:\/\//, '').replace('/*', '')}
              </strong>{' '}
              or allow all HTTPS sites once so Chrome won&apos;t ask per site?
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleGrantAllHttps}
                className="jf-btn-primary px-3 py-1 text-xs"
              >
                Allow all HTTPS sites (once)
              </button>
              <button
                type="button"
                onClick={() => handleGrantOrigin(grantableOrigin)}
                className="jf-btn-secondary px-2.5 py-1 text-xs"
              >
                Only this site
              </button>
              <button
                type="button"
                onClick={() => setDismissedOriginGrant(grantableOrigin)}
                className="jf-muted px-1 py-1 text-xs hover:underline"
              >
                Not now
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Errors */}
      {error && (
        <section
          role="alert"
          className="jf-group-padded flex flex-col gap-2 bg-amber-500/10 text-xs text-amber-900 dark:text-amber-200"
        >
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertTriangleIcon className="h-4 w-4 shrink-0" />
            <span>
              {error.code === 'RESTRICTED_PAGE'
                ? 'Restricted Browser Page'
                : error.code === 'PERMISSION_REQUIRED'
                  ? 'One-Time Page Access Needed'
                  : error.code}
            </span>
          </div>
          <p className="leading-relaxed">
            {error.code === 'PERMISSION_REQUIRED'
              ? 'Grant 1-click access below, or click the JobFit toolbar icon once (JobFit will automatically analyze as soon as you grant access).'
              : error.message}
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {error.code === 'PERMISSION_REQUIRED' && error.originPattern && (
              <button
                type="button"
                onClick={() => handleGrantOrigin(error.originPattern!)}
                className="jf-btn-primary max-w-full px-3 py-1.5 text-xs"
              >
                <span className="truncate">
                  Allow on {error.originPattern.replace(/^https?:\/\//, '').replace('/*', '')}
                </span>
              </button>
            )}
            {error.code === 'PERMISSION_REQUIRED' && !error.originPattern && !hasAllHttps && (
              <button
                type="button"
                onClick={handleGrantAllHttps}
                className="jf-btn-primary px-3 py-1.5 text-xs"
              >
                Enable 1-click on all HTTPS sites
              </button>
            )}
            {error.code === 'PERMISSION_REQUIRED' && (
              <button
                type="button"
                onClick={() => {
                  pendingAnalyzeAfterAccessRef.current = false;
                  setError(null);
                  setShowEditor(true);
                }}
                className="jf-btn-secondary px-2.5 py-1.5 text-xs"
              >
                Paste manually instead
              </button>
            )}
            {error.code !== 'RESTRICTED_PAGE' && (
              <button
                type="button"
                onClick={() => setReportOpen(true)}
                className="inline-flex items-center gap-1 px-1.5 py-1 text-xs font-medium underline opacity-85 hover:opacity-100"
              >
                <BugIcon className="h-3.5 w-3.5" />
                <span>Report a problem</span>
              </button>
            )}
          </div>
        </section>
      )}

      {/* Editable Job Preview / Manual Paste */}
      {showEditor && (
        <section className="jf-group-padded flex flex-col gap-2">
          <div className="grid grid-cols-2 gap-2">
            <input
              aria-label="Job title"
              placeholder="Job Title (optional)"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              className="jf-input py-1.5 text-xs"
            />
            <input
              aria-label="Company name"
              placeholder="Company (optional)"
              value={editCompany}
              onChange={(e) => setEditCompany(e.target.value)}
              className="jf-input py-1.5 text-xs"
            />
          </div>
          <textarea
            aria-label="Job description text"
            rows={6}
            value={editDescription}
            onChange={(e) => setEditDescription(e.target.value)}
            placeholder="Paste or edit the job description here..."
            className="jf-input text-xs leading-relaxed"
          />
          <button
            type="button"
            disabled={busy || !vaultUnlocked || !editDescription.trim()}
            onClick={() => void handleAnalyzeManualText()}
            className="jf-btn-primary self-start px-3 py-1.5 text-xs"
          >
            Analyze Edited Description
          </button>
        </section>
      )}

      {/* Empty State before first analysis */}
      {!job && !showEditor && !error && (
        <section className="jf-group-padded py-6 text-center text-xs">
          <div className="font-semibold">Ready to evaluate a job posting</div>
          <p className="jf-muted mx-auto mt-1 max-w-xs leading-relaxed">
            Open any job listing and click <strong>Analyze Current Job</strong>, or use{' '}
            <strong>Paste / Edit</strong> to test a job description directly.
          </p>
        </section>
      )}

      {/* Top Verdict Strip + Inset-Grouped Metric Rows */}
      {job &&
        report &&
        (() => {
          const summary = buildAtAGlanceSummary(report, job);
          const resumeMetric = formatQualMetric(
            report.resumeFit,
            report.activeResumeName ?? 'No resume selected',
          );
          const candidateMetric = formatQualMetric(report.candidateFit, 'Master Profile');
          const prefDisplay =
            report.preferenceFit.score !== null ? `${report.preferenceFit.score}%` : '—';
          const prefSub = `${report.preferenceFit.evaluatedCount} matched · ${report.preferenceFit.unknownCount} unknown`;

          const verdictDot =
            summary.verdictTone === 'emerald'
              ? 'bg-emerald-500'
              : summary.verdictTone === 'rose'
                ? 'bg-rose-500'
                : summary.verdictTone === 'amber'
                  ? 'bg-amber-500'
                  : 'bg-slate-400';

          return (
            <>
              <section
                aria-label="Job fit verdict and scores"
                className="jf-group divide-y jf-divider"
              >
                {/* Job Identity + Tracker Action */}
                <div className="flex flex-col gap-2 px-3.5 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-semibold tracking-tight">
                        {job.title ?? 'Untitled Job Posting'}
                      </h2>
                      <div className="jf-muted mt-0.5 truncate text-xs">
                        {[
                          job.company,
                          job.location,
                          job.workArrangement !== 'unknown' ? job.workArrangement : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'Extracted from active page'}
                      </div>
                      {job.applyByDate &&
                        /^\d{4}-\d{2}-\d{2}$/.test(job.applyByDate) &&
                        (() => {
                          const now = new Date();
                          const todayLocal = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
                          const diffDays = Math.round(
                            (Date.parse(`${job.applyByDate}T00:00:00Z`) -
                              Date.parse(`${todayLocal}T00:00:00Z`)) /
                              86_400_000,
                          );
                          const badgeTone =
                            diffDays < 0
                              ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                              : diffDays <= 7
                                ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                : 'bg-[var(--jf-surface-subtle)] jf-muted';
                          const badgeText =
                            diffDays < 0
                              ? `Deadline passed (${job.applyByDate})`
                              : diffDays === 0
                                ? `Apply by today (${job.applyByDate})`
                                : diffDays <= 7
                                  ? `Apply by ${job.applyByDate} · ${diffDays}d left`
                                  : `Apply by ${job.applyByDate}`;
                          return (
                            <div className="mt-1">
                              <span
                                className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${badgeTone}`}
                              >
                                {badgeText}
                              </span>
                            </div>
                          );
                        })()}
                    </div>
                    {vaultUnlocked &&
                      (trackedApp ? (
                        <div className="shrink-0">
                          <label htmlFor="sidepanel-tracker-status" className="sr-only">
                            Tracked application status
                          </label>
                          <select
                            id="sidepanel-tracker-status"
                            disabled={trackerBusy}
                            value={trackedApp.status}
                            onChange={(e) =>
                              void handleSaveToTracker(e.target.value as ApplicationStatus)
                            }
                            className="jf-input w-auto py-1 text-xs"
                          >
                            {(Object.keys(APPLICATION_STATUS_LABELS) as ApplicationStatus[]).map(
                              (s) => (
                                <option key={s} value={s}>
                                  {APPLICATION_STATUS_LABELS[s]}
                                </option>
                              ),
                            )}
                          </select>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={trackerBusy}
                          onClick={() => void handleSaveToTracker('saved')}
                          className="jf-btn-secondary shrink-0 px-2.5 py-1 text-xs"
                        >
                          <BookmarkIcon className="h-3.5 w-3.5" />
                          <span>Save</span>
                        </button>
                      ))}
                  </div>

                  {/* 1-Line Verdict */}
                  <div className="flex items-start gap-2 pt-0.5 text-xs">
                    <span
                      aria-hidden="true"
                      className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${verdictDot}`}
                    />
                    <div className="min-w-0">
                      <span className="font-semibold">{summary.verdictLabel}</span>
                      {summary.experienceReqText && (
                        <span className="jf-muted"> · {summary.experienceReqText}</span>
                      )}
                      <p className="jf-muted mt-0.5 leading-snug">{summary.verdictDetail}</p>
                    </div>
                  </div>

                  {/* Blockers Callout — shown ONLY when blockers exist */}
                  {summary.blockers.length > 0 && (
                    <div className="mt-1 rounded-lg bg-rose-500/10 px-2.5 py-2 text-xs text-rose-800 dark:text-rose-200">
                      <div className="font-semibold">
                        What might bar you ({summary.blockers.length})
                      </div>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4">
                        {summary.blockers.map((b, idx) => (
                          <li key={idx}>{b.text}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Stacked Inset-Grouped Metric Rows (Overflow-proof at 360px & Large font) */}
                <MetricRow
                  label="Resume Fit"
                  subtitle={resumeMetric.subtitle}
                  displayValue={resumeMetric.displayValue}
                  barPercent={resumeMetric.barPercent}
                  badge={resumeMetric.badge}
                />
                <MetricRow
                  label="Candidate Fit"
                  subtitle={candidateMetric.subtitle}
                  displayValue={candidateMetric.displayValue}
                  barPercent={candidateMetric.barPercent}
                  badge={candidateMetric.badge}
                />
                <MetricRow
                  label="Preference Fit"
                  subtitle={prefSub}
                  displayValue={prefDisplay}
                  barPercent={report.preferenceFit.score}
                />
              </section>

              {/* 3-Way WAI-ARIA Compliant macOS Segmented Sub-View Switcher */}
              <div
                role="tablist"
                aria-label="Job analysis sections"
                onKeyDown={(e) => {
                  const order: readonly JobFitSubView[] = ['overview', 'evidence', 'tailor'];
                  const idx = order.indexOf(subView);
                  let nextIdx: number | null = null;
                  if (e.key === 'ArrowRight') nextIdx = (idx + 1) % order.length;
                  else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + order.length) % order.length;
                  else if (e.key === 'Home') nextIdx = 0;
                  else if (e.key === 'End') nextIdx = order.length - 1;
                  if (nextIdx !== null) {
                    e.preventDefault();
                    const nextView = order[nextIdx]!;
                    setSubView(nextView);
                    const refMap = {
                      overview: overviewTabRef,
                      evidence: evidenceTabRef,
                      tailor: tailorTabRef,
                    };
                    refMap[nextView].current?.focus();
                  }
                }}
                className="jf-segmented grid grid-cols-3 text-xs"
              >
                {(
                  [
                    { id: 'overview', label: 'Overview', ref: overviewTabRef },
                    {
                      id: 'evidence',
                      label: `Evidence (${activeQualification?.evaluations.length ?? 0})`,
                      ref: evidenceTabRef,
                    },
                    { id: 'tailor', label: 'Tailor', ref: tailorTabRef },
                  ] as const
                ).map((tab) => {
                  const active = subView === tab.id;
                  return (
                    <button
                      key={tab.id}
                      ref={tab.ref}
                      id={`jobfit-subtab-${tab.id}`}
                      type="button"
                      role="tab"
                      tabIndex={active ? 0 : -1}
                      aria-selected={active}
                      aria-controls={`jobfit-subpanel-${tab.id}`}
                      onClick={() => setSubView(tab.id)}
                      className={`jf-segmented-item truncate px-2 py-1.5 text-center ${
                        active ? 'jf-segmented-item-active' : ''
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* SUB-VIEW 1: OVERVIEW */}
              {subView === 'overview' && (
                <div
                  id="jobfit-subpanel-overview"
                  role="tabpanel"
                  aria-labelledby="jobfit-subtab-overview"
                  className="flex flex-col gap-3 text-xs"
                >
                  {/* Optional AI Enhancement Strip (hidden once already llm_assisted) */}
                  {aiEnabled && aiConfig && report.mode !== 'llm_assisted' && (
                    <section className="jf-group-padded flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-semibold">
                            <SparklesIcon className="h-3.5 w-3.5 text-[var(--jf-accent)]" />
                            <span className="truncate">Enhance with AI</span>
                          </div>
                          <p className="jf-muted mt-0.5 truncate">
                            {aiConfig.providerId === 'chrome_builtin'
                              ? 'On-device AI'
                              : aiConfig.model}{' '}
                            · PII redacted
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={aiBusy}
                          onClick={() => void handleEnhanceWithAI()}
                          className="jf-btn-primary shrink-0 px-3 py-1.5 text-xs"
                        >
                          {aiBusy
                            ? downloadPct !== null
                              ? `${downloadPct}%`
                              : 'Evaluating...'
                            : 'Enhance'}
                        </button>
                      </div>
                      <label className="jf-muted flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={aiConfig.autoEnhanceJobFit}
                          onChange={(e) => void handleToggleAutoEnhance(e.target.checked)}
                        />
                        <span>Auto-run AI reasoning on Analyze</span>
                      </label>
                      {aiNotice && (
                        <div role="status" className="text-amber-700 dark:text-amber-300">
                          {aiNotice}
                        </div>
                      )}
                    </section>
                  )}

                  {report.mode === 'llm_assisted' && aiNotice && (
                    <div
                      role="status"
                      className="rounded-xl bg-amber-500/12 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
                    >
                      {aiNotice}
                    </div>
                  )}

                  {/* Multi-Resume Comparison (when triggered) */}
                  {comparison && comparison.entries.length > 0 && (
                    <section aria-label="Multi-resume comparison" className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between px-1">
                        <span className="jf-muted font-semibold uppercase tracking-wide">
                          Resume Comparison ({comparison.comparedCount})
                        </span>
                        <button
                          type="button"
                          onClick={() => setComparison(null)}
                          className="font-medium text-[var(--jf-accent-text)] hover:underline"
                        >
                          Close
                        </button>
                      </div>
                      <div className="jf-group divide-y jf-divider">
                        {comparison.entries.map((entry) => {
                          const scoreLabel =
                            entry.score.status === 'insufficient_data'
                              ? '—'
                              : entry.score.status === 'low_coverage' && entry.score.scoreRange
                                ? `${entry.score.scoreRange[0]}–${entry.score.scoreRange[1]}`
                                : `${entry.score.pointScore ?? 0}%`;
                          return (
                            <div key={entry.resumeId} className="px-3.5 py-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate font-semibold">
                                      #{entry.rank} {entry.resumeName}
                                    </span>
                                    {entry.isBestMatch && (
                                      <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:text-emerald-300">
                                        Best
                                      </span>
                                    )}
                                  </div>
                                  <div className="jf-muted mt-0.5">
                                    <strong className="tabular-nums text-[var(--jf-fg)]">
                                      {scoreLabel}
                                    </strong>{' '}
                                    · {entry.matchedCount} matched · {entry.missingRequiredCount}{' '}
                                    missing
                                  </div>
                                </div>
                                {entry.isActive ? (
                                  <span className="jf-muted shrink-0 font-medium">Active</span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => void handleSwitchResume(entry.resumeId)}
                                    className="jf-btn-secondary shrink-0 px-2.5 py-1 text-xs"
                                  >
                                    Use
                                  </button>
                                )}
                              </div>
                              {entry.uniqueStrengths.length > 0 && (
                                <p className="mt-1 text-emerald-700 dark:text-emerald-400">
                                  Unique: {entry.uniqueStrengths.join(', ')}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Collapsible Score Range Explanation (only when low_coverage) */}
                  {(() => {
                    const rangeScore =
                      report.resumeFit?.status === 'low_coverage' && report.resumeFit.scoreRange
                        ? { label: 'Resume Fit', score: report.resumeFit }
                        : report.candidateFit.status === 'low_coverage' &&
                            report.candidateFit.scoreRange
                          ? { label: 'Candidate Fit', score: report.candidateFit }
                          : null;
                    if (!rangeScore?.score.scoreRange) return null;
                    const [low, high] = rangeScore.score.scoreRange;
                    const covPct = Math.round(rangeScore.score.coverage * 100);
                    const unknownCount = rangeScore.score.evaluations.filter(
                      (e) => e.status === 'unknown',
                    ).length;

                    return (
                      <section className="jf-group">
                        <button
                          type="button"
                          aria-expanded={showRangeInfo}
                          onClick={() => setShowRangeInfo((v) => !v)}
                          className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left font-medium hover:bg-[var(--jf-surface-subtle)]"
                        >
                          <span className="truncate">
                            Why is {rangeScore.label} a range ({low}–{high})?
                          </span>
                          {showRangeInfo ? (
                            <ChevronDownIcon className="jf-muted h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <ChevronRightIcon className="jf-muted h-3.5 w-3.5 shrink-0" />
                          )}
                        </button>
                        {showRangeInfo && (
                          <div className="jf-muted border-t jf-divider px-3.5 py-2.5 leading-relaxed">
                            Verified <strong className="text-[var(--jf-fg)]">{covPct}%</strong> of
                            weighted requirements automatically, with{' '}
                            <strong className="text-[var(--jf-fg)]">{unknownCount}</strong>{' '}
                            open-ended items left for review.{' '}
                            <strong className="text-[var(--jf-fg)]">{low}</strong> is the
                            conservative floor;{' '}
                            <strong className="text-[var(--jf-fg)]">{high}</strong> is the ceiling
                            if your background covers those open-ended responsibilities.
                          </div>
                        )}
                      </section>
                    );
                  })()}

                  {/* Eligibility & Preferences Grouped List */}
                  <div className="flex flex-col gap-1.5">
                    <div className="jf-muted px-1 font-semibold uppercase tracking-wide">
                      Eligibility &amp; Preferences
                    </div>
                    <section className="jf-group divide-y jf-divider">
                      <div
                        role={
                          report.eligibility.status === 'confirmed_conflict' ? 'alert' : 'status'
                        }
                        className="px-3.5 py-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">Eligibility Check</span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                              report.eligibility.status === 'confirmed_conflict'
                                ? 'bg-rose-500/15 text-rose-800 dark:text-rose-300'
                                : report.eligibility.status === 'potential_conflict_review'
                                  ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                  : 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                            }`}
                          >
                            {report.eligibility.status === 'confirmed_conflict'
                              ? 'Conflict'
                              : report.eligibility.status === 'potential_conflict_review'
                                ? 'Review'
                                : 'Clear'}
                          </span>
                        </div>
                        {report.eligibility.findings.length > 0 && (
                          <ul className="jf-muted mt-1.5 list-disc space-y-1 pl-4">
                            {report.eligibility.findings.map((f) => (
                              <li key={f.requirementId}>
                                <strong className="text-[var(--jf-fg)]">{f.summary}:</strong>{' '}
                                {f.reason}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      {report.preferenceFit.breakdown
                        .filter((d) => d.status !== 'unconfigured')
                        .map((dim) => (
                          <div
                            key={dim.dimension}
                            className="flex items-start justify-between gap-2 px-3.5 py-2"
                          >
                            <div className="min-w-0">
                              <div className="font-medium">{dim.label}</div>
                              <div className="jf-muted leading-snug">{dim.detail}</div>
                            </div>
                            <span
                              className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-xs font-medium capitalize ${
                                dim.status === 'match'
                                  ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                                  : dim.status === 'mismatch'
                                    ? 'bg-rose-500/15 text-rose-800 dark:text-rose-300'
                                    : dim.status === 'partial'
                                      ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                      : 'bg-[var(--jf-surface-subtle)] text-[var(--jf-fg-muted)]'
                              }`}
                            >
                              {dim.status}
                            </span>
                          </div>
                        ))}

                      {report.preferenceFit.breakdown.every((d) => d.status === 'unconfigured') && (
                        <div className="jf-muted px-3.5 py-2.5">
                          Configure Job Preferences in Dashboard to score remote, salary, and
                          location fit.
                        </div>
                      )}
                    </section>
                  </div>

                  {/* Quick Tracker Mark Applied Shortcut (if not yet tracked) */}
                  {vaultUnlocked && !trackedApp && (
                    <button
                      type="button"
                      disabled={trackerBusy}
                      onClick={() => void handleSaveToTracker('applied')}
                      className="jf-btn-secondary w-full py-2 text-xs"
                    >
                      <CheckIcon className="h-3.5 w-3.5" />
                      <span>Mark as Applied in Tracker</span>
                    </button>
                  )}

                  {/* Quiet Metadata & Limitations Disclosure */}
                  <footer className="px-1 pt-1">
                    <button
                      type="button"
                      aria-expanded={showMetaFooter}
                      onClick={() => setShowMetaFooter((v) => !v)}
                      className="jf-muted flex items-center gap-1 text-xs hover:underline"
                    >
                      <span>
                        {report.mode === 'llm_assisted'
                          ? `AI-Assisted (${report.model ?? ''})`
                          : report.mode === 'semantic_hybrid'
                            ? 'Hybrid Local (Offline)'
                            : 'Deterministic Local (Offline)'}{' '}
                        · {new Date(report.analyzedAt).toLocaleTimeString()} · Limitations
                      </span>
                      {showMetaFooter ? (
                        <ChevronDownIcon className="h-3 w-3" />
                      ) : (
                        <ChevronRightIcon className="h-3 w-3" />
                      )}
                    </button>
                    {showMetaFooter && (
                      <ul className="jf-muted mt-1.5 list-disc space-y-1 pl-4 leading-snug">
                        {report.limitations.map((lim, i) => (
                          <li key={i}>{lim}</li>
                        ))}
                      </ul>
                    )}
                  </footer>
                </div>
              )}

              {/* SUB-VIEW 2: EVIDENCE (Compact Expandable macOS Grouped List) */}
              {subView === 'evidence' &&
                activeQualification &&
                (() => {
                  const allEvals = sortEvaluationsForDisplay(activeQualification.evaluations);
                  const matched = allEvals.filter(
                    (e) => e.status === 'fully_supported' || e.status === 'partially_supported',
                  );
                  const missing = allEvals.filter(
                    (e) => e.status === 'not_evidenced' || e.status === 'contradicted',
                  );
                  const unknown = allEvals.filter((e) => e.status === 'unknown');

                  const visible =
                    evidenceFilter === 'matched'
                      ? matched
                      : evidenceFilter === 'missing'
                        ? missing
                        : evidenceFilter === 'unknown'
                          ? unknown
                          : allEvals;

                  const allExpanded =
                    visible.length > 0 && visible.every((e) => expandedIds.has(e.requirementId));

                  return (
                    <section
                      id="jobfit-subpanel-evidence"
                      role="tabpanel"
                      aria-labelledby="jobfit-subtab-evidence"
                      className="flex flex-col gap-2.5 text-xs"
                    >
                      {/* Source Switcher + Expand All */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div
                          role="group"
                          aria-label="Evidence source"
                          className="jf-segmented inline-flex text-xs"
                        >
                          <button
                            type="button"
                            aria-pressed={scoreView === 'resume' && Boolean(report.resumeFit)}
                            disabled={!report.resumeFit}
                            onClick={() => setScoreView('resume')}
                            className={`jf-segmented-item px-2.5 py-1 ${
                              scoreView === 'resume' && report.resumeFit
                                ? 'jf-segmented-item-active'
                                : ''
                            }`}
                          >
                            Active Resume
                          </button>
                          <button
                            type="button"
                            aria-pressed={scoreView === 'candidate' || !report.resumeFit}
                            onClick={() => setScoreView('candidate')}
                            className={`jf-segmented-item px-2.5 py-1 ${
                              scoreView === 'candidate' || !report.resumeFit
                                ? 'jf-segmented-item-active'
                                : ''
                            }`}
                          >
                            Master Profile
                          </button>
                        </div>

                        {visible.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              if (allExpanded) {
                                setExpandedIds(new Set());
                              } else {
                                setExpandedIds(new Set(visible.map((e) => e.requirementId)));
                              }
                            }}
                            className="shrink-0 font-medium text-[var(--jf-accent-text)] hover:underline"
                          >
                            {allExpanded ? 'Collapse all' : 'Expand all'}
                          </button>
                        )}
                      </div>

                      {/* Filter Pills */}
                      <div
                        className="flex flex-wrap gap-1.5"
                        role="group"
                        aria-label="Filter requirements by status"
                      >
                        {(
                          [
                            { id: 'all', label: 'All', count: allEvals.length },
                            { id: 'matched', label: 'Matched', count: matched.length },
                            { id: 'missing', label: 'Missing', count: missing.length },
                            { id: 'unknown', label: 'Review', count: unknown.length },
                          ] as Array<{ id: EvidenceFilter; label: string; count: number }>
                        ).map((opt) => {
                          const active = evidenceFilter === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => setEvidenceFilter(opt.id)}
                              className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                                active
                                  ? 'bg-[var(--jf-accent)] text-[var(--jf-accent-fg)]'
                                  : 'bg-[var(--jf-surface)] text-[var(--jf-fg-muted)] shadow-2xs hover:bg-[var(--jf-surface-subtle)]'
                              }`}
                            >
                              {opt.label} ({opt.count})
                            </button>
                          );
                        })}
                      </div>

                      {visible.length === 0 ? (
                        <div className="jf-group-padded jf-muted text-center">
                          No requirements in this filter.
                        </div>
                      ) : (
                        <div className="jf-group divide-y jf-divider">
                          {visible.map((ev) => {
                            const isOpen = expandedIds.has(ev.requirementId);
                            return (
                              <ExpandableRequirementRow
                                key={ev.requirementId}
                                ev={ev}
                                expanded={isOpen}
                                onToggle={() => {
                                  setExpandedIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(ev.requirementId)) next.delete(ev.requirementId);
                                    else next.add(ev.requirementId);
                                    return next;
                                  });
                                }}
                              />
                            );
                          })}
                        </div>
                      )}

                      {(report.unscoredContext?.length ?? 0) > 0 && (
                        <section
                          aria-label="Unscored context and soft signals"
                          className="jf-group mt-1"
                        >
                          <button
                            type="button"
                            aria-expanded={showUnscoredContext}
                            onClick={() => setShowUnscoredContext((v) => !v)}
                            className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--jf-surface-subtle)]"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-semibold">
                                Unscored Context &amp; Soft Signals (
                                {report.unscoredContext!.length})
                              </div>
                              <div className="jf-muted truncate text-xs">
                                Not counted in Fit % — useful for interviews &amp; cover letters
                              </div>
                            </div>
                            {showUnscoredContext ? (
                              <ChevronDownIcon className="jf-muted h-3.5 w-3.5 shrink-0" />
                            ) : (
                              <ChevronRightIcon className="jf-muted h-3.5 w-3.5 shrink-0" />
                            )}
                          </button>

                          {showUnscoredContext && (
                            <div className="divide-y jf-divider border-t jf-divider">
                              {report.unscoredContext!.map((item) => {
                                const kindLabel =
                                  item.kind === 'soft_signal'
                                    ? 'Soft signal'
                                    : item.kind === 'role_duty'
                                      ? 'Role duty'
                                      : 'Routine practice';
                                return (
                                  <div
                                    key={item.id}
                                    className="px-3.5 py-2.5 text-xs leading-relaxed"
                                  >
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="rounded-full bg-[var(--jf-surface-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--jf-fg-muted)]">
                                        {kindLabel}
                                      </span>
                                      <span className="font-medium">{item.label}</span>
                                    </div>
                                    <p className="jf-muted mt-1">{item.reason}</p>
                                    {item.sourceText.trim().toLowerCase() !==
                                      item.label.trim().toLowerCase() && (
                                      <p className="jf-muted mt-0.5 italic">{item.sourceText}</p>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </section>
                      )}
                    </section>
                  );
                })()}

              {/* SUB-VIEW 3: TAILOR & GROUNDED ANSWER DRAFTING */}
              {subView === 'tailor' && (
                <div
                  id="jobfit-subpanel-tailor"
                  role="tabpanel"
                  aria-labelledby="jobfit-subtab-tailor"
                  className="flex flex-col gap-3"
                >
                  <ResumeTailoringPanel
                    job={job}
                    report={report}
                    aiEnabled={aiEnabled}
                    vaultUnlocked={vaultUnlocked}
                  />

                  {aiEnabled && vaultUnlocked && (
                    <section className="jf-group-padded flex flex-col gap-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 font-semibold">
                          <SparklesIcon className="h-4 w-4 text-[var(--jf-accent)]" />
                          <span>Application Question Draft (AI)</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowDraftTool((v) => !v)}
                          className="font-medium text-[var(--jf-accent-text)] hover:underline"
                        >
                          {showDraftTool ? 'Hide' : 'Open'}
                        </button>
                      </div>

                      {showDraftTool && (
                        <div className="flex flex-col gap-2">
                          <textarea
                            aria-label="Application question"
                            rows={2}
                            value={draftQuestion}
                            onChange={(e) => setDraftQuestion(e.target.value)}
                            placeholder="Paste an application question (e.g., Why are you interested in this role?)..."
                            className="jf-input text-xs"
                          />
                          <input
                            aria-label="Optional instructions"
                            value={draftInstructions}
                            onChange={(e) => setDraftInstructions(e.target.value)}
                            placeholder="Optional tone/length hint (e.g., concise 3 sentences)"
                            className="jf-input py-1.5 text-xs"
                          />
                          <button
                            type="button"
                            disabled={draftBusy || draftQuestion.trim().length < 5}
                            onClick={() => void handleGenerateDraft()}
                            className="jf-btn-primary self-start px-3 py-1.5 text-xs"
                          >
                            {draftBusy ? 'Drafting...' : 'Generate Grounded Draft'}
                          </button>

                          {draftError && (
                            <div role="alert" className="text-rose-700 dark:text-rose-300">
                              {draftError}
                            </div>
                          )}

                          {draftResult && (
                            <div className="flex flex-col gap-2 border-t jf-divider pt-2">
                              {draftResult.warnings.length > 0 && (
                                <div
                                  role="alert"
                                  className="rounded-lg bg-rose-500/10 p-2 text-rose-700 dark:text-rose-300"
                                >
                                  <strong>Verification Notice:</strong>
                                  <ul className="mt-1 list-disc pl-4">
                                    {draftResult.warnings.map((w, i) => (
                                      <li key={i}>{w}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                              {draftResult.draft.isIncomplete && (
                                <div className="rounded-lg bg-amber-500/12 p-2 text-amber-900 dark:text-amber-200">
                                  <strong>Incomplete Draft — Review Needed</strong>
                                  {draftResult.draft.missingInformation.length > 0 && (
                                    <ul className="mt-1 list-disc pl-4">
                                      {draftResult.draft.missingInformation.map((item, i) => (
                                        <li key={i}>{item}</li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                              )}
                              <textarea
                                aria-label="Editable AI answer draft"
                                rows={5}
                                value={draftText}
                                onChange={(e) => setDraftText(e.target.value)}
                                className="jf-input text-xs leading-relaxed"
                              />
                              <div className="flex items-center justify-between gap-2">
                                <span className="jf-muted truncate">
                                  {draftResult.providerLabel} ·{' '}
                                  {draftResult.draft.citedEvidenceIds.length} citation(s)
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void navigator.clipboard
                                      ?.writeText(draftText)
                                      .then(() => {
                                        if (mountedRef.current) setCopiedDraft(true);
                                      })
                                      .catch(() => {});
                                  }}
                                  className="jf-btn-secondary shrink-0 px-2.5 py-1 text-xs"
                                >
                                  {copiedDraft ? 'Copied' : 'Copy Draft'}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </section>
                  )}
                </div>
              )}
            </>
          );
        })()}

      <ReportProblemModal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        surface="sidepanel"
        defaultCategory="job_fit"
        aiProviderMode={aiConfig?.providerId}
        platform={job?.platform}
        siteHostname={job?.sourceUrl ?? error?.originPattern ?? tabStatus?.url ?? undefined}
        errorCode={error?.code}
      />
    </div>
  );
}
