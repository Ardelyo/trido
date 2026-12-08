// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ── in-memory stand-ins for IndexedDB-backed modules and the zustand store ──
const h = vi.hoisted(() => {
  const state = {
    db: new Map<string, any>(),
    store: null as any
  };
  return state;
});

vi.mock('../services/db', () => ({
  getSessionFromDb: async (id: string) => {
    const v = h.db.get(id);
    return v ? structuredClone(v) : undefined;
  },
  saveSessionToDb: async (s: any) => {
    const c = structuredClone(s);
    delete c.isMeta; delete c.metaSourceId; delete c.pageCount;
    h.db.set(c.id, c);
  },
  getSessionIndex: async () =>
    [...h.db.values()]
      .filter(s => !s.isMeta)
      .map(s => ({ id: s.id, title: s.title, createdAt: s.createdAt, updatedAt: s.updatedAt, thumbnail: s.thumbnail, sizeBytes: s.sizeBytes, pageCount: s.pages.length }))
      .sort((a, b) => b.updatedAt - a.updatedAt)
}));
vi.mock('../services/aiService', () => ({ getAiAuthHeaders: () => ({}) }));
vi.mock('../store', async () => {
  const { create } = await import('zustand');
  const useStore = create<any>((set: any) => ({
    currentSessionId: null as string | null,
    sessions: [] as any[],
    loadSessions: async () => {
      set({ sessions: [...h.db.values()].map(s => ({ id: s.id, title: s.title, updatedAt: s.updatedAt })) });
    }
  }));
  h.store = useStore;
  return { useStore };
});

import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import express from 'express';
import type { AddressInfo } from 'net';
import { createSyncRouter } from '../server/syncRouter';
import type { SyncRouter } from '../server/syncRouter';
import { stopAllRateLimiters } from '../server/rateLimit';
import {
  COPY_SUFFIX, SYNC_STATE_KEY, SyncError, backupAll, connect, deleteRemote, disconnect, getSyncSnapshot,
  listRemote, pullAll, pushBoard, restoreBoard, setAutoSync, fetchSyncStatus
} from '../services/cloudSync';

const PASS = 'kuda biru melompati pagar tua 42';
let server: http.Server;
let router: SyncRouter;
let url = '';
let dir = '';

const startServer = async (enabled = true) => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trido-sync-client-'));
  router = createSyncRouter({
    enabled, dir, maxWorkspaceMb: 50, maxBoardsPerWorkspace: 500, maxWorkspaces: 100,
    rateLimitMax: 100_000, rateLimitWindowMs: 60_000, allowedOrigin: false
  });
  const app = express();
  app.use('/api/sync', router);
  server = http.createServer(app);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
const stopServer = async () => {
  router.dispose();
  await new Promise<void>(r => server.close(() => r()));
  fs.rmSync(dir, { recursive: true, force: true });
};

// Two "devices" = two local databases + two localStorage sync-state blobs.
const devices: Record<string, { db: Map<string, any>; ls: string | null }> = {
  A: { db: new Map(), ls: null },
  B: { db: new Map(), ls: null }
};
let current = 'A';
const switchDevice = (name: string) => {
  devices[current].ls = localStorage.getItem(SYNC_STATE_KEY);
  disconnect();
  current = name;
  h.db = devices[name].db;
  if (devices[name].ls === null) localStorage.removeItem(SYNC_STATE_KEY);
  else localStorage.setItem(SYNC_STATE_KEY, devices[name].ls!);
  h.store.setState({ currentSessionId: null, sessions: [] });
};

const mkBoard = (id: string, title: string, updatedAt: number, extra: Record<string, unknown> = {}) => ({
  id, title, updatedAt, createdAt: 1000, thumbnail: 'data:image/png;base64,AAAA', sizeBytes: 123,
  pages: [{ canvas: { objects: [{ type: 'rect' }] }, dom: {}, previewDataUrl: '', mindmapNodes: [] }],
  messages: [{ role: 'user', text: 'rahasia-pesan' }], lessonPlan: null, ...extra
});

const serverFiles = () => {
  const out: string[] = [];
  const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach(e => (e.isDirectory() ? walk(path.join(d, e.name)) : out.push(path.join(d, e.name))));
  walk(dir);
  return out;
};

afterAll(() => stopAllRateLimiters());
beforeEach(async () => {
  await startServer(); devices.A = { db: new Map(), ls: null }; devices.B = { db: new Map(), ls: null }; current = 'B'; switchDevice('A'); });
afterEach(async () => { disconnect(); vi.useRealTimers(); await stopServer(); });

describe('cloudSync: connect', () => {
  it('creates a workspace, lets a second device join, and rejects wrong passphrases', async () => {
    expect((await connect(PASS, url, { mode: 'create' })).created).toBe(true);
    expect(getSyncSnapshot().connected).toBe(true);
    expect(getSyncSnapshot().workspaceHint).toHaveLength(6);
    disconnect();
    expect(getSyncSnapshot().connected).toBe(false);

    switchDevice('B');
    expect((await connect(PASS, url, { mode: 'join' })).created).toBe(false);
    disconnect();
    await expect(connect('passphrase lain yang panjang', url, { mode: 'join' })).rejects.toMatchObject({ code: 'workspace_not_found' });
    // a typo must not silently create a new workspace in join mode
    expect(fs.readdirSync(dir).length).toBe(1);
  });

  it('never persists the passphrase', async () => {
    await connect(PASS, url, { mode: 'create' });
    const dump = JSON.stringify(Object.fromEntries(Object.entries(localStorage as any)));
    expect(dump).not.toContain(PASS);
    expect(localStorage.getItem(SYNC_STATE_KEY)).not.toMatch(/[A-Za-z0-9_-]{32}"/); // no raw workspace id
  });

  it('rejects weak passphrases when creating and unreachable/disabled servers', async () => {
    await expect(connect('pendek', url, { mode: 'create' })).rejects.toMatchObject({ code: 'weak_passphrase' });
    await expect(connect(PASS, 'ftp://x')).rejects.toBeInstanceOf(SyncError);
    await expect(connect(PASS, 'http://127.0.0.1:1')).rejects.toMatchObject({ code: 'network' });
  });

  it('reports a disabled server', async () => {
    await stopServer();
    await startServer(false);
    expect(await fetchSyncStatus(url)).toEqual({ enabled: false });
    await expect(connect(PASS, url)).rejects.toMatchObject({ code: 'sync_disabled' });
  });
});

describe('cloudSync: backup and restore', () => {
  it('uploads only ciphertext and restores on another device', async () => {
    h.db.set('1001', mkBoard('1001', 'Pecahan Kelas 5', 5000));
    h.db.set('1002', mkBoard('1002', 'Fotosintesis', 6000));
    await connect(PASS, url, { mode: 'create' });
    const s = await backupAll();
    expect(s).toMatchObject({ pushed: 2, failed: 0, manifestOk: true });

    // the server never sees plaintext
    for (const f of serverFiles()) {
      const text = fs.readFileSync(f).toString('latin1');
      expect(text).not.toContain('Pecahan');
      expect(text).not.toContain('Fotosintesis');
      expect(text).not.toContain('rahasia-pesan');
    }

    // second backup is a no-op
    expect((await backupAll()).unchanged).toBe(2);

    switchDevice('B');
    await connect(PASS, url, { mode: 'join' });
    const remote = await listRemote();
    expect(remote.map(r => r.title).sort()).toEqual(['Fotosintesis', 'Pecahan Kelas 5']);
    expect(remote.find(r => r.boardId === '_manifest')).toBeUndefined();

    const pulled = await pullAll();
    expect(pulled).toMatchObject({ restored: 2, failed: 0 });
    expect(h.db.get('1001')).toEqual(mkBoard('1001', 'Pecahan Kelas 5', 5000));
    expect((await pullAll()).unchanged).toBe(2);
  });

  it('restores a single board by id', async () => {
    h.db.set('2001', mkBoard('2001', 'Papan Satu', 100));
    await connect(PASS, url, { mode: 'create' });
    await backupAll();
    switchDevice('B');
    await connect(PASS, url, { mode: 'join' });
    expect((await restoreBoard('2001')).status).toBe('restored');
    expect(h.db.get('2001').title).toBe('Papan Satu');
    await expect(restoreBoard('zzzz')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('never uploads index stubs', async () => {
    h.db.set('3001', { ...mkBoard('3001', 'Stub', 1), isMeta: true });
    await connect(PASS, url, { mode: 'create' });
    await expect(pushBoard('3001')).rejects.toMatchObject({ code: 'not_found' });
    expect((await backupAll()).pushed).toBe(0);
    expect((await listRemote())).toEqual([]);
  });
});

describe('cloudSync: conflicts', () => {
  const setup = async (id: string) => {
    h.db.set(id, mkBoard(id, 'Aljabar', 100));
    await connect(PASS, url, { mode: 'create' });
    await backupAll();
    switchDevice('B');
    await connect(PASS, url, { mode: 'join' });
    await pullAll();
  };

  it('fast-forwards when only the other device changed', async () => {
    await setup('4001');
    switchDevice('A');
    await connect(PASS, url, { mode: 'join' });
    h.db.set('4001', mkBoard('4001', 'Aljabar v2', 200));
    await backupAll();

    switchDevice('B');
    await connect(PASS, url, { mode: 'join' });
    const r = await pullAll();
    expect(r.fastForwarded).toBe(1);
    expect(h.db.get('4001').title).toBe('Aljabar v2');
    expect(h.db.size).toBe(1);
  });

  it('keeps both when both devices changed (pull path)', async () => {
    await setup('4002');
    switchDevice('A');
    await connect(PASS, url, { mode: 'join' });
    h.db.set('4002', mkBoard('4002', 'Dari A', 300));
    await backupAll();

    switchDevice('B');
    await connect(PASS, url, { mode: 'join' });
    h.db.set('4002', mkBoard('4002', 'Dari B', 400)); // local edit after last sync
    const r = await pullAll();
    expect(r.copied).toBe(1);
    const copy = r.outcomes.find(o => o.status === 'copied')!;
    expect(copy.copyTitle).toBe(`Dari A${COPY_SUFFIX}`);
    expect(h.db.get(copy.copyId!).title).toBe(`Dari A${COPY_SUFFIX}`);
    expect(h.db.get('4002').title).toBe('Dari B'); // local untouched
  });

  it('keeps both and still uploads when pushing over a newer remote', async () => {
    await setup('4003');
    switchDevice('A');
    await connect(PASS, url, { mode: 'join' });
    h.db.set('4003', mkBoard('4003', 'A edit', 300));
    await backupAll();

    switchDevice('B');
    await connect(PASS, url, { mode: 'join' });
    h.db.set('4003', mkBoard('4003', 'B edit', 400));
    const s = await pushBoard('4003');
    expect(s.copied).toBe(1);
    const copy = s.outcomes[0];
    expect(h.db.get(copy.copyId!).title).toBe(`A edit${COPY_SUFFIX}`);
    expect(h.db.get('4003').title).toBe('B edit');
    expect((await listRemote()).find(r => r.boardId === '4003')!.title).toBe('B edit');

    // A now fast-forwards to B's version
    switchDevice('A');
    await connect(PASS, url, { mode: 'join' });
    expect((await pullAll()).fastForwarded).toBe(1);
    expect(h.db.get('4003').title).toBe('B edit');
  });

  it('never overwrites the board that is currently open', async () => {
    await setup('4004');
    switchDevice('A');
    await connect(PASS, url, { mode: 'join' });
    h.db.set('4004', mkBoard('4004', 'A baru', 300));
    await backupAll();

    switchDevice('B');
    await connect(PASS, url, { mode: 'join' });
    h.store.setState({ currentSessionId: '4004' });
    const r = await pullAll();
    expect(r.fastForwarded).toBe(0);
    expect(r.copied).toBe(1);
    expect(h.db.get('4004').title).toBe('Aljabar');
    await expect(restoreBoard('4004', { mode: 'overwrite' })).rejects.toMatchObject({ code: 'board_open' });
  });

  it('re-uploads a local board that was deleted remotely', async () => {
    await setup('4005');
    await deleteRemote('4005');
    expect(await listRemote()).toEqual([]);
    h.db.set('4005', mkBoard('4005', 'Lokal tetap', 500));
    const s = await pushBoard('4005');
    expect(s.pushed).toBe(1);
    expect((await listRemote()).map(r => r.boardId)).toEqual(['4005']);
  });

  it('reports a decrypt failure when ciphertext was tampered with on the server', async () => {
    h.db.set('5001', mkBoard('5001', 'Rusak', 100));
    await connect(PASS, url, { mode: 'create' });
    await backupAll();
    const file = serverFiles().find(f => f.endsWith('b_5001.bin'))!;
    const buf = fs.readFileSync(file);
    buf[buf.length - 5] ^= 0xff;
    fs.writeFileSync(file, buf);
    switchDevice('B');
    await connect(PASS, url, { mode: 'join' });
    const r = await pullAll();
    expect(r.failed).toBe(1);
    expect(r.outcomes[0]).toMatchObject({ status: 'failed', error: 'decrypt_failed' });
    expect(h.db.has('5001')).toBe(false);
  });
});

describe('cloudSync: auto-push', () => {
  const waitForServerBoards = async (n: number) => {
    for (let i = 0; i < 300; i++) {
      const r = await fetch(`${url}/api/sync/${(await currentWs())}/boards`);
      const list = (await r.json()) as any[];
      if (list.filter(b => b.boardId !== '_manifest').length >= n) return list;
      await new Promise(res => setImmediate(res));
    }
    throw new Error('auto push did not happen');
  };
  const currentWs = async () => fs.readdirSync(dir).map(n => n.slice(2)).find(n => fs.existsSync(path.join(dir, `w_${n}`, 'boards')) && fs.readdirSync(path.join(dir, `w_${n}`, 'boards')).length >= 0)!;

  it('pushes the open board 10 s after updatedAt changes, never loops, and stops on disconnect', async () => {
    h.db.set('6001', mkBoard('6001', 'Auto', 100));
    await connect(PASS, url, { mode: 'create' });
    h.store.setState({ currentSessionId: '6001', sessions: [{ id: '6001', title: 'Auto', updatedAt: 100 }] });
    setAutoSync(true);
    expect(getSyncSnapshot().autoSync).toBe(true);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const base = vi.getTimerCount();
    const idle = async () => { for (let i = 0; i < 5000 && getSyncSnapshot().busy; i++) await new Promise(res => setImmediate(res)); };
    const version = async () => ((await (await fetch(`${url}/api/sync/${await currentWs()}/boards`)).json()) as any[]).find(b => b.boardId === '6001')?.version;

    // a store update that does not change updatedAt schedules nothing
    h.store.setState({ sessions: [{ id: '6001', title: 'Auto', updatedAt: 100 }] });
    expect(vi.getTimerCount()).toBe(base);

    h.db.set('6001', mkBoard('6001', 'Auto 2', 200));
    h.store.setState({ sessions: [{ id: '6001', title: 'Auto 2', updatedAt: 200 }] });
    expect(vi.getTimerCount()).toBe(base + 1);
    // a second change within the window debounces (still one timer)
    h.store.setState({ sessions: [{ id: '6001', title: 'Auto 2', updatedAt: 201 }] });
    expect(vi.getTimerCount()).toBe(base + 1);
    vi.advanceTimersByTime(9_000);
    expect(await version()).toBeUndefined(); // not yet
    vi.advanceTimersByTime(1_500);

    await waitForServerBoards(1);
    await idle();
    expect(getSyncSnapshot().lastError).toBeNull();
    expect(await version()).toBe(1);

    // its own write never re-arms anything: no further pushes however long we wait
    vi.advanceTimersByTime(60_000);
    await idle();
    expect(await version()).toBe(1);

    // disconnect stops cleanly: later changes push nothing
    h.db.set('6001', mkBoard('6001', 'Auto 3', 300));
    const before = vi.getTimerCount();
    h.store.setState({ sessions: [{ id: '6001', title: 'Auto 3', updatedAt: 300 }] });
    expect(vi.getTimerCount()).toBe(before + 1);
    disconnect();
    expect(vi.getTimerCount()).toBe(before);
    h.store.setState({ sessions: [{ id: '6001', title: 'Auto 4', updatedAt: 400 }] });
    expect(vi.getTimerCount()).toBe(before);
    vi.advanceTimersByTime(60_000);
    await idle();
    expect(await version()).toBe(1);
  });
});
