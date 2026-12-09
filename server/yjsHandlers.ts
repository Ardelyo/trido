import type { Socket } from 'socket.io';
import * as Y from 'yjs';
import { createLogger } from '../utils/logger';
import { toUint8 } from '../services/yjsScene';
import { isValidRoomId } from './roomAuth';
import type { RoomStore, ServerRoom } from './roomStore';
import { YjsRegistry, type YjsRoom } from './yjsRoom';
import type { YClientToServer, YServerToClient, YjsLimits, YjsStats, YUpdateOut } from './yjsTypes';

const logger = createLogger('yjs-handlers');

type YSocket = Socket<YClientToServer, YServerToClient>;

/** Max accepted size of a client state vector (it grows ~10 bytes per client id that ever wrote). */
const MAX_STATE_VECTOR_BYTES = 64 * 1024;

export interface YjsTransportDeps {
  store: RoomStore;
  /** Generic socket (the caller's typed socket is structurally wider; events here are additive). */
  isHostOf: (socket: any, roomId: string, room: ServerRoom) => boolean;
  forEachMember: (roomId: string, cb: (socket: any) => void) => void;
  hasSockets: (roomId: string) => boolean;
  limits?: Partial<YjsLimits>;
  applyUpdate?: (doc: Y.Doc, update: Uint8Array, origin: unknown) => void;
}

export interface YjsTransport {
  registry: YjsRegistry;
  /** Loads (or creates) the room's doc pair; call when a socket joins a room. */
  ensureRoom: (roomId: string) => YjsRoom | undefined;
  attach: (socket: any) => void;
  stats: () => YjsStats;
  flushSync: () => void;
  idle: () => Promise<void>;
  dispose: () => void;
}

export const isCrdtEnabled = (): boolean => process.env.TRIDO_CRDT === '1';

export function createYjsTransport(deps: YjsTransportDeps): YjsTransport {
  const { store } = deps;
  const rooms = store.rooms;

  const registry = new YjsRegistry({
    store,
    limits: deps.limits,
    hasSockets: deps.hasSockets,
    applyUpdate: deps.applyUpdate,
    // Viewer sockets ONLY ever receive bytes produced by the (redacted) viewer doc.
    emitViewerUpdate: (roomId, update, epoch) => {
      const room = rooms.get(roomId);
      if (!room) return;
      const payload: YUpdateOut = { roomId, update, reason: 'remote', epoch };
      deps.forEachMember(roomId, s => { if (!deps.isHostOf(s, roomId, room)) s.emit('y-update', payload); });
    },
    emitViewerReset: (roomId, yroom) => {
      const room = rooms.get(roomId);
      if (!room) return;
      const payload: YUpdateOut = {
        roomId, update: Y.encodeStateAsUpdate(yroom.viewer), reason: 'sync', epoch: yroom.viewerEpoch, reset: true
      };
      deps.forEachMember(roomId, s => { if (!deps.isHostOf(s, roomId, room)) s.emit('y-update', payload); });
    }
  });
  const limits = registry.limits;
  const stats = registry.stats;
  const burst = limits.burst ?? limits.updatesPerSecond;

  const ensureRoom = (roomId: string): YjsRoom | undefined => {
    const room = rooms.get(roomId);
    return room ? registry.ensure(roomId, room) : undefined;
  };

  const attach = (rawSocket: any) => {
    const socket = rawSocket as YSocket;
    // Per-socket token bucket shared by y-sync and y-update.
    let tokens = burst;
    let last = Date.now();
    const take = (): boolean => {
      const now = Date.now();
      tokens = Math.min(burst, tokens + ((now - last) / 1000) * limits.updatesPerSecond);
      last = now;
      if (tokens < 1) return false;
      tokens -= 1;
      return true;
    };

    socket.on('y-sync', (payload) => {
      if (!payload || typeof payload !== 'object') return;
      const { roomId, stateVector, epoch } = payload;
      if (!isValidRoomId(roomId) || !socket.rooms.has(roomId)) return;
      const room = rooms.get(roomId);
      if (!room) return;
      if (!take()) { stats.droppedRate++; return; }
      const sv = toUint8(stateVector ?? [], MAX_STATE_VECTOR_BYTES);
      if (!sv) return;
      const yroom = registry.ensure(roomId, room);
      const isHost = deps.isHostOf(socket, roomId, room);
      const doc = isHost ? yroom.full : yroom.viewer;
      try {
        let diff: Uint8Array;
        let reset = false;
        if (!isHost && typeof epoch === 'string' && epoch !== yroom.viewerEpoch) {
          // The client's viewer doc came from another server run / rebuild: its clocks are meaningless here.
          diff = Y.encodeStateAsUpdate(doc);
          reset = true;
        } else {
          diff = Y.encodeStateAsUpdate(doc, sv.length ? sv : undefined);
        }
        const out: YUpdateOut = {
          roomId, update: diff, reason: 'sync',
          ...(isHost ? {} : { epoch: yroom.viewerEpoch }),
          ...(reset ? { reset: true } : {})
        };
        socket.emit('y-update', out);
        socket.emit('y-sync-reply', {
          roomId, stateVector: Y.encodeStateVector(doc), ...(isHost ? {} : { epoch: yroom.viewerEpoch })
        });
        stats.synced++;
      } catch {
        // Malformed state vector: ignore.
      }
    });

    socket.on('y-update', (payload) => {
      if (!payload || typeof payload !== 'object') return;
      const { roomId, update } = payload;
      if (!isValidRoomId(roomId)) return;
      const room = rooms.get(roomId);
      // Non-members and non-hosts (viewers, students) are silently dropped and counted.
      if (!room || !socket.rooms.has(roomId) || !deps.isHostOf(socket, roomId, room)) { stats.droppedNotHost++; return; }
      if (!take()) {
        stats.droppedRate++;
        socket.emit('sync-error', { message: 'Terlalu banyak pembaruan papan.', code: 'crdt_rate_limited' });
        return;
      }
      const bytes = toUint8(update, limits.maxUpdateBytes);
      if (!bytes) {
        stats.droppedTooLarge++;
        socket.emit('sync-error', { message: 'Pembaruan papan terlalu besar.', code: 'crdt_update_too_large' });
        return;
      }
      const yroom = registry.ensure(roomId, room);
      const result = yroom.applyHostUpdate(bytes, socket.id);
      if (result.ok === false) {
        stats.invalid++;
        logger.warn('Rejected CRDT update', { roomId, code: result.code });
        socket.emit('sync-error', {
          message: result.code === 'crdt_doc_too_large' ? 'Papan terlalu besar.' : 'Pembaruan papan tidak valid.',
          code: result.code
        });
        return;
      }
      stats.applied++;
      // Raw update to the OTHER host sockets; viewers get theirs from the viewer doc (see emitViewerUpdate).
      const out: YUpdateOut = { roomId, update: bytes, reason: 'remote' };
      deps.forEachMember(roomId, s => {
        if (s.id !== socket.id && deps.isHostOf(s, roomId, room)) s.emit('y-update', out);
      });
    });
  };

  return {
    registry,
    ensureRoom,
    attach,
    stats: () => ({ ...stats }),
    flushSync: () => registry.flushSync(),
    idle: () => registry.idle(),
    dispose: () => registry.dispose()
  };
}
