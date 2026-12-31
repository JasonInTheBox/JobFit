import {
  requestExecuteAutofill,
  requestFormScan,
  requestSetSubmitGuard,
  requestUndoAutofill,
} from '../browser/messaging/client';
import type { ExtensionError } from '../browser/messaging/protocol';
import {
  canPromoteMappingToGlobal,
  normalizeFieldLabel,
  normalizeFieldNameAttr,
} from '../domain/autofill/classifier';
import { buildAutofillPlan, type ActiveResumeAttachmentInfo } from '../domain/autofill/planner';
import {
  CustomAnswerSchema,
  LearnedFieldMappingSchema,
  type CustomAnswer,
  type LearnedFieldMapping,
} from '../domain/autofill/schemas';
import type {
  AutofillApprovedWrite,
  AutofillExecutionReport,
  AutofillPlannedAction,
  FormScanResult,
  ScannedFieldMetadata,
} from '../domain/autofill/types';
import { createEmptyMasterProfile } from '../domain/profile/schemas';
import { bytesToBase64 } from '../storage/encryption/vault-crypto';
import {
  deleteCustomAnswer,
  deleteLearnedFieldMapping,
  listCustomAnswers,
  listLearnedFieldMappings,
  loadEncryptedResumeBlob,
  loadJobPreferences,
  loadMasterProfile,
  loadResumeRecord,
  saveCustomAnswer,
  saveLearnedFieldMapping,
} from '../storage/repositories/vault-repository';
import { getSettings } from '../storage/settings-store';
import type { ServiceResult } from './profile-service';

export interface FrameAutofillPlan {
  tabId: number;
  documentSessionToken: string;
  frameId: number;
  frameOrigin: string;
  pageUrl: string;
  actions: AutofillPlannedAction[];
  scannedFields: ScannedFieldMetadata[];
  profileEntryCounts?: {
    experience: number;
    education: number;
  };
}

async function loadAutofillPlanningContext() {
  const [settings, masterProfile, preferences, customAnswers, learnedMappings] = await Promise.all([
    getSettings(),
    loadMasterProfile(),
    loadJobPreferences(),
    listCustomAnswers(),
    listLearnedFieldMappings(),
  ]);

  let activeResumeAttachment: ActiveResumeAttachmentInfo | null = null;
  if (settings.activeResumeId) {
    const activeResume = await loadResumeRecord(settings.activeResumeId);
    if (
      activeResume?.originalFileRef &&
      activeResume.originalFileRef.mimeType === 'application/pdf'
    ) {
      activeResumeAttachment = {
        resumeId: activeResume.id,
        resumeName: activeResume.name,
        fileName: activeResume.originalFileRef.fileName,
        blobId: activeResume.originalFileRef.blobId,
      };
    }
  }

  return {
    settings,
    profile: masterProfile ?? createEmptyMasterProfile(),
    preferences,
    customAnswers,
    learnedMappings,
    activeResumeAttachment,
  };
}

export async function scanAndPlanActiveTabAutofill(): Promise<
  { ok: true; data: FrameAutofillPlan[] } | { ok: false; error: ExtensionError }
> {
  const preSettings = await getSettings();
  const scanRes = await requestFormScan(undefined, preSettings.confirmBeforeSubmit);
  if (!scanRes.ok) return scanRes;

  try {
    const ctx = await loadAutofillPlanningContext();
    const plans: FrameAutofillPlan[] = scanRes.data
      .filter(
        (frameScan): frameScan is FormScanResult & { tabId: number } =>
          typeof frameScan.tabId === 'number',
      )
      .map((frameScan) => ({
        tabId: frameScan.tabId,
        documentSessionToken: frameScan.documentSessionToken,
        frameId: frameScan.frameId,
        frameOrigin: frameScan.frameOrigin,
        pageUrl: frameScan.pageUrl,
        actions: buildAutofillPlan({
          fields: frameScan.fields,
          masterProfile: ctx.profile,
          preferences: ctx.preferences,
          customAnswers: ctx.customAnswers,
          learnedMappings: ctx.learnedMappings,
          activeResumeAttachment: ctx.activeResumeAttachment,
        }),
        scannedFields: frameScan.fields,
        profileEntryCounts: {
          experience: ctx.profile.experience.length,
          education: ctx.profile.education.length,
        },
      }));

    return { ok: true, data: plans };
  } catch (err) {
    return {
      ok: false,
      error: {
        code: 'VAULT_LOCKED',
        message: err instanceof Error ? err.message : 'Unable to build autofill plan.',
        recoverable: true,
      },
    };
  }
}

/**
 * Rebuilds autofill actions for already-scanned frames from the latest
 * Master Profile, Job Preferences, Custom Answers, Learned Mappings, and
 * Active Resume without requiring a page re-scan or losing the session token.
 */
export async function replanFrameAutofillPlans(
  existingPlans: readonly FrameAutofillPlan[],
): Promise<{ ok: true; data: FrameAutofillPlan[] } | { ok: false; error: ExtensionError }> {
  if (existingPlans.length === 0) {
    return { ok: true, data: [] };
  }
  try {
    const ctx = await loadAutofillPlanningContext();
    const updated: FrameAutofillPlan[] = existingPlans.map((plan) => ({
      ...plan,
      actions: buildAutofillPlan({
        fields: plan.scannedFields,
        masterProfile: ctx.profile,
        preferences: ctx.preferences,
        customAnswers: ctx.customAnswers,
        learnedMappings: ctx.learnedMappings,
        activeResumeAttachment: ctx.activeResumeAttachment,
      }),
      profileEntryCounts: {
        experience: ctx.profile.experience.length,
        education: ctx.profile.education.length,
      },
    }));
    return { ok: true, data: updated };
  } catch (err) {
    return {
      ok: false,
      error: {
        code: 'VAULT_LOCKED',
        message: err instanceof Error ? err.message : 'Unable to refresh autofill plan.',
        recoverable: true,
      },
    };
  }
}

export async function setFrameSubmitGuard(params: {
  tabId: number;
  frameId: number;
  enabled: boolean;
}) {
  return requestSetSubmitGuard(params);
}

export async function executeFrameAutofillPlan(params: {
  tabId: number;
  frameId: number;
  documentSessionToken: string;
  approvedActions: readonly AutofillPlannedAction[];
}): Promise<{ ok: true; data: AutofillExecutionReport } | { ok: false; error: ExtensionError }> {
  // Security invariant: Send ONLY the user-approved minimal write payloads
  // to page-agent.js — never the full candidate profile, and decrypt the
  // resume PDF blob ONLY when the user explicitly approved a resume_attachment action.
  const selected = params.approvedActions.filter(
    (a) => a.approved && a.targetKind !== 'blocked' && a.proposedValue.length > 0,
  );

  if (selected.length === 0) {
    return {
      ok: false,
      error: {
        code: 'INVALID_MESSAGE',
        message: 'No approved fields selected for autofill.',
        recoverable: true,
      },
    };
  }

  const writes: AutofillApprovedWrite[] = [];
  for (const action of selected) {
    if (
      action.targetKind === 'resume_attachment' &&
      action.controlKind === 'file_upload' &&
      action.targetKey
    ) {
      let bytes: Uint8Array | null;
      try {
        bytes = await loadEncryptedResumeBlob(action.targetKey);
      } catch (err) {
        return {
          ok: false,
          error: {
            code: 'VAULT_LOCKED',
            message: err instanceof Error ? err.message : 'Unable to decrypt resume PDF.',
            recoverable: true,
          },
        };
      }
      if (!bytes) {
        return {
          ok: false,
          error: {
            code: 'INTERNAL_ERROR',
            message: 'Stored PDF file for the active resume could not be found.',
            recoverable: true,
          },
        };
      }
      if (bytes.byteLength > 10 * 1024 * 1024) {
        return {
          ok: false,
          error: {
            code: 'INVALID_MESSAGE',
            message: 'Resume PDF exceeds the 10 MB attachment limit.',
            recoverable: true,
          },
        };
      }
      const isPdfHeader =
        bytes.byteLength >= 5 &&
        bytes[0] === 0x25 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x44 &&
        bytes[3] === 0x46 &&
        bytes[4] === 0x2d;
      if (!isPdfHeader) {
        return {
          ok: false,
          error: {
            code: 'INVALID_MESSAGE',
            message: 'Stored resume blob is not a valid PDF file (%PDF- header missing).',
            recoverable: true,
          },
        };
      }
      writes.push({
        fieldId: action.fieldId,
        controlKind: 'file_upload',
        value: action.proposedValue,
        expectedCurrentValue: '',
        fileAttachment: {
          fileName: action.proposedValue,
          mimeType: 'application/pdf',
          bytesBase64: bytesToBase64(bytes),
        },
      });
      continue;
    }

    writes.push({
      fieldId: action.fieldId,
      controlKind: action.controlKind,
      value: action.proposedValue,
      expectedCurrentValue: action.currentValue,
      expectedChecked: action.currentChecked,
    });
  }

  const settings = await getSettings();
  return requestExecuteAutofill({
    tabId: params.tabId,
    frameId: params.frameId,
    documentSessionToken: params.documentSessionToken,
    writes,
    confirmBeforeSubmit: settings.confirmBeforeSubmit,
  });
}

export async function undoFrameAutofill(
  tabId: number,
  frameId: number,
  documentSessionToken: string,
) {
  return requestUndoAutofill({ tabId, frameId, documentSessionToken });
}

// Custom Answers CRUD
export async function getAllCustomAnswers(): Promise<ServiceResult<CustomAnswer[]>> {
  try {
    const items = await listCustomAnswers();
    items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { ok: true, data: items };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to load custom answers.',
    };
  }
}

export async function upsertCustomAnswer(
  draft: Omit<CustomAnswer, 'schemaVersion' | 'updatedAt'>,
): Promise<ServiceResult<CustomAnswer>> {
  try {
    const validated = CustomAnswerSchema.parse({
      ...draft,
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
    });
    await saveCustomAnswer(validated);
    return { ok: true, data: validated };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to save custom answer.',
    };
  }
}

export async function removeCustomAnswer(id: string): Promise<ServiceResult<{ deleted: true }>> {
  try {
    await deleteCustomAnswer(id);
    return { ok: true, data: { deleted: true } };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to delete custom answer.',
    };
  }
}

// Learned Field Mappings CRUD
export async function getAllLearnedMappings(): Promise<ServiceResult<LearnedFieldMapping[]>> {
  try {
    const items = await listLearnedFieldMappings();
    items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { ok: true, data: items };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to load learned mappings.',
    };
  }
}

export async function saveSiteLearnedMappingFromAction(
  action: AutofillPlannedAction,
  targetKey: string,
  targetKind: 'profile_field' | 'custom_answer' = 'profile_field',
): Promise<ServiceResult<LearnedFieldMapping>> {
  try {
    const rawNormLabel = normalizeFieldLabel(action.label);
    const safeLabel = rawNormLabel && rawNormLabel !== 'unnamed field' ? rawNormLabel : undefined;
    const rawAuto = action.autocompleteAttr.trim().toLowerCase();
    const nonIdentifyingAuto = new Set([
      '',
      'off',
      'on',
      'nope',
      'false',
      'true',
      'new-password',
      'current-password',
    ]);
    const safeAuto = nonIdentifyingAuto.has(rawAuto) ? undefined : rawAuto;

    const mapping = LearnedFieldMappingSchema.parse({
      schemaVersion: 1,
      id: `map_${crypto.randomUUID().slice(0, 10)}`,
      scope: 'site',
      origin: action.frameOrigin,
      fieldSignature: {
        normalizedLabel: safeLabel,
        nameAttr: normalizeFieldNameAttr(action.nameAttr) || undefined,
        autocompleteAttr: safeAuto,
        inputType: action.inputType || undefined,
        sectionHeading: action.sectionHeading || undefined,
      },
      targetKind,
      targetKey,
      confirmedCount: 1,
      updatedAt: new Date().toISOString(),
    });
    await saveLearnedFieldMapping(mapping);
    return { ok: true, data: mapping };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to save site field mapping.',
    };
  }
}

/**
 * Promotes a site-specific learned mapping to global scope ONLY on explicit
 * user action in the Dashboard AND only if the mapping has a specific label
 * (preventing overly broad global hijacking — H4).
 */
export async function promoteLearnedMappingToGlobal(
  mapping: LearnedFieldMapping,
): Promise<ServiceResult<LearnedFieldMapping>> {
  const eligibility = canPromoteMappingToGlobal(mapping);
  if (!eligibility.allowed) {
    return {
      ok: false,
      error: eligibility.reason ?? 'Mapping is not specific enough for global promotion.',
    };
  }
  try {
    const promoted = LearnedFieldMappingSchema.parse({
      ...mapping,
      scope: 'global',
      origin: undefined,
      confirmedCount: mapping.confirmedCount + 1,
      updatedAt: new Date().toISOString(),
    });
    await saveLearnedFieldMapping(promoted);
    return { ok: true, data: promoted };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to promote field mapping.',
    };
  }
}

export async function removeLearnedMapping(id: string): Promise<ServiceResult<{ deleted: true }>> {
  try {
    await deleteLearnedFieldMapping(id);
    return { ok: true, data: { deleted: true } };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to delete learned mapping.',
    };
  }
}
