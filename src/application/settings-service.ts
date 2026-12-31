import {
  subscribeVaultDataChanged,
  type VaultDataChangeEvent,
  type VaultDataScope,
} from '../storage/data-sync';
import {
  getSettings,
  subscribeSettingsChanged,
  updateSettings,
  type ColorPreset,
  type DarkPalette,
  type ExtensionSettings,
  type FontScale,
  type LightPalette,
  type ThemePreference,
} from '../storage/settings-store';

export type {
  ColorPreset,
  DarkPalette,
  ExtensionSettings,
  FontScale,
  LightPalette,
  ThemePreference,
  VaultDataChangeEvent,
  VaultDataScope,
};

export const subscribeExtensionSettings = subscribeSettingsChanged;
export const subscribeVaultDataChanges = subscribeVaultDataChanged;

export const settingsService = {
  getSettings,
  updateSettings,
  subscribeSettingsChanged,
  subscribeVaultDataChanged,
};
