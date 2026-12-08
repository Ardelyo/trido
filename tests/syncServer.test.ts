// @vitest-environment node
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import { createSyncRouter, readSyncConfigFromEnv } from '../server/syncRouter';
import type { SyncConfig, SyncRouter } from '../server/syncRouter';
import { stopAllRateLimiters } from '../server/rateLimit';

const WS = 'A'.repeat(32);
const WS2 = 'B'.repeat(32);

const header = {
  v: 1,
  kdf: 'PBKDF2-SHA256',
  iterations: 310000,
  salt: 'AAAAAAAAAAAAAAAAAAAAAA',
  check: { v: 1, alg: 'AES-256-GCM', iv: 'AAAAAAAAAAAAAAAA', ct: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }
};

/** Opaque "ciphertext" of n bytes (the server never decrypts). */
const blobOf = (n: number, fill = 7) => Buffer.alloc(n, fill).toString('base64');

interface Harness {
  url: string;
  router: SyncRouter;
  dir: string;
  close: () => Promise<void>;
}

const baseConfig = (dir: string, over: Partial<SyncConfig> = {}): SyncConfig => ({
  enabled: true,
  dir,
  maxWorkspaceMb: 200,
  maxBoardsPerWorkspace: 500,
  maxWorkspaces: 1000,
  rateLimitMax: 10_000,
  rateLimitWindowMs: 60_000,
  allowedOrigin: false,
  ...over
});

const start = async (over: Partial<SyncConfig> = {}): Promise<Harness> => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trido-sync-'));
  const router = createSyncRouter(baseConfig(dir, over));
  const app = express();
  app.use('/api/sync', router);
  const server = http.createServer(app);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    router,
    dir,
    close: async () => {
      router.dispose();
      await new Promise<void>(r => server.close(() => r()));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
};

const call = async (h: Harness, method: string, p: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(`${h.url}/api/sync${p}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
  });
  let json: any = null;
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, json, headers: res.headers };
};

/** Sends the path byte-for-byte (fetch/URL would normalise `..`). */
const raw = (h: Harness, method: string, rawPath: string, body?: string) =>
  new Promise<{ status: number; json: any }>((resolve, reject) => {
    const u = new URL(h.url);
    const req = http.request({ host: u.hostname, port: u.port, method, path: rawPath, headers: { 'content-type': 'application/json' } }, res => {
      let data = '';
      res.on('data', c => (data += c));
      res.on('end', () => {
        let json: any = null;
        try { json = JSON.parse(data); } catch { /* not json */ }
        resolve({ status: res.statusCode || 0, json });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });

const putBoard = (h: Harness, ws: string, id: string, over: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  call(h, 'PUT', `/${ws}/boards/${id}`, { baseVersion: 0, version: 1, updatedAt: 1_700_000_000_000, blob: blobOf(64), ...over }, headers);

afterAll(() => stopAllRateLimiters());

describe('sync server: enabled', () => {
  let h: Harness;
  beforeAll(async () => { h = await start(); });
  afterAll(async () => { await h.close(); });

  it('reports status', async () => {
    const r = await call(h, 'GET', '/status');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ enabled: true });
    expect(r.headers.get('cache-control')).toBe('no-store');
  });

  it('requires a header before boards, then roundtrips header + board', async () => {
    expect((await putBoard(h, WS, 'b1')).json).toEqual({ code: 'workspace_not_found' });
    expect((await call(h, 'GET', `/${WS}/header`)).status).toBe(404);

    const created = await call(h, 'PUT', `/${WS}/header`, header);
    expect(created.status).toBe(201);
    expect((await call(h, 'PUT', `/${WS}/header`, header)).status).toBe(200); // idempotent
    expect((await call(h, 'PUT', `/${WS}/header`, { ...header, iterations: 400000 })).json).toEqual({ code: 'header_exists' });
    expect((await call(h, 'GET', `/${WS}/header`)).json).toEqual(header);

    const put = await putBoard(h, WS, 'b1', { blob: blobOf(100, 9), updatedAt: 1234 });
    expect(put.status).toBe(200);
    expect(put.json).toEqual({ boardId: 'b1', version: 1, updatedAt: 1234, size: 100 });

    const got = await call(h, 'GET', `/${WS}/boards/b1`);
    expect(got.status).toBe(200);
    expect(got.json).toMatchObject({ boardId: 'b1', version: 1, updatedAt: 1234, size: 100 });
    expect(Buffer.from(got.json.blob, 'base64')).toEqual(Buffer.alloc(100, 9));

    const list = await call(h, 'GET', `/${WS}/boards`);
    expect(list.json).toEqual([{ boardId: 'b1', version: 1, updatedAt: 1234, size: 100 }]);
    // metadata only: no plaintext titles / blobs in the list
    expect(JSON.stringify(list.json)).not.toMatch(/title|blob/);

    expect((await call(h, 'DELETE', `/${WS}/boards/b1`)).status).toBe(200);
    expect((await call(h, 'GET', `/${WS}/boards/b1`)).status).toBe(404);
    expect((await call(h, 'DELETE', `/${WS}/boards/b1`)).status).toBe(404);
    expect((await call(h, 'GET', `/${WS}/boards`)).json).toEqual([]);
  });

  it('returns 409 with server version on optimistic conflicts', async () => {
    await call(h, 'PUT', `/${WS2}/header`, header);
    expect((await putBoard(h, WS2, 'c1', { updatedAt: 10 })).status).toBe(200);
    expect((await putBoard(h, WS2, 'c1', { baseVersion: 1, version: 2, updatedAt: 20 })).status).toBe(200);

    // stale writer still on version 1
    const stale = await putBoard(h, WS2, 'c1', { baseVersion: 1, version: 2, updatedAt: 30 });
    expect(stale.status).toBe(409);
    expect(stale.json).toEqual({ code: 'conflict', serverVersion: 2, serverUpdatedAt: 20 });
    // creating something that exists
    expect((await putBoard(h, WS2, 'c1')).json).toMatchObject({ code: 'conflict', serverVersion: 2 });
    // updating something absent
    const absent = await putBoard(h, WS2, 'nope', { baseVersion: 3, version: 4 });
    expect(absent.json).toEqual({ code: 'conflict', serverVersion: 0, serverUpdatedAt: 0 });
  });

  it('serialises concurrent writers: exactly one wins', async () => {
    const ws = 'C'.repeat(32);
    await call(h, 'PUT', `/${ws}/header`, header);
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => putBoard(h, ws, 'race', { updatedAt: i + 1 })));
    expect(results.filter(r => r.status === 200)).toHaveLength(1);
    expect(results.filter(r => r.status === 409)).toHaveLength(7);
  });

  it('rejects unknown fields, bad shapes and inconsistent versions', async () => {
    const ws = 'D'.repeat(32);
    await call(h, 'PUT', `/${ws}/header`, header);
    expect((await putBoard(h, ws, 'x', { title: 'Rahasia' })).status).toBe(400);
    expect((await putBoard(h, ws, 'x', { version: 5 })).status).toBe(400); // != baseVersion + 1
    expect((await putBoard(h, ws, 'x', { blob: 'not base64!!' })).status).toBe(400);
    expect((await putBoard(h, ws, 'x', { blob: blobOf(8) })).status).toBe(400); // too small to be an envelope
    expect((await putBoard(h, ws, 'x', { updatedAt: 'now' })).status).toBe(400);
    expect((await putBoard(h, ws, 'x', { meta: { title: 'x' } })).status).toBe(400);
    expect((await call(h, 'PUT', `/${ws}/header`, { ...header, extra: 1 })).status).toBe(400);
    expect((await call(h, 'PUT', `/${ws}/boards/x`, '{bad json')).status).toBe(400);
    expect((await call(h, 'PUT', `/${ws}/boards/x`, '[]')).status).toBe(400);
    const r = await putBoard(h, ws, 'x', { title: 'Rahasia' });
    expect(JSON.stringify(r.json)).not.toContain('Rahasia'); // never echoes values
  });

  it('rejects invalid ids and traversal attempts without touching the filesystem', async () => {
    const outside = path.join(path.dirname(h.dir), 'trido-sync-escape.txt');
    const attempts = [
      `/api/sync/${WS}/boards/..`,
      `/api/sync/${WS}/boards/%2e%2e`,
      `/api/sync/${WS}/boards/%2E%2E%2F%2E%2E%2Fescape`,
      `/api/sync/${WS}/boards/..%2f..%2fescape`,
      `/api/sync/${WS}/boards/a%00b`,
      `/api/sync/${WS}/boards/a%5Cb`,
      `/api/sync/${WS}/boards/${'a'.repeat(65)}`,
      `/api/sync/..%2F..%2Fescape/boards/x`,
      `/api/sync/${'A'.repeat(31)}/boards`,
      `/api/sync/${'A'.repeat(33)}/header`,
      `/api/sync/${WS}%2F..%2F..%2Fx/header`
    ];
    for (const p of attempts) {
      for (const method of ['GET', 'PUT', 'DELETE']) {
        const body = method === 'PUT' ? JSON.stringify({ baseVersion: 0, version: 1, updatedAt: 1, blob: blobOf(64) }) : undefined;
        const r = await raw(h, method, p, body);
        expect([400, 404], `${method} ${p} -> ${r.status}`).toContain(r.status);
      }
    }
    expect(fs.existsSync(outside)).toBe(false);
    // nothing but workspace dirs under the sync dir
    for (const name of fs.readdirSync(h.dir)) expect(name).toMatch(/^w_[A-Za-z0-9_-]{32}$/);
  });

  it('stores files privately (0600) under validated names', async () => {
    const ws = 'E'.repeat(32);
    await call(h, 'PUT', `/${ws}/header`, header);
    await putBoard(h, ws, 'perm');
    const wsDir = path.join(h.dir, `w_${ws}`);
    const file = path.join(wsDir, 'boards', 'b_perm.bin');
    expect(fs.existsSync(file)).toBe(true);
    if (process.platform !== 'win32') {
      expect(fs.statSync(file).mode & 0o777).toBe(0o600);
      expect(fs.statSync(path.join(wsDir, 'header.json')).mode & 0o777).toBe(0o600);
      expect(fs.statSync(wsDir).mode & 0o777).toBe(0o700);
    }
    expect(fs.readdirSync(path.join(wsDir, 'boards')).filter(n => n.endsWith('.tmp'))).toEqual([]);
  });

  it('answers JSON for unknown routes and oversize bodies', async () => {
    expect((await raw(h, 'GET', `/api/sync/${WS}/nothing`)).json).toEqual({ code: 'not_found' });
    const ws = 'F'.repeat(32);
    await call(h, 'PUT', `/${ws}/header`, header);
    const huge = JSON.stringify({ baseVersion: 0, version: 1, updatedAt: 1, blob: 'A'.repeat(13 * 1024 * 1024) });
    const r = await call(h, 'PUT', `/${ws}/boards/big`, huge);
    expect(r.status).toBe(413);
    expect(r.json).toEqual({ code: 'payload_too_large' });
  });

  it('rejects ciphertext over 8 MB decoded', async () => {
    const ws = '9'.repeat(32);
    await call(h, 'PUT', `/${ws}/header`, header);
    const ok = await putBoard(h, ws, 'edge', { blob: blobOf(8 * 1024 * 1024) });
    expect(ok.status).toBe(200);
    const over = await putBoard(h, ws, 'over', { blob: blobOf(8 * 1024 * 1024 + 3) });
    expect([400, 413]).toContain(over.status);
    expect((await call(h, 'GET', `/${ws}/boards/over`)).status).toBe(404);
  });
});

describe('sync server: limits', () => {
  it('enforces the per-workspace quota (replacements count net)', async () => {
    const h = await start({ maxWorkspaceMb: 0.0005 }); // ~524 bytes
    try {
      await call(h, 'PUT', `/${WS}/header`, header);
      expect((await putBoard(h, WS, 'q1', { blob: blobOf(300) })).status).toBe(200);
      const over = await putBoard(h, WS, 'q2', { blob: blobOf(300) });
      expect(over.status).toBe(413);
      expect(over.json).toEqual({ code: 'quota_exceeded' });
      // replacing q1 with a same-sized blob is fine
      expect((await putBoard(h, WS, 'q1', { baseVersion: 1, version: 2, blob: blobOf(310) })).status).toBe(200);
      expect((await call(h, 'DELETE', `/${WS}/boards/q1`)).status).toBe(200);
      expect((await putBoard(h, WS, 'q2', { blob: blobOf(300) })).status).toBe(200);
    } finally { await h.close(); }
  });

  it('caps boards per workspace and number of workspaces', async () => {
    const h = await start({ maxBoardsPerWorkspace: 2, maxWorkspaces: 2 });
    try {
      await call(h, 'PUT', `/${WS}/header`, header);
      expect((await putBoard(h, WS, 'a')).status).toBe(200);
      expect((await putBoard(h, WS, 'b')).status).toBe(200);
      expect((await putBoard(h, WS, 'c')).json).toEqual({ code: 'board_limit' });
      expect((await putBoard(h, WS, 'a', { baseVersion: 1, version: 2 })).status).toBe(200); // update still fine
      expect((await call(h, 'PUT', `/${WS2}/header`, header)).status).toBe(201);
      const third = await call(h, 'PUT', `/${'C'.repeat(32)}/header`, header);
      expect(third.status).toBe(503);
      expect(third.json).toEqual({ code: 'workspace_limit' });
      expect((await call(h, 'PUT', `/${WS2}/header`, header)).status).toBe(200); // existing workspace unaffected
    } finally { await h.close(); }
  });

  it('rate limits per client IP', async () => {
    const h = await start({ rateLimitMax: 3 });
    try {
      for (let i = 0; i < 3; i++) expect((await call(h, 'GET', '/status')).status).toBe(200);
      const limited = await call(h, 'GET', '/status');
      expect(limited.status).toBe(429);
      expect(limited.json.code).toBe('rate_limited');
      expect(limited.headers.get('retry-after')).toBeTruthy();
    } finally { await h.close(); }
  });
});

describe('sync server: disabled by default', () => {
  it('answers 404 sync_disabled except for status, and creates nothing', async () => {
    const h = await start({ enabled: false });
    try {
      expect((await call(h, 'GET', '/status')).json).toEqual({ enabled: false });
      for (const [m, p] of [['GET', `/${WS}/header`], ['PUT', `/${WS}/boards/x`], ['GET', `/${WS}/boards`], ['DELETE', `/${WS}/boards/x`]] as const) {
        const r = await call(h, m, p, m === 'PUT' ? { baseVersion: 0, version: 1, updatedAt: 1, blob: blobOf(64) } : undefined);
        expect(r.status).toBe(404);
        expect(r.json).toEqual({ code: 'sync_disabled' });
      }
      expect(fs.readdirSync(h.dir)).toEqual([]);
    } finally { await h.close(); }
  });

  it('is disabled unless TRIDO_SYNC=1', () => {
    expect(readSyncConfigFromEnv({} as any).enabled).toBe(false);
    expect(readSyncConfigFromEnv({ TRIDO_SYNC: '0' } as any).enabled).toBe(false);
    expect(readSyncConfigFromEnv({ TRIDO_SYNC: '1' } as any).enabled).toBe(true);
    const cfg = readSyncConfigFromEnv({ TRIDO_SYNC: '1', SYNC_DIR: '/x/y', SYNC_MAX_WORKSPACE_MB: '5', SYNC_MAX_WORKSPACES: '7' } as any);
    expect(cfg).toMatchObject({ dir: '/x/y', maxWorkspaceMb: 5, maxWorkspaces: 7, maxBoardsPerWorkspace: 500 });
    expect(readSyncConfigFromEnv({ SYNC_MAX_WORKSPACE_MB: 'abc' } as any).maxWorkspaceMb).toBe(200);
    expect(readSyncConfigFromEnv({} as any).dir).toBe(path.join(process.cwd(), 'data', 'sync'));
  });
});

describe('sync server: TRIDO_API_TOKEN', () => {
  const prev = process.env.TRIDO_API_TOKEN;
  afterEach(() => {
    if (prev === undefined) delete process.env.TRIDO_API_TOKEN;
    else process.env.TRIDO_API_TOKEN = prev;
  });

  it('requires the token on data routes when configured (status stays public)', async () => {
    process.env.TRIDO_API_TOKEN = 'sekret-token';
    const h = await start();
    try {
      expect((await call(h, 'GET', '/status')).status).toBe(200);
      expect((await call(h, 'PUT', `/${WS}/header`, header)).status).toBe(401);
      expect((await call(h, 'PUT', `/${WS}/header`, header, { 'x-trido-token': 'salah' })).status).toBe(401);
      expect((await call(h, 'PUT', `/${WS}/header`, header, { 'x-trido-token': 'sekret-token' })).status).toBe(201);
      expect((await call(h, 'GET', `/${WS}/boards`)).status).toBe(401);
      expect((await call(h, 'GET', `/${WS}/boards`, undefined, { Authorization: 'Bearer sekret-token' })).status).toBe(200);
      expect(fs.readdirSync(h.dir)).toEqual([`w_${WS}`]);
    } finally { await h.close(); }
  });
});
