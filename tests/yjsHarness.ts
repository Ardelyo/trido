// Shared in-process harness for the Yjs CRDT tests (not a test file).
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Server } from 'socket.io';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';
import { RoomStore } from '../server/roomStore';
import {
  registerSocketHandlers, type RoomServer, type RoomSocketData, type ServerClientToServer, type ServerServerToClient, type SocketHandlers
} from '../server/socketHandlers';
import type { SocketInterServerEvents } from '../types';
import type { YjsLimits } from '../server/yjsTypes';
import { createYjsBoardSync, type YjsBoardSync } from '../services/yjsSync';

export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export const waitUntil = async (pred: () => boolean, timeoutMs = 3000, what = 'condition') => {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await sleep(5);
  }
};

export class TestClient {
  readonly log: { ev: string; args: any[] }[] = [];
  constructor(readonly socket: ClientSocket) { socket.onAny((ev, ...args) => this.log.push({ ev, args })); }
  emit(ev: string, payload?: unknown) { this.socket.emit(ev, payload); }
  all(ev: string) { return this.log.filter(l => l.ev === ev).map(l => l.args[0]); }
  count(ev: string) { return this.all(ev).length; }
  async waitFor(ev: string, pred: (p: any) => boolean = () => true, timeoutMs = 3000) {
    let hit: any;
    await waitUntil(() => { const h = this.all(ev).filter(pred); hit = h[h.length - 1]; return h.length > 0; }, timeoutMs, `"${ev}"`);
    return hit;
  }
  close() { this.socket.close(); }
}

/** Every byte this client ever received, as a single Buffer (binary payloads raw + everything else as JSON). */
export const receivedBytes = (c: TestClient): Buffer => {
  const parts: Buffer[] = [];
  const walk = (v: unknown) => {
    if (v instanceof Uint8Array) parts.push(Buffer.from(v));
    else if (v instanceof ArrayBuffer) parts.push(Buffer.from(v));
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    else parts.push(Buffer.from(JSON.stringify(v) ?? ''));
  };
  for (const l of c.log) { parts.push(Buffer.from(l.ev)); l.args.forEach(walk); }
  return Buffer.concat(parts);
};

export interface YHarness {
  port: number;
  dir: string;
  store: RoomStore;
  handlers: SocketHandlers;
  io: RoomServer;
  client: () => Promise<TestClient>;
  board: (roomId: string, opts?: { token?: string; coalesceMs?: number }) => Promise<Board>;
  stop: (o?: { keepDir?: boolean }) => Promise<void>;
}

export interface Board {
  c: TestClient;
  sync: YjsBoardSync;
  role: 'host' | 'viewer';
  token?: string;
  crdt?: boolean;
}

export const startHarness = async (opts: {
  dir?: string;
  crdt?: boolean;
  limits?: Partial<YjsLimits>;
  applyUpdate?: (doc: any, update: Uint8Array, origin: unknown) => void;
  maxRooms?: number;
} = {}): Promise<YHarness> => {
  const dir = opts.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'trido-yjs-'));
  const httpServer = createServer();
  const io: RoomServer = new Server<ServerClientToServer, ServerServerToClient, SocketInterServerEvents, RoomSocketData>(httpServer, { cors: { origin: '*' } });
  const store = new RoomStore({ filePath: path.join(dir, 'rooms.json'), maxRooms: opts.maxRooms ?? 50, ttlMs: 60_000, persistDebounceMs: 10 });
  store.load();
  const handlers = registerSocketHandlers(io, {
    store,
    limits: { hostUpdateDebounceMs: 0 },
    crdt: { enabled: opts.crdt ?? true, limits: { persistDebounceMs: 20, snapshotIntervalMs: 50, ...opts.limits }, applyUpdate: opts.applyUpdate }
  });
  await new Promise<void>(r => httpServer.listen(0, '127.0.0.1', r));
  const port = (httpServer.address() as AddressInfo).port;
  const clients: TestClient[] = [];

  const client = async () => {
    const socket = connect(`http://127.0.0.1:${port}`, { transports: ['websocket'], forceNew: true, reconnection: false });
    const c = new TestClient(socket);
    clients.push(c);
    await new Promise<void>((res, rej) => { socket.once('connect', () => res()); socket.once('connect_error', rej); });
    return c;
  };

  const board: YHarness['board'] = async (roomId, o = {}) => {
    const c = await client();
    c.emit('join-room', o.token ? { roomId, hostToken: o.token } : { roomId });
    const rr = await c.waitFor('room-role');
    const sync = createYjsBoardSync({ roomId, role: rr.role, coalesceMs: o.coalesceMs ?? 5, send: (ev, p) => c.emit(ev, p) });
    c.socket.on('y-update', p => sync.handle('y-update', p));
    c.socket.on('y-sync-reply', p => sync.handle('y-sync-reply', p));
    sync.start();
    await waitUntil(() => sync.isSynced, 3000, 'initial sync');
    return { c, sync, role: rr.role, token: rr.hostToken, crdt: rr.crdt };
  };

  return {
    port, dir, store, handlers, io, client, board,
    async stop(o: { keepDir?: boolean } = {}) {
      clients.forEach(c => c.close());
      handlers.dispose();
      await new Promise<void>(r => io.close(() => r()));
      if (!o.keepDir) fs.rmSync(dir, { recursive: true, force: true });
    }
  };
};
