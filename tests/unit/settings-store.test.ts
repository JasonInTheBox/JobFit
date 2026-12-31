import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SETTINGS,
  getSettings,
  subscribeSettingsChanged,
  updateSettings,
} from '../../src/storage/settings-store';

describe('settings-store', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('falls back to DEFAULT_SETTINGS when stored data is corrupt', async () => {
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async () => ({ jobfit_settings_v1: { theme: 'neon-pink' } })),
        },
      },
    });

    const settings = await getSettings();
    expect(settings).toEqual(DEFAULT_SETTINGS);
  });

  it('persists validated theme updates and notifies subscribers', async () => {
    let stored: Record<string, unknown> = {};
    let changeHandler:
      ((changes: Record<string, chrome.storage.StorageChange>, area: string) => void) | undefined;

    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async () => stored),
          set: vi.fn(async (obj: Record<string, unknown>) => {
            stored = { ...stored, ...obj };
          }),
        },
        onChanged: {
          addListener: vi.fn((fn) => {
            changeHandler = fn;
          }),
          removeListener: vi.fn(),
        },
      },
    });

    const updated = await updateSettings({
      theme: 'dark',
      colorPreset: 'dusk',
      preferredDarkPreset: 'charcoal',
      fontScale: 'comfortable',
      aiConfig: { ...DEFAULT_SETTINGS.aiConfig, autoEnhanceJobFit: true },
    });
    expect(updated.theme).toBe('dark');
    expect(updated.colorPreset).toBe('dusk');
    expect(updated.preferredDarkPreset).toBe('charcoal');
    expect(updated.fontScale).toBe('comfortable');
    expect(updated.aiConfig.autoEnhanceJobFit).toBe(true);
    expect(DEFAULT_SETTINGS.aiConfig.autoEnhanceJobFit).toBe(false);

    const listener = vi.fn();
    const unsub = subscribeSettingsChanged(listener);
    changeHandler?.(
      { jobfit_settings_v1: { newValue: { schemaVersion: 1, theme: 'light' } } },
      'local',
    );

    expect(listener).toHaveBeenCalledWith({
      schemaVersion: 1,
      theme: 'light',
      colorPreset: 'slate',
      preferredLightPreset: 'slate',
      preferredDarkPreset: 'dusk',
      fontScale: 'standard',
      activeResumeId: null,
      scoringWeights: DEFAULT_SETTINGS.scoringWeights,
      aiConfig: DEFAULT_SETTINGS.aiConfig,
      semanticConfig: DEFAULT_SETTINGS.semanticConfig,
      confirmBeforeSubmit: true,
    });
    unsub();
  });
});
