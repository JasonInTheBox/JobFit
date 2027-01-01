import { useCallback, useEffect, useRef, useState } from 'react';
import type { AIProviderConfig } from '../../ai/schemas';
import {
  classifyUnclassifiedFieldsWithAI,
  draftGroundedApplicationAnswer,
} from '../../application/ai-service';
import {
  executeFrameAutofillPlan,
  getAllCustomAnswers,
  replanFrameAutofillPlans,
  saveSiteLearnedMappingFromAction,
  scanAndPlanActiveTabAutofill,
  setFrameSubmitGuard,
  undoFrameAutofill,
  upsertCustomAnswer,
  type FrameAutofillPlan,
} from '../../application/autofill-service';
import { extractJobFromActiveTab } from '../../application/job-fit-service';
import {
  settingsService,
  subscribeExtensionSettings,
  subscribeVaultDataChanges,
} from '../../application/settings-service';
import { subscribeBackgroundEvents } from '../../browser/messaging/client';
import type { ExtensionError, FormChangePayload } from '../../browser/messaging/protocol';
import {
  requestAllHttpsPermission,
  requestSupportedJobBoardsPermission,
} from '../../browser/permissions/site-permissions';
import {
  AlertTriangleIcon,
  BugIcon,
  CheckIcon,
  SearchIcon,
  SparklesIcon,
  UndoIcon,
} from '../../components/Icons';
import { ReportProblemModal } from '../../components/ReportProblemModal';
import type { CustomAnswer } from '../../domain/autofill/schemas';
import type {
  AutofillExecutionReport,
  AutofillPlannedAction,
  CanonicalProfileField,
} from '../../domain/autofill/types';
import type { JobSnapshot } from '../../domain/job/schemas';
import { useActiveTabAccess } from '../../hooks/useActiveTabAccess';

interface AutofillPanelProps {
  vaultUnlocked: boolean;
  vaultInitialized: boolean;
  analyzedJob?: JobSnapshot | null;
}

const LEARNABLE_PROFILE_FIELDS: Array<{ key: CanonicalProfileField; label: string }> = [
  { key: 'identity.firstName', label: 'First Name' },
  { key: 'identity.lastName', label: 'Last Name' },
  { key: 'identity.fullName', label: 'Full Name' },
  { key: 'identity.pronouns', label: 'Pronouns' },
  { key: 'contact.email', label: 'Email' },
  { key: 'contact.phoneCountryCode', label: 'Phone Country Code' },
  { key: 'contact.phone', label: 'Phone' },
  { key: 'contact.phoneDeviceType', label: 'Phone Device Type' },
  { key: 'contact.locationFull', label: 'Location (City, State)' },
  { key: 'contact.city', label: 'City' },
  { key: 'contact.stateOrProvince', label: 'State / Province' },
  { key: 'contact.postalCode', label: 'Postal Code' },
  { key: 'contact.country', label: 'Country' },
  { key: 'links.linkedin', label: 'LinkedIn' },
  { key: 'links.github', label: 'GitHub' },
  { key: 'links.portfolio', label: 'Portfolio' },
  { key: 'links.other', label: 'Other Link' },
  { key: 'preferences.noticePeriod', label: 'Notice Period' },
  { key: 'preferences.referralSource', label: 'Application / Referral Source' },
  { key: 'preferences.referrerName', label: 'Referrer Name' },
  { key: 'preferences.securityClearance', label: 'Security Clearance' },
  { key: 'preferences.workAuthStatus', label: 'Work Auth / Visa Status' },
  { key: 'experience.company', label: 'Experience → Company' },
  { key: 'experience.title', label: 'Experience → Job Title' },
  { key: 'experience.location', label: 'Experience → Location' },
  { key: 'experience.yearsTotal', label: 'Total Years of Experience' },
  { key: 'education.institution', label: 'Education → School / University' },
  { key: 'education.degree', label: 'Education → Degree' },
  { key: 'education.fieldOfStudy', label: 'Education → Field of Study' },
  { key: 'education.gpa', label: 'Education → GPA' },
];

interface InlineDraftMeta {
  note?: string;
  warnings: string[];
  missingInfo: string[];
  isIncomplete: boolean;
}

function isSafeForBatchReviewApprove(action: AutofillPlannedAction): boolean {
  if (action.targetKind === 'blocked' || action.targetKind === 'unknown') return false;
  // Resume PDF upload, cross-origin form actions, and already-filled fields ALWAYS
  // stay individual opt-in (Q10-A & Review H2/M6).
  if (action.targetKind === 'resume_attachment' || action.controlKind === 'file_upload') {
    return false;
  }
  if (action.crossOriginFormAction) return false;
  if (action.skipReason === 'EXISTING_VALUE') return false;
  if (action.proposedValue.trim().length === 0) return false;
  return true;
}

export function AutofillPanel({ vaultUnlocked, analyzedJob = null }: AutofillPanelProps) {
  const mountedRef = useRef(true);
  const vaultUnlockedRef = useRef(vaultUnlocked);
  const scanGenRef = useRef(0);
  const plansRef = useRef<FrameAutofillPlan[]>([]);
  const aiConfigRef = useRef<AIProviderConfig | null>(null);
  const lastActiveResumeRef = useRef<string | null | undefined>(undefined);
  const suppressNextVaultReplanRef = useRef(false);

  const [plans, setPlans] = useState<FrameAutofillPlan[]>([]);
  const [selectedFrameId, setSelectedFrameId] = useState<number | null>(null);
  const frameTabRefs = useRef<Map<number, HTMLButtonElement | null>>(new Map());
  const [reportsByFrame, setReportsByFrame] = useState<Record<number, AutofillExecutionReport>>({});
  const [customAnswers, setCustomAnswers] = useState<CustomAnswer[]>([]);
  const [formChangeAlert, setFormChangeAlert] = useState<FormChangePayload | null>(null);
  const [draftBusyFieldId, setDraftBusyFieldId] = useState<string | null>(null);
  const [draftMetaByField, setDraftMetaByField] = useState<Record<string, InlineDraftMeta>>({});
  const [savedAnswerFieldIds, setSavedAnswerFieldIds] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [aiBusyFrame, setAiBusyFrame] = useState<number | null>(null);
  const [aiConfig, setAiConfig] = useState<AIProviderConfig | null>(null);
  const [confirmBeforeSubmit, setConfirmBeforeSubmit] = useState(true);
  const [error, setError] = useState<ExtensionError | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showSkipped, setShowSkipped] = useState(false);
  const { tabStatus, hasSupportedBoards, hasAllHttps, refreshTabAccess } = useActiveTabAccess();
  const prevTabIdRef = useRef<number | null | undefined>(undefined);
  const pendingScanAfterAccessRef = useRef(false);
  const executeScanRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    if (!tabStatus) return;
    const prevTabId = prevTabIdRef.current;
    prevTabIdRef.current = tabStatus.tabId;

    if (prevTabId !== undefined && prevTabId !== tabStatus.tabId) {
      pendingScanAfterAccessRef.current = false;
      setError((prev) =>
        prev?.code === 'PERMISSION_REQUIRED' || prev?.code === 'RESTRICTED_PAGE' ? null : prev,
      );
    } else if (tabStatus.accessState === 'scriptable') {
      setError((prev) => (prev?.code === 'PERMISSION_REQUIRED' ? null : prev));
      if (pendingScanAfterAccessRef.current && vaultUnlockedRef.current) {
        pendingScanAfterAccessRef.current = false;
        void executeScanRef.current();
      }
    }
  }, [tabStatus]);

  useEffect(() => {
    plansRef.current = plans;
  }, [plans]);

  useEffect(() => {
    aiConfigRef.current = aiConfig;
  }, [aiConfig]);

  const loadCustomAnswersList = useCallback(async () => {
    if (!vaultUnlockedRef.current) return;
    const res = await getAllCustomAnswers();
    if (mountedRef.current && res.ok) {
      setCustomAnswers(res.data);
    }
  }, []);

  const refreshExistingPlans = useCallback(async (reasonText: string): Promise<void> => {
    if (!vaultUnlockedRef.current || plansRef.current.length === 0) return;
    const gen = ++scanGenRef.current;
    const res = await replanFrameAutofillPlans(plansRef.current);
    if (!mountedRef.current || !vaultUnlockedRef.current || scanGenRef.current !== gen) return;
    if (res.ok) {
      setPlans(res.data);
      setNotice(reasonText);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void settingsService.getSettings().then((s) => {
      if (!mountedRef.current) return;
      setAiConfig(s.aiConfig);
      aiConfigRef.current = s.aiConfig;
      setConfirmBeforeSubmit(s.confirmBeforeSubmit);
      lastActiveResumeRef.current = s.activeResumeId;
    });
    const unsubSettings = subscribeExtensionSettings((next) => {
      if (!mountedRef.current) return;
      setAiConfig(next.aiConfig);
      aiConfigRef.current = next.aiConfig;
      setConfirmBeforeSubmit(next.confirmBeforeSubmit);
      const prevResumeId = lastActiveResumeRef.current;
      lastActiveResumeRef.current = next.activeResumeId;
      if (
        prevResumeId !== undefined &&
        prevResumeId !== next.activeResumeId &&
        vaultUnlockedRef.current &&
        plansRef.current.length > 0
      ) {
        void refreshExistingPlans('Autofill preview refreshed for the newly selected resume.');
      }
    });
    const unsubData = subscribeVaultDataChanges((ev) => {
      if (!mountedRef.current || !vaultUnlockedRef.current) return;
      if (ev.scope === 'tracked_applications') return;
      void loadCustomAnswersList();
      if (suppressNextVaultReplanRef.current) {
        suppressNextVaultReplanRef.current = false;
        return;
      }
      if (plansRef.current.length > 0) {
        void refreshExistingPlans(
          'Autofill preview refreshed from your latest Master Profile and saved data.',
        );
      }
    });
    const unsubBg = subscribeBackgroundEvents((ev) => {
      if (!mountedRef.current || ev.type !== 'JOBFIT_EVENT_FORM_CHANGED' || !ev.formChange) return;
      const fc = ev.formChange;
      const matchesCurrent = plansRef.current.some(
        (p) =>
          p.tabId === fc.tabId &&
          p.frameId === fc.frameId &&
          p.documentSessionToken === fc.documentSessionToken,
      );
      if (matchesCurrent) {
        setFormChangeAlert(fc);
      }
    });
    return () => {
      mountedRef.current = false;
      unsubSettings();
      unsubData();
      unsubBg();
    };
  }, [refreshExistingPlans, loadCustomAnswersList]);

  useEffect(() => {
    vaultUnlockedRef.current = vaultUnlocked;
    if (vaultUnlocked) {
      void loadCustomAnswersList();
    } else {
      scanGenRef.current += 1;
      setPlans([]);
      setSelectedFrameId(null);
      setReportsByFrame({});
      setCustomAnswers([]);
      setFormChangeAlert(null);
      setDraftMetaByField({});
      setSavedAnswerFieldIds({});
      setNotice(null);
      setError(null);
      setBusy(false);
      setAiBusyFrame(null);
      setDraftBusyFieldId(null);
    }
  }, [vaultUnlocked, loadCustomAnswersList]);

  const runAIClassifyOnPlan = useCallback(
    async (plan: FrameAutofillPlan, gen: number, silentIfZero = false): Promise<void> => {
      setAiBusyFrame(plan.frameId);
      try {
        const res = await classifyUnclassifiedFieldsWithAI({
          actions: plan.actions,
          scannedFields: plan.scannedFields,
        });
        if (!mountedRef.current || !vaultUnlockedRef.current || scanGenRef.current !== gen) return;
        if (res.ok) {
          const aiUpdatedByField = new Map(
            res.data.updatedActions
              .filter((a) => a.classificationTier === 'ai_classification')
              .map((a) => [a.fieldId, a]),
          );
          if (aiUpdatedByField.size > 0) {
            setPlans((prev) =>
              prev.map((p) =>
                p.frameId === plan.frameId && p.documentSessionToken === plan.documentSessionToken
                  ? {
                      ...p,
                      actions: p.actions.map((existing) =>
                        existing.targetKind === 'unknown'
                          ? (aiUpdatedByField.get(existing.fieldId) ?? existing)
                          : existing,
                      ),
                    }
                  : p,
              ),
            );
          }
          if (res.data.classifiedCount > 0) {
            setNotice(
              `AI classified ${res.data.classifiedCount} unmatched field(s) into Needs your review.`,
            );
          } else if (!silentIfZero) {
            setNotice('AI did not find confident profile matches for the remaining fields.');
          }
        } else if (!silentIfZero) {
          setError({ code: 'AI_PROVIDER_ERROR', message: res.error, recoverable: true });
        }
      } finally {
        if (mountedRef.current && scanGenRef.current === gen) {
          setAiBusyFrame(null);
        }
      }
    },
    [],
  );

  const handleScan = async (): Promise<void> => {
    const gen = ++scanGenRef.current;
    setBusy(true);
    setError(null);
    setNotice(null);
    setFormChangeAlert(null);
    setReportsByFrame({});
    setDraftMetaByField({});
    setSavedAnswerFieldIds({});
    try {
      const res = await scanAndPlanActiveTabAutofill();
      if (!mountedRef.current || !vaultUnlockedRef.current || scanGenRef.current !== gen) return;
      if (res.ok) {
        setPlans(res.data);
        setSelectedFrameId(res.data[0]?.frameId ?? null);
        pendingScanAfterAccessRef.current = false;
        if (res.data.length === 0) {
          setNotice('No visible, editable form fields were detected on the active page.');
        }
        void refreshTabAccess();

        // Opt-in Auto-classify unmatched fields with AI on scan (Q6-A, OFF by default).
        const cfg = aiConfigRef.current;
        if (cfg?.enabled && cfg.providerId !== 'disabled' && cfg.autoClassifyAutofillFields) {
          const firstPlan = res.data[0];
          const hasUnknownNonTextarea = firstPlan?.actions.some(
            (a) => a.targetKind === 'unknown' && a.controlKind !== 'textarea',
          );
          if (firstPlan && hasUnknownNonTextarea) {
            void runAIClassifyOnPlan(firstPlan, gen, true);
          }
        }
      } else {
        setError(res.error);
        if (res.error.code === 'PERMISSION_REQUIRED') {
          pendingScanAfterAccessRef.current = true;
        }
        void refreshTabAccess();
      }
    } finally {
      if (mountedRef.current && scanGenRef.current === gen) {
        setBusy(false);
      }
    }
  };
  executeScanRef.current = handleScan;

  const handleScanClick = (): void => {
    if (tabStatus?.accessState === 'permission_required' && !hasSupportedBoards) {
      void requestSupportedJobBoardsPermission().then(async () => {
        if (!mountedRef.current) return;
        await refreshTabAccess();
        await handleScan();
      });
      return;
    }
    void handleScan();
  };

  const handleGrantAllHttps = (): void => {
    void requestAllHttpsPermission().then(async (granted) => {
      if (!mountedRef.current) return;
      await refreshTabAccess();
      if (granted) {
        await handleScan();
      }
    });
  };

  const handleGrantOrigin = (originPattern: string): void => {
    void chrome.permissions
      .request({ origins: [originPattern] })
      .then(async (granted) => {
        if (!mountedRef.current) return;
        await refreshTabAccess();
        if (granted) {
          await handleScan();
        }
      })
      .catch(() => {
        // Ignore permission cancel
      });
  };

  const updateAction = (
    frameId: number,
    fieldId: string,
    patch: Partial<Pick<AutofillPlannedAction, 'approved' | 'proposedValue' | 'valueSource'>>,
  ): void => {
    setPlans((prev) =>
      prev.map((plan) =>
        plan.frameId !== frameId
          ? plan
          : {
              ...plan,
              actions: plan.actions.map((a) => (a.fieldId === fieldId ? { ...a, ...patch } : a)),
            },
      ),
    );
  };

  const handleApproveReviewedGroup = (frameId: number, fieldIds: ReadonlySet<string>): void => {
    setPlans((prev) =>
      prev.map((plan) =>
        plan.frameId !== frameId
          ? plan
          : {
              ...plan,
              actions: plan.actions.map((a) =>
                fieldIds.has(a.fieldId) && isSafeForBatchReviewApprove(a)
                  ? { ...a, approved: true }
                  : a,
              ),
            },
      ),
    );
  };

  const handleConfirmFill = async (plan: FrameAutofillPlan): Promise<void> => {
    const gen = scanGenRef.current;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await executeFrameAutofillPlan({
        tabId: plan.tabId,
        frameId: plan.frameId,
        documentSessionToken: plan.documentSessionToken,
        approvedActions: plan.actions,
      });
      if (!mountedRef.current || !vaultUnlockedRef.current || scanGenRef.current !== gen) return;
      if (res.ok) {
        setReportsByFrame((prev) => ({ ...prev, [plan.frameId]: res.data }));
        const verified = res.data.results.filter((r) => r.status === 'VERIFIED').length;
        const stale = res.data.results.filter((r) => r.status === 'STALE').length;
        setNotice(
          `Filled ${verified} field(s) on ${plan.frameOrigin}${
            stale > 0 ? ` (${stale} stale — re-scan required)` : ''
          }.${
            res.data.submitGuardActive
              ? ' Submit warning active.'
              : ' Review before submitting manually.'
          }`,
        );
      } else {
        setError(res.error);
      }
    } finally {
      if (mountedRef.current && scanGenRef.current === gen) {
        setBusy(false);
      }
    }
  };

  const handleUndo = async (plan: FrameAutofillPlan): Promise<void> => {
    const gen = scanGenRef.current;
    setBusy(true);
    setError(null);
    try {
      const res = await undoFrameAutofill(plan.tabId, plan.frameId, plan.documentSessionToken);
      if (!mountedRef.current || !vaultUnlockedRef.current || scanGenRef.current !== gen) return;
      if (res.ok) {
        setNotice(
          `Reverted ${res.data.revertedCount} field(s)${
            res.data.skippedCount > 0 ? ` (${res.data.skippedCount} edited since fill)` : ''
          }.`,
        );
        setReportsByFrame((prev) => {
          const next = { ...prev };
          delete next[plan.frameId];
          return next;
        });
      } else {
        setError(res.error);
      }
    } finally {
      if (mountedRef.current && scanGenRef.current === gen) {
        setBusy(false);
      }
    }
  };

  const handleToggleConfirmBeforeSubmit = async (enabled: boolean): Promise<void> => {
    setConfirmBeforeSubmit(enabled);
    await settingsService.updateSettings({ confirmBeforeSubmit: enabled });
    if (plansRef.current.length > 0) {
      await Promise.all(
        plansRef.current.map((p) =>
          setFrameSubmitGuard({ tabId: p.tabId, frameId: p.frameId, enabled }).catch(() => {}),
        ),
      );
    }
  };

  const handleSaveSiteMapping = async (
    action: AutofillPlannedAction,
    targetKey: CanonicalProfileField,
  ): Promise<void> => {
    suppressNextVaultReplanRef.current = true;
    const res = await saveSiteLearnedMappingFromAction(action, targetKey, 'profile_field');
    if (!mountedRef.current) return;
    if (res.ok) {
      await refreshExistingPlans(
        `Saved site mapping "${action.label}" → ${targetKey} and refreshed preview.`,
      );
    } else {
      suppressNextVaultReplanRef.current = false;
      setError({ code: 'INTERNAL_ERROR', message: res.error, recoverable: true });
    }
  };

  const handleAIClassifyFrame = async (plan: FrameAutofillPlan): Promise<void> => {
    setError(null);
    setNotice(null);
    await runAIClassifyOnPlan(plan, scanGenRef.current, false);
  };

  // Q4-A + Q9-A: Inline grounded AI drafting for open-ended application textareas.
  const handleInlineDraftWithAI = async (
    plan: FrameAutofillPlan,
    action: AutofillPlannedAction,
  ): Promise<void> => {
    const gen = scanGenRef.current;
    setDraftBusyFieldId(action.fieldId);
    setError(null);
    try {
      // Smart JD fallback chain (Q9-A):
      // 1. Reuse analyzed job from Job Fit if its URL matches this page/origin.
      // 2. Otherwise extract job snapshot from active tab if description looks substantial.
      // 3. Otherwise draft cleanly from verified Master Profile + Active Resume alone.
      let jobContext: JobSnapshot | null = null;
      let contextNote: string | undefined;

      if (analyzedJob) {
        let sameOrigin = false;
        if (analyzedJob.sourceUrl) {
          try {
            sameOrigin = new URL(analyzedJob.sourceUrl).origin === plan.frameOrigin;
          } catch {
            sameOrigin = false;
          }
        }
        if (sameOrigin || analyzedJob.extractionMethod === 'manual_paste') {
          jobContext = analyzedJob;
        }
      }

      if (!jobContext) {
        const extracted = await extractJobFromActiveTab();
        if (extracted.ok && extracted.data.rawDescription.trim().length >= 200) {
          jobContext = extracted.data;
        } else {
          contextNote = 'No job description on this page — drafted from profile & resume.';
        }
      }

      const res = await draftGroundedApplicationAnswer({
        question: action.label,
        job: jobContext,
      });
      if (!mountedRef.current || !vaultUnlockedRef.current || scanGenRef.current !== gen) return;
      if (res.ok) {
        // Always stays unchecked until user explicitly reviews & checks the box.
        updateAction(plan.frameId, action.fieldId, {
          proposedValue: res.data.draft.draftText,
          valueSource: `AI draft (${res.data.providerLabel}) — review & approve`,
          approved: false,
        });
        setDraftMetaByField((prev) => ({
          ...prev,
          [action.fieldId]: {
            note: contextNote,
            warnings: res.data.warnings,
            missingInfo: res.data.draft.missingInformation,
            isIncomplete: res.data.draft.isIncomplete,
          },
        }));
      } else {
        setError({ code: 'AI_PROVIDER_ERROR', message: res.error, recoverable: true });
      }
    } finally {
      if (mountedRef.current && scanGenRef.current === gen) {
        setDraftBusyFieldId(null);
      }
    }
  };

  const handleSaveInlineCustomAnswer = async (action: AutofillPlannedAction): Promise<void> => {
    const trimmed = action.proposedValue.trim();
    if (!trimmed) return;
    // Preserve all unsaved preview edits, approvals, and inline drafts (Review M6).
    suppressNextVaultReplanRef.current = true;
    const res = await upsertCustomAnswer({
      id: `ans_${crypto.randomUUID().slice(0, 10)}`,
      canonicalQuestion: action.label,
      questionAliases: [],
      category: 'other',
      answerText: trimmed,
      requiresConfirmation: true,
    });
    if (!mountedRef.current) return;
    if (res.ok) {
      setSavedAnswerFieldIds((prev) => ({ ...prev, [action.fieldId]: true }));
      void loadCustomAnswersList();
      setNotice(`Saved "${action.label}" to your Custom Answers.`);
    } else {
      suppressNextVaultReplanRef.current = false;
      setError({ code: 'INTERNAL_ERROR', message: res.error, recoverable: true });
    }
  };

  const aiEnabled = Boolean(aiConfig?.enabled && aiConfig.providerId !== 'disabled');
  const activePlan = plans.find((p) => p.frameId === selectedFrameId) ?? plans[0] ?? null;

  const activeApprovedCount = activePlan
    ? activePlan.actions.filter(
        (a) => a.approved && a.targetKind !== 'blocked' && a.proposedValue.trim().length > 0,
      ).length
    : 0;
  const activeReport = activePlan ? reportsByFrame[activePlan.frameId] : undefined;

  // Render a single action row (shared cleanly by Ready to fill, Needs your review, and Skipped).
  const renderActionRow = (
    plan: FrameAutofillPlan,
    action: AutofillPlannedAction,
    resultByField: Map<string, AutofillExecutionReport['results'][number]>,
  ) => {
    const fieldResult = resultByField.get(action.fieldId);
    const isBlocked = action.targetKind === 'blocked';
    const isOpenEndedTextarea =
      action.targetKind === 'unknown' && action.controlKind === 'textarea';
    const draftMeta = draftMetaByField[action.fieldId];

    return (
      <div key={action.fieldId} className="flex flex-col gap-1.5 px-3.5 py-2.5">
        <div className="flex items-start justify-between gap-2">
          <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 font-medium">
            <input
              type="checkbox"
              disabled={isBlocked || action.proposedValue.trim().length === 0}
              checked={action.approved}
              onChange={(e) =>
                updateAction(plan.frameId, action.fieldId, {
                  approved: e.target.checked,
                })
              }
              className="mt-0.5 shrink-0"
            />
            <span className="min-w-0 leading-snug">
              <span className="break-words">{action.label}</span>
              {action.sectionKind !== 'general' && (
                <span className="ml-1.5 inline-block rounded-full bg-[var(--jf-surface-subtle)] px-1.5 py-0.5 text-xs font-normal">
                  {action.sectionKind === 'experience'
                    ? `Exp #${action.sectionIndex + 1}`
                    : `Edu #${action.sectionIndex + 1}`}
                </span>
              )}
              {action.controlKind === 'file_upload' && (
                <span className="ml-1.5 inline-block rounded-full bg-amber-500/15 px-1.5 py-0.5 text-xs font-normal text-amber-800 dark:text-amber-300">
                  PDF
                </span>
              )}
            </span>
          </label>

          {fieldResult ? (
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${
                fieldResult.status === 'VERIFIED'
                  ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                  : 'bg-rose-500/15 text-rose-800 dark:text-rose-300'
              }`}
            >
              {fieldResult.status}
            </span>
          ) : isBlocked ? (
            <span className="shrink-0 rounded-full bg-rose-500/12 px-2 py-0.5 text-xs font-medium text-rose-700 dark:text-rose-300">
              Protected
            </span>
          ) : null}
        </div>

        {/* Value editor */}
        {!isBlocked &&
          (action.targetKind !== 'unknown' || isOpenEndedTextarea) &&
          (action.targetKind === 'resume_attachment' ? (
            <div className="jf-muted rounded-lg bg-[var(--jf-surface-subtle)] px-2.5 py-1.5">
              {action.proposedValue
                ? `Attach PDF: ${action.proposedValue}`
                : 'No stored PDF on active resume — attach manually.'}
            </div>
          ) : (action.controlKind === 'select' ||
              action.controlKind === 'radio_group' ||
              action.controlKind === 'combobox') &&
            action.options.length > 0 ? (
            <select
              aria-label={`Proposed option for ${action.label}`}
              value={action.proposedValue}
              onChange={(e) =>
                updateAction(plan.frameId, action.fieldId, {
                  proposedValue: e.target.value,
                })
              }
              className="jf-input py-1.5 text-xs"
            >
              <option value="">Select an option...</option>
              {action.options.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          ) : action.controlKind === 'checkbox' ? (
            <select
              aria-label={`Proposed state for ${action.label}`}
              value={action.proposedValue}
              onChange={(e) =>
                updateAction(plan.frameId, action.fieldId, {
                  proposedValue: e.target.value,
                })
              }
              className="jf-input py-1.5 text-xs"
            >
              <option value="true">Checked</option>
              <option value="false">Unchecked</option>
            </select>
          ) : action.controlKind === 'textarea' ? (
            <div className="flex flex-col gap-1.5">
              <textarea
                aria-label={`Proposed answer for ${action.label}`}
                rows={3}
                value={action.proposedValue}
                placeholder="Write an answer, pick a saved answer, or draft with AI..."
                onChange={(e) =>
                  updateAction(plan.frameId, action.fieldId, {
                    proposedValue: e.target.value,
                  })
                }
                className="jf-input py-1.5 text-xs leading-relaxed"
              />
              {isOpenEndedTextarea && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {aiEnabled && (
                    <button
                      type="button"
                      disabled={busy || draftBusyFieldId !== null}
                      onClick={() => void handleInlineDraftWithAI(plan, action)}
                      className="jf-btn-secondary px-2.5 py-1 text-xs"
                    >
                      <SparklesIcon className="h-3.5 w-3.5 text-[var(--jf-accent)]" />
                      <span>
                        {draftBusyFieldId === action.fieldId ? 'Drafting...' : 'Draft with AI'}
                      </span>
                    </button>
                  )}
                  {customAnswers.length > 0 && (
                    <select
                      aria-label={`Insert saved answer for ${action.label}`}
                      defaultValue=""
                      onChange={(e) => {
                        const found = customAnswers.find((ca) => ca.id === e.target.value);
                        if (found) {
                          updateAction(plan.frameId, action.fieldId, {
                            proposedValue: found.answerText,
                            valueSource: `Custom Answer → ${found.canonicalQuestion}`,
                            approved: false,
                          });
                        }
                        e.target.value = '';
                      }}
                      className="jf-input w-auto max-w-[170px] py-1 text-xs"
                    >
                      <option value="">Use saved answer...</option>
                      {customAnswers.map((ca) => (
                        <option key={ca.id} value={ca.id}>
                          {ca.canonicalQuestion}
                        </option>
                      ))}
                    </select>
                  )}
                  {action.proposedValue.trim().length > 0 &&
                    !savedAnswerFieldIds[action.fieldId] && (
                      <button
                        type="button"
                        onClick={() => void handleSaveInlineCustomAnswer(action)}
                        className="jf-muted px-1.5 py-1 text-xs font-medium text-[var(--jf-accent-text)] hover:underline"
                      >
                        Save as Custom Answer
                      </button>
                    )}
                  {savedAnswerFieldIds[action.fieldId] && (
                    <span className="text-xs text-emerald-700 dark:text-emerald-300">Saved</span>
                  )}
                </div>
              )}
              {draftMeta && (
                <div className="jf-muted flex flex-col gap-0.5 text-xs">
                  {draftMeta.note && <span>{draftMeta.note}</span>}
                  {draftMeta.isIncomplete && draftMeta.missingInfo.length > 0 && (
                    <span className="text-amber-700 dark:text-amber-300">
                      Incomplete draft — verify: {draftMeta.missingInfo.join('; ')}
                    </span>
                  )}
                </div>
              )}
            </div>
          ) : (
            <input
              aria-label={`Proposed value for ${action.label}`}
              value={action.proposedValue}
              onChange={(e) =>
                updateAction(plan.frameId, action.fieldId, {
                  proposedValue: e.target.value,
                })
              }
              className="jf-input py-1.5 text-xs"
            />
          ))}

        {/* Source & Safety Explanation Line */}
        {(action.valueSource && action.targetKind !== 'unknown' && !isBlocked) ||
        action.skipReason === 'EXISTING_VALUE' ||
        action.crossOriginFormAction ||
        action.requiresConfirmation ||
        isBlocked ? (
          <div className="jf-muted flex flex-wrap gap-x-2 gap-y-0.5 text-xs">
            {!isBlocked && action.valueSource && action.valueSource !== 'None' && (
              <span>{action.valueSource}</span>
            )}
            {action.skipReason === 'EXISTING_VALUE' && (
              <span className="text-amber-700 dark:text-amber-300">
                Already has value (skipped by default)
              </span>
            )}
            {action.crossOriginFormAction && action.formActionOrigin && (
              <span className="font-medium text-rose-700 dark:text-rose-300">
                Submits to cross-origin {action.formActionOrigin}
              </span>
            )}
            {action.classificationTier === 'semantic_custom_answer' && (
              <span className="text-amber-700 dark:text-amber-300">
                Matched by question similarity
              </span>
            )}
            {action.classificationTier === 'ai_classification' && (
              <span className="text-[var(--jf-accent-text)]">AI classified</span>
            )}
            {isBlocked && <span>{action.reason}</span>}
          </div>
        ) : null}

        {action.targetKind === 'unknown' && !isOpenEndedTextarea && (
          <select
            aria-label={`Map ${action.label} to profile field`}
            defaultValue=""
            onChange={(e) => {
              if (e.target.value) {
                void handleSaveSiteMapping(action, e.target.value as CanonicalProfileField);
              }
            }}
            className="jf-input py-1 text-xs"
          >
            <option value="">Teach mapping for this site...</option>
            {LEARNABLE_PROFILE_FIELDS.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </select>
        )}
      </div>
    );
  };

  return (
    <div className="flex min-w-0 flex-col gap-3.5 pb-4">
      {/* Compact Scan & Guard Controls */}
      <section className="flex flex-col gap-2.5">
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
                    <strong>New site:</strong> Click <strong>Scan Application Form</strong> to
                    enable 1-click access on 18 major job boards (or click the JobFit toolbar icon
                    for one-time access).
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

        <button
          type="button"
          disabled={busy || !vaultUnlocked}
          onClick={handleScanClick}
          className="jf-btn-primary w-full px-3.5 py-2.5 text-sm"
        >
          <SearchIcon className="h-4 w-4 shrink-0" />
          <span>
            {busy
              ? 'Scanning Form...'
              : plans.length > 0
                ? 'Re-scan / Next Form Step'
                : 'Scan Application Form'}
          </span>
        </button>

        {/* Live Dynamic Form / Step Change Banner (Q5-A) */}
        {formChangeAlert && (
          <div
            role="status"
            className="flex items-center justify-between gap-2 rounded-xl bg-[var(--jf-accent-soft)] px-3 py-2 text-xs"
          >
            <span className="min-w-0 leading-snug">
              <strong className="text-[var(--jf-accent-text)]">
                {formChangeAlert.reason === 'step_changed'
                  ? 'Form step changed'
                  : 'New fields detected'}
              </strong>{' '}
              <span className="jf-muted">on the page.</span>
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleScan()}
              className="jf-btn-primary shrink-0 px-2.5 py-1 text-xs"
            >
              Re-scan
            </button>
          </div>
        )}

        <div className="jf-group divide-y jf-divider text-xs">
          <label className="flex cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5">
            <span className="min-w-0 leading-snug">Confirm before submitting application</span>
            <input
              type="checkbox"
              checked={confirmBeforeSubmit}
              onChange={(e) => void handleToggleConfirmBeforeSubmit(e.target.checked)}
              className="shrink-0"
            />
          </label>
          {plans.length > 0 && (
            <label className="flex cursor-pointer items-center justify-between gap-2 px-3.5 py-2">
              <span className="jf-muted">Show skipped &amp; protected fields</span>
              <input
                type="checkbox"
                checked={showSkipped}
                onChange={(e) => setShowSkipped(e.target.checked)}
                className="shrink-0"
              />
            </label>
          )}
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className={`flex flex-col gap-2 rounded-xl px-3 py-2.5 text-xs ${
            error.code === 'PERMISSION_REQUIRED' || error.code === 'RESTRICTED_PAGE'
              ? 'bg-amber-500/10 text-amber-900 dark:text-amber-200'
              : 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          <div className="flex items-start gap-2">
            <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="min-w-0">
              <div className="font-semibold">
                {error.code === 'RESTRICTED_PAGE'
                  ? 'Restricted Browser Page'
                  : error.code === 'PERMISSION_REQUIRED'
                    ? 'One-Time Page Access Needed'
                    : error.code}
              </div>
              <p className="mt-0.5 leading-snug">
                {error.code === 'PERMISSION_REQUIRED'
                  ? 'Grant 1-click access below, or click the JobFit toolbar icon once (JobFit will automatically scan as soon as you grant access).'
                  : error.message}
              </p>
            </div>
          </div>
          {error.code === 'PERMISSION_REQUIRED' && (
            <div className="flex flex-wrap items-center gap-2 pl-6">
              {error.originPattern && (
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
              {!error.originPattern && !hasAllHttps && (
                <button
                  type="button"
                  onClick={handleGrantAllHttps}
                  className="jf-btn-primary px-3 py-1.5 text-xs"
                >
                  Enable 1-click on all HTTPS sites
                </button>
              )}
            </div>
          )}
          {error.code !== 'RESTRICTED_PAGE' && (
            <div className="pl-6">
              <button
                type="button"
                onClick={() => setReportOpen(true)}
                className="inline-flex items-center gap-1 text-xs font-medium underline opacity-85 hover:opacity-100"
              >
                <BugIcon className="h-3.5 w-3.5" />
                <span>Report a problem</span>
              </button>
            </div>
          )}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="rounded-xl bg-emerald-500/12 px-3 py-2.5 text-xs text-emerald-800 dark:text-emerald-300"
        >
          {notice}
        </div>
      )}

      {/* Empty State */}
      {plans.length === 0 && !error && !notice && (
        <section className="jf-group-padded py-5 text-center text-xs">
          <div className="font-semibold">Controlled, Preview-First Autofill</div>
          <p className="jf-muted mx-auto mt-1 max-w-xs leading-relaxed">
            Review every field before anything touches the page. JobFit never auto-submits, never
            clicks consent checkboxes, and never overwrites filled inputs by default.
          </p>
        </section>
      )}

      {/* Frame Switcher when cross-origin ATS iframes are detected */}
      {plans.length > 1 && (
        <div
          role="tablist"
          aria-label="Detected form frames"
          onKeyDown={(e) => {
            const curIdx = Math.max(
              0,
              plans.findIndex((p) => p.frameId === activePlan?.frameId),
            );
            let nextIdx: number | null = null;
            if (e.key === 'ArrowRight') nextIdx = (curIdx + 1) % plans.length;
            else if (e.key === 'ArrowLeft') nextIdx = (curIdx - 1 + plans.length) % plans.length;
            else if (e.key === 'Home') nextIdx = 0;
            else if (e.key === 'End') nextIdx = plans.length - 1;
            if (nextIdx !== null) {
              e.preventDefault();
              const target = plans[nextIdx]!;
              setSelectedFrameId(target.frameId);
              frameTabRefs.current.get(target.frameId)?.focus();
            }
          }}
          className="jf-segmented flex flex-wrap text-xs"
        >
          {plans.map((p) => {
            const selected = activePlan?.frameId === p.frameId;
            return (
              <button
                key={`${p.frameId}-${p.documentSessionToken}`}
                ref={(el) => {
                  frameTabRefs.current.set(p.frameId, el);
                }}
                id={`autofill-frame-tab-${p.frameId}`}
                type="button"
                role="tab"
                tabIndex={selected ? 0 : -1}
                aria-selected={selected}
                aria-controls={`autofill-frame-panel-${p.frameId}`}
                onClick={() => setSelectedFrameId(p.frameId)}
                className={`jf-segmented-item min-w-0 flex-1 truncate px-2 py-1 text-center ${
                  selected ? 'jf-segmented-item-active' : ''
                }`}
              >
                {p.frameId === 0 ? 'Main Page' : `Iframe #${p.frameId}`} ({p.actions.length})
              </button>
            );
          })}
        </div>
      )}

      {/* Active Frame Grouped Field Checklist (Q10-A + Q8-A + Q4-A) */}
      {activePlan &&
        (() => {
          const resultByField = new Map(activeReport?.results.map((r) => [r.fieldId, r]) ?? []);
          const matchedActions = activePlan.actions.filter(
            (a) => a.targetKind !== 'unknown' && a.targetKind !== 'blocked',
          );
          const readyToFill = matchedActions.filter(
            (a) =>
              !a.requiresConfirmation &&
              a.skipReason !== 'EXISTING_VALUE' &&
              a.proposedValue.trim().length > 0,
          );
          const needsReview = matchedActions.filter(
            (a) =>
              a.requiresConfirmation ||
              a.skipReason === 'EXISTING_VALUE' ||
              a.proposedValue.trim().length === 0,
          );
          const openEndedQuestions = activePlan.actions.filter(
            (a) => a.targetKind === 'unknown' && a.controlKind === 'textarea',
          );
          const skippedAndProtected = activePlan.actions.filter(
            (a) =>
              a.targetKind === 'blocked' ||
              (a.targetKind === 'unknown' && a.controlKind !== 'textarea'),
          );
          const unknownNonTextareaCount = activePlan.actions.filter(
            (a) => a.targetKind === 'unknown' && a.controlKind !== 'textarea',
          ).length;

          const batchApprovableReviewIds = new Set(
            needsReview
              .filter((a) => !a.approved && isSafeForBatchReviewApprove(a))
              .map((a) => a.fieldId),
          );

          // Q8-A: Calm repeating Experience / Education block hints
          const expIndices = activePlan.actions
            .filter((a) => a.sectionKind === 'experience')
            .map((a) => a.sectionIndex);
          const eduIndices = activePlan.actions
            .filter((a) => a.sectionKind === 'education')
            .map((a) => a.sectionIndex);
          const visibleExpBlocks = expIndices.length > 0 ? Math.max(...expIndices) + 1 : 0;
          const visibleEduBlocks = eduIndices.length > 0 ? Math.max(...eduIndices) + 1 : 0;
          const totalProfileExp = activePlan.profileEntryCounts?.experience ?? 0;
          const totalProfileEdu = activePlan.profileEntryCounts?.education ?? 0;

          const hasAnyPrimarySection =
            readyToFill.length > 0 || needsReview.length > 0 || openEndedQuestions.length > 0;

          return (
            <section
              id={`autofill-frame-panel-${activePlan.frameId}`}
              role={plans.length > 1 ? 'tabpanel' : undefined}
              aria-labelledby={
                plans.length > 1 ? `autofill-frame-tab-${activePlan.frameId}` : undefined
              }
              className="flex flex-col gap-3 text-xs"
            >
              {/* Calm Origin Subheader */}
              <div className="flex items-center justify-between gap-2 px-1">
                <div className="jf-muted min-w-0 truncate">
                  <strong className="text-[var(--jf-fg)]">
                    {activePlan.frameId === 0 ? 'Main page' : `Iframe #${activePlan.frameId}`}
                  </strong>{' '}
                  · {activePlan.frameOrigin}
                </div>
                <span className="jf-muted shrink-0 tabular-nums">
                  {activeApprovedCount}/{activePlan.actions.length} selected
                </span>
              </div>

              {/* Repeating Experience / Education Block Guidance (Q8-A) */}
              {((visibleExpBlocks > 0 && visibleExpBlocks < totalProfileExp) ||
                (visibleEduBlocks > 0 && visibleEduBlocks < totalProfileEdu)) && (
                <div className="jf-muted rounded-xl bg-[var(--jf-surface-subtle)] px-3 py-2 leading-snug">
                  {visibleExpBlocks > 0 && visibleExpBlocks < totalProfileExp && (
                    <div>
                      {visibleExpBlocks} Experience block{visibleExpBlocks === 1 ? '' : 's'} visible
                      · click <strong>Add</strong> on the page, then <strong>Re-scan</strong> for
                      role #{visibleExpBlocks + 1} of {totalProfileExp}.
                    </div>
                  )}
                  {visibleEduBlocks > 0 && visibleEduBlocks < totalProfileEdu && (
                    <div>
                      {visibleEduBlocks} Education block{visibleEduBlocks === 1 ? '' : 's'} visible
                      · click <strong>Add</strong> on the page, then <strong>Re-scan</strong> for
                      school #{visibleEduBlocks + 1} of {totalProfileEdu}.
                    </div>
                  )}
                </div>
              )}

              {/* Optional AI Field Classification Strip */}
              {aiEnabled && unknownNonTextareaCount > 0 && (
                <div className="jf-group-padded flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-medium">
                      <SparklesIcon className="h-3.5 w-3.5 shrink-0 text-[var(--jf-accent)]" />
                      <span className="truncate">{unknownNonTextareaCount} unmatched field(s)</span>
                    </div>
                    <div className="jf-muted truncate">Labels only (never values)</div>
                  </div>
                  <button
                    type="button"
                    disabled={busy || aiBusyFrame === activePlan.frameId}
                    onClick={() => void handleAIClassifyFrame(activePlan)}
                    className="jf-btn-secondary shrink-0 px-2.5 py-1 text-xs"
                  >
                    {aiBusyFrame === activePlan.frameId ? 'Classifying...' : 'Classify'}
                  </button>
                </div>
              )}

              {!hasAnyPrimarySection && !showSkipped ? (
                <div className="jf-group-padded jf-muted text-center leading-relaxed">
                  No fillable profile fields matched in this frame. Enable{' '}
                  <strong className="text-[var(--jf-fg)]">Show skipped</strong> above to inspect
                  unclassified or protected fields.
                </div>
              ) : (
                <>
                  {/* Group 1: Ready to fill (pre-checked high-confidence deterministic profile matches) */}
                  {readyToFill.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      <div className="jf-muted flex items-center justify-between px-1 text-xs font-semibold uppercase tracking-wide">
                        <span>Ready to fill ({readyToFill.length})</span>
                      </div>
                      <div className="jf-group divide-y jf-divider">
                        {readyToFill.map((action) =>
                          renderActionRow(activePlan, action, resultByField),
                        )}
                      </div>
                    </div>
                  )}

                  {/* Group 2: Needs your review (consequential, derived, combobox, semantic/AI, PDF) */}
                  {needsReview.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2 px-1">
                        <span className="jf-muted text-xs font-semibold uppercase tracking-wide">
                          Needs your review ({needsReview.length})
                        </span>
                        {batchApprovableReviewIds.size > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              handleApproveReviewedGroup(
                                activePlan.frameId,
                                batchApprovableReviewIds,
                              )
                            }
                            className="text-xs font-medium text-[var(--jf-accent-text)] hover:underline"
                          >
                            Approve reviewed ({batchApprovableReviewIds.size})
                          </button>
                        )}
                      </div>
                      <div className="jf-group divide-y jf-divider">
                        {needsReview.map((action) =>
                          renderActionRow(activePlan, action, resultByField),
                        )}
                      </div>
                    </div>
                  )}

                  {/* Group 3: Open-ended textarea questions (Q4-A + Q9-A) */}
                  {openEndedQuestions.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      <div className="jf-muted px-1 text-xs font-semibold uppercase tracking-wide">
                        Open-ended questions ({openEndedQuestions.length})
                      </div>
                      <div className="jf-group divide-y jf-divider">
                        {openEndedQuestions.map((action) =>
                          renderActionRow(activePlan, action, resultByField),
                        )}
                      </div>
                    </div>
                  )}

                  {/* Group 4: Skipped & Protected (only when toggled on) */}
                  {showSkipped && skippedAndProtected.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      <div className="jf-muted px-1 text-xs font-semibold uppercase tracking-wide">
                        Skipped &amp; protected ({skippedAndProtected.length})
                      </div>
                      <div className="jf-group divide-y jf-divider">
                        {skippedAndProtected.map((action) =>
                          renderActionRow(activePlan, action, resultByField),
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>
          );
        })()}

      {/* Sticky Translucent Bottom Action Bar */}
      {activePlan && (
        <div className="jf-sticky-bar -mx-3.5 -mb-3.5 mt-auto flex items-center gap-2 px-3.5 py-2.5">
          {activeReport?.undoAvailable && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleUndo(activePlan)}
              className="jf-btn-secondary shrink-0 px-3 py-2 text-xs"
            >
              <UndoIcon className="h-3.5 w-3.5" />
              <span>Undo</span>
            </button>
          )}
          <button
            type="button"
            disabled={busy || activeApprovedCount === 0}
            onClick={() => void handleConfirmFill(activePlan)}
            className="jf-btn-primary min-w-0 flex-1 px-3.5 py-2 text-sm"
          >
            <CheckIcon className="h-4 w-4 shrink-0" />
            <span className="truncate">Confirm &amp; Fill ({activeApprovedCount})</span>
          </button>
        </div>
      )}

      <ReportProblemModal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        surface="sidepanel"
        defaultCategory="autofill"
        aiProviderMode={aiConfig?.providerId}
        siteHostname={
          activePlan?.frameOrigin ?? error?.originPattern ?? tabStatus?.url ?? undefined
        }
        errorCode={error?.code}
      />
    </div>
  );
}
