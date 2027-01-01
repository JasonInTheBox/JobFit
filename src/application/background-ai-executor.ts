import { AIProviderError } from '../ai/providers/http-utils';
import {
  getNormalizedEndpointOrigin,
  getRequiredEndpointOriginPattern,
  isRemoteDirectCloudConfig,
  resolveAIProvider,
} from '../ai/providers/registry';
import type { AIProviderRuntimeContext } from '../ai/provider-interface';
import type { AIProviderConfig } from '../ai/schemas';
import type { AIRouterHandlers } from '../browser/messaging/background-router';
import type { ExtensionError } from '../browser/messaging/protocol';
import { loadProviderCredential, VaultLockedError } from '../storage/repositories/vault-repository';
import { getSettings } from '../storage/settings-store';

async function checkOptionalHostPermission(originPattern: string): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.contains) {
    return true;
  }
  return chrome.permissions.contains({ origins: [originPattern] });
}

function mapProviderError(err: unknown): ExtensionError {
  if (err instanceof VaultLockedError) {
    return {
      code: 'VAULT_LOCKED',
      message: err.message,
      recoverable: true,
    };
  }
  if (err instanceof AIProviderError) {
    return {
      code: err.code,
      message: err.message,
      recoverable: true,
    };
  }
  return {
    code: 'AI_PROVIDER_ERROR',
    message: err instanceof Error ? err.message : 'Unexpected AI provider error.',
    recoverable: true,
  };
}

async function prepareExecutionContext(
  requireEnabled: boolean,
): Promise<
  | { ok: true; config: AIProviderConfig; ctx: AIProviderRuntimeContext }
  | { ok: false; error: ExtensionError }
> {
  const settings = await getSettings();
  const config = settings.aiConfig;

  if (config.providerId === 'disabled' || (requireEnabled && !config.enabled)) {
    return {
      ok: false,
      error: {
        code: 'AI_UNAVAILABLE',
        message:
          'AI integration is disabled. Enable and configure a provider in Settings → AI Providers.',
        recoverable: true,
      },
    };
  }

  const provider = resolveAIProvider(config.providerId);
  if (!provider) {
    return {
      ok: false,
      error: {
        code: 'AI_UNAVAILABLE',
        message: 'No AI provider is selected.',
        recoverable: true,
      },
    };
  }

  // Fail closed BEFORE decrypting credentials if direct browser risk is not acknowledged.
  if (isRemoteDirectCloudConfig(config) && !config.directBrowserRiskAcknowledged) {
    return {
      ok: false,
      error: {
        code: 'AI_UNAVAILABLE',
        message:
          'Acknowledge the direct browser API key risk in Settings → AI Providers before connecting.',
        recoverable: true,
      },
    };
  }

  // For network providers, fail closed if the configured endpoint URL is invalid
  // or if optional host permission has not been granted.
  if (!provider.capabilities.runsLocallyOnDevice) {
    const originPattern = getRequiredEndpointOriginPattern(config);
    if (!originPattern) {
      return {
        ok: false,
        error: {
          code: 'AI_PROVIDER_ERROR',
          message: 'Configured AI endpoint URL is invalid or disallowed for this provider.',
          recoverable: true,
        },
      };
    }

    const granted = await checkOptionalHostPermission(originPattern);
    if (!granted) {
      return {
        ok: false,
        error: {
          code: 'PERMISSION_REQUIRED',
          message: `Host permission for ${originPattern} is required before contacting this AI endpoint.`,
          recoverable: true,
          originPattern,
        },
      };
    }
  }

  let credential: string | null = null;
  if (provider.capabilities.requiresCredential) {
    const expectedOrigin =
      config.providerId === 'openai_compatible'
        ? (getNormalizedEndpointOrigin(config) ?? undefined)
        : undefined;
    try {
      credential = await loadProviderCredential(config.providerId, expectedOrigin);
    } catch (err) {
      // Loopback OpenAI-compatible servers (e.g. LM Studio / vLLM) do not require a key.
      const isOptionalLoopbackKey =
        config.providerId === 'openai_compatible' && !isRemoteDirectCloudConfig(config);
      if (!isOptionalLoopbackKey) {
        return { ok: false, error: mapProviderError(err) };
      }
    }
  }

  return {
    ok: true,
    config,
    ctx: { config, credential },
  };
}

/**
 * Trusted background-worker AI handler factory (Application layer).
 * Security invariants:
 * - Validates provider enablement, direct-BYOK risk acknowledgment, endpoint
 *   URL policy, and optional host permissions BEFORE decrypting credentials.
 * - Credentials never leave trusted extension storage/background contexts.
 * - Never silently falls back to another provider if the selected provider fails.
 */
export function createBackgroundAIHandlers(): AIRouterHandlers {
  return {
    async checkAvailability() {
      const prepared = await prepareExecutionContext(false);
      if (!prepared.ok) {
        if (prepared.error.code === 'AI_UNAVAILABLE') {
          const settings = await getSettings();
          return {
            ok: true,
            data: {
              providerId: settings.aiConfig.providerId,
              state: 'not_configured',
              model: settings.aiConfig.model,
              message: prepared.error.message,
            },
          };
        }
        return prepared;
      }

      const provider = resolveAIProvider(prepared.config.providerId);
      if (!provider) {
        return {
          ok: false,
          error: { code: 'AI_UNAVAILABLE', message: 'No AI provider selected.', recoverable: true },
        };
      }

      try {
        const result = await provider.checkAvailability(prepared.ctx);
        return { ok: true, data: result };
      } catch (err) {
        return { ok: false, error: mapProviderError(err) };
      }
    },

    async extractRequirements(payload) {
      const prepared = await prepareExecutionContext(true);
      if (!prepared.ok) return prepared;
      const provider = resolveAIProvider(prepared.config.providerId);
      if (!provider || !provider.extractRequirements) {
        return {
          ok: false,
          error: {
            code: 'AI_UNAVAILABLE',
            message: 'Selected AI provider does not support requirement extraction.',
            recoverable: true,
          },
        };
      }

      try {
        const result = await provider.extractRequirements(payload, prepared.ctx);
        return { ok: true, data: result };
      } catch (err) {
        return { ok: false, error: mapProviderError(err) };
      }
    },

    async evaluateRequirements(payload) {
      const prepared = await prepareExecutionContext(true);
      if (!prepared.ok) return prepared;
      const provider = resolveAIProvider(prepared.config.providerId);
      if (!provider) {
        return {
          ok: false,
          error: { code: 'AI_UNAVAILABLE', message: 'No AI provider selected.', recoverable: true },
        };
      }

      try {
        const result = await provider.evaluateRequirements(payload, prepared.ctx);
        return { ok: true, data: result };
      } catch (err) {
        return { ok: false, error: mapProviderError(err) };
      }
    },

    async classifyFields(payload) {
      const prepared = await prepareExecutionContext(true);
      if (!prepared.ok) return prepared;
      const provider = resolveAIProvider(prepared.config.providerId);
      if (!provider) {
        return {
          ok: false,
          error: { code: 'AI_UNAVAILABLE', message: 'No AI provider selected.', recoverable: true },
        };
      }

      try {
        const result = await provider.classifyFields(payload, prepared.ctx);
        return { ok: true, data: result };
      } catch (err) {
        return { ok: false, error: mapProviderError(err) };
      }
    },

    async draftAnswer(payload) {
      const prepared = await prepareExecutionContext(true);
      if (!prepared.ok) return prepared;
      const provider = resolveAIProvider(prepared.config.providerId);
      if (!provider) {
        return {
          ok: false,
          error: { code: 'AI_UNAVAILABLE', message: 'No AI provider selected.', recoverable: true },
        };
      }

      try {
        const result = await provider.draftAnswer(payload, prepared.ctx);
        return { ok: true, data: result };
      } catch (err) {
        return { ok: false, error: mapProviderError(err) };
      }
    },
  };
}
