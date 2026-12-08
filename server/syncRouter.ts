import express, { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { createLogger } from '../utils/logger';
import { requireApiToken } from './apiAuth';
import { createRateLimiter } from './rateLimit';
import { BOARD_ID_RE, MAX_BLOB_BYTES, SyncStore, WORKSPACE_ID_RE } from './syncStore';
import type { SyncHeader } from './syncStore';

/**
 * Optional, self-hosted, zero-knowledge board backup (mounted at /api/sync).
 * Disabled unless TRIDO_SYNC=1. The server stores ciphertext only; see docs/SYNC.md.
 */

const logger = createLogger('sync');

export interface SyncConfig {
  enabled: boolean;
  dir: string;
  maxWorkspaceMb: number;
  maxBoardsPerWorkspace: number;
  maxWorkspaces: number;
  /** Requests per window per client IP. */
  rateLimitMax: number;
  rateLimitWindowMs: number;
  /** CORS origin for cross-origin servers (same-origin needs none). `false` = no CORS headers. */
  allowedOrigin: string | false;
}

const positiveNumber = (v: string | undefined, fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const readSyncConfigFromEnv = (env: NodeJS.ProcessEnv = process.env): SyncConfig => ({
  enabled: env.TRIDO_SYNC === '1' || env.TRIDO_SYNC === 'true',
  dir: env.SYNC_DIR && env.SYNC_DIR.trim() ? env.SYNC_DIR.trim() : path.join(process.cwd(), 'data', 'sync'),
  maxWorkspaceMb: positiveNumber(env.SYNC_MAX_WORKSPACE_MB, 200),
  maxBoardsPerWorkspace: 500,
  maxWorkspaces: Math.floor(positiveNumber(env.SYNC_MAX_WORKSPACES, 1000)),
  rateLimitMax: 120,
  rateLimitWindowMs: 60_000,
  allowedOrigin: env.ALLOWED_ORIGIN || (env.NODE_ENV === 'production' ? false : '*')
});

// ── schemas (strict: unknown fields are rejected) ────────────────────────────

/** Largest base64 text that decodes to MAX_BLOB_BYTES. */
const MAX_B64_CHARS = Math.ceil(MAX_BLOB_BYTES / 3) * 4;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

const putBoardSchema = z
  .strictObject({
    baseVersion: z.number().int().min(0).max(1_000_000_000),
    version: z.number().int().min(1).max(1_000_000_001),
    updatedAt: z.number().int().min(0).max(4_102_444_800_000),
    blob: z.string().min(40).max(MAX_B64_CHARS).regex(BASE64_RE),
    meta: z.strictObject({ pageCount: z.number().int().min(1).max(10_000).optional() }).optional()
  })
  .refine(v => v.version === v.baseVersion + 1, { path: ['version'], message: 'version must equal baseVersion + 1' });

const putHeaderSchema = z.strictObject({
  v: z.literal(1),
  kdf: z.literal('PBKDF2-SHA256'),
  iterations: z.number().int().min(100_000).max(10_000_000),
  salt: z.string().min(22).max(86).regex(BASE64URL_RE),
  check: z.strictObject({
    v: z.literal(1),
    alg: z.literal('AES-256-GCM'),
    iv: z.string().length(16).regex(BASE64URL_RE),
    ct: z.string().min(1).max(512).regex(BASE64URL_RE)
  })
});

const send = (res: Response, status: number, body: unknown) => res.status(status).json(body);

const badRequest = (res: Response, error: z.ZodError) =>
  send(res, 400, {
    code: 'invalid_request',
    // Field paths only, never submitted values.
    fields: Array.from(new Set(error.issues.map(i => i.path.join('.') || '(body)'))).slice(0, 10)
  });

export interface SyncRouter extends express.Router {
  /** Stops the rate-limiter sweeper (call on shutdown / in tests). */
  dispose: () => void;
}

export const createSyncRouter = (config: SyncConfig): SyncRouter => {
  const router = Router() as SyncRouter;
  router.dispose = () => undefined;

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (config.allowedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', config.allowedOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,PUT,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-trido-token, Authorization');
      res.setHeader('Access-Control-Max-Age', '600');
      if (req.method === 'OPTIONS') return res.status(204).end();
    }
    next();
  });

  let enabled = config.enabled;
  let store: SyncStore | undefined;
  if (enabled) {
    try {
      fs.mkdirSync(config.dir, { recursive: true, mode: 0o700 });
      store = new SyncStore({
        dir: config.dir,
        maxWorkspaceBytes: Math.floor(config.maxWorkspaceMb * 1024 * 1024),
        maxBoardsPerWorkspace: config.maxBoardsPerWorkspace,
        maxWorkspaces: config.maxWorkspaces
      });
    } catch (err) {
      logger.error('Sync storage unavailable; sync disabled', { name: (err as Error)?.name });
      enabled = false;
    }
  }

  if (!enabled || !store) {
    router.get('/status', (_req, res) => send(res, 200, { enabled: false }));
    router.use((_req, res) => send(res, 404, { code: 'sync_disabled' }));
    return router;
  }
  const syncStore = store;

  const limiter = createRateLimiter({ windowMs: config.rateLimitWindowMs, max: config.rateLimitMax });
  router.dispose = () => limiter.stop();
  router.use(limiter);

  router.get('/status', (_req, res) => send(res, 200, { enabled: true }));

  router.use(requireApiToken);

  // Validates ids before any handler (and before any filesystem access) runs.
  const wsRoute = '/:workspaceId';
  router.use(wsRoute, (req: Request, res: Response, next: NextFunction) => {
    const { workspaceId, boardId } = req.params as { workspaceId?: string; boardId?: string };
    if (!workspaceId || !WORKSPACE_ID_RE.test(workspaceId)) return send(res, 400, { code: 'invalid_workspace_id' });
    if (boardId !== undefined && !BOARD_ID_RE.test(boardId)) return send(res, 400, { code: 'invalid_board_id' });
    next();
  });
  router.use(`${wsRoute}/boards/:boardId`, (req: Request, res: Response, next: NextFunction) => {
    const { workspaceId, boardId } = req.params as { workspaceId: string; boardId: string };
    if (!WORKSPACE_ID_RE.test(workspaceId)) return send(res, 400, { code: 'invalid_workspace_id' });
    if (!BOARD_ID_RE.test(boardId)) return send(res, 400, { code: 'invalid_board_id' });
    next();
  });

  const short = (id: string) => id.slice(0, 6);
  const fail = (res: Response, err: unknown, what: string) => {
    logger.warn(`sync ${what} failed`, { name: (err as Error)?.name, message: (err as Error)?.message });
    return send(res, 500, { code: 'server_error' });
  };
  const notFound = (res: Response) => send(res, 404, { code: 'workspace_not_found' });

  // ── header ────────────────────────────────────────────────────────────────
  router.get(`${wsRoute}/header`, async (req, res) => {
    try {
      const header = await syncStore.getHeader(req.params.workspaceId as string);
      if (!header) return notFound(res);
      return send(res, 200, header);
    } catch (err) {
      return fail(res, err, 'get header');
    }
  });

  router.put(`${wsRoute}/header`, express.json({ limit: '8kb' }), async (req, res) => {
    const parsed = putHeaderSchema.safeParse(req.body);
    if (!parsed.success) return badRequest(res, parsed.error);
    try {
      const ws = req.params.workspaceId as string;
      const result = await syncStore.putHeader(ws, parsed.data as SyncHeader);
      if ('code' in result) {
        if (result.code === 'workspace_limit') return send(res, 503, { code: 'workspace_limit' });
        return send(res, 409, { code: 'header_exists' });
      }
      if (result.created) logger.info('Sync workspace created', { ws: short(ws) });
      return send(res, result.created ? 201 : 200, { ok: true, created: result.created });
    } catch (err) {
      return fail(res, err, 'put header');
    }
  });

  // ── boards ────────────────────────────────────────────────────────────────
  router.get(`${wsRoute}/boards`, async (req, res) => {
    try {
      const list = await syncStore.listBoards(req.params.workspaceId as string);
      if (!list) return notFound(res);
      return send(res, 200, list);
    } catch (err) {
      return fail(res, err, 'list');
    }
  });

  router.get(`${wsRoute}/boards/:boardId`, async (req, res) => {
    try {
      const { workspaceId, boardId } = req.params as { workspaceId: string; boardId: string };
      const found = await syncStore.getBoard(workspaceId, boardId);
      if (!found) return send(res, 404, { code: 'board_not_found' });
      return send(res, 200, {
        boardId,
        version: found.info.version,
        updatedAt: found.info.updatedAt,
        size: found.info.size,
        blob: found.blob.toString('base64')
      });
    } catch (err) {
      return fail(res, err, 'get board');
    }
  });

  router.put(`${wsRoute}/boards/:boardId`, express.json({ limit: '12mb' }), async (req, res) => {
    const parsed = putBoardSchema.safeParse(req.body);
    if (!parsed.success) return badRequest(res, parsed.error);
    const { workspaceId, boardId } = req.params as { workspaceId: string; boardId: string };
    const { blob: b64, ...rest } = parsed.data;
    if (b64.length % 4 !== 0) return send(res, 400, { code: 'invalid_request', fields: ['blob'] });
    const blob = Buffer.from(b64, 'base64');
    if (blob.length > MAX_BLOB_BYTES) return send(res, 413, { code: 'blob_too_large' });
    if (blob.length < 30) return send(res, 400, { code: 'invalid_request', fields: ['blob'] });
    try {
      const result = await syncStore.putBoard(workspaceId, boardId, { ...rest, blob });
      if (!('code' in result)) {
        logger.debug('sync board stored', { ws: short(workspaceId), board: short(boardId), size: blob.length });
        return send(res, 200, result.info);
      }
      switch (result.code) {
        case 'workspace_not_found':
          return notFound(res);
        case 'conflict':
          return send(res, 409, { code: 'conflict', serverVersion: result.serverVersion, serverUpdatedAt: result.serverUpdatedAt });
        case 'quota_exceeded':
          return send(res, 413, { code: 'quota_exceeded' });
        case 'board_limit':
          return send(res, 413, { code: 'board_limit' });
      }
    } catch (err) {
      return fail(res, err, 'put board');
    }
  });

  router.delete(`${wsRoute}/boards/:boardId`, async (req, res) => {
    try {
      const { workspaceId, boardId } = req.params as { workspaceId: string; boardId: string };
      const removed = await syncStore.deleteBoard(workspaceId, boardId);
      if (removed === null) return notFound(res);
      if (!removed) return send(res, 404, { code: 'board_not_found' });
      return send(res, 200, { ok: true });
    } catch (err) {
      return fail(res, err, 'delete board');
    }
  });

  router.use((_req, res) => send(res, 404, { code: 'not_found' }));

  // Body-parser errors (413 / malformed JSON) answered in this router's JSON dialect.
  router.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    const status = Number(err?.status || err?.statusCode) || 500;
    if (status === 413) return send(res, 413, { code: 'payload_too_large' });
    if (status >= 400 && status < 500) return send(res, 400, { code: 'invalid_request' });
    logger.warn('sync unhandled error', { name: err?.name });
    return send(res, 500, { code: 'server_error' });
  });

  return router;
};
