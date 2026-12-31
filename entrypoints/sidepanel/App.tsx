import { useEffect, useRef, useState } from 'react';
import type { AIProviderConfig } from '../../src/ai/schemas';
import { getAIConfig } from '../../src/application/ai-service';
import { subscribeExtensionSettings } from '../../src/application/settings-service';
import { LayoutGridIcon, LockIcon } from '../../src/components/Icons';
import { ThemeDayDimButton } from '../../src/components/ThemeToggle';
import type { JobSnapshot } from '../../src/domain/job/schemas';
import { AutofillPanel } from '../../src/features/autofill/AutofillPanel';
import { JobFitPanel } from '../../src/features/job-fit/JobFitPanel';
import { InlineVaultUnlock } from '../../src/features/vault/InlineVaultUnlock';
import { useTheme } from '../../src/hooks/useTheme';
import { useVault } from '../../src/hooks/useVault';

export function App() {
  const { effectiveMode, toggleDayDim } = useTheme();
  const vault = useVault();
  const [activeTab, setActiveTab] = useState<'job-fit' | 'autofill'>('job-fit');
  const [analyzedJob, setAnalyzedJob] = useState<JobSnapshot | null>(null);
  const jobFitTabRef = useRef<HTMLButtonElement>(null);
  const autofillTabRef = useRef<HTMLButtonElement>(null);
  const [aiConfig, setAiConfig] = useState<AIProviderConfig | null>(null);

  useEffect(() => {
    let active = true;
    void getAIConfig().then((cfg) => {
      if (active) setAiConfig(cfg);
    });
    const unsub = subscribeExtensionSettings((next) => {
      if (active) setAiConfig(next.aiConfig);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const aiReady = Boolean(aiConfig?.enabled && aiConfig.providerId !== 'disabled');
  const vaultText = !vault.status
    ? 'Checking vault...'
    : vault.status.unlocked
      ? 'Vault unlocked'
      : vault.status.initialized
        ? 'Vault locked'
        : 'Vault setup required';

  return (
    <div className="flex min-h-screen w-full flex-col overflow-x-clip">
      {/* Slim macOS Utility Header + Native Segmented Mode Control */}
      <header className="sticky top-0 z-30 border-b jf-divider bg-[color-mix(in_srgb,var(--jf-canvas)_90%,transparent)] px-3.5 pb-3 pt-3 backdrop-blur-md">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-[15px] font-semibold tracking-tight">JobFit</h1>
              {aiReady && (
                <span className="shrink-0 rounded-full bg-[var(--jf-accent-soft)] px-2 py-0.5 text-xs font-medium text-[var(--jf-accent-text)]">
                  AI
                </span>
              )}
            </div>
            <p className="jf-muted mt-0.5 flex items-center gap-1.5 truncate text-xs">
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  vault.status?.unlocked ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              <span className="truncate">{vaultText}</span>
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              title="Open Dashboard"
              aria-label="Dashboard"
              onClick={() => void chrome.runtime.openOptionsPage()}
              className="jf-icon-btn"
            >
              <LayoutGridIcon className="h-4 w-4" />
            </button>
            {vault.status?.unlocked && (
              <button
                type="button"
                title="Lock Vault"
                aria-label="Lock"
                onClick={() => void vault.lock()}
                className="jf-icon-btn"
              >
                <LockIcon className="h-4 w-4" />
              </button>
            )}
            <ThemeDayDimButton effectiveMode={effectiveMode} onToggle={toggleDayDim} />
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Side panel mode"
          onKeyDown={(e) => {
            let next: 'job-fit' | 'autofill' | null = null;
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
              next = activeTab === 'job-fit' ? 'autofill' : 'job-fit';
            } else if (e.key === 'Home') {
              next = 'job-fit';
            } else if (e.key === 'End') {
              next = 'autofill';
            }
            if (next) {
              e.preventDefault();
              setActiveTab(next);
              (next === 'job-fit' ? jobFitTabRef : autofillTabRef).current?.focus();
            }
          }}
          className="jf-segmented mt-2.5 grid grid-cols-2 text-xs"
        >
          <button
            ref={jobFitTabRef}
            id="sidepanel-tab-job-fit"
            type="button"
            role="tab"
            tabIndex={activeTab === 'job-fit' ? 0 : -1}
            aria-selected={activeTab === 'job-fit'}
            aria-controls="sidepanel-panel-job-fit"
            onClick={() => setActiveTab('job-fit')}
            className={`jf-segmented-item py-1.5 text-center ${
              activeTab === 'job-fit' ? 'jf-segmented-item-active' : ''
            }`}
          >
            Job Fit
          </button>
          <button
            ref={autofillTabRef}
            id="sidepanel-tab-autofill"
            type="button"
            role="tab"
            tabIndex={activeTab === 'autofill' ? 0 : -1}
            aria-selected={activeTab === 'autofill'}
            aria-controls="sidepanel-panel-autofill"
            onClick={() => setActiveTab('autofill')}
            className={`jf-segmented-item py-1.5 text-center ${
              activeTab === 'autofill' ? 'jf-segmented-item-active' : ''
            }`}
          >
            Autofill
          </button>
        </div>
      </header>

      <main className="flex-1 px-3.5 py-3.5">
        {vault.status && !vault.status.unlocked && (
          <div className="mb-3.5">
            <InlineVaultUnlock
              initialized={vault.status.initialized}
              error={vault.error}
              onUnlock={(passphrase) => vault.unlock(passphrase)}
            />
          </div>
        )}
        {/* Keep both panels mounted so switching between Job Fit and Autofill preserves
            extracted job reports, autofill plans, and execution state on the active page. */}
        <div
          id="sidepanel-panel-job-fit"
          role="tabpanel"
          aria-labelledby="sidepanel-tab-job-fit"
          hidden={activeTab !== 'job-fit'}
          className={activeTab === 'job-fit' ? 'block min-w-0' : 'hidden'}
        >
          <JobFitPanel
            vaultUnlocked={Boolean(vault.status?.unlocked)}
            vaultInitialized={Boolean(vault.status?.initialized)}
            onJobChanged={setAnalyzedJob}
          />
        </div>
        <div
          id="sidepanel-panel-autofill"
          role="tabpanel"
          aria-labelledby="sidepanel-tab-autofill"
          hidden={activeTab !== 'autofill'}
          className={activeTab === 'autofill' ? 'block min-w-0' : 'hidden'}
        >
          <AutofillPanel
            vaultUnlocked={Boolean(vault.status?.unlocked)}
            vaultInitialized={Boolean(vault.status?.initialized)}
            analyzedJob={analyzedJob}
          />
        </div>
      </main>
    </div>
  );
}
