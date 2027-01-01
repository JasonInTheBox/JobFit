import { useCallback, useEffect, useRef, useState, type ComponentType, type SVGProps } from 'react';
import {
  getOrInitJobPreferences,
  getOrInitMasterProfile,
  updateJobPreferences,
  updateMasterProfile,
} from '../../src/application/profile-service';
import {
  settingsService,
  subscribeExtensionSettings,
  subscribeVaultDataChanges,
  type FontScale,
} from '../../src/application/settings-service';
import {
  BriefcaseIcon,
  BugIcon,
  CpuIcon,
  FileTextIcon,
  LinkIcon,
  LockIcon,
  MessageSquareIcon,
  PaletteIcon,
  ScaleIcon,
  ShieldIcon,
  SlidersIcon,
  UserIcon,
} from '../../src/components/Icons';
import { ReportProblemModal } from '../../src/components/ReportProblemModal';
import { ThemeToggle } from '../../src/components/ThemeToggle';
import type { JobPreferences, MasterProfile } from '../../src/domain/profile/schemas';
import { LearnedMappingsManager } from '../../src/features/autofill/LearnedMappingsManager';
import { CustomAnswersManager } from '../../src/features/custom-answers/CustomAnswersManager';
import { JobPreferencesEditor } from '../../src/features/preferences/JobPreferencesEditor';
import { PrivacyDataPanel } from '../../src/features/privacy/PrivacyDataPanel';
import { MasterProfileEditor } from '../../src/features/profile/MasterProfileEditor';
import { ResumesManager } from '../../src/features/resumes/ResumesManager';
import { AIProviderSettings } from '../../src/features/settings/AIProviderSettings';
import { ScoringWeightsEditor } from '../../src/features/settings/ScoringWeightsEditor';
import { ApplicationTrackerManager } from '../../src/features/tracker/ApplicationTrackerManager';
import { VaultGate } from '../../src/features/vault/VaultGate';
import { useTheme, type VisualThemeId } from '../../src/hooks/useTheme';
import { useVault } from '../../src/hooks/useVault';

type SectionId =
  | 'overview'
  | 'profile'
  | 'preferences'
  | 'resumes'
  | 'applications'
  | 'answers'
  | 'mappings'
  | 'weights'
  | 'ai'
  | 'privacy';

interface NavGroup {
  heading: string;
  items: Array<{
    id: SectionId;
    label: string;
    icon: ComponentType<SVGProps<SVGSVGElement>>;
  }>;
}

const NAV_GROUPS: readonly NavGroup[] = [
  {
    heading: 'Career',
    items: [
      { id: 'profile', label: 'Master Profile', icon: UserIcon },
      { id: 'resumes', label: 'Resumes', icon: FileTextIcon },
      { id: 'preferences', label: 'Job Preferences', icon: SlidersIcon },
      { id: 'applications', label: 'Applications', icon: BriefcaseIcon },
    ],
  },
  {
    heading: 'Autofill',
    items: [
      { id: 'answers', label: 'Custom Answers', icon: MessageSquareIcon },
      { id: 'mappings', label: 'Learned Mappings', icon: LinkIcon },
    ],
  },
  {
    heading: 'Settings',
    items: [
      { id: 'ai', label: 'AI Providers', icon: CpuIcon },
      { id: 'weights', label: 'Scoring Weights', icon: ScaleIcon },
      { id: 'overview', label: 'Appearance', icon: PaletteIcon },
      { id: 'privacy', label: 'Privacy & Vault', icon: ShieldIcon },
    ],
  },
];

const THEME_CARDS: ReadonlyArray<{
  id: VisualThemeId;
  label: string;
  subtitle: string;
  canvas: string;
  surface: string;
  accent: string;
  text: string;
}> = [
  {
    id: 'light',
    label: 'Light',
    subtitle: 'Crisp daylight neutral',
    canvas: '#F5F5F7',
    surface: '#FFFFFF',
    accent: '#0066CC',
    text: '#1D1D1F',
  },
  {
    id: 'warm_paper',
    label: 'Warm Paper',
    subtitle: 'Low-glare soft cream',
    canvas: '#EFEAE0',
    surface: '#F8F5EE',
    accent: '#0062C4',
    text: '#211C16',
  },
  {
    id: 'dusk',
    label: 'Soft Dusk',
    subtitle: 'Eye-friendly mid-tone dim',
    canvas: '#282C34',
    surface: '#323741',
    accent: '#62B2FF',
    text: '#EEF1F6',
  },
  {
    id: 'charcoal',
    label: 'Warm Charcoal',
    subtitle: 'Soft evening stone dim',
    canvas: '#262320',
    surface: '#312D29',
    accent: '#7EC2FF',
    text: '#F4EFE8',
  },
  {
    id: 'midnight',
    label: 'Midnight',
    subtitle: 'Refined deep dark',
    canvas: '#131316',
    surface: '#1E1E22',
    accent: '#62B2FF',
    text: '#F3F3F6',
  },
];

export function App() {
  const {
    theme,
    activeVisualTheme,
    isHighContrast,
    fontScale,
    setTheme,
    selectVisualTheme,
    setHighContrast,
    setFontScale,
  } = useTheme();
  const [activeSection, setActiveSection] = useState<SectionId>('profile');
  const [reportOpen, setReportOpen] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('report') === '1';
    } catch {
      return false;
    }
  });
  const [aiProviderMode, setAiProviderMode] = useState<string>('disabled');
  const [profile, setProfile] = useState<MasterProfile | null>(null);
  const [preferences, setPreferences] = useState<JobPreferences | null>(null);
  const [dataRevision, setDataRevision] = useState(0);
  const [externalSyncAvailable, setExternalSyncAvailable] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const loadGenRef = useRef(0);
  const selfMutatingRef = useRef(false);

  const purgeDecryptedState = useCallback(() => {
    loadGenRef.current += 1;
    setProfile(null);
    setPreferences(null);
    setExternalSyncAvailable(false);
    setDataError(null);
  }, []);

  const vault = useVault(purgeDecryptedState);

  const loadVaultData = useCallback(async (bumpRevision = false) => {
    const gen = ++loadGenRef.current;
    setDataError(null);
    const [profRes, prefRes] = await Promise.all([
      getOrInitMasterProfile(),
      getOrInitJobPreferences(),
    ]);
    if (loadGenRef.current !== gen) return;

    let firstError: string | null = null;
    if (profRes.ok) {
      setProfile(profRes.data);
    } else {
      firstError = profRes.error;
    }
    if (prefRes.ok) {
      setPreferences(prefRes.data);
    } else if (!firstError) {
      firstError = prefRes.error;
    }
    setDataError(firstError);
    if (bumpRevision) {
      setExternalSyncAvailable(false);
      setDataRevision((r) => r + 1);
    }
  }, []);

  useEffect(() => {
    let active = true;
    // Strip `?report=1` after opening so reloading the Dashboard doesn't re-open the modal.
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('report')) {
        url.searchParams.delete('report');
        window.history.replaceState({}, '', url.toString());
      }
    } catch {
      // Ignore history errors
    }
    void settingsService.getSettings().then((s) => {
      if (active) setAiProviderMode(s.aiConfig.providerId);
    });
    const unsub = subscribeExtensionSettings((next) => {
      if (active) setAiProviderMode(next.aiConfig.providerId);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  useEffect(() => {
    if (vault.status?.unlocked) {
      void loadVaultData(false);
    } else if (vault.status && !vault.status.unlocked) {
      purgeDecryptedState();
    }
  }, [vault.status, loadVaultData, purgeDecryptedState]);

  useEffect(() => {
    if (!vault.status?.unlocked) return;
    return subscribeVaultDataChanges((ev) => {
      if (selfMutatingRef.current) return;
      if (ev.scope === 'master_profile' || ev.scope === 'job_preferences' || ev.scope === 'all') {
        setExternalSyncAvailable(true);
      }
    });
  }, [vault.status?.unlocked]);

  const handleSaveProfile = async (draft: MasterProfile) => {
    const gen = loadGenRef.current;
    selfMutatingRef.current = true;
    try {
      const res = await updateMasterProfile(draft);
      if (res.ok && loadGenRef.current === gen) {
        setProfile(res.data);
        setExternalSyncAvailable(false);
      }
      return res;
    } finally {
      selfMutatingRef.current = false;
    }
  };

  const handleSavePreferences = async (draft: JobPreferences) => {
    const gen = loadGenRef.current;
    selfMutatingRef.current = true;
    try {
      const res = await updateJobPreferences(draft);
      if (res.ok && loadGenRef.current === gen) {
        setPreferences(res.data);
        setExternalSyncAvailable(false);
      }
      return res;
    } finally {
      selfMutatingRef.current = false;
    }
  };

  return (
    <div className="min-h-screen">
      <a
        href="#dashboard-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-[var(--jf-accent)] focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-[var(--jf-accent-fg)]"
      >
        Skip to main content
      </a>

      <div className="mx-auto flex min-h-screen max-w-6xl flex-col md:flex-row">
        {/* macOS Grouped Sidebar */}
        <aside className="jf-stable-scroll w-full shrink-0 border-b jf-divider px-4 py-5 md:sticky md:top-0 md:h-screen md:w-60 md:overflow-y-auto md:border-b-0 md:border-r md:px-4 md:py-6">
          <div className="mb-5 px-2">
            <h1 className="text-base font-semibold tracking-tight">JobFit</h1>
            <p className="jf-muted mt-0.5 text-xs">Local-First · Encrypted</p>
          </div>

          {vault.status?.unlocked && (
            <div className="mb-5 flex items-center justify-between gap-2 rounded-xl bg-[var(--jf-surface)] px-3 py-2 text-xs shadow-2xs">
              <div className="flex items-center gap-2">
                <span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald-500" />
                <span className="font-medium">Vault Unlocked</span>
              </div>
              <button
                type="button"
                onClick={() => void vault.lock()}
                className="jf-muted inline-flex items-center gap-1 font-medium hover:text-[var(--jf-fg)]"
              >
                <LockIcon className="h-3.5 w-3.5" />
                <span>Lock</span>
              </button>
            </div>
          )}

          <nav aria-label="Dashboard sections" className="flex flex-col gap-5">
            {NAV_GROUPS.map((group) => (
              <div key={group.heading} className="flex flex-col gap-0.5">
                <div className="jf-muted px-2.5 pb-1 text-xs font-semibold uppercase tracking-wider">
                  {group.heading}
                </div>
                {group.items.map((item) => {
                  const selected = activeSection === item.id;
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-current={selected ? 'page' : undefined}
                      onClick={() => setActiveSection(item.id)}
                      className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors ${
                        selected
                          ? 'bg-[var(--jf-accent-soft)] font-semibold text-[var(--jf-accent-text)]'
                          : 'text-[var(--jf-fg)] hover:bg-[var(--jf-surface-subtle)]'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>

          <div className="mt-6 border-t jf-divider pt-4">
            <button
              type="button"
              onClick={() => setReportOpen(true)}
              className="jf-muted flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors hover:bg-[var(--jf-surface-subtle)] hover:text-[var(--jf-fg)]"
            >
              <BugIcon className="h-3.5 w-3.5 shrink-0" />
              <span>Report a Problem</span>
            </button>
          </div>
        </aside>

        {/* Open Page Canvas (no outer wrapper box; comfortable max-w-2xl/3xl measure) */}
        <main
          id="dashboard-main"
          tabIndex={-1}
          className="min-w-0 flex-1 px-6 py-7 focus:outline-none md:px-10 md:py-8"
        >
          <div className="mx-auto max-w-3xl">
            {vault.loading || !vault.status ? (
              <div className="jf-group-padded jf-muted text-sm">Checking local vault status...</div>
            ) : !vault.status.unlocked ? (
              <div className="py-8">
                <VaultGate
                  status={vault.status}
                  error={vault.error}
                  onSetup={vault.setup}
                  onUnlock={vault.unlock}
                />
              </div>
            ) : (
              <div className="flex flex-col gap-5">
                {externalSyncAvailable && (
                  <div
                    role="status"
                    className="flex items-center justify-between gap-2 rounded-xl bg-amber-500/12 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200"
                  >
                    <span>Profile or preferences were updated in another tab.</span>
                    <button
                      type="button"
                      onClick={() => void loadVaultData(true)}
                      className="shrink-0 font-semibold underline"
                    >
                      Reload latest
                    </button>
                  </div>
                )}

                {dataError && (
                  <div
                    role="alert"
                    className="rounded-xl bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
                  >
                    {dataError}
                  </div>
                )}

                {activeSection === 'profile' &&
                  (profile ? (
                    <MasterProfileEditor
                      key={`profile-${dataRevision}`}
                      initialProfile={profile}
                      onSave={handleSaveProfile}
                      onSyncedFromResume={(updated) => setProfile(updated)}
                    />
                  ) : (
                    <p className="jf-muted text-sm">Loading Master Profile...</p>
                  ))}

                {activeSection === 'preferences' &&
                  (preferences ? (
                    <JobPreferencesEditor
                      key={`prefs-${dataRevision}`}
                      initialPreferences={preferences}
                      onSave={handleSavePreferences}
                    />
                  ) : (
                    <p className="jf-muted text-sm">Loading Job Preferences...</p>
                  ))}

                {activeSection === 'privacy' && (
                  <PrivacyDataPanel
                    vaultStatus={vault.status}
                    onLock={vault.lock}
                    onDataMutated={() => loadVaultData(true)}
                    onWiped={async () => {
                      purgeDecryptedState();
                      await vault.refresh();
                    }}
                  />
                )}

                {activeSection === 'overview' && (
                  <div className="flex max-w-2xl flex-col gap-6">
                    <div>
                      <h2 className="text-lg font-semibold tracking-tight">Appearance</h2>
                      <p className="jf-muted mt-1 text-sm">
                        Choose an eye-comfortable color theme. Syncs instantly across Popup, Side
                        Panel, and Dashboard.
                      </p>
                    </div>

                    {/* Visual 5-Card Eye-Comfort Theme Picker (Q7 & Q11) */}
                    <section className="flex flex-col gap-2">
                      <div className="jf-muted px-1 text-xs font-semibold uppercase tracking-wide">
                        Color Theme
                      </div>
                      <div
                        className="grid grid-cols-2 gap-2.5 sm:grid-cols-3"
                        role="radiogroup"
                        aria-label="Color theme"
                      >
                        {THEME_CARDS.map((card) => {
                          const selected = !isHighContrast && activeVisualTheme === card.id;
                          return (
                            <button
                              key={card.id}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              onClick={() => selectVisualTheme(card.id)}
                              className={`flex flex-col overflow-hidden rounded-xl text-left transition-all ${
                                selected
                                  ? 'ring-2 ring-[var(--jf-accent)] ring-offset-2 ring-offset-[var(--jf-canvas)]'
                                  : 'ring-1 ring-[var(--jf-separator)] hover:ring-[var(--jf-border-strong)]'
                              }`}
                            >
                              <div
                                aria-hidden="true"
                                className="flex h-14 flex-col justify-between p-2.5"
                                style={{ backgroundColor: card.canvas }}
                              >
                                <div className="flex items-center justify-between">
                                  <span
                                    className="h-2 w-10 rounded-full opacity-80"
                                    style={{ backgroundColor: card.text }}
                                  />
                                  <span
                                    className="h-2.5 w-6 rounded-full"
                                    style={{ backgroundColor: card.accent }}
                                  />
                                </div>
                                <div
                                  className="h-5 rounded-md shadow-2xs"
                                  style={{ backgroundColor: card.surface }}
                                />
                              </div>
                              <div className="bg-[var(--jf-surface)] px-3 py-2">
                                <div className="text-xs font-semibold">{card.label}</div>
                                <div className="jf-muted text-xs">{card.subtitle}</div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </section>

                    <div className="jf-group divide-y jf-divider">
                      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                        <div>
                          <div className="text-sm font-medium">Mode Switching</div>
                          <p className="jf-muted mt-0.5 text-xs">
                            Follow OS appearance or lock to your chosen daylight or dim theme.
                          </p>
                        </div>
                        <ThemeToggle theme={theme} onChange={setTheme} />
                      </div>

                      <label className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3.5">
                        <div>
                          <div className="text-sm font-medium">High Contrast</div>
                          <p className="jf-muted mt-0.5 text-xs">
                            Sharp monochrome borders and maximum contrast across all views.
                          </p>
                        </div>
                        <input
                          type="checkbox"
                          checked={isHighContrast}
                          onChange={(e) => setHighContrast(e.target.checked)}
                        />
                      </label>

                      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                        <div>
                          <div className="text-sm font-medium">Text Size</div>
                          <p className="jf-muted mt-0.5 text-xs">
                            Adjust global typography scale across all panels.
                          </p>
                        </div>
                        <div
                          className="jf-segmented inline-flex text-xs"
                          role="group"
                          aria-label="Text size"
                        >
                          {(
                            [
                              { id: 'standard', label: 'Standard' },
                              { id: 'comfortable', label: 'Comfortable' },
                              { id: 'large', label: 'Large' },
                            ] as Array<{ id: FontScale; label: string }>
                          ).map((opt) => {
                            const active = fontScale === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                aria-pressed={active}
                                onClick={() => setFontScale(opt.id)}
                                className={`jf-segmented-item px-2.5 py-1 ${
                                  active ? 'jf-segmented-item-active' : ''
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {activeSection === 'resumes' && (
                  <ResumesManager onMasterProfileUpdated={() => loadVaultData(true)} />
                )}

                {activeSection === 'applications' && <ApplicationTrackerManager />}

                {activeSection === 'answers' && <CustomAnswersManager />}

                {activeSection === 'mappings' && <LearnedMappingsManager />}

                {activeSection === 'weights' && <ScoringWeightsEditor />}

                {activeSection === 'ai' && <AIProviderSettings />}
              </div>
            )}
          </div>
        </main>
      </div>

      <ReportProblemModal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        surface="dashboard"
        defaultCategory={
          activeSection === 'applications'
            ? 'tracker'
            : activeSection === 'resumes'
              ? 'resume_import'
              : activeSection === 'ai'
                ? 'ai_providers'
                : activeSection === 'answers' || activeSection === 'mappings'
                  ? 'autofill'
                  : 'ui_vault'
        }
        aiProviderMode={aiProviderMode}
      />
    </div>
  );
}
