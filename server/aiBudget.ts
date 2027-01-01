/**
 * Daily spending counters for Trido's own AI, in millionths of a US dollar.
 *
 * On the hosted site they live in Firestore, so every serverless instance sees the same total.
 * Each request first reserves the most it could cost, then hands back what it did not use, which
 * means requests running side by side cannot overshoot the cap together. Without a database
 * (local development, self-hosting) the counters are in memory.
 *
 * Relative imports use ".js" suffixes so the module also resolves in a native-ESM bundle.
 */
import { createHash } from 'node:crypto';

/** Add `amount` to every counter at once and return the new totals, in the same order. */
export interface BudgetStore {
  add(keys: string[], amount: number): Promise<number[]>;
}

const memory = new Map<string, number>();
export const resetMemoryBudget = (): void => memory.clear();

export const memoryStore: BudgetStore = {
  async add(keys, amount) {
    if (memory.size > 20_000) memory.clear();
    return keys.map((k) => {
      const next = (memory.get(k) ?? 0) + amount;
      memory.set(k, next);
      return next;
    });
  },
};

const KEEP_MS = 3 * 24 * 60 * 60 * 1000;

export const firestoreStore = (
  project: string,
  database: string,
  token: () => Promise<string>,
  fetchImpl: typeof fetch = fetch,
  now: number = Date.now(),
): BudgetStore => ({
  async add(keys, amount) {
    const root = `projects/${project}/databases/${database}/documents`;
    const res = await fetchImpl(`https://firestore.googleapis.com/v1/${root}:commit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        writes: keys.map((key) => ({
          // expireAt lets Firestore's time-to-live policy delete old counters by itself.
          update: { name: `${root}/usage/${key}`, fields: { expireAt: { timestampValue: new Date(now + KEEP_MS).toISOString() } } },
          updateMask: { fieldPaths: ['expireAt'] },
          updateTransforms: [{ fieldPath: 'spent', increment: { integerValue: String(Math.round(amount)) } }],
        })),
      }),
      signal: AbortSignal.timeout(8_000),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || !Array.isArray(data.writeResults)) throw new Error(`budget database answered ${res.status}`);
    return data.writeResults.map((w: any) => Number(w.transformResults?.[0]?.integerValue ?? 0));
  },
});

/** A visitor's counter name: their address, hashed with the day, so addresses are not stored. */
export const counterKeys = (ip: string, day: string, project: string): [string, string] => [
  `all-${day}`,
  `c-${day}-${createHash('sha256').update(`${project}|${day}|${ip}`).digest('hex').slice(0, 32)}`,
];

export type Reservation =
  | { ok: true; settle: (actual: number) => Promise<void> }
  | { ok: false; over: 'everyone' | 'client' };

/**
 * Hold `estimate` against the site's and the visitor's daily caps.
 *
 * :return: A way to settle up with the real cost, or which cap would be passed.
 */
export async function reserve(
  store: BudgetStore,
  keys: [string, string],
  estimate: number,
  caps: { everyone: number; client: number },
): Promise<Reservation> {
  const [everyone, client] = await store.add(keys, estimate);
  if (everyone > caps.everyone || client > caps.client) {
    await store.add(keys, -estimate);
    return { ok: false, over: everyone > caps.everyone ? 'everyone' : 'client' };
  }
  let settled = false;
  return {
    ok: true,
    async settle(actual) {
      if (settled) return;
      settled = true;
      // Losing this only leaves the counter high, which is the safe side.
      try { await store.add(keys, Math.round(actual) - estimate); } catch { /* keep the reservation */ }
    },
  };
}
