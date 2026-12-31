import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  createEncryptedBackupExport,
  createPlaintextBackupExport,
  deleteAllUserData,
  importPlaintextBackupJson,
  MAX_IMPORT_BYTES,
} from '../../application/profile-service';
import { rotatePassphrase, type VaultStatus } from '../../application/vault-service';
import {
  ALL_HTTPS_ORIGIN,
  hasAllHttpsPermission,
  hasSupportedJobBoardsPermission,
  requestAllHttpsPermission,
  requestSupportedJobBoardsPermission,
  revokeOptionalOrigins,
  SUPPORTED_JOB_BOARD_ORIGINS,
} from '../../browser/permissions/site-permissions';
import { InfoHint } from '../../components/InfoHint';

interface PrivacyDataPanelProps {
  vaultStatus: VaultStatus;
  onLock: () => Promise<void>;
  onDataMutated: () => Promise<void>;
  onWiped: () => Promise<void>;
}

function downloadJsonFile(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function PrivacyDataPanel({
  vaultStatus,
  onLock,
  onDataMutated,
  onWiped,
}: PrivacyDataPanelProps) {
  const [currentPass, setCurrentPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmNewPass, setConfirmNewPass] = useState('');
  const [plaintextConfirmed, setPlaintextConfirmed] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [boardsGranted, setBoardsGranted] = useState(false);
  const [allHttpsGranted, setAllHttpsGranted] = useState(false);

  const refreshSitePermissions = async () => {
    const [boards, allHttps] = await Promise.all([
      hasSupportedJobBoardsPermission(),
      hasAllHttpsPermission(),
    ]);
    setBoardsGranted(boards);
    setAllHttpsGranted(allHttps);
  };

  useEffect(() => {
    void refreshSitePermissions();
  }, []);

  const handleToggleBoards = () => {
    if (boardsGranted) {
      void revokeOptionalOrigins(SUPPORTED_JOB_BOARD_ORIGINS).then(async () => {
        await refreshSitePermissions();
        setFeedback({ kind: 'ok', text: 'Revoked 1-click access for the 18 major job boards.' });
      });
    } else {
      void requestSupportedJobBoardsPermission().then(async (ok) => {
        await refreshSitePermissions();
        if (ok) {
          setFeedback({
            kind: 'ok',
            text: 'Enabled 1-click access on all 18 supported job boards & ATS platforms.',
          });
        }
      });
    }
  };

  const handleToggleAllHttps = () => {
    if (allHttpsGranted) {
      void revokeOptionalOrigins([ALL_HTTPS_ORIGIN]).then(async () => {
        await refreshSitePermissions();
        setFeedback({ kind: 'ok', text: 'Revoked optional access for all HTTPS career sites.' });
      });
    } else {
      void requestAllHttpsPermission().then(async (ok) => {
        await refreshSitePermissions();
        if (ok) {
          setFeedback({
            kind: 'ok',
            text: 'Enabled optional 1-click access on all HTTPS career sites.',
          });
        }
      });
    }
  };

  const handlePassphraseChange = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setFeedback(null);
    if (!currentPass) {
      setFeedback({ kind: 'error', text: 'Enter your current vault passphrase.' });
      return;
    }
    if (newPass.trim().length === 0 || newPass.length < 12) {
      setFeedback({ kind: 'error', text: 'New passphrase must be at least 12 characters.' });
      return;
    }
    if (newPass !== confirmNewPass) {
      setFeedback({ kind: 'error', text: 'New passphrases do not match.' });
      return;
    }
    setBusy(true);
    const res = await rotatePassphrase(currentPass, newPass);
    setBusy(false);
    if (res.ok) {
      setCurrentPass('');
      setNewPass('');
      setConfirmNewPass('');
      setFeedback({
        kind: 'ok',
        text: 'Vault passphrase rotated atomically (DEK re-wrapped with fresh salt).',
      });
    } else {
      setFeedback({ kind: 'error', text: res.error });
    }
  };

  const handleExportEncrypted = async (): Promise<void> => {
    setFeedback(null);
    setBusy(true);
    try {
      const res = await createEncryptedBackupExport();
      if (res.ok) {
        downloadJsonFile(
          `jobfit-encrypted-backup-${new Date().toISOString().slice(0, 10)}.vault.json`,
          res.data,
        );
        setFeedback({
          kind: 'ok',
          text: 'Encrypted backup downloaded (credentials are excluded by design).',
        });
      } else {
        setFeedback({ kind: 'error', text: res.error });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleExportPlaintext = async (): Promise<void> => {
    if (!plaintextConfirmed) return;
    setFeedback(null);
    setBusy(true);
    try {
      const res = await createPlaintextBackupExport();
      if (res.ok) {
        downloadJsonFile(
          `jobfit-plaintext-export-${new Date().toISOString().slice(0, 10)}.json`,
          res.data,
        );
        setPlaintextConfirmed(false);
        setFeedback({
          kind: 'ok',
          text: 'Decrypted JSON export downloaded. Store or delete this file carefully.',
        });
      } else {
        setFeedback({ kind: 'error', text: res.error });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.size > MAX_IMPORT_BYTES) {
      setFeedback({ kind: 'error', text: 'Import rejected: file exceeds the 10 MB size limit.' });
      return;
    }

    setFeedback(null);
    setBusy(true);
    try {
      const text = await file.text();
      const res = await importPlaintextBackupJson(text);
      if (res.ok) {
        await onDataMutated();
        setFeedback({
          kind: 'ok',
          text: `Imported verified backup (${res.data.resumes.length} resumes, profile, preferences).`,
        });
      } else {
        setFeedback({ kind: 'error', text: `Import rejected: ${res.error}` });
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to read selected file.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleWipeAll = async (): Promise<void> => {
    if (deleteConfirmText !== 'DELETE') return;
    setBusy(true);
    const res = await deleteAllUserData();
    setBusy(false);
    if (res.ok) {
      setDeleteConfirmText('');
      await onWiped();
    } else {
      setFeedback({ kind: 'error', text: res.error });
    }
  };

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      {/* Optional Site Access Permissions (Zero <all_urls> by default; revocable anytime) */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center gap-1.5 px-1">
          <h3 className="jf-muted text-xs font-semibold uppercase tracking-wide">
            Site Access Permissions
          </h3>
          <InfoHint label="About site access permissions">
            JobFit never reads webpages in the background. Even when you enable optional 1-click
            site access, JobFit only injects its page agent when you explicitly click Analyze or
            Scan. You can revoke any optional permission here at any time.
          </InfoHint>
        </div>
        <div className="jf-group divide-y jf-divider text-xs">
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <div className="font-semibold">18 Major Job Boards &amp; ATS Platforms</div>
              <div className="jf-muted mt-0.5">
                1-click access across Workday, Greenhouse, Lever, Ashby, LinkedIn, Indeed,
                SmartRecruiters, Workable, Rippling, BambooHR, iCIMS, Taleo, Jobvite, and more.
              </div>
            </div>
            <button
              type="button"
              onClick={handleToggleBoards}
              className={
                boardsGranted
                  ? 'jf-btn-secondary shrink-0 px-3 py-1.5 text-xs'
                  : 'jf-btn-primary shrink-0 px-3 py-1.5 text-xs'
              }
            >
              {boardsGranted ? 'Revoke' : 'Enable'}
            </button>
          </div>
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <div className="font-semibold">All HTTPS Career Sites (Optional)</div>
              <div className="jf-muted mt-0.5">
                Eliminates per-site browser prompts on custom company career domains. Off by
                default.
              </div>
            </div>
            <button
              type="button"
              onClick={handleToggleAllHttps}
              className={
                allHttpsGranted
                  ? 'jf-btn-secondary shrink-0 px-3 py-1.5 text-xs'
                  : 'jf-btn-primary shrink-0 px-3 py-1.5 text-xs'
              }
            >
              {allHttpsGranted ? 'Revoke' : 'Enable'}
            </button>
          </div>
        </div>
      </section>
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-1.5">
            <h2 className="text-lg font-semibold tracking-tight">Privacy &amp; Vault</h2>
            <InfoHint label="About local vault encryption">
              All personal data is encrypted locally with AES-GCM (auto-lock:{' '}
              {vaultStatus.autoLockMinutes}m
              {vaultStatus.strictIdleLock ? ', strict idle lock ON' : ''}). API keys live in an
              isolated store and are never included in backups.
            </InfoHint>
          </div>
          <p className="jf-muted mt-0.5 text-sm">
            Manage encrypted backups, vault passphrase, and local data deletion.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void onLock()}
          className="jf-btn-secondary shrink-0 px-3 py-1.5 text-xs"
        >
          Lock Vault Now
        </button>
      </div>

      {feedback && (
        <div
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-xl px-3.5 py-2.5 text-xs ${
            feedback.kind === 'ok'
              ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
              : 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Backup, Export & Import */}
      <section className="jf-group divide-y jf-divider text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-medium">Encrypted Backup (.vault.json)</span>
            <InfoHint label="About encrypted backup">
              Exports AES-GCM ciphertext records only. Provider credentials and API keys are
              excluded by design.
            </InfoHint>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleExportEncrypted()}
            className="jf-btn-primary px-3 py-1.5 text-xs"
          >
            Export Encrypted
          </button>
        </div>

        <div className="flex flex-col gap-2 px-4 py-3.5">
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-medium">Plaintext JSON Export</span>
            <InfoHint label="About plaintext export">
              Downloads readable, unencrypted JSON of your profile, resumes, preferences, and
              tracker history. Store or delete carefully.
            </InfoHint>
          </div>
          <label className="flex cursor-pointer items-start gap-2 text-amber-800 dark:text-amber-300">
            <input
              type="checkbox"
              checked={plaintextConfirmed}
              onChange={(e) => setPlaintextConfirmed(e.target.checked)}
              className="mt-0.5 shrink-0"
            />
            <span>I understand this file contains unencrypted personal data.</span>
          </label>
          <button
            type="button"
            disabled={!plaintextConfirmed || busy}
            onClick={() => void handleExportPlaintext()}
            className="jf-btn-secondary self-start px-3 py-1.5 text-xs text-amber-900 dark:text-amber-200"
          >
            Download Plaintext JSON
          </button>
        </div>

        <div className="flex flex-col gap-2 px-4 py-3.5">
          <div className="flex items-center gap-1.5">
            <label htmlFor="import-json-file" className="text-sm font-medium">
              Import Plaintext JSON Backup
            </label>
            <InfoHint label="About JSON import">
              Validated strictly with Zod schemas (10 MB max); malformed or unsafe files are
              rejected automatically.
            </InfoHint>
          </div>
          <input
            id="import-json-file"
            type="file"
            accept="application/json,.json"
            disabled={busy}
            onChange={(e) => void handleImportFile(e)}
            className="block text-xs"
          />
        </div>
      </section>

      {/* Change Passphrase */}
      <form
        onSubmit={(e) => void handlePassphraseChange(e)}
        className="jf-group-padded flex flex-col gap-3"
      >
        <h3 className="text-sm font-semibold">Change Vault Passphrase</h3>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <input
            aria-label="Current passphrase"
            type="password"
            autoComplete="current-password"
            placeholder="Current passphrase"
            value={currentPass}
            onChange={(e) => setCurrentPass(e.target.value)}
            className="jf-input text-xs"
          />
          <input
            aria-label="New passphrase"
            type="password"
            autoComplete="new-password"
            placeholder="New (12+ chars)"
            value={newPass}
            onChange={(e) => setNewPass(e.target.value)}
            className="jf-input text-xs"
          />
          <input
            aria-label="Confirm new passphrase"
            type="password"
            autoComplete="new-password"
            placeholder="Confirm new"
            value={confirmNewPass}
            onChange={(e) => setConfirmNewPass(e.target.value)}
            className="jf-input text-xs"
          />
        </div>
        <button
          type="submit"
          disabled={busy}
          className="jf-btn-secondary self-start px-3.5 py-1.5 text-xs"
        >
          Update Passphrase
        </button>
      </form>

      {/* Danger Zone */}
      <section className="jf-group-padded flex flex-col gap-2.5 bg-rose-500/8">
        <h3 className="text-sm font-semibold text-rose-700 dark:text-rose-300">
          Delete All Local Data
        </h3>
        <p className="text-xs text-rose-700 dark:text-rose-300">
          Permanently erases your vault, Master Profile, resumes, preferences, and settings. Type{' '}
          <strong>DELETE</strong> to confirm.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            aria-label="Type DELETE to confirm"
            placeholder="Type DELETE"
            value={deleteConfirmText}
            onChange={(e) => setDeleteConfirmText(e.target.value)}
            className="jf-input w-40 py-1.5 text-xs"
          />
          <button
            type="button"
            disabled={deleteConfirmText !== 'DELETE' || busy}
            onClick={() => void handleWipeAll()}
            className="rounded-lg bg-rose-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-600 disabled:opacity-40"
          >
            Permanently Delete Everything
          </button>
        </div>
      </section>
    </div>
  );
}
