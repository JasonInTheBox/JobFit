import { useState, type FormEvent } from 'react';
import { LockIcon } from '../../components/Icons';

interface InlineVaultUnlockProps {
  initialized: boolean;
  error: string | null;
  onUnlock: (passphrase: string) => Promise<boolean>;
  compact?: boolean;
  contextLabel?: string;
}

/**
 * Compact, secure inline unlock sheet for Side Panel and Popup.
 * Sends the passphrase strictly over authenticated extension runtime messaging
 * (`VAULT_UNLOCK` -> background worker) so the user can unlock right on a job
 * page without leaving the tab to visit the Dashboard.
 */
export function InlineVaultUnlock({
  initialized,
  error,
  onUnlock,
  compact = false,
  contextLabel = 'Enter your passphrase to evaluate jobs and plan autofill locally.',
}: InlineVaultUnlockProps) {
  const [passphrase, setPassphrase] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setLocalError(null);
    if (!passphrase) {
      setLocalError('Enter your vault passphrase.');
      return;
    }
    setBusy(true);
    const ok = await onUnlock(passphrase);
    setBusy(false);
    if (ok) {
      setPassphrase('');
    }
  };

  if (!initialized) {
    return (
      <section className="jf-group-padded flex flex-col gap-2.5 text-xs">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
            <LockIcon className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <div className="font-semibold">Vault Setup Required</div>
            <p className="jf-muted mt-0.5 leading-snug">
              Create your local encrypted vault once in the Dashboard.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void chrome.runtime.openOptionsPage()}
          className="jf-btn-primary w-full px-3 py-2 text-xs"
        >
          Open Dashboard to Set Up
        </button>
      </section>
    );
  }

  const displayError = localError ?? error;

  return (
    <section className="jf-group-padded flex flex-col gap-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
            <LockIcon className="h-3.5 w-3.5" />
          </span>
          <span className="font-semibold">Vault Locked</span>
        </div>
        <button
          type="button"
          onClick={() => void chrome.runtime.openOptionsPage()}
          className="jf-muted text-xs font-medium hover:underline"
        >
          Dashboard
        </button>
      </div>
      {!compact && <p className="jf-muted leading-relaxed">{contextLabel}</p>}

      <form onSubmit={(e) => void handleSubmit(e)} className="flex items-center gap-2">
        <label
          htmlFor={compact ? 'popup-inline-unlock' : 'sidepanel-inline-unlock'}
          className="sr-only"
        >
          Vault Passphrase
        </label>
        <input
          id={compact ? 'popup-inline-unlock' : 'sidepanel-inline-unlock'}
          type="password"
          autoComplete="current-password"
          placeholder="Vault passphrase"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
          className="jf-input flex-1 text-xs"
        />
        <button type="submit" disabled={busy} className="jf-btn-primary shrink-0 px-3 py-2 text-xs">
          {busy ? 'Unlocking...' : 'Unlock'}
        </button>
      </form>

      {displayError && (
        <div
          role="alert"
          className="rounded-lg bg-rose-500/10 px-2.5 py-2 text-xs text-rose-700 dark:text-rose-300"
        >
          {displayError}
        </div>
      )}
    </section>
  );
}
