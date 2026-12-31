import type { AIProvider } from '../provider-interface';
import {
  isLoopbackHostname,
  isPrivateOrInternalHost,
  type AIProviderConfig,
  type AIProviderId,
} from '../schemas';
import { chromeBuiltInProvider } from './chrome-builtin-provider';
import { DEFAULT_GEMINI_BASE_URL, geminiDirectProvider } from './gemini-provider';
import { getOriginPermissionPattern } from './http-utils';
import { DEFAULT_COMPANION_ENDPOINT, localCompanionProvider } from './local-companion-provider';
import { DEFAULT_OLLAMA_BASE_URL, ollamaLocalProvider } from './ollama-provider';
import {
  DEFAULT_OPENAI_COMPATIBLE_BASE_URL,
  openAICompatibleProvider,
} from './openai-compatible-provider';
import { DEFAULT_OPENAI_BASE_URL, openaiDirectProvider } from './openai-provider';

const PROVIDERS: Record<Exclude<AIProviderId, 'disabled'>, AIProvider> = {
  chrome_builtin: chromeBuiltInProvider,
  ollama_local: ollamaLocalProvider,
  local_companion: localCompanionProvider,
  gemini_direct: geminiDirectProvider,
  openai_direct: openaiDirectProvider,
  openai_compatible: openAICompatibleProvider,
};

/**
 * Resolves the explicitly configured AI provider.
 * Invariant: Never silently switches to another provider when one fails or is disabled.
 */
export function resolveAIProvider(providerId: AIProviderId): AIProvider | null {
  if (providerId === 'disabled') return null;
  return PROVIDERS[providerId];
}

export function isRemoteDirectCloudConfig(config: AIProviderConfig): boolean {
  if (config.providerId === 'gemini_direct' || config.providerId === 'openai_direct') {
    return true;
  }
  if (config.providerId === 'openai_compatible') {
    const candidate = config.endpointUrl?.trim() || DEFAULT_OPENAI_COMPATIBLE_BASE_URL;
    try {
      const parsed = new URL(candidate);
      return !isLoopbackHostname(parsed.hostname);
    } catch {
      return true;
    }
  }
  return false;
}

export function getEffectiveEndpointUrl(config: AIProviderConfig): string | null {
  const custom = config.endpointUrl?.trim() || undefined;
  switch (config.providerId) {
    case 'disabled':
    case 'chrome_builtin':
      return null;
    case 'ollama_local':
    case 'local_companion': {
      const candidate =
        custom ??
        (config.providerId === 'ollama_local'
          ? DEFAULT_OLLAMA_BASE_URL
          : DEFAULT_COMPANION_ENDPOINT);
      try {
        const parsed = new URL(candidate);
        if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
        if (parsed.protocol !== 'http:' || !isLoopbackHostname(parsed.hostname)) return null;
        return candidate;
      } catch {
        return null;
      }
    }
    case 'openai_compatible': {
      const candidate = custom ?? DEFAULT_OPENAI_COMPATIBLE_BASE_URL;
      try {
        const parsed = new URL(candidate);
        if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
        if (parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname)) {
          return candidate;
        }
        if (parsed.protocol === 'https:' && !isPrivateOrInternalHost(parsed.hostname)) {
          return candidate;
        }
        return null;
      } catch {
        return null;
      }
    }
    case 'gemini_direct':
    case 'openai_direct': {
      const candidate =
        custom ??
        (config.providerId === 'gemini_direct' ? DEFAULT_GEMINI_BASE_URL : DEFAULT_OPENAI_BASE_URL);
      try {
        const parsed = new URL(candidate);
        if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
        if (parsed.protocol !== 'https:' || isPrivateOrInternalHost(parsed.hostname)) {
          return null;
        }
        return candidate;
      } catch {
        return null;
      }
    }
  }
}

/**
 * Returns the normalized origin (`scheme://host[:port]`) for the active AI
 * endpoint, used to bind stored custom-endpoint credentials to a single origin.
 */
export function getNormalizedEndpointOrigin(config: AIProviderConfig): string | null {
  const url = getEffectiveEndpointUrl(config);
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}`.toLowerCase();
  } catch {
    return null;
  }
}

export function getRequiredEndpointOriginPattern(config: AIProviderConfig): string | null {
  const url = getEffectiveEndpointUrl(config);
  if (!url) return null;
  return getOriginPermissionPattern(url);
}
