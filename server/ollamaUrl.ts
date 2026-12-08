import { CONFIG } from '../constants';
import { createLogger } from '../utils/logger';

const logger = createLogger('ollama-url');

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** Configured Ollama base URL (env or default), without trailing slash. */
export const getConfiguredOllamaBase = (): string =>
  (process.env.OLLAMA_BASE_URL || process.env.OLLAMA_URL || CONFIG.ai.ollama.defaultBaseUrl).replace(/\/+$/, '');

const effectivePort = (u: URL): string => u.port || (u.protocol === 'https:' ? '443' : '80');

/**
 * Resolves the Ollama base URL for a request (S12).
 * A client override is honoured ONLY if it targets the configured host on the configured port,
 * or loopback on that same port. Everything else falls back to the configured URL.
 */
export const resolveOllamaUrl = (customUrl?: unknown, configuredBase: string = getConfiguredOllamaBase()): string => {
  const fallback = configuredBase.replace(/\/+$/, '');
  if (!customUrl || typeof customUrl !== 'string') return fallback;
  try {
    const parsed = new URL(customUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallback;
    const base = new URL(fallback);
    const host = parsed.hostname.toLowerCase();
    const baseHost = base.hostname.toLowerCase();
    const samePort = effectivePort(parsed) === effectivePort(base);
    const allowed = samePort && (host === baseHost || LOOPBACK_HOSTS.has(host));
    if (!allowed) {
      logger.warn(`Blocked Ollama URL override (host/port not pinned): ${host}`);
      return fallback;
    }
    return parsed.origin;
  } catch {
    return fallback;
  }
};

/**
 * Request headers for an Ollama call. OLLAMA_API_KEY is attached only when the target origin
 * is exactly the configured base URL (never to overridden/loopback aliases).
 */
export const buildOllamaHeaders = (targetUrl: string, configuredBase: string = getConfiguredOllamaBase()): Record<string, string> => {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const key = process.env.OLLAMA_API_KEY;
  if (!key) return headers;
  try {
    if (new URL(targetUrl).origin === new URL(configuredBase).origin) {
      headers['Authorization'] = `Bearer ${key}`;
    }
  } catch { /* invalid URL: send no credentials */ }
  return headers;
};
