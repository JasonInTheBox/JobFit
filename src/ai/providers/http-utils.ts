import { isLoopbackHostname, isPrivateOrInternalHost } from '../schemas';

export type AIErrorCode = 'AI_UNAVAILABLE' | 'AI_PROVIDER_ERROR' | 'PERMISSION_REQUIRED';

export class AIProviderError extends Error {
  readonly code: AIErrorCode;
  readonly statusCode?: number;
  readonly retryable: boolean;

  constructor(
    message: string,
    options: { code?: AIErrorCode; statusCode?: number; retryable?: boolean } = {},
  ) {
    super(message);
    this.name = 'AIProviderError';
    this.code = options.code ?? 'AI_PROVIDER_ERROR';
    this.statusCode = options.statusCode;
    this.retryable = options.retryable ?? false;
  }
}

export function getOriginPermissionPattern(urlStr: string): string | null {
  try {
    const parsed = new URL(urlStr.trim());
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
    if (parsed.protocol === 'https:') {
      if (isPrivateOrInternalHost(parsed.hostname)) return null;
      return `${parsed.protocol}//${parsed.host}/*`;
    }
    if (parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname)) {
      return `${parsed.protocol}//${parsed.host}/*`;
    }
    return null;
  } catch {
    return null;
  }
}

export function assertSafeHttpsBaseUrl(rawUrl: string | undefined, defaultUrl: string): string {
  const candidate = rawUrl?.trim() ? rawUrl.trim() : defaultUrl;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new AIProviderError('Invalid AI endpoint URL.');
  }
  if (parsed.username || parsed.password) {
    throw new AIProviderError('AI endpoint URL must not include embedded credentials.');
  }
  if (parsed.search || parsed.hash) {
    throw new AIProviderError('AI endpoint URL must not include query strings or fragments.');
  }
  if (parsed.protocol !== 'https:') {
    throw new AIProviderError('Direct cloud AI endpoints must use https://.');
  }
  if (isPrivateOrInternalHost(parsed.hostname)) {
    throw new AIProviderError(
      'Direct cloud AI endpoints cannot target loopback or private network addresses.',
    );
  }
  return `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}`;
}

export function assertSafeLoopbackCompanionUrl(
  rawUrl: string | undefined,
  defaultUrl: string,
  label = 'Local Companion',
): string {
  const candidate = rawUrl?.trim() ? rawUrl.trim() : defaultUrl;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new AIProviderError(`Invalid ${label} endpoint URL.`);
  }
  if (parsed.username || parsed.password) {
    throw new AIProviderError(`${label} URL must not include embedded credentials.`);
  }
  if (parsed.search || parsed.hash) {
    throw new AIProviderError(`${label} URL must not include query strings or fragments.`);
  }
  if (parsed.protocol !== 'http:' || !isLoopbackHostname(parsed.hostname)) {
    throw new AIProviderError(
      `${label} URL is restricted to http://127.0.0.1:<port> or http://localhost:<port>.`,
    );
  }
  return `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}`;
}

export function assertSafeModelId(model: string): string {
  const trimmed = model.trim();
  if (!/^[A-Za-z0-9._:/-]{1,120}$/.test(trimmed) || trimmed.includes('..')) {
    throw new AIProviderError('Invalid AI model identifier.');
  }
  return trimmed;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchJsonWithTimeoutAndRetry(
  url: string,
  init: RequestInit,
  options: { timeoutMs: number; maxRetries: number; retryBaseDelayMs?: number },
): Promise<unknown> {
  const maxAttempts = Math.max(1, Math.min(4, options.maxRetries + 1));
  const baseDelay = options.retryBaseDelayMs ?? 250;
  let lastError: AIProviderError | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);

    try {
      // Security invariant: `redirect: 'error'` prevents 3xx redirects from
      // leaking custom API key headers (e.g., `x-goog-api-key`) to other origins.
      const response = await fetch(url, {
        ...init,
        signal: controller.signal,
        credentials: 'omit',
        redirect: 'error',
      });

      if (!response.ok) {
        const status = response.status;
        const retryable = isRetryableStatus(status);
        let detail = `HTTP ${status}`;
        if (status === 401 || status === 403) {
          detail = `Authentication failed (HTTP ${status}). Verify your API key or companion token.`;
        } else if (status === 429) {
          detail = 'Provider rate limit exceeded (HTTP 429).';
        } else if (status >= 500) {
          detail = `Provider service error (HTTP ${status}).`;
        }

        lastError = new AIProviderError(detail, {
          code: 'AI_PROVIDER_ERROR',
          statusCode: status,
          retryable,
        });

        if (retryable && attempt + 1 < maxAttempts) {
          await sleep(baseDelay * (attempt + 1));
          continue;
        }
        throw lastError;
      }

      try {
        return await response.json();
      } catch {
        throw new AIProviderError('AI provider returned non-JSON response.', {
          code: 'AI_PROVIDER_ERROR',
          statusCode: response.status,
          retryable: false,
        });
      }
    } catch (err) {
      if (err instanceof AIProviderError) {
        throw err;
      }
      const isAbort = err instanceof Error && err.name === 'AbortError';
      lastError = new AIProviderError(
        isAbort
          ? `AI provider request timed out after ${options.timeoutMs} ms.`
          : 'Network request to AI provider failed (or was blocked by redirect policy). Check endpoint connectivity and host permissions.',
        {
          code: isAbort ? 'AI_PROVIDER_ERROR' : 'AI_UNAVAILABLE',
          retryable: !isAbort,
        },
      );
      if (lastError.retryable && attempt + 1 < maxAttempts) {
        await sleep(baseDelay * (attempt + 1));
        continue;
      }
      throw lastError;
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError ?? new AIProviderError('AI provider request failed.');
}
