import { useState, type FormEvent } from 'react';
import type { VaultStatus } from '../../application/vault-service';
import { LockIcon } from '../../components/Icons';

interface VaultGateProps {
  status: VaultStatus;
  error: string | null;
  onSetup: (
    passphrase: string,
    options: { autoLockMinutes: number; strictIdleLock: boolean },
  ) => Promise<boolean>;
  onUnlock: (
    passphrase: string,
    options?: { autoLockMinutes?: number; strictIdleLock?: boolean },
  ) => Promise<boolean>;
}

const AUTOLOCK_OPTIONS = [5, 15, 30, 60, 120];

export function VaultGate({ status, error, onSetup, onUnlock }: VaultGateProps) {
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [autoLockMinutes, setAutoLockMinutes] = useState(status.autoLockMinutes);
  const [strictIdleLock, setStrictIdleLock] = useState(status.strictIdleLock);
  const [localError, setLocalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isSetup = !status.initialized;

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setLocalError(null);

    if (isSetup) {
      if (passphrase.trim().length === 0 || passphrase.length < 12) {
        setLocalError('Passphrase must be at least 12 characters long.');
        return;
      }
      if (passphrase !== confirmPassphrase) {
        setLocalError('Passphrases do not match.');
        return;
      }
      setBusy(true);
      const ok = await onSetup(passphrase, { autoLockMinutes, strictIdleLock });
      setBusy(false);
      if (ok) {
        setPassphrase('');
        setConfirmPassphrase('');
      }
      return;
    }

    if (!passphrase) {
      setLocalError('Enter your vault passphrase.');
      return;
    }
    setBusy(true);
    const ok = await onUnlock(passphrase, { autoLockMinutes, strictIdleLock });
    setBusy(false);
    if (ok) {
      setPassphrase('');
    }
  };

  const displayError = localError ?? error;

  return (
    <section className="jf-group-padded mx-auto max-w-md p-6">
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-2xl bg-[var(--jf-accent-soft)] text-[var(--jf-accent)]">
        <LockIcon className="h-5 w-5" />
      </div>
      <h2 className="text-lg font-semibold tracking-tight">
        {isSetup ? 'Create Your Local Encrypted Vault' : 'Unlock Your JobFit Vault'}
      </h2>
      <p className="jf-muted mt-1.5 text-xs leading-relaxed">
        {isSetup
          ? 'JobFit encrypts your Master Profile, resumes, and preferences locally using AES-GCM (PBKDF2-SHA256). Because there is no cloud account or backend, forgotten passphrases cannot be recovered.'
          : 'Enter your passphrase to decrypt your local profile, resumes, and preferences for this browser session.'}
      </p>

      <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 flex flex-col gap-3.5">
        <div className="flex flex-col gap-1">
          <label htmlFor="vault-passphrase" className="text-xs font-medium">
            {isSetup ? 'New Passphrase (minimum 12 characters)' : 'Vault Passphrase'}
          </label>
          <input
            id="vault-passphrase"
            type="password"
            autoComplete={isSetup ? 'new-password' : 'current-password'}
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            className="jf-input"
          />
        </div>

        {isSetup && (
          <div className="flex flex-col gap-1">
            <label htmlFor="vault-passphrase-confirm" className="text-xs font-medium">
              Confirm Passphrase
            </label>
            <input
              id="vault-passphrase-confirm"
              type="password"
              autoComplete="new-password"
              value={confirmPassphrase}
              onChange={(e) => setConfirmPassphrase(e.target.value)}
              className="jf-input"
            />
          </div>
        )}

        <div className="flex flex-col gap-3 rounded-xl bg-[var(--jf-surface-subtle)] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="vault-autolock" className="text-xs font-medium">
              Auto-lock after
            </label>
            <select
              id="vault-autolock"
              value={autoLockMinutes}
              onChange={(e) => setAutoLockMinutes(Number(e.target.value))}
              className="jf-input w-auto py-1 text-xs"
            >
              {AUTOLOCK_OPTIONS.map((mins) => (
                <option key={mins} value={mins}>
                  {mins} minutes
                </option>
              ))}
            </select>
          </div>

          <label className="jf-muted flex items-start gap-2 text-xs">
            <input
              type="checkbox"
              checked={strictIdleLock}
              onChange={(e) => setStrictIdleLock(e.target.checked)}
              className="mt-0.5 rounded"
            />
            <span>
              <strong className="text-[var(--jf-fg)]">Strict idle lock:</strong> Lock immediately
              when your computer sleeps or goes idle.
            </span>
          </label>
        </div>

        {displayError && (
          <div
            role="alert"
            className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
          >
            {displayError}
          </div>
        )}

        <button
          type="submit"
          disabled={busy}
          className="jf-btn-primary mt-1 w-full px-4 py-2.5 text-sm"
        >
          {busy
            ? isSetup
              ? 'Deriving Key & Initializing Vault...'
              : 'Unlocking Vault...'
            : isSetup
              ? 'Create Encrypted Vault'
              : 'Unlock Vault'}
        </button>
      </form>
    </section>
  );
}
