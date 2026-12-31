import { z } from 'zod';
import { AIProviderConfigSchema, DEFAULT_AI_CONFIG, type AIProviderConfig } from '../ai/schemas';
import {
  DEFAULT_SEMANTIC_CONFIG,
  SemanticMatchingConfigSchema,
  type SemanticMatchingConfig,
} from '../domain/matching/hybrid-matcher';
import {
  DEFAULT_SCORING_WEIGHTS,
  ScoringWeightsSchema,
  type ScoringWeights,
} from '../domain/scoring/fit-scorer';

export const ThemePreferenceSchema = z.enum(['system', 'light', 'dark']);
export type ThemePreference = z.infer<typeof ThemePreferenceSchema>;

export const ColorPresetSchema = z.enum([
  'slate',
  'ocean',
  'forest',
  'warm',
  'dusk',
  'charcoal',
  'high_contrast',
]);
export type ColorPreset = z.infer<typeof ColorPresetSchema>;

export const LightPaletteSchema = z.enum(['slate', 'warm']);
export type LightPalette = z.infer<typeof LightPaletteSchema>;

export const DarkPaletteSchema = z.enum(['dusk', 'charcoal', 'slate']);
export type DarkPalette = z.infer<typeof DarkPaletteSchema>;

export const FontScaleSchema = z.enum(['standard', 'comfortable', 'large']);
export type FontScale = z.infer<typeof FontScaleSchema>;

export const ExtensionSettingsSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  theme: ThemePreferenceSchema.default('system'),
  colorPreset: ColorPresetSchema.default('slate'),
  preferredLightPreset: LightPaletteSchema.default('slate'),
  preferredDarkPreset: DarkPaletteSchema.default('dusk'),
  fontScale: FontScaleSchema.default('standard'),
  activeResumeId: z.string().min(1).nullable().default(null),
  scoringWeights: ScoringWeightsSchema.default(DEFAULT_SCORING_WEIGHTS),
  aiConfig: AIProviderConfigSchema.default(DEFAULT_AI_CONFIG),
  semanticConfig: SemanticMatchingConfigSchema.default(DEFAULT_SEMANTIC_CONFIG),
  confirmBeforeSubmit: z.boolean().default(true),
});

export type ExtensionSettings = z.infer<typeof ExtensionSettingsSchema>;

const SETTINGS_STORAGE_KEY = 'jobfit_settings_v1';

export const DEFAULT_SETTINGS: ExtensionSettings = {
  schemaVersion: 1,
  theme: 'system',
  colorPreset: 'slate',
  preferredLightPreset: 'slate',
  preferredDarkPreset: 'dusk',
  fontScale: 'standard',
  activeResumeId: null,
  scoringWeights: DEFAULT_SCORING_WEIGHTS,
  aiConfig: DEFAULT_AI_CONFIG,
  semanticConfig: DEFAULT_SEMANTIC_CONFIG,
  confirmBeforeSubmit: true,
};

export async function getSettings(): Promise<ExtensionSettings> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return DEFAULT_SETTINGS;
  }

  const raw = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
  const parsed = ExtensionSettingsSchema.safeParse(raw[SETTINGS_STORAGE_KEY]);
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}

let settingsWriteQueue: Promise<unknown> = Promise.resolve();

export async function updateSettings(
  patch: Partial<
    Pick<
      ExtensionSettings,
      | 'theme'
      | 'colorPreset'
      | 'preferredLightPreset'
      | 'preferredDarkPreset'
      | 'fontScale'
      | 'activeResumeId'
      | 'scoringWeights'
      | 'aiConfig'
      | 'semanticConfig'
      | 'confirmBeforeSubmit'
    >
  >,
): Promise<ExtensionSettings> {
  // Serialize read-modify-write updates so concurrent patches never clobber each other.
  const run = settingsWriteQueue.then(async () => {
    const current = await getSettings();
    const next = ExtensionSettingsSchema.parse({
      ...current,
      ...patch,
      schemaVersion: 1,
    });

    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      await chrome.storage.local.set({ [SETTINGS_STORAGE_KEY]: next });
    }

    return next;
  });
  settingsWriteQueue = run.catch(() => {});
  return run;
}

export function subscribeSettingsChanged(listener: (next: ExtensionSettings) => void): () => void {
  if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) {
    return () => {};
  }

  const handler = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ): void => {
    if (areaName !== 'local' || !(SETTINGS_STORAGE_KEY in changes)) {
      return;
    }
    const parsed = ExtensionSettingsSchema.safeParse(changes[SETTINGS_STORAGE_KEY]?.newValue);
    if (parsed.success) {
      listener(parsed.data);
    }
  };

  chrome.storage.onChanged.addListener(handler);
  return () => chrome.storage.onChanged.removeListener(handler);
}

export type { AIProviderConfig, ScoringWeights, SemanticMatchingConfig };
