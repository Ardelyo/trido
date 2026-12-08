import type { NextFunction, Request, RequestHandler, Response } from 'express';

/**
 * Dependency-free in-memory sliding-window rate limiter (S6).
 *  - per-key (client IP) sliding window log
 *  - bounded key map (oldest keys are dropped when full)
 *  - periodic cleanup via an unref()'d interval
 */

export interface SlidingWindowOptions {
  windowMs: number;
  max: number;
  /** Upper bound on tracked keys. Default 10_000. */
  maxKeys?: number;
}

export interface HitResult {
  allowed: boolean;
  remaining: number;
  /** Milliseconds until the oldest hit leaves the window (0 when allowed). */
  retryAfterMs: number;
}

export class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();
  readonly windowMs: number;
  readonly max: number;
  readonly maxKeys: number;

  constructor(opts: SlidingWindowOptions) {
    this.windowMs = opts.windowMs;
    this.max = opts.max;
    this.maxKeys = opts.maxKeys ?? 10_000;
  }

  get size(): number {
    return this.hits.size;
  }

  hit(key: string, now: number = Date.now()): HitResult {
    const cutoff = now - this.windowMs;
    let list = this.hits.get(key);
    if (list) {
      // Drop expired timestamps from the front (list is chronological).
      let i = 0;
      while (i < list.length && list[i] <= cutoff) i++;
      if (i > 0) list = list.slice(i);
    } else {
      list = [];
    }

    if (list.length >= this.max) {
      // Re-insert to keep recently-throttled keys "fresh" for eviction ordering.
      this.hits.delete(key);
      this.hits.set(key, list);
      return { allowed: false, remaining: 0, retryAfterMs: Math.max(1, list[0] + this.windowMs - now) };
    }

    list.push(now);
    this.hits.delete(key);
    this.hits.set(key, list);
    this.enforceBound();
    return { allowed: true, remaining: this.max - list.length, retryAfterMs: 0 };
  }

  /** Removes keys whose whole window has expired. Returns the number of removed keys. */
  sweep(now: number = Date.now()): number {
    const cutoff = now - this.windowMs;
    let removed = 0;
    for (const [key, list] of this.hits) {
      if (list.length === 0 || list[list.length - 1] <= cutoff) {
        this.hits.delete(key);
        removed++;
      }
    }
    return removed;
  }

  clear(): void {
    this.hits.clear();
  }

  private enforceBound(): void {
    // Map iteration order == insertion order; keys are re-inserted on every hit, so the head is the LRU key.
    while (this.hits.size > this.maxKeys) {
      const oldest = this.hits.keys().next().value;
      if (oldest === undefined) break;
      this.hits.delete(oldest);
    }
  }
}

export interface RateLimitMiddlewareOptions extends SlidingWindowOptions {
  /** Derives the bucket key; defaults to the client IP. */
  keyFn?: (req: Request) => string;
  message?: string;
}

export interface RateLimitMiddleware extends RequestHandler {
  limiter: SlidingWindowLimiter;
  stop: () => void;
}

const activeSweepers = new Set<NodeJS.Timeout>();

/** Clears every sweeper interval created by createRateLimiter (call on shutdown / in tests). */
export const stopAllRateLimiters = (): void => {
  for (const t of activeSweepers) clearInterval(t);
  activeSweepers.clear();
};

export const clientKey = (req: Request): string => req.ip || req.socket?.remoteAddress || 'unknown';

export const createRateLimiter = (opts: RateLimitMiddlewareOptions): RateLimitMiddleware => {
  const limiter = new SlidingWindowLimiter(opts);
  const keyFn = opts.keyFn ?? clientKey;

  const timer = setInterval(() => limiter.sweep(), Math.max(1000, opts.windowMs));
  timer.unref();
  activeSweepers.add(timer);

  const middleware = ((req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'OPTIONS') return next();
    const result = limiter.hit(keyFn(req));
    res.setHeader('X-RateLimit-Limit', String(limiter.max));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    if (result.allowed) return next();
    const retryAfterSec = Math.ceil(result.retryAfterMs / 1000);
    res.setHeader('Retry-After', String(retryAfterSec));
    res.status(429).json({
      error: opts.message || 'Terlalu banyak permintaan. Coba lagi sebentar.',
      code: 'rate_limited',
      retryable: true,
      retryAfterSeconds: retryAfterSec
    });
  }) as RateLimitMiddleware;

  middleware.limiter = limiter;
  middleware.stop = () => {
    clearInterval(timer);
    activeSweepers.delete(timer);
  };
  return middleware;
};
