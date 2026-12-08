import crypto from 'crypto';

/** sha256 of the JSON-serialised key material. Raw secrets (API keys) are never stored as map keys. */
export const hashKey = (...parts: unknown[]): string =>
  crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');

/**
 * Small bounded cache: entries expire after `ttlMs`, and the least recently used entry is
 * dropped when `maxEntries` is exceeded (Map insertion order + re-insert on access).
 */
export class TtlLruCache<V> {
  private readonly map = new Map<string, { ts: number; value: V }>();

  constructor(private readonly maxEntries: number, private readonly ttlMs: number) {}

  get size(): number {
    return this.map.size;
  }

  get(key: string, now: number = Date.now()): V | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (now - entry.ts >= this.ttlMs) {
      this.map.delete(key);
      return undefined;
    }
    // Refresh recency.
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, now: number = Date.now()): void {
    this.map.delete(key);
    this.map.set(key, { ts: now, value });
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }

  clear(): void {
    this.map.clear();
  }
}
