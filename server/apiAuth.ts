import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';

/**
 * Optional shared-secret auth + loopback restriction for sensitive routes (S6/S7/S8).
 *
 *  - TRIDO_API_TOKEN set   -> protected routes need `x-trido-token: <token>` or `Authorization: Bearer <token>`.
 *  - TRIDO_API_TOKEN unset -> protected routes behave as before (local classroom use),
 *                             EXCEPT `requireLoopbackUnlessToken` routes, which then only accept loopback callers.
 */

const sha256 = (v: string) => crypto.createHash('sha256').update(v).digest();

export const getApiToken = (): string | undefined => {
  const t = process.env.TRIDO_API_TOKEN;
  return t && t.trim() ? t.trim() : undefined;
};

export const extractToken = (headers: Record<string, unknown>): string | undefined => {
  const direct = headers['x-trido-token'];
  if (typeof direct === 'string' && direct) return direct;
  const auth = headers['authorization'];
  if (typeof auth === 'string') {
    const m = auth.match(/^Bearer\s+(.+)$/i);
    if (m) return m[1].trim();
  }
  return undefined;
};

/** Constant-time comparison of a presented token against the expected one. */
export const tokenMatches = (presented: string | undefined, expected: string): boolean => {
  if (!presented) return false;
  return crypto.timingSafeEqual(sha256(presented), sha256(expected));
};

export const isLoopbackAddress = (ip: string | undefined | null): boolean => {
  if (!ip) return false;
  const v = ip.trim().toLowerCase();
  return v === '127.0.0.1' || v === '::1' || v === '::ffff:127.0.0.1' || /^127\.\d+\.\d+\.\d+$/.test(v) || v === '::ffff:7f00:1';
};

const unauthorized = (res: Response) =>
  res.status(401).json({ error: 'Token API tidak valid.', code: 'unauthorized', retryable: false });

/** Requires the shared token when TRIDO_API_TOKEN is configured; otherwise passes through. */
export const requireApiToken = (req: Request, res: Response, next: NextFunction) => {
  const expected = getApiToken();
  if (!expected) return next();
  if (tokenMatches(extractToken(req.headers as Record<string, unknown>), expected)) return next();
  return unauthorized(res);
};

/**
 * With a token configured: token required (any origin).
 * Without one: only loopback callers are allowed.
 */
export const requireLoopbackUnlessToken = (req: Request, res: Response, next: NextFunction) => {
  const expected = getApiToken();
  if (expected) {
    if (tokenMatches(extractToken(req.headers as Record<string, unknown>), expected)) return next();
    return unauthorized(res);
  }
  if (isLoopbackAddress(req.ip || req.socket?.remoteAddress)) return next();
  return res.status(403).json({ error: 'Rute ini hanya dapat diakses dari mesin lokal.', code: 'forbidden', retryable: false });
};
