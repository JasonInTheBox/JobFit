import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_AI_CONFIG,
  type AIAvailabilityResult,
  type AIProviderConfig,
  type AIProviderId,
} from '../../ai/schemas';
import {
  checkHasAICredential,
  clearAICredential,
  DEFAULT_COMPANION_ENDPOINT,
  DEFAULT_GEMINI_BASE_URL,
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENAI_COMPATIBLE_BASE_URL,
  getAIConfig,
  getNormalizedEndpointOrigin,
  getRequiredEndpointOriginPattern,
  hasEndpointHostPermission,
  isRemoteDirectCloudConfig,
  requestEndpointHostPermission,
  saveAIConfig,
  saveAICredential,
  testAIConnection,
} from '../../application/ai-service';
import { subscribeExtensionSettings } from '../../application/settings-service';
import { AlertTriangleIcon, XIcon } from '../../components/Icons';
import { InfoHint } from '../../components/InfoHint';

const PROVIDER_OPTIONS: Array<{
  id: AIProviderId;
  label: string;
  shortDesc: string;
  defaultModel: string;
  defaultEndpoint?: string;
}> = [
  {
    id: 'disabled',
    label: 'Disabled (Local Only)',
    shortDesc: '100% offline deterministic & hybrid scoring.',
    defaultModel: 'gemini-2.5-flash',
  },
  {
    id: 'chrome_builtin',
    label: 'Chrome Built-in AI',
    shortDesc: 'On-device LanguageModel API; no API key required.',
    defaultModel: 'chrome-on-device',
  },
  {
    id: 'ollama_local',
    label: 'Ollama (Local — No API Key)',
    shortDesc: '100% private local models via http://127.0.0.1:11434.',
    defaultModel: 'llama3.2',
    defaultEndpoint: DEFAULT_OLLAMA_BASE_URL,
  },
  {
    id: 'local_companion',
    label: 'Local Companion Gateway (Recommended BYOK)',
    shortDesc: 'Keeps Gemini, OpenAI, or Anthropic Claude keys outside Chrome via localhost.',
    defaultModel: 'gemini-2.5-flash',
    defaultEndpoint: DEFAULT_COMPANION_ENDPOINT,
  },
  {
    id: 'gemini_direct',
    label: 'Google Gemini (Direct BYOK)',
    shortDesc: 'Calls Gemini directly from the extension service worker.',
    defaultModel: 'gemini-2.5-flash',
    defaultEndpoint: DEFAULT_GEMINI_BASE_URL,
  },
  {
    id: 'openai_direct',
    label: 'OpenAI (Direct BYOK)',
    shortDesc: 'Calls OpenAI directly from the extension service worker.',
    defaultModel: 'gpt-4o-mini',
    defaultEndpoint: DEFAULT_OPENAI_BASE_URL,
  },
  {
    id: 'openai_compatible',
    label: 'OpenAI-Compatible Endpoint (Custom / LM Studio / vLLM)',
    shortDesc:
      'Connect to local loopback servers (no key needed) or HTTPS gateways (OpenRouter, Groq).',
    defaultModel: 'local-model',
    defaultEndpoint: DEFAULT_OPENAI_COMPATIBLE_BASE_URL,
  },
];

export function AIProviderSettings() {
  const mountedRef = useRef(true);
  const auxGenRef = useRef(0);
  const lastPermOriginRef = useRef<string | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const [config, setConfig] = useState<AIProviderConfig>(DEFAULT_AI_CONFIG);
  const [loading, setLoading] = useState(true);
  const [hasCred, setHasCred] = useState(false);
  const [secretInput, setSecretInput] = useState('');
  const [hasPermission, setHasPermission] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Deferred Direct-Browser Risk Disclosure Modal (Q6)
  const [pendingConsentAction, setPendingConsentAction] = useState<'save_secret' | 'test' | null>(
    null,
  );
  const [modalConsentChecked, setModalConsentChecked] = useState(false);

  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<AIAvailabilityResult | null>(null);

  const refreshAuxStatus = useCallback(async (cfg: AIProviderConfig) => {
    const gen = ++auxGenRef.current;
    const providerId = cfg.providerId;
    const boundOrigin =
      providerId === 'openai_compatible'
        ? (getNormalizedEndpointOrigin(cfg) ?? undefined)
        : undefined;
    const pattern = getRequiredEndpointOriginPattern(cfg);
    const [credExists, permGranted] = await Promise.all([
      providerId === 'local_companion' ||
      providerId === 'gemini_direct' ||
      providerId === 'openai_direct' ||
      providerId === 'openai_compatible'
        ? checkHasAICredential(providerId, boundOrigin)
        : Promise.resolve(false),
      hasEndpointHostPermission(cfg),
    ]);
    if (!mountedRef.current || auxGenRef.current !== gen) return;
    lastPermOriginRef.current = pattern;
    setHasCred(credExists);
    setHasPermission(permGranted);
  }, []);

  // Accessible modal focus management, Escape dismissal, and Tab focus trapping (L2)
  useEffect(() => {
    if (!pendingConsentAction) {
      if (prevFocusRef.current) {
        prevFocusRef.current.focus();
        prevFocusRef.current = null;
      }
      return;
    }
    prevFocusRef.current = document.activeElement as HTMLElement | null;
    const dialog = modalRef.current;
    const focusables = dialog?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    focusables?.[0]?.focus();

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        setPendingConsentAction(null);
        return;
      }
      if (ev.key === 'Tab' && dialog) {
        const items = Array.from(
          dialog.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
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
  }, [pendingConsentAction]);

  useEffect(() => {
    mountedRef.current = true;
    void getAIConfig().then(async (loaded) => {
      if (!mountedRef.current) return;
      setConfig(loaded);
      await refreshAuxStatus(loaded);
      if (mountedRef.current) setLoading(false);
    });
    const unsub = subscribeExtensionSettings((next) => {
      if (!mountedRef.current) return;
      setConfig((prev) =>
        prev.autoEnhanceJobFit !== next.aiConfig.autoEnhanceJobFit ||
        prev.autoClassifyAutofillFields !== next.aiConfig.autoClassifyAutofillFields
          ? {
              ...prev,
              autoEnhanceJobFit: next.aiConfig.autoEnhanceJobFit,
              autoClassifyAutofillFields: next.aiConfig.autoClassifyAutofillFields,
            }
          : prev,
      );
    });
    return () => {
      mountedRef.current = false;
      unsub();
    };
  }, [refreshAuxStatus]);

  const isDirectCloud = isRemoteDirectCloudConfig(config);
  const needsCredential =
    config.providerId === 'local_companion' ||
    config.providerId === 'openai_compatible' ||
    isDirectCloud;
  const originPattern = getRequiredEndpointOriginPattern(config);

  const handleProviderChange = (nextId: AIProviderId) => {
    const meta = PROVIDER_OPTIONS.find((p) => p.id === nextId);
    const nextConfig: AIProviderConfig = {
      ...config,
      providerId: nextId,
      enabled: nextId !== 'disabled',
      // Reset direct-browser consent whenever switching to a different provider (H2).
      directBrowserRiskAcknowledged:
        nextId === config.providerId ? config.directBrowserRiskAcknowledged : false,
      autoEnhanceJobFit: nextId === 'disabled' ? false : config.autoEnhanceJobFit,
      autoClassifyAutofillFields: nextId === 'disabled' ? false : config.autoClassifyAutofillFields,
      model: meta?.defaultModel ?? config.model,
      endpointUrl: meta?.defaultEndpoint,
    };
    setConfig(nextConfig);
    setHasPermission(!getRequiredEndpointOriginPattern(nextConfig));
    setSecretInput('');
    setTestResult(null);
    setStatusMessage(null);
    setErrorMessage(null);
    void refreshAuxStatus(nextConfig);
  };

  const handleSaveConfig = async () => {
    setBusy(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const res = await saveAIConfig(config);
      if (!mountedRef.current) return;
      if (res.ok) {
        setConfig(res.data);
        setStatusMessage('AI provider settings saved.');
        await refreshAuxStatus(res.data);
      } else {
        setErrorMessage(res.error);
      }
    } catch (err) {
      if (mountedRef.current) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to save AI settings.');
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const executeSaveCredential = async (overrideConfig?: AIProviderConfig) => {
    const targetCfg = overrideConfig ?? config;
    if (
      targetCfg.providerId === 'disabled' ||
      targetCfg.providerId === 'chrome_builtin' ||
      targetCfg.providerId === 'ollama_local'
    ) {
      return;
    }
    if (!secretInput.trim()) return;
    setBusy(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      if (overrideConfig) {
        const cfgRes = await saveAIConfig(overrideConfig);
        if (!mountedRef.current) return;
        if (!cfgRes.ok) {
          setErrorMessage(cfgRes.error);
          return;
        }
        setConfig(cfgRes.data);
      }
      const boundOrigin =
        targetCfg.providerId === 'openai_compatible'
          ? (getNormalizedEndpointOrigin(targetCfg) ?? undefined)
          : undefined;
      const res = await saveAICredential(targetCfg.providerId, secretInput, boundOrigin);
      if (!mountedRef.current) return;
      if (res.ok) {
        setSecretInput('');
        setHasCred(true);
        setStatusMessage('Credential encrypted and stored in your local vault.');
      } else {
        setErrorMessage(res.error);
      }
    } catch (err) {
      if (mountedRef.current) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Failed to save encrypted credential.',
        );
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleSaveCredentialClick = () => {
    if (!secretInput.trim()) return;
    if (isDirectCloud && !config.directBrowserRiskAcknowledged) {
      setModalConsentChecked(false);
      setPendingConsentAction('save_secret');
      return;
    }
    void executeSaveCredential();
  };

  const handleClearCredential = async () => {
    if (
      config.providerId === 'disabled' ||
      config.providerId === 'chrome_builtin' ||
      config.providerId === 'ollama_local'
    ) {
      return;
    }
    setBusy(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const res = await clearAICredential(config.providerId);
      if (!mountedRef.current) return;
      if (res.ok) {
        setHasCred(false);
        setTestResult(null);
        setStatusMessage('Stored credential removed from vault.');
      } else {
        setErrorMessage(res.error);
      }
    } catch (err) {
      if (mountedRef.current) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to remove credential.');
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleGrantPermission = async () => {
    setErrorMessage(null);
    try {
      const granted = await requestEndpointHostPermission(config);
      if (!mountedRef.current) return;
      lastPermOriginRef.current = getRequiredEndpointOriginPattern(config);
      setHasPermission(granted);
      if (granted) setStatusMessage('Endpoint host permission granted.');
      else setErrorMessage('Endpoint host permission was declined.');
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorMessage(err instanceof Error ? err.message : 'Failed to request host permission.');
    }
  };

  const executeTestConnection = async (overrideConfig?: AIProviderConfig) => {
    const targetCfg = overrideConfig ?? config;
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    setTestResult(null);

    try {
      const targetPattern = getRequiredEndpointOriginPattern(targetCfg);
      const permissionMayBeStale = targetPattern !== lastPermOriginRef.current;
      if (targetPattern && (!hasPermission || permissionMayBeStale)) {
        const granted = await requestEndpointHostPermission(targetCfg);
        if (!mountedRef.current) return;
        lastPermOriginRef.current = targetPattern;
        setHasPermission(granted);
        if (!granted) {
          setErrorMessage(
            'Endpoint host permission was declined. Allow access to this endpoint to connect.',
          );
          return;
        }
      }

      if (
        secretInput.trim() &&
        (targetCfg.providerId === 'local_companion' ||
          targetCfg.providerId === 'gemini_direct' ||
          targetCfg.providerId === 'openai_direct' ||
          targetCfg.providerId === 'openai_compatible')
      ) {
        const boundOrigin =
          targetCfg.providerId === 'openai_compatible'
            ? (getNormalizedEndpointOrigin(targetCfg) ?? undefined)
            : undefined;
        const credSaved = await saveAICredential(targetCfg.providerId, secretInput, boundOrigin);
        if (!mountedRef.current) return;
        if (!credSaved.ok) {
          setErrorMessage(credSaved.error);
          return;
        }
        setSecretInput('');
        setHasCred(true);
      }

      const saved = await saveAIConfig(targetCfg);
      if (!mountedRef.current) return;
      if (!saved.ok) {
        setErrorMessage(saved.error);
        return;
      }
      setConfig(saved.data);

      const res = await testAIConnection();
      if (!mountedRef.current) return;
      if (res.ok) {
        setTestResult(res.data);
        // When Local Companion reports a different upstream default model (e.g. Anthropic Claude),
        // sync the saved model so subsequent analysis/draft calls match the configured upstream (M9).
        if (
          saved.data.providerId === 'local_companion' &&
          res.data.state === 'available' &&
          res.data.model &&
          res.data.model !== saved.data.model
        ) {
          const synced = await saveAIConfig({ ...saved.data, model: res.data.model });
          if (mountedRef.current && synced.ok) {
            setConfig(synced.data);
          }
        }
      } else {
        setErrorMessage(res.error);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorMessage(err instanceof Error ? err.message : 'Failed to test AI connection.');
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleTestConnectionClick = () => {
    if (isDirectCloud && !config.directBrowserRiskAcknowledged) {
      setModalConsentChecked(false);
      setPendingConsentAction('test');
      return;
    }
    void executeTestConnection();
  };

  const handleConfirmSecurityModal = () => {
    if (!modalConsentChecked || !pendingConsentAction) return;
    const action = pendingConsentAction;
    const updatedCfg: AIProviderConfig = { ...config, directBrowserRiskAcknowledged: true };
    setConfig(updatedCfg);
    setPendingConsentAction(null);
    if (action === 'save_secret') {
      void executeSaveCredential(updatedCfg);
    } else {
      void executeTestConnection(updatedCfg);
    }
  };

  if (loading) {
    return <p className="jf-muted text-sm">Loading AI provider settings...</p>;
  }

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <div>
        <div className="flex items-center gap-1.5">
          <h2 className="text-lg font-semibold tracking-tight">AI Providers</h2>
          <InfoHint label="About optional AI providers">
            JobFit works 100% locally without AI. Enabling a provider adds optional Level 3
            requirement reasoning, unmatched field classification, and grounded answer/bullet
            drafting. Personal contact details are automatically redacted before external requests,
            and JobFit never silently switches providers on failure.
          </InfoHint>
        </div>
        <p className="jf-muted mt-0.5 text-sm">
          Optional on-device or Bring-Your-Own-Key (BYOK) reasoning.
        </p>
      </div>

      {/* Provider Mode — Clean Grouped List */}
      <fieldset className="flex flex-col gap-1.5">
        <legend className="jf-muted px-1 pb-1 text-xs font-semibold uppercase tracking-wide">
          Provider Mode
        </legend>
        <div className="jf-group divide-y jf-divider">
          {PROVIDER_OPTIONS.map((opt) => {
            const active = config.providerId === opt.id;
            return (
              <label
                key={opt.id}
                className={`flex cursor-pointer items-start gap-3 px-4 py-3 text-xs transition-colors ${
                  active
                    ? 'bg-[var(--jf-accent-soft)]/60'
                    : 'hover:bg-[var(--jf-surface-subtle)]/60'
                }`}
              >
                <input
                  type="radio"
                  name="ai-provider-id"
                  disabled={busy}
                  checked={active}
                  onChange={() => handleProviderChange(opt.id)}
                  className="mt-0.5 shrink-0"
                />
                <div className="min-w-0">
                  <div className="font-semibold">{opt.label}</div>
                  <div className="jf-muted mt-0.5">{opt.shortDesc}</div>
                </div>
              </label>
            );
          })}
        </div>
      </fieldset>

      {config.providerId !== 'disabled' && (
        <>
          {/* Behavior Toggles */}
          <div className="jf-group divide-y jf-divider text-xs">
            <label className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3">
              <span className="font-medium">Enable AI actions in Side Panel</span>
              <input
                type="checkbox"
                checked={config.enabled}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    enabled: e.target.checked,
                    autoEnhanceJobFit: e.target.checked ? config.autoEnhanceJobFit : false,
                    autoClassifyAutofillFields: e.target.checked
                      ? config.autoClassifyAutofillFields
                      : false,
                  })
                }
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3">
              <span className="flex items-center gap-1.5">
                <span className="font-medium">Auto-run AI reasoning on Analyze</span>
                <InfoHint label="About Auto-run AI">
                  Automatically chains AI requirement evaluation after local scoring whenever you
                  explicitly analyze a job. Sends PII-redacted excerpts only.
                </InfoHint>
              </span>
              <input
                type="checkbox"
                disabled={!config.enabled}
                checked={config.enabled && config.autoEnhanceJobFit}
                onChange={(e) => setConfig({ ...config, autoEnhanceJobFit: e.target.checked })}
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3">
              <span className="flex items-center gap-1.5">
                <span className="font-medium">Auto-classify unmatched fields on Scan</span>
                <InfoHint label="About Auto-classify Autofill Fields">
                  Automatically sends unmatched non-sensitive form field labels (never your profile
                  values) to your AI provider after scanning a form. AI-classified fields always
                  stay unchecked until you explicitly review and approve them.
                </InfoHint>
              </span>
              <input
                type="checkbox"
                disabled={!config.enabled}
                checked={config.enabled && config.autoClassifyAutofillFields}
                onChange={(e) =>
                  setConfig({ ...config, autoClassifyAutofillFields: e.target.checked })
                }
              />
            </label>
          </div>

          {/* Model, Endpoint & Encrypted Credential */}
          {config.providerId !== 'chrome_builtin' && (
            <section className="jf-group-padded flex flex-col gap-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-medium">Model</span>
                  <input
                    value={config.model}
                    onChange={(e) => setConfig({ ...config, model: e.target.value })}
                    placeholder={
                      config.providerId === 'ollama_local'
                        ? 'llama3.2'
                        : config.providerId === 'openai_direct'
                          ? 'gpt-4o-mini'
                          : config.providerId === 'openai_compatible'
                            ? 'local-model or openrouter model ID'
                            : 'gemini-2.5-flash'
                    }
                    className="jf-input text-xs"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-medium">
                    {config.providerId === 'local_companion'
                      ? 'Local Companion URL'
                      : config.providerId === 'ollama_local'
                        ? 'Local Ollama URL'
                        : config.providerId === 'openai_compatible'
                          ? 'Endpoint Base URL (Loopback HTTP or HTTPS)'
                          : 'API Base URL (HTTPS)'}
                  </span>
                  <input
                    value={config.endpointUrl ?? ''}
                    onChange={(e) => {
                      const prevOrigin = getNormalizedEndpointOrigin(config);
                      const candidate = { ...config, endpointUrl: e.target.value };
                      const nextOrigin = getNormalizedEndpointOrigin(candidate);
                      // Require fresh consent whenever changing to a different remote origin (H2).
                      const originChanged = Boolean(
                        nextOrigin && prevOrigin && nextOrigin !== prevOrigin,
                      );
                      const next: AIProviderConfig = {
                        ...candidate,
                        directBrowserRiskAcknowledged: originChanged
                          ? false
                          : config.directBrowserRiskAcknowledged,
                      };
                      setConfig(next);
                      setHasPermission(!getRequiredEndpointOriginPattern(next));
                      void refreshAuxStatus(next);
                    }}
                    placeholder={
                      config.providerId === 'local_companion'
                        ? DEFAULT_COMPANION_ENDPOINT
                        : config.providerId === 'ollama_local'
                          ? DEFAULT_OLLAMA_BASE_URL
                          : config.providerId === 'openai_compatible'
                            ? DEFAULT_OPENAI_COMPATIBLE_BASE_URL
                            : config.providerId === 'openai_direct'
                              ? DEFAULT_OPENAI_BASE_URL
                              : DEFAULT_GEMINI_BASE_URL
                    }
                    className="jf-input text-xs"
                  />
                </label>
              </div>

              {needsCredential && (
                <div className="flex flex-col gap-2 border-t jf-divider pt-3.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5">
                      <label htmlFor="ai-provider-credential" className="font-semibold">
                        {config.providerId === 'local_companion'
                          ? 'Companion Bearer Token'
                          : config.providerId === 'openai_compatible' && !isDirectCloud
                            ? 'API Key (Optional for Localhost)'
                            : 'Provider API Key'}
                      </label>
                      <InfoHint label="API key security note">
                        {isDirectCloud
                          ? 'Encrypted locally in an isolated IndexedDB credentials store and excluded from backups. Use a scoped key with spending limits—or use the Local Companion Gateway (companion/server.mjs) to keep keys completely outside Chrome.'
                          : 'Encrypted locally in an isolated IndexedDB credentials store and excluded from all backups.'}
                      </InfoHint>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        hasCred
                          ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                          : 'bg-[var(--jf-surface-subtle)] text-[var(--jf-fg-muted)]'
                      }`}
                    >
                      {hasCred ? 'Saved in vault' : 'Not saved'}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <input
                      id="ai-provider-credential"
                      type="password"
                      autoComplete="off"
                      value={secretInput}
                      onChange={(e) => setSecretInput(e.target.value)}
                      placeholder={
                        hasCred
                          ? 'Enter new secret to replace...'
                          : 'Paste bearer token or API key...'
                      }
                      className="jf-input flex-1 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busy || !secretInput.trim()}
                      onClick={handleSaveCredentialClick}
                      className="jf-btn-primary shrink-0 px-3 py-2 text-xs"
                    >
                      Save Secret
                    </button>
                    {hasCred && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleClearCredential()}
                        className="jf-btn-secondary shrink-0 px-2.5 py-2 text-xs text-rose-700 dark:text-rose-300"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              )}

              {originPattern && !hasPermission && (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-amber-500/12 px-3 py-2.5 text-xs text-amber-900 dark:text-amber-200">
                  <span className="min-w-0">
                    Host permission needed for <code>{originPattern}</code>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleGrantPermission()}
                    className="jf-btn-primary shrink-0 px-3 py-1 text-xs"
                  >
                    Grant Access
                  </button>
                </div>
              )}
            </section>
          )}

          {/* Advanced Parameters */}
          <div>
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="text-xs font-medium text-[var(--jf-accent-text)] hover:underline"
            >
              {showAdvanced ? 'Hide Advanced Parameters' : 'Advanced Parameters'}
            </button>
            {showAdvanced && (
              <div className="jf-group-padded mt-2 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                <label className="flex flex-col gap-1">
                  <span className="font-medium">Temperature</span>
                  <input
                    type="number"
                    min={0}
                    max={1}
                    step={0.05}
                    value={config.temperature}
                    onChange={(e) =>
                      setConfig({ ...config, temperature: Number(e.target.value) || 0 })
                    }
                    className="jf-input py-1.5 text-xs tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium">Max Tokens</span>
                  <input
                    type="number"
                    min={128}
                    max={8192}
                    step={256}
                    value={config.maxOutputTokens}
                    onChange={(e) =>
                      setConfig({ ...config, maxOutputTokens: Number(e.target.value) || 4096 })
                    }
                    className="jf-input py-1.5 text-xs tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium">Timeout (ms)</span>
                  <input
                    type="number"
                    min={3000}
                    max={120000}
                    step={1000}
                    value={config.timeoutMs}
                    onChange={(e) =>
                      setConfig({ ...config, timeoutMs: Number(e.target.value) || 30000 })
                    }
                    className="jf-input py-1.5 text-xs tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium">Retries (0–3)</span>
                  <input
                    type="number"
                    min={0}
                    max={3}
                    step={1}
                    value={config.maxRetries}
                    onChange={(e) =>
                      setConfig({ ...config, maxRetries: Number(e.target.value) || 0 })
                    }
                    className="jf-input py-1.5 text-xs tabular-nums"
                  />
                </label>
              </div>
            )}
          </div>
        </>
      )}

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleSaveConfig()}
          className="jf-btn-primary px-4 py-2 text-xs"
        >
          Save AI Settings
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={handleTestConnectionClick}
          className="jf-btn-secondary px-3.5 py-2 text-xs"
        >
          {busy ? 'Testing...' : 'Save & Test Connection'}
        </button>
      </div>

      {statusMessage && (
        <div
          role="status"
          className="rounded-xl bg-emerald-500/12 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-300"
        >
          {statusMessage}
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
        >
          {errorMessage}
        </div>
      )}

      {testResult && (
        <div
          role="status"
          className={`rounded-xl px-3.5 py-2.5 text-xs ${
            testResult.state === 'available'
              ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
              : 'bg-amber-500/12 text-amber-900 dark:text-amber-200'
          }`}
        >
          <div className="font-semibold">
            Connection Status: {testResult.state.replace('_', ' ').toUpperCase()} (
            {testResult.model})
          </div>
          <p className="mt-0.5">{testResult.message}</p>
        </div>
      )}

      {/* Deferred Direct-Browser Security Disclosure Modal (Q6) */}
      {pendingConsentAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPendingConsentAction(null);
          }}
        >
          <div
            ref={modalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="ai-security-modal-title"
            className="jf-group w-full max-w-md shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2 border-b jf-divider px-5 py-4">
              <div className="flex items-center gap-2">
                <AlertTriangleIcon className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                <h3 id="ai-security-modal-title" className="text-sm font-semibold">
                  Direct Browser API Key Notice
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close security notice"
                onClick={() => setPendingConsentAction(null)}
                className="jf-icon-btn"
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-col gap-3 px-5 py-4 text-xs leading-relaxed">
              <p className="jf-muted">
                AI providers recommend keeping long-lived API keys outside browser environments. For
                stronger isolation, you can run the bundled Local Companion Gateway (
                <code>companion/server.mjs</code>).
              </p>
              <p className="jf-muted">
                If you continue in direct browser mode, use a scoped API key with spending limits.
                Your key is encrypted inside JobFit&apos;s local vault and excluded from all
                backups.
              </p>
              <label className="flex cursor-pointer items-start gap-2 rounded-xl bg-[var(--jf-surface-subtle)] p-3 font-medium">
                <input
                  type="checkbox"
                  checked={modalConsentChecked}
                  onChange={(e) => setModalConsentChecked(e.target.checked)}
                  className="mt-0.5 shrink-0"
                />
                <span>
                  I understand and consent to sending PII-redacted job &amp; resume excerpts to this
                  provider when I trigger AI actions.
                </span>
              </label>
            </div>
            <div className="flex items-center justify-end gap-2 border-t jf-divider px-5 py-3">
              <button
                type="button"
                onClick={() => setPendingConsentAction(null)}
                className="jf-btn-secondary px-3 py-1.5 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!modalConsentChecked}
                onClick={handleConfirmSecurityModal}
                className="jf-btn-primary px-3.5 py-1.5 text-xs"
              >
                Confirm &amp; Continue
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
