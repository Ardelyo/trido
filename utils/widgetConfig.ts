/** Defensive normalisation of persisted widget `config` (AI / imported / synced data can be anything). */

const EMPTY: Record<string, any> = Object.freeze({}) as Record<string, any>;
const stringCache = new Map<string, Record<string, any>>();

/**
 * Always returns an object. Objects pass through unchanged (stable identity); JSON strings are parsed
 * (and cached so the identity stays stable); everything else becomes a shared empty object.
 */
export function normalizeWidgetConfig(config: unknown): Record<string, any> {
  if (config && typeof config === 'object' && !Array.isArray(config)) return config as Record<string, any>;
  if (typeof config === 'string') {
    const cached = stringCache.get(config);
    if (cached) return cached;
    let parsed: Record<string, any> = EMPTY;
    try {
      const v = JSON.parse(config);
      if (v && typeof v === 'object' && !Array.isArray(v)) parsed = v;
    } catch { /* malformed -> empty */ }
    if (stringCache.size > 50) stringCache.clear();
    stringCache.set(config, parsed);
    return parsed;
  }
  return EMPTY;
}
