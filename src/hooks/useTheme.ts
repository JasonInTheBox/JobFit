import { useCallback, useEffect, useState } from 'react';
import {
  settingsService,
  type ColorPreset,
  type DarkPalette,
  type FontScale,
  type LightPalette,
  type ThemePreference,
} from '../application/settings-service';

export type VisualThemeId = 'light' | 'warm_paper' | 'dusk' | 'charcoal' | 'midnight';

function resolveEffectiveMode(theme: ThemePreference): 'light' | 'dark' {
  const prefersDark =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  return theme === 'dark' || (theme === 'system' && prefersDark) ? 'dark' : 'light';
}

function resolveDocumentPreset(
  effectiveMode: 'light' | 'dark',
  colorPreset: ColorPreset,
  preferredLightPreset: LightPalette,
  preferredDarkPreset: DarkPalette,
): ColorPreset {
  if (colorPreset === 'high_contrast') return 'high_contrast';
  if (effectiveMode === 'dark') {
    if (colorPreset === 'dusk' || colorPreset === 'charcoal') return colorPreset;
    if (colorPreset === 'slate' || colorPreset === 'ocean' || colorPreset === 'forest') {
      return preferredDarkPreset;
    }
    return preferredDarkPreset;
  }
  if (colorPreset === 'warm') return 'warm';
  return preferredLightPreset;
}

function applyAppearanceToDocument(params: {
  theme: ThemePreference;
  colorPreset: ColorPreset;
  preferredLightPreset: LightPalette;
  preferredDarkPreset: DarkPalette;
  fontScale: FontScale;
}): void {
  const effectiveMode = resolveEffectiveMode(params.theme);
  const resolvedPreset = resolveDocumentPreset(
    effectiveMode,
    params.colorPreset,
    params.preferredLightPreset,
    params.preferredDarkPreset,
  );
  const root = document.documentElement;
  root.classList.toggle('dark', effectiveMode === 'dark');
  root.dataset.themePreset = resolvedPreset;
  root.dataset.fontScale = params.fontScale;
}

export function useTheme() {
  const [theme, setThemeState] = useState<ThemePreference>('system');
  const [colorPreset, setColorPresetState] = useState<ColorPreset>('slate');
  const [preferredLightPreset, setPreferredLightState] = useState<LightPalette>('slate');
  const [preferredDarkPreset, setPreferredDarkState] = useState<DarkPalette>('dusk');
  const [fontScale, setFontScaleState] = useState<FontScale>('standard');

  useEffect(() => {
    let active = true;
    const syncFromSettings = (settings: {
      theme: ThemePreference;
      colorPreset: ColorPreset;
      preferredLightPreset: LightPalette;
      preferredDarkPreset: DarkPalette;
      fontScale: FontScale;
    }) => {
      if (!active) return;
      setThemeState(settings.theme);
      setColorPresetState(settings.colorPreset);
      setPreferredLightState(settings.preferredLightPreset);
      setPreferredDarkState(settings.preferredDarkPreset);
      setFontScaleState(settings.fontScale);
      applyAppearanceToDocument(settings);
    };

    void settingsService.getSettings().then(syncFromSettings);
    const unsubscribe = settingsService.subscribeSettingsChanged(syncFromSettings);

    const mediaQuery = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onMediaChange = (): void => {
      void settingsService.getSettings().then(syncFromSettings);
    };
    mediaQuery?.addEventListener?.('change', onMediaChange);

    return () => {
      active = false;
      unsubscribe();
      mediaQuery?.removeEventListener?.('change', onMediaChange);
    };
  }, []);

  const effectiveMode = resolveEffectiveMode(theme);
  const isHighContrast = colorPreset === 'high_contrast';

  const activeVisualTheme: VisualThemeId =
    effectiveMode === 'dark'
      ? preferredDarkPreset === 'charcoal'
        ? 'charcoal'
        : preferredDarkPreset === 'slate'
          ? 'midnight'
          : 'dusk'
      : preferredLightPreset === 'warm'
        ? 'warm_paper'
        : 'light';

  const setTheme = useCallback(
    (next: ThemePreference): void => {
      setThemeState(next);
      applyAppearanceToDocument({
        theme: next,
        colorPreset,
        preferredLightPreset,
        preferredDarkPreset,
        fontScale,
      });
      void settingsService.updateSettings({ theme: next }).catch(() => {});
    },
    [colorPreset, preferredLightPreset, preferredDarkPreset, fontScale],
  );

  /**
   * Selects one of the 5 calibrated eye-comfort themes directly and remembers
   * the user's preferred daylight or dim/dark palette for 1-click header toggling.
   */
  const selectVisualTheme = useCallback(
    (id: VisualThemeId): void => {
      let nextTheme: ThemePreference = 'light';
      let nextPreset: ColorPreset = 'slate';
      let nextLight = preferredLightPreset;
      let nextDark = preferredDarkPreset;

      switch (id) {
        case 'light':
          nextTheme = 'light';
          nextPreset = 'slate';
          nextLight = 'slate';
          break;
        case 'warm_paper':
          nextTheme = 'light';
          nextPreset = 'warm';
          nextLight = 'warm';
          break;
        case 'dusk':
          nextTheme = 'dark';
          nextPreset = 'dusk';
          nextDark = 'dusk';
          break;
        case 'charcoal':
          nextTheme = 'dark';
          nextPreset = 'charcoal';
          nextDark = 'charcoal';
          break;
        case 'midnight':
          nextTheme = 'dark';
          nextPreset = 'slate';
          nextDark = 'slate';
          break;
      }

      setThemeState(nextTheme);
      setColorPresetState(nextPreset);
      setPreferredLightState(nextLight);
      setPreferredDarkState(nextDark);
      applyAppearanceToDocument({
        theme: nextTheme,
        colorPreset: nextPreset,
        preferredLightPreset: nextLight,
        preferredDarkPreset: nextDark,
        fontScale,
      });
      void settingsService
        .updateSettings({
          theme: nextTheme,
          colorPreset: nextPreset,
          preferredLightPreset: nextLight,
          preferredDarkPreset: nextDark,
        })
        .catch(() => {});
    },
    [preferredLightPreset, preferredDarkPreset, fontScale],
  );

  /**
   * Smart Day / Dim 1-click toggle for Popup & Side Panel headers (Q11=A):
   * Flips immediately between the user's preferred daylight theme and their
   * preferred dim/dark theme without stepping through all 5 themes.
   */
  const toggleDayDim = useCallback((): void => {
    const nextTheme: ThemePreference = effectiveMode === 'dark' ? 'light' : 'dark';
    const nextPreset: ColorPreset = isHighContrast
      ? 'high_contrast'
      : nextTheme === 'dark'
        ? preferredDarkPreset
        : preferredLightPreset;

    setThemeState(nextTheme);
    setColorPresetState(nextPreset);
    applyAppearanceToDocument({
      theme: nextTheme,
      colorPreset: nextPreset,
      preferredLightPreset,
      preferredDarkPreset,
      fontScale,
    });
    void settingsService
      .updateSettings({ theme: nextTheme, colorPreset: nextPreset })
      .catch(() => {});
  }, [effectiveMode, isHighContrast, preferredLightPreset, preferredDarkPreset, fontScale]);

  const setHighContrast = useCallback(
    (enabled: boolean): void => {
      const nextPreset: ColorPreset = enabled
        ? 'high_contrast'
        : effectiveMode === 'dark'
          ? preferredDarkPreset
          : preferredLightPreset;
      setColorPresetState(nextPreset);
      applyAppearanceToDocument({
        theme,
        colorPreset: nextPreset,
        preferredLightPreset,
        preferredDarkPreset,
        fontScale,
      });
      void settingsService.updateSettings({ colorPreset: nextPreset }).catch(() => {});
    },
    [effectiveMode, theme, preferredLightPreset, preferredDarkPreset, fontScale],
  );

  const setColorPreset = useCallback(
    (next: ColorPreset): void => {
      setColorPresetState(next);
      applyAppearanceToDocument({
        theme,
        colorPreset: next,
        preferredLightPreset,
        preferredDarkPreset,
        fontScale,
      });
      void settingsService.updateSettings({ colorPreset: next }).catch(() => {});
    },
    [theme, preferredLightPreset, preferredDarkPreset, fontScale],
  );

  const setFontScale = useCallback(
    (next: FontScale): void => {
      setFontScaleState(next);
      applyAppearanceToDocument({
        theme,
        colorPreset,
        preferredLightPreset,
        preferredDarkPreset,
        fontScale: next,
      });
      void settingsService.updateSettings({ fontScale: next }).catch(() => {});
    },
    [theme, colorPreset, preferredLightPreset, preferredDarkPreset],
  );

  return {
    theme,
    effectiveMode,
    colorPreset,
    activeVisualTheme,
    isHighContrast,
    preferredLightPreset,
    preferredDarkPreset,
    fontScale,
    setTheme,
    selectVisualTheme,
    toggleDayDim,
    setHighContrast,
    setColorPreset,
    setFontScale,
  };
}
