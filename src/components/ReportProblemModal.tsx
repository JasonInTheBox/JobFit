import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildDiagnosticMarkdown,
  buildGitHubBugReportUrl,
  buildPlaintextReportForClipboard,
  ISSUE_CATEGORY_LABELS,
  summarizeBrowserInfo,
  type IssueReportCategory,
  type SafeDiagnosticContext,
} from '../utils/issue-report';
import { BugIcon, CheckIcon, CopyIcon, ExternalLinkIcon, XIcon } from './Icons';

export interface ReportProblemModalProps {
  open: boolean;
  onClose: () => void;
  surface: SafeDiagnosticContext['surface'];
  defaultCategory?: IssueReportCategory;
  aiProviderMode?: string;
  platform?: string;
  siteHostname?: string;
  errorCode?: string;
}

const ALL_CATEGORIES: readonly IssueReportCategory[] = [
  'job_fit',
  'autofill',
  'resume_import',
  'ai_providers',
  'tracker',
  'ui_vault',
  'other',
];

function getExtensionVersion(): string {
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime?.getManifest) {
      return chrome.runtime.getManifest().version || '0.1.0';
    }
  } catch {
    // Fallback outside extension context
  }
  return '0.1.0';
}

export function ReportProblemModal({
  open,
  onClose,
  surface,
  defaultCategory = 'other',
  aiProviderMode,
  platform,
  siteHostname,
  errorCode,
}: ReportProblemModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [category, setCategory] = useState<IssueReportCategory>(defaultCategory);
  const [summary, setSummary] = useState('');
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCategory(defaultCategory);
    setSummary('');
    setIncludeDiagnostics(true);
    setCopied(false);
    setCopyError(null);
  }, [open, defaultCategory]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Accessible Escape dismissal, initial focus, Tab focus trap, and focus restoration.
  useEffect(() => {
    if (!open) {
      if (prevFocusRef.current) {
        prevFocusRef.current.focus();
        prevFocusRef.current = null;
      }
      return;
    }

    prevFocusRef.current = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    const focusables = dialog?.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    focusables?.[0]?.focus();

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onClose();
        return;
      }
      if (ev.key === 'Tab' && dialog) {
        const items = Array.from(
          dialog.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (items.length === 0) return;
        const first = items[0]!;
        const last = items[items.length - 1]!;
        if (ev.shiftKey && document.activeElement === first) {
          ev.preventDefault();
          last.focus();
        } else if (!ev.shiftKey && document.activeElement === last) {
          ev.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  const diagnostics = useMemo<SafeDiagnosticContext>(
    () => ({
      surface,
      extensionVersion: getExtensionVersion(),
      browserInfo:
        typeof navigator !== 'undefined' ? summarizeBrowserInfo(navigator.userAgent) : 'Chromium',
      aiProviderMode,
      platform,
      siteHostname,
      errorCode,
    }),
    [surface, aiProviderMode, platform, siteHostname, errorCode],
  );

  const diagnosticsPreview = useMemo(() => buildDiagnosticMarkdown(diagnostics), [diagnostics]);

  const githubUrl = useMemo(
    () =>
      buildGitHubBugReportUrl({
        category,
        summary,
        includeDiagnostics,
        diagnostics,
      }),
    [category, summary, includeDiagnostics, diagnostics],
  );

  if (!open) return null;

  const handleCopy = (): void => {
    setCopyError(null);
    const text = buildPlaintextReportForClipboard({
      category,
      summary,
      includeDiagnostics,
      diagnostics,
    });
    if (!navigator.clipboard?.writeText) {
      setCopyError('Clipboard unavailable in this browser context.');
      return;
    }
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(true);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => {
        setCopyError('Unable to copy diagnostics to clipboard.');
      });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3.5 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-problem-modal-title"
        className="jf-group w-full max-w-md shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 border-b jf-divider px-4 py-3.5">
          <div className="flex items-center gap-2">
            <BugIcon className="h-4 w-4 text-[var(--jf-accent)]" />
            <h3 id="report-problem-modal-title" className="text-sm font-semibold">
              Report a Problem
            </h3>
          </div>
          <button
            type="button"
            aria-label="Close report dialog"
            onClick={onClose}
            className="jf-icon-btn"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col gap-3 px-4 py-3.5 text-xs">
          <p className="jf-muted leading-relaxed">
            Opens a pre-filled GitHub Issue on the JobFit repository. Nothing is sent until you
            review and submit it on GitHub.
          </p>

          <label className="flex flex-col gap-1">
            <span className="font-medium">Area</span>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as IssueReportCategory)}
              className="jf-input py-1.5 text-xs"
            >
              {ALL_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {ISSUE_CATEGORY_LABELS[cat]}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-medium">Short Summary (optional)</span>
            <input
              maxLength={120}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="e.g. Workday date field skipped on step 2"
              className="jf-input py-1.5 text-xs"
            />
          </label>

          <label className="flex cursor-pointer items-center gap-2 font-medium">
            <input
              type="checkbox"
              checked={includeDiagnostics}
              onChange={(e) => setIncludeDiagnostics(e.target.checked)}
            />
            <span>Include safe non-PII diagnostics</span>
          </label>

          {includeDiagnostics && (
            <div className="flex flex-col gap-1.5">
              <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap rounded-xl bg-[var(--jf-surface-subtle)] p-2.5 font-mono text-[11px] leading-relaxed">
                {diagnosticsPreview}
              </pre>
              <p className="jf-muted text-[11px] leading-snug">
                Privacy guarantee: Never includes your profile, resume, job text, full URLs, or API
                keys.
              </p>
            </div>
          )}

          {copyError && (
            <p role="alert" className="text-rose-600 dark:text-rose-400">
              {copyError}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t jf-divider px-4 py-3">
          <button
            type="button"
            onClick={handleCopy}
            className="jf-btn-secondary px-3 py-1.5 text-xs"
          >
            {copied ? (
              <CheckIcon className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <CopyIcon className="h-3.5 w-3.5" />
            )}
            <span>{copied ? 'Copied' : 'Copy Diagnostics'}</span>
          </button>
          <a
            href={githubUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => onClose()}
            className="jf-btn-primary px-3.5 py-1.5 text-xs"
          >
            <span>Open on GitHub</span>
            <ExternalLinkIcon className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>
    </div>
  );
}
