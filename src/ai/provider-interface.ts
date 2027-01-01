import type { EvidencePromptItem, RequirementPromptItem } from './prompts/builders';
import type { SanitizedFieldForAI } from './sanitizer';
import type {
  AIAnswerDraftResponse,
  AIAvailabilityResult,
  AIFieldClassificationResponse,
  AIProviderConfig,
  AIProviderId,
  AIRequirementEvaluationResponse,
  AIRequirementExtractionResponse,
} from './schemas';

export interface AIProviderCapabilities {
  runsLocallyOnDevice: boolean;
  requiresCredential: boolean;
  supportsRequirementExtraction?: boolean;
  supportsRequirementEvaluation: boolean;
  supportsFieldClassification: boolean;
  supportsAnswerDrafting: boolean;
}

export interface AIExtractRequirementsInput {
  jobTitle?: string;
  company?: string;
  rawDescription: string;
}

export interface AIEvaluateRequirementsInput {
  requirements: readonly RequirementPromptItem[];
  evidence: readonly EvidencePromptItem[];
}

export interface AIClassifyFieldsInput {
  fields: readonly SanitizedFieldForAI[];
}

export interface AIDraftAnswerInput {
  question: string;
  jobTitle?: string;
  company?: string;
  jobSummary: string;
  evidence: readonly EvidencePromptItem[];
  userInstructions?: string;
}

export interface AIProviderRuntimeContext {
  config: AIProviderConfig;
  credential?: string | null;
  onDownloadProgress?: (loaded: number, total: number) => void;
}

export interface AIProvider {
  readonly id: AIProviderId;
  readonly displayName: string;
  readonly capabilities: AIProviderCapabilities;
  checkAvailability(ctx: AIProviderRuntimeContext): Promise<AIAvailabilityResult>;
  extractRequirements?(
    input: AIExtractRequirementsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIRequirementExtractionResponse>;
  evaluateRequirements(
    input: AIEvaluateRequirementsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIRequirementEvaluationResponse>;
  classifyFields(
    input: AIClassifyFieldsInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIFieldClassificationResponse>;
  draftAnswer(
    input: AIDraftAnswerInput,
    ctx: AIProviderRuntimeContext,
  ): Promise<AIAnswerDraftResponse>;
}
