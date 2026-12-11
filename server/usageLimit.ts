/**
 * Budgets for the publisher-funded AI routes on the hosted site (api/ai/*). Without them anyone
 * could script those routes and spend the project's Vertex AI budget.
 *
 * Counters live in memory, so on serverless they are per instance: this slows abuse down, and the
 * Google Cloud budget alert is still what bounds the bill.
 */
import { clientIp, originAllowed } from './agentGateway.js';
import { SlidingWindowLimiter } from './rateLimit.js';

export type UsageKind = 'generate' | 'transcribe';

/** A school often shares one address, so the numbers are per classroom building, not per person. */
export const USAGE_LIMITS: Record<UsageKind, { perMinute: number; perDay: number; globalDay: number }> = {
  generate: { perMinute: 30, perDay: 400, globalDay: 3000 },
  transcribe: { perMinute: 90, perDay: 2000, globalDay: 8000 },
};

const DAY_MS = 24 * 60 * 60 * 1000;
const state = new Map<UsageKind, { minute: SlidingWindowLimiter; day: SlidingWindowLimiter; date: string; total: number }>();

/** Test hook: forget every counter. */
export const resetUsageLimits = (): void => state.clear();

export interface Refusal { status: 403 | 429; code: string; error: string; retryAfter?: number }

export function checkUsage(req: any, kind: UsageKind, now: number = Date.now()): Refusal | null {
  const origin = req.headers?.origin;
  const allowed = process.env.ALLOWED_ORIGIN;
  if (!(allowed && origin === allowed) && !originAllowed(origin, req.headers?.host)) {
    return { status: 403, code: 'origin_not_allowed', error: 'AI Trido hanya bisa dipakai dari situs Trido sendiri.' };
  }

  const limits = USAGE_LIMITS[kind];
  let s = state.get(kind);
  if (!s) {
    s = {
      minute: new SlidingWindowLimiter({ windowMs: 60_000, max: limits.perMinute }),
      day: new SlidingWindowLimiter({ windowMs: DAY_MS, max: limits.perDay, maxKeys: 20_000 }),
      date: '',
      total: 0,
    };
    state.set(kind, s);
  }
  const ip = clientIp(req);
  const tooMany = (retryAfterMs: number, error: string): Refusal =>
    ({ status: 429, code: 'rate_limited', error, retryAfter: Math.max(1, Math.ceil(retryAfterMs / 1000)) });

  const minute = s.minute.hit(ip, now);
  if (!minute.allowed) return tooMany(minute.retryAfterMs, 'Terlalu cepat. Coba lagi sebentar lagi.');
  const day = s.day.hit(ip, now);
  if (!day.allowed) return tooMany(day.retryAfterMs, 'Jatah AI Trido hari ini sudah habis. Coba lagi besok, atau pakai kunci AI sendiri.');
  const date = new Date(now).toISOString().slice(0, 10);
  if (s.date !== date) { s.date = date; s.total = 0; }
  if (s.total >= limits.globalDay) return tooMany(3_600_000, 'Jatah AI Trido hari ini sudah habis untuk semua pengguna.');
  s.total += 1;
  return null;
}
