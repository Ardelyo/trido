import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import * as Y from 'yjs';
import { createLogger } from '../utils/logger';
import { deepEqual, getMeta, getObjects, getWidgets, applySceneToDoc, toPlain } from '../services/yjsScene';
import { redactQuizConfigForViewers } from './quizRedact';
import type { ServerRoom, RoomStore } from './roomStore';
import { DEFAULT_YJS_LIMITS, type YjsLimits, type YjsStats } from './yjsTypes';

const logger = createLogger('yjs-room');

export const FULL_ORIGIN_RESTORE = 'yjs-restore';
const DERIVE_ORIGIN = 'yjs-derive';

export type ApplyResult = { ok: true } | { ok: false; code: 'crdt_invalid_update' | 'crdt_doc_too_large' };

export interface YjsRoomHooks {
  /** A viewer-doc update was produced; the registry broadcasts it to viewer sockets only. */
  onViewerUpdate: (update: Uint8Array, epoch: string) => void;
  /** The full doc changed (keys per shared map; 'all' after a restore). */
  onFullChange: (change: { widgets: Set<string> | 'all'; objects: boolean; meta: boolean }) => void;
  /** The docs were rebuilt (restore): viewers must reset onto the new viewer doc. */
  onReset: () => void;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Plain-JSON view of a shared value (Y types included, so nested shared types can never dodge redaction). */
const plainValue = (v: unknown): unknown => {
  try { return toPlain(v); } catch { return undefined; }
};

/**
 * One room's CRDT state: the authoritative FULL doc (host view) and a derived VIEWER doc.
 *
 * SECURITY INVARIANT: the viewer doc is written ONLY by `derive()`, which routes every widget through
 * `redactQuizConfigForViewers`. Viewer sockets only ever receive bytes produced by the viewer doc.
 */
export class YjsRoom {
  full!: Y.Doc;
  viewer!: Y.Doc;
  viewerEpoch = '';
  lastGood: Uint8Array = new Uint8Array();
  /** Approximate encoded size of the full doc (precisely recomputed when it nears the cap). */
  approxBytes = 0;
  snapshotDirty = false;
  persistDirty = false;
  lastTouched = Date.now();

  constructor(
    readonly roomId: string,
    private readonly hooks: YjsRoomHooks,
    private readonly limits: YjsLimits,
    private readonly applyFn: (doc: Y.Doc, update: Uint8Array, origin: unknown) => void = (d, u, o) => Y.applyUpdate(d, u, o)
  ) {
    this.buildFull(null);
  }

  // ── construction ───────────────────────────────────────────────────────────

  private buildFull(snapshot: Uint8Array | null) {
    this.full?.off('afterTransaction', this.afterFull);
    this.full?.destroy();
    this.full = new Y.Doc();
    if (snapshot && snapshot.length > 2) Y.applyUpdate(this.full, snapshot, FULL_ORIGIN_RESTORE);
    this.full.on('afterTransaction', this.afterFull);
    this.rebuildViewer();
    this.lastGood = Y.encodeStateAsUpdate(this.full);
    this.approxBytes = this.lastGood.length;
    this.snapshotDirty = false;
  }

  /** Throws away the viewer doc and re-derives it completely (new epoch). Fail-closed: errors leave it empty. */
  private rebuildViewer() {
    this.viewer?.off('update', this.onViewerDocUpdate);
    this.viewer?.destroy();
    this.viewer = new Y.Doc();
    this.viewerEpoch = crypto.randomUUID();
    try {
      this.derive({ widgets: 'all', objects: 'all', meta: 'all' });
    } catch (e: any) {
      logger.error('Viewer derive failed; viewer doc left empty', { name: e?.name });
      this.viewer.destroy();
      this.viewer = new Y.Doc();
    }
    this.viewer.on('update', this.onViewerDocUpdate);
  }

  private onViewerDocUpdate = (update: Uint8Array) => {
    this.hooks.onViewerUpdate(update, this.viewerEpoch);
  };

  // ── derivation (the redaction boundary) ────────────────────────────────────

  private afterFull = (tr: Y.Transaction) => {
    if (tr.origin === FULL_ORIGIN_RESTORE) return;
    const w = tr.changed.get(getWidgets(this.full));
    const o = tr.changed.get(getObjects(this.full));
    const m = tr.changed.get(getMeta(this.full));
    if (!w && !o && !m) return;
    this.snapshotDirty = true;
    this.persistDirty = true;
    try {
      this.derive({ widgets: w ?? new Set(), objects: o ?? new Set(), meta: m ?? new Set() });
    } catch (e: any) {
      // Fail closed: never leave a possibly stale/unredacted viewer doc behind.
      logger.error('Viewer derive failed; rebuilding viewer doc', { name: e?.name });
      this.rebuildViewer();
      this.hooks.onReset();
    }
    this.hooks.onFullChange({ widgets: w ?? new Set<string>(), objects: !!o, meta: !!m });
  };

  private derive(keys: { widgets: Set<string | null> | 'all'; objects: Set<string | null> | 'all'; meta: Set<string | null> | 'all' }) {
    const fw = getWidgets(this.full);
    const fo = getObjects(this.full);
    const fm = getMeta(this.full);
    const vw = getWidgets(this.viewer);
    const vo = getObjects(this.viewer);
    const vm = getMeta(this.viewer);
    const list = (set: Set<string | null> | 'all', map: Y.Map<any>, other: Y.Map<any>): string[] =>
      set === 'all' ? Array.from(new Set([...map.keys(), ...other.keys()])) : Array.from(set).filter((k): k is string => typeof k === 'string');

    this.viewer.transact(() => {
      for (const k of list(keys.widgets, fw, vw)) {
        if (!fw.has(k)) { if (vw.has(k)) vw.delete(k); continue; }
        const raw = plainValue(fw.get(k));
        let safe: unknown;
        if (isRecord(raw)) {
          try { safe = redactQuizConfigForViewers({ [k]: raw as any })[k]; } catch { safe = undefined; }
        }
        // Anything that is not a plain object, or that failed redaction, is withheld from viewers (fail closed).
        if (safe === undefined) { if (vw.has(k)) vw.delete(k); continue; }
        if (!vw.has(k) || !deepEqual(plainValue(vw.get(k)), safe)) vw.set(k, toPlain(safe));
      }
      const mirror = (src: Y.Map<any>, dst: Y.Map<any>, set: Set<string | null> | 'all') => {
        for (const k of list(set, src, dst)) {
          if (!src.has(k)) { if (dst.has(k)) dst.delete(k); continue; }
          const v = plainValue(src.get(k));
          if (!dst.has(k) || !deepEqual(plainValue(dst.get(k)), v)) dst.set(k, v);
        }
      };
      mirror(fo, vo, keys.objects);
      mirror(fm, vm, keys.meta);
    }, DERIVE_ORIGIN);
  }

  // ── updates ────────────────────────────────────────────────────────────────

  /** Validates and applies a host update; restores the last good snapshot on failure. */
  applyHostUpdate(update: Uint8Array, origin: unknown): ApplyResult {
    // Pre-validate on a scratch doc so a malformed update can never touch the live doc.
    const scratch = new Y.Doc();
    try {
      Y.applyUpdate(scratch, update);
    } catch {
      return { ok: false, code: 'crdt_invalid_update' };
    } finally {
      scratch.destroy();
    }
    if (this.approxBytes + update.length > this.limits.maxDocBytes) {
      this.approxBytes = Y.encodeStateAsUpdate(this.full).length;
      if (this.approxBytes + update.length > this.limits.maxDocBytes) return { ok: false, code: 'crdt_doc_too_large' };
    }
    try {
      this.applyFn(this.full, update, origin);
    } catch (e: any) {
      logger.warn('applyUpdate threw; restoring last good snapshot', { name: e?.name });
      this.restore();
      return { ok: false, code: 'crdt_invalid_update' };
    }
    this.approxBytes += update.length;
    this.lastTouched = Date.now();
    if (this.approxBytes > this.limits.maxDocBytes) {
      const real = Y.encodeStateAsUpdate(this.full).length;
      this.approxBytes = real;
      if (real > this.limits.maxDocBytes) {
        this.restore();
        return { ok: false, code: 'crdt_doc_too_large' };
      }
    }
    return { ok: true };
  }

  /** Replaces the live docs by the last good snapshot (and resets viewers onto a re-derived viewer doc). */
  restore() {
    this.buildFull(this.lastGood);
    this.persistDirty = true;
    this.hooks.onFullChange({ widgets: 'all', objects: true, meta: true });
    this.hooks.onReset();
  }

  refreshSnapshot() {
    if (!this.snapshotDirty) return;
    this.lastGood = Y.encodeStateAsUpdate(this.full);
    this.approxBytes = this.lastGood.length;
    this.snapshotDirty = false;
  }

  /** Loads persisted bytes (or seeds from legacy room data); returns false if the bytes are unusable. */
  loadBytes(bytes: Uint8Array): boolean {
    const scratch = new Y.Doc();
    try {
      Y.applyUpdate(scratch, bytes);
    } catch {
      scratch.destroy();
      return false;
    }
    scratch.destroy();
    if (bytes.length > this.limits.maxDocBytes) return false;
    this.buildFull(bytes);
    this.hooks.onFullChange({ widgets: 'all', objects: true, meta: true });
    return true;
  }

  seedFromLegacy(room: ServerRoom) {
    const legacy: any = room.state;
    const objects = Array.isArray(legacy) ? legacy : Array.isArray(legacy?.objects) ? legacy.objects : [];
    const widgets = room.domElements && typeof room.domElements === 'object' ? room.domElements : {};
    if (objects.length === 0 && Object.keys(widgets).length === 0) return;
    applySceneToDoc(this.full, {
      objects, widgets: widgets as Record<string, any>,
      meta: Array.isArray(room.lastViewport) ? { lastViewport: room.lastViewport } : {}
    }, 'yjs-seed');
    this.lastGood = Y.encodeStateAsUpdate(this.full);
    this.approxBytes = this.lastGood.length;
  }

  encodeFull(): Uint8Array { return Y.encodeStateAsUpdate(this.full); }

  destroy() {
    this.full.off('afterTransaction', this.afterFull);
    this.viewer.off('update', this.onViewerDocUpdate);
    this.full.destroy();
    this.viewer.destroy();
  }
}

// ── registry ─────────────────────────────────────────────────────────────────

export interface YjsRegistryOptions {
  store: RoomStore;
  /** Directory for persisted docs; defaults to `<rooms file dir>/crdt`. */
  dir?: string;
  limits?: Partial<YjsLimits>;
  hasSockets: (roomId: string) => boolean;
  emitViewerUpdate: (roomId: string, update: Uint8Array, epoch: string) => void;
  emitViewerReset: (roomId: string, yroom: YjsRoom) => void;
  /** Test hook: replaces Y.applyUpdate on the live doc. */
  applyUpdate?: (doc: Y.Doc, update: Uint8Array, origin: unknown) => void;
}

export const roomFileName = (roomId: string): string =>
  `${crypto.createHash('sha256').update(roomId).digest('hex').slice(0, 40)}.bin`;

export class YjsRegistry {
  readonly limits: YjsLimits;
  readonly stats: YjsStats = { applied: 0, droppedNotHost: 0, droppedRate: 0, droppedTooLarge: 0, invalid: 0, restored: 0, synced: 0 };
  readonly dir: string;
  private readonly rooms = new Map<string, YjsRoom>();
  private persistTimer: NodeJS.Timeout | null = null;
  private maintenance: NodeJS.Timeout;
  private writing: Promise<void> = Promise.resolve();
  private closed = false;
  private seq = 0;

  constructor(private readonly opts: YjsRegistryOptions) {
    this.limits = { ...DEFAULT_YJS_LIMITS, ...opts.limits };
    this.dir = opts.dir ?? path.join(path.dirname(opts.store.filePath), 'crdt');
    this.maintenance = setInterval(() => this.maintain(), Math.max(50, Math.min(this.limits.snapshotIntervalMs, 5_000)));
    this.maintenance.unref();
  }

  get(roomId: string): YjsRoom | undefined { return this.rooms.get(roomId); }
  get size(): number { return this.rooms.size; }

  private filePath(roomId: string) { return path.join(this.dir, roomFileName(roomId)); }

  /** Returns the room's doc pair, loading persisted bytes (or seeding from legacy data) on first use. */
  ensure(roomId: string, serverRoom: ServerRoom): YjsRoom {
    const existing = this.rooms.get(roomId);
    if (existing) { existing.lastTouched = Date.now(); return existing; }
    const yroom = new YjsRoom(roomId, {
      onViewerUpdate: (u, epoch) => this.opts.emitViewerUpdate(roomId, u, epoch),
      onFullChange: change => this.mirror(roomId, change),
      onReset: () => { this.stats.restored++; this.opts.emitViewerReset(roomId, yroom); }
    }, this.limits, this.opts.applyUpdate);
    this.rooms.set(roomId, yroom);
    let loaded = false;
    try {
      const file = this.filePath(roomId);
      const st = fs.statSync(file, { throwIfNoEntry: false });
      if (st) {
        // A file older than the room itself belongs to a previous incarnation of the same id.
        if (st.mtimeMs + 1 < serverRoom.createdAt || st.size > this.limits.maxDocBytes) {
          fs.rmSync(file, { force: true });
        } else {
          loaded = yroom.loadBytes(new Uint8Array(fs.readFileSync(file)));
          if (!loaded) logger.warn('Ignoring corrupt CRDT file', { roomId });
        }
      }
    } catch (e: any) {
      logger.error('Failed to load CRDT doc', { name: e?.name, code: e?.code });
    }
    if (!loaded) {
      yroom.seedFromLegacy(serverRoom);
      this.mirror(roomId, { widgets: 'all', objects: true, meta: true });
    }
    return yroom;
  }

  /** Keeps the legacy ServerRoom view (quiz validation, legacy persistence, late legacy joiners) in step. */
  private mirror(roomId: string, change: { widgets: Set<string> | 'all'; objects: boolean; meta: boolean }) {
    const room = this.opts.store.rooms.get(roomId);
    const yroom = this.rooms.get(roomId);
    if (!room || !yroom) return;
    room.lastActive = Date.now();
    const fw = getWidgets(yroom.full);
    const dom = (room.domElements && typeof room.domElements === 'object' ? room.domElements : (room.domElements = {})) as Record<string, any>;
    if (change.widgets === 'all') {
      for (const k of Object.keys(dom)) delete dom[k];
      for (const k of fw.keys()) dom[k] = plainValue(fw.get(k));
    } else {
      for (const k of change.widgets) {
        if (typeof k !== 'string') continue;
        if (fw.has(k)) dom[k] = plainValue(fw.get(k)); else delete dom[k];
      }
    }
    if (change.meta) {
      const vp = plainValue(getMeta(yroom.full).get('lastViewport'));
      room.lastViewport = (Array.isArray(vp) ? vp : null) as ServerRoom['lastViewport'];
    }
    this.schedulePersist();
  }

  schedulePersist() {
    if (this.closed || this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.writing = this.writing.then(() => this.writeDirtyAsync()).catch(() => {});
    }, this.limits.persistDebounceMs);
    this.persistTimer.unref();
  }

  private syncLegacyState(roomId: string, yroom: YjsRoom) {
    const room = this.opts.store.rooms.get(roomId);
    if (!room) return;
    const order = getMeta(yroom.full).get('order');
    const om = getObjects(yroom.full);
    const keys: string[] = [];
    const used = new Set<string>();
    if (Array.isArray(order)) for (const k of order) if (typeof k === 'string' && om.has(k) && !used.has(k)) { used.add(k); keys.push(k); }
    for (const k of Array.from(om.keys()).filter(x => !used.has(x)).sort()) keys.push(k);
    const objects = keys.map(k => plainValue(om.get(k)));
    const prev: any = room.state;
    room.state = (prev && !Array.isArray(prev) && typeof prev === 'object' ? { ...prev, objects } : objects) as ServerRoom['state'];
    this.opts.store.schedulePersist();
  }

  private async writeDirtyAsync() {
    for (const [roomId, yroom] of this.rooms) {
      if (!yroom.persistDirty) continue;
      yroom.persistDirty = false;
      this.syncLegacyState(roomId, yroom);
      const data = yroom.encodeFull();
      const file = this.filePath(roomId);
      const tmp = `${file}.${process.pid}.${++this.seq}.tmp`;
      try {
        await fs.promises.mkdir(this.dir, { recursive: true, mode: 0o700 });
        await fs.promises.writeFile(tmp, data, { mode: 0o600 });
        if (this.closed) { await fs.promises.unlink(tmp).catch(() => {}); return; }
        await fs.promises.rename(tmp, file);
      } catch (e: any) {
        yroom.persistDirty = true;
        await fs.promises.unlink(tmp).catch(() => {});
        logger.error('CRDT persist failed', { name: e?.name, code: e?.code });
      }
    }
  }

  /** Resolves when pending debounced writes have been written (tests / graceful paths). */
  async idle(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
      this.writing = this.writing.then(() => this.writeDirtyAsync()).catch(() => {});
    }
    await this.writing;
  }

  private writeSync(roomId: string, yroom: YjsRoom) {
    try {
      this.syncLegacyState(roomId, yroom);
      fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      const file = this.filePath(roomId);
      const tmp = `${file}.${process.pid}.final.tmp`;
      fs.writeFileSync(tmp, yroom.encodeFull(), { mode: 0o600 });
      fs.renameSync(tmp, file);
      yroom.persistDirty = false;
    } catch (e: any) {
      logger.error('Final CRDT flush failed', { name: e?.name, code: e?.code });
    }
  }

  /** Synchronous flush of every dirty doc (shutdown). Safe to call repeatedly. */
  flushSync() {
    if (this.persistTimer) { clearTimeout(this.persistTimer); this.persistTimer = null; }
    for (const [roomId, yroom] of this.rooms) if (yroom.persistDirty) this.writeSync(roomId, yroom);
  }

  private maintain() {
    const now = Date.now();
    for (const [roomId, yroom] of Array.from(this.rooms)) {
      yroom.refreshSnapshot();
      const inStore = this.opts.store.rooms.has(roomId);
      if (!inStore) {
        // Room evicted (TTL): drop the doc and its file.
        yroom.destroy();
        this.rooms.delete(roomId);
        fs.rmSync(this.filePath(roomId), { force: true });
        continue;
      }
      if (!this.opts.hasSockets(roomId) && now - yroom.lastTouched > this.limits.idleUnloadMs) {
        if (yroom.persistDirty) this.writeSync(roomId, yroom);
        yroom.destroy();
        this.rooms.delete(roomId);
      }
    }
  }

  dispose() {
    clearInterval(this.maintenance);
    this.flushSync();
    this.closed = true;
  }
}
