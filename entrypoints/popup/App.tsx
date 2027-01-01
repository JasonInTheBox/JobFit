import { useCallback, useEffect, useState } from 'react';
import {
  getActiveResumeId,
  listSavedResumes,
  setActiveResumeId,
} from '../../src/application/resume-service';
import {
  subscribeExtensionSettings,
  subscribeVaultDataChanges,
} from '../../src/application/settings-service';
import { requestActiveTabStatus } from '../../src/browser/messaging/client';
import type { ActiveTabStatus, ExtensionError } from '../../src/browser/messaging/protocol';
import { BugIcon, LayoutGridIcon, LockIcon, PanelRightIcon } from '../../src/components/Icons';
import { ThemeDayDimButton } from '../../src/components/ThemeToggle';
import type { ResumeRecord } from '../../src/domain/resume/schemas';
import { InlineVaultUnlock } from '../../src/features/vault/InlineVaultUnlock';
import { notifyToolbarAccessGranted } from '../../src/hooks/useActiveTabAccess';
import { useTheme } from '../../src/hooks/useTheme';
import { useVault } from '../../src/hooks/useVault';

export function App() {
  const { effectiveMode, toggleDayDim } = useTheme();
  const [resumes, setResumes] = useState<ResumeRecord[]>([]);
  const [activeResumeId, setActiveResumeIdState] = useState<string | null>(null);
  const purgeResumes = useCallback(() => {
    setResumes([]);
    setActiveResumeIdState(null);
  }, []);
  const vault = useVault(purgeResumes);
  const [tabStatus, setTabStatus] = useState<ActiveTabStatus | null>(null);
  const [windowId, setWindowId] = useState<number | null>(null);
  const [error, setError] = useState<ExtensionError | null>(null);

  useEffect(() => {
    let active = true;
    // Opening the Popup via the toolbar icon grants Chrome `activeTab` for this tab;
    // ping any already-open Side Panel so it clears its "New site" access banner immediately.
    notifyToolbarAccessGranted();
    void chrome.windows?.getCurrent?.().then((win) => {
      if (active && win?.id !== undefined) {
        setWindowId(win.id);
      }
    });
    void requestActiveTabStatus().then((res) => {
      if (!active) return;
      if (res.ok) {
        setTabStatus(res.data);
      } else {
        setError(res.error);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (!vault.status?.unlocked) {
      setResumes([]);
      setActiveResumeIdState(null);
      return;
    }

    const loadResumes = () => {
      void Promise.all([listSavedResumes(), getActiveResumeId()]).then(([listRes, curActive]) => {
        if (!active) return;
        if (listRes.ok) {
          setResumes(listRes.data);
          const validActive = listRes.data.some((r) => r.id === curActive)
            ? curActive
            : (listRes.data[0]?.id ?? null);
          setActiveResumeIdState(validActive);
          if (validActive !== curActive) {
            void setActiveResumeId(validActive);
          }
        }
      });
    };

    loadResumes();
    const unsubData = subscribeVaultDataChanges((ev) => {
      if (ev.scope === 'resumes' || ev.scope === 'all') {
        loadResumes();
      }
    });
    const unsubSettings = subscribeExtensionSettings((next) => {
      if (active) {
        setActiveResumeIdState(next.activeResumeId);
      }
    });

    return () => {
      active = false;
      unsubData();
      unsubSettings();
    };
  }, [vault.status?.unlocked]);

  const handleOpenSidePanel = (): void => {
    // Call chrome.sidePanel.open() synchronously inside the click handler before
    // any await so Chrome preserves the user gesture requirement.
    if (windowId === null || !chrome.sidePanel?.open) {
      setError({
        code: 'INTERNAL_ERROR',
        message: 'Unable to determine the current browser window to open the Side Panel.',
        recoverable: true,
      });
      return;
    }

    chrome.sidePanel
      .open({ windowId })
      .then(() => {
        window.close();
      })
      .catch((err: unknown) => {
        setError({
          code: 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : 'Unable to open Side Panel.',
          recoverable: true,
        });
      });
  };

  const handleOpenDashboard = (): void => {
    void chrome.runtime.openOptionsPage();
  };

  const handleReportProblem = (): void => {
    const url = chrome.runtime.getURL('options.html?report=1');
    if (chrome.tabs?.create) {
      void chrome.tabs.create({ url });
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const vaultLabel = !vault.status
    ? 'Checking...'
    : !vault.status.initialized
      ? 'Setup Required'
      : vault.status.unlocked
        ? 'Unlocked'
        : 'Locked';

  const tabHeadline =
    tabStatus === null
      ? 'Checking active tab...'
      : (tabStatus.title ??
        (tabStatus.accessState === 'no_active_tab'
          ? 'No active tab'
          : 'Active tab (permission needed)'));

  return (
    <main className="flex w-[304px] flex-col gap-3.5 p-4">
      {/* Slim macOS Header */}
      <header className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-[15px] font-semibold tracking-tight">JobFit</h1>
          <div className="mt-0.5 flex items-center gap-1.5 text-xs">
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${
                vault.status?.unlocked ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
            <span className="jf-muted">{vaultLabel}</span>
          </div>
        </div>
        <div className="flex items-center gap-1">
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
      </header>

      {/* Inline Unlock (shown only when locked or uninitialized) */}
      {vault.status && !vault.status.unlocked && (
        <InlineVaultUnlock
          compact
          initialized={vault.status.initialized}
          error={vault.error}
          onUnlock={(passphrase) => vault.unlock(passphrase)}
        />
      )}

      {/* Clean Grouped Status & Active Resume */}
      {vault.status?.unlocked && (
        <section className="jf-group divide-y jf-divider text-xs">
          <div className="flex flex-col gap-1.5 px-3 py-2.5">
            <label htmlFor="popup-active-resume" className="jf-muted text-xs font-medium">
              Active Resume
            </label>
            {resumes.length === 0 ? (
              <button
                type="button"
                onClick={handleOpenDashboard}
                className="self-start font-medium text-[var(--jf-accent-text)] hover:underline"
              >
                Add a resume in Dashboard
              </button>
            ) : (
              <select
                id="popup-active-resume"
                value={activeResumeId ?? ''}
                onChange={(e) => {
                  const nextId = e.target.value || null;
                  setActiveResumeIdState(nextId);
                  void setActiveResumeId(nextId);
                }}
                className="jf-input py-1.5 text-xs"
              >
                {resumes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="px-3 py-2">
            <div className="jf-muted truncate" title={tabHeadline}>
              {tabHeadline}
            </div>
            {tabStatus && tabStatus.accessState !== 'scriptable' && tabStatus.reason && (
              <p className="mt-1 text-amber-700 dark:text-amber-300">{tabStatus.reason}</p>
            )}
          </div>
        </section>
      )}

      {/* Primary Actions */}
      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={handleOpenSidePanel}
          className="jf-btn-primary w-full px-3.5 py-2.5 text-sm"
        >
          <PanelRightIcon className="h-4 w-4" />
          <span>Open Side Panel</span>
        </button>

        <button
          type="button"
          onClick={handleOpenDashboard}
          className="jf-btn-secondary w-full px-3.5 py-2 text-xs"
        >
          <LayoutGridIcon className="h-3.5 w-3.5" />
          <span>Open Dashboard &amp; Settings</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-rose-500/10 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-300"
        >
          <div className="font-semibold">{error.code}</div>
          <p className="mt-0.5">{error.message}</p>
        </div>
      )}

      <footer className="flex items-center justify-end border-t jf-divider pt-2">
        <button
          type="button"
          onClick={handleReportProblem}
          className="jf-muted inline-flex items-center gap-1.5 text-xs hover:text-[var(--jf-fg)] hover:underline"
        >
          <BugIcon className="h-3.5 w-3.5" />
          <span>Report a problem</span>
        </button>
      </footer>
    </main>
  );
}
