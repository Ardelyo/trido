/**
 * Allowlist helpers for client-supplied identifiers that end up in upstream
 * URLs (Vertex / Gemini) or SDK calls.  Never interpolate raw request values.
 */

const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
// Ollama model names may legitimately contain a namespace path (e.g. "hf.co/org/model:tag").
const OLLAMA_MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const GCP_IDENT_RE = /^[a-z0-9-]+$/;

const hasDotOnlySegment = (id: string): boolean =>
  id.split(/[/:]/).some(seg => seg.length > 0 && /^\.+$/.test(seg));

/** True when `id` is an acceptable Vertex/Gemini model id (no slashes, no "..", max 64 chars). */
export const isValidModelId = (id: unknown): id is string =>
  typeof id === 'string' && MODEL_ID_RE.test(id) && !id.includes('..');

/**
 * Returns the trimmed model id when it passes the allowlist, otherwise `fallback`.
 * Accepts only `/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/` (no slashes, no "..").
 */
export const sanitizeModelId = (id: unknown, fallback: string): string => {
  if (typeof id !== 'string') return fallback;
  const trimmed = id.trim();
  return isValidModelId(trimmed) ? trimmed : fallback;
};

/** Ollama variant: also allows "/" namespaces but never dot-only segments or "..". */
export const isValidOllamaModelId = (id: unknown): id is string =>
  typeof id === 'string' &&
  OLLAMA_MODEL_ID_RE.test(id) &&
  !id.includes('..') &&
  !id.endsWith('/') &&
  !id.includes('//') &&
  !hasDotOnlySegment(id);

export const sanitizeOllamaModelId = (id: unknown, fallback: string): string => {
  if (typeof id !== 'string') return fallback;
  const trimmed = id.trim();
  return isValidOllamaModelId(trimmed) ? trimmed : fallback;
};

/** GCP project ids and locations: lowercase letters, digits and dashes only. */
export const isValidGcpIdentifier = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 64 && GCP_IDENT_RE.test(value);

export const sanitizeGcpIdentifier = (value: unknown, fallback: string): string => {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return isValidGcpIdentifier(trimmed) ? trimmed : fallback;
};
