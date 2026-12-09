import * as Y from 'yjs';
import {
  applySceneToDoc, observeScene, sceneFromDoc, toUint8,
  type SceneChange, type YScene
} from './yjsScene';

/**
 * Framework-free client for the Yjs board transport. It never imports socket.io: the integration passes a `send`
 * function (`socket.emit`) and forwards server events into `handle()`.
 *
 *   const sync = createYjsBoardSync({ roomId, role, send: (ev, p) => socket.emit(ev, p) });
 *   socket.on('y-update', p => sync.handle('y-update', p));
 *   socket.on('y-sync-reply', p => sync.handle('y-sync-reply', p));
 *   socket.on('connect', () => sync.start());        // also after every reconnect: resends the state vector
 *   socket.on('disconnect', () => sync.handleDisconnect());
 *   sync.onRemoteScene(scene => applyToCanvas(scene));
 *   sync.pushScene(currentScene);                    // hosts only
 */

export interface YjsSyncTimers {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

export interface YjsBoardSyncOptions {
  roomId: string;
  send: (event: 'y-sync' | 'y-update', payload: Record<string, unknown>) => void;
  role: 'host' | 'viewer' | string;
  /** Transaction origin of local edits (never reported back by observers). */
  localOrigin?: unknown;
  /** Coalescing window for outgoing updates. Default 50 ms. */
  coalesceMs?: number;
  /** Injectable clock for tests. */
  timers?: YjsSyncTimers;
}

export interface YjsBoardSync {
  start(): void;
  stop(): void;
  handle(event: string, payload: unknown): void;
  /** Hosts: diff `scene` against the doc and send the resulting small update. Returns false for viewers. */
  pushScene(scene: YScene): boolean;
  onRemoteScene(cb: (scene: YScene, change: SceneChange) => void): () => void;
  /** Call on socket disconnect: stops sending; the next `start()` re-syncs through state vectors. */
  handleDisconnect(): void;
  /** Sends any coalesced update immediately. */
  flush(): void;
  getStateVector(): Uint8Array;
  getScene(): YScene;
  readonly doc: Y.Doc;
  readonly isSynced: boolean;
}

const defaultTimers: YjsSyncTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: h => clearTimeout(h as ReturnType<typeof setTimeout>)
};

const isEmptyUpdate = (u: Uint8Array) => u.length <= 2;

export function createYjsBoardSync(opts: YjsBoardSyncOptions): YjsBoardSync {
  const { roomId, send } = opts;
  const isHost = opts.role === 'host';
  const localOrigin = opts.localOrigin ?? 'trido-local';
  const coalesceMs = opts.coalesceMs ?? 50;
  const timers = opts.timers ?? defaultTimers;

  let doc = new Y.Doc();
  let started = false;
  let connected = false;
  let synced = false;
  let epoch: string | undefined;
  let pending: Uint8Array[] = [];
  let timer: unknown = null;
  const listeners = new Set<(scene: YScene, change: SceneChange) => void>();
  let unobserve: (() => void) | null = null;
  let unsubscribeDoc: (() => void) | null = null;

  const clearTimer = () => { if (timer !== null) { timers.clearTimeout(timer); timer = null; } };

  const flush = () => {
    clearTimer();
    if (!isHost || !connected || pending.length === 0) return;
    const merged = pending.length === 1 ? pending[0] : Y.mergeUpdates(pending);
    pending = [];
    send('y-update', { roomId, update: merged });
  };

  const attach = () => {
    const onUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin !== localOrigin || !isHost) return;
      pending.push(update);
      if (connected && timer === null) timer = timers.setTimeout(() => { timer = null; flush(); }, coalesceMs);
    };
    doc.on('update', onUpdate);
    unsubscribeDoc = () => doc.off('update', onUpdate);
    unobserve = observeScene(doc, change => {
      const scene = sceneFromDoc(doc);
      for (const cb of Array.from(listeners)) cb(scene, change);
    }, localOrigin);
  };
  const detach = () => { unobserve?.(); unobserve = null; unsubscribeDoc?.(); unsubscribeDoc = null; };
  attach();

  const sendSync = () => {
    const payload: Record<string, unknown> = { roomId, stateVector: Y.encodeStateVector(doc) };
    if (epoch) payload.epoch = epoch;
    send('y-sync', payload);
  };

  const handleUpdate = (p: any) => {
    const bytes = toUint8(p?.update);
    if (!bytes) return;
    if (p.reset === true && !isHost) {
      // Viewer doc was rebuilt server-side: start over from a fresh doc and report the whole scene.
      detach();
      doc.destroy();
      doc = new Y.Doc();
      attach();
      pending = [];
    }
    if (typeof p.epoch === 'string') epoch = p.epoch;
    try {
      Y.applyUpdate(doc, bytes, 'remote');
    } catch {
      return;
    }
    if (p.reset === true && !isHost) {
      const scene = sceneFromDoc(doc);
      const change: SceneChange = {
        objects: { added: scene.objects.map((o, i) => String(o?.id ?? i)), updated: [], removed: [], reordered: true },
        widgets: { added: Object.keys(scene.widgets), updated: [], removed: [] },
        meta: Object.keys(scene.meta ?? {})
      };
      for (const cb of Array.from(listeners)) cb(scene, change);
    }
  };

  const handleSyncReply = (p: any) => {
    const sv = toUint8(p?.stateVector, 64 * 1024);
    if (!sv) return;
    if (typeof p.epoch === 'string') epoch = p.epoch;
    if (isHost) {
      // Push whatever the server lacks (edits made offline, or a fresh server).
      let diff: Uint8Array | null = null;
      try { diff = Y.encodeStateAsUpdate(doc, sv); } catch { diff = null; }
      // The buffered updates are contained in this diff.
      pending = [];
      clearTimer();
      if (diff && !isEmptyUpdate(diff) && connected) send('y-update', { roomId, update: diff });
    }
    synced = true;
  };

  return {
    start() {
      if (!unobserve) attach();
      started = true;
      connected = true;
      synced = false;
      sendSync();
    },
    stop() {
      if (started) flush();
      started = false;
      connected = false;
      clearTimer();
      detach();
    },
    handleDisconnect() {
      connected = false;
      synced = false;
      clearTimer();
    },
    handle(event, payload) {
      if (!payload || typeof payload !== 'object' || (payload as any).roomId !== roomId) return;
      if (event === 'y-update') handleUpdate(payload);
      else if (event === 'y-sync-reply') handleSyncReply(payload);
    },
    pushScene(scene) {
      if (!isHost) return false;
      applySceneToDoc(doc, scene, localOrigin);
      return true;
    },
    onRemoteScene(cb) {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    flush,
    getStateVector: () => Y.encodeStateVector(doc),
    getScene: () => sceneFromDoc(doc),
    get doc() { return doc; },
    get isSynced() { return synced; }
  };
}
