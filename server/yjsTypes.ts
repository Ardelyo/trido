/** Socket.IO event contract of the opt-in Yjs (CRDT) board transport. Additive: not part of types.ts. */

export type BinaryPayload = Uint8Array | ArrayBuffer | number[];

export interface YSyncRequest {
  roomId: string;
  /** `Y.encodeStateVector(clientDoc)`. */
  stateVector: BinaryPayload;
  /** Viewers: epoch from the last `y-sync-reply`; a mismatch makes the server send a full reset diff. */
  epoch?: string;
}

export interface YUpdateIn {
  roomId: string;
  update: BinaryPayload;
}

export interface YUpdateOut {
  roomId: string;
  update: Uint8Array;
  /** 'sync' = answer to y-sync, 'remote' = live broadcast. */
  reason: 'sync' | 'remote';
  /** Viewer doc epoch. */
  epoch?: string;
  /** True when the client must discard its doc and apply `update` onto a fresh one (viewer epoch change). */
  reset?: boolean;
}

export interface YSyncReply {
  roomId: string;
  /** Server state vector for the doc the requester reads from; hosts then push `encodeStateAsUpdate(doc, sv)`. */
  stateVector: Uint8Array;
  epoch?: string;
}

export type YSyncErrorCode =
  | 'crdt_invalid_update'
  | 'crdt_doc_too_large'
  | 'crdt_update_too_large'
  | 'crdt_rate_limited';

export interface YClientToServer {
  'y-sync': (payload: YSyncRequest) => void;
  'y-update': (payload: YUpdateIn) => void;
}

export interface YServerToClient {
  'y-update': (payload: YUpdateOut) => void;
  'y-sync-reply': (payload: YSyncReply) => void;
  'sync-error': (payload: { message: string; code?: string }) => void;
}

export interface YjsLimits {
  /** Max bytes of one client update. Default 1 MiB. */
  maxUpdateBytes: number;
  /** Max encoded doc size. Default 20 MiB. */
  maxDocBytes: number;
  /** Token bucket: sustained updates (and syncs) per second per socket. Default 60. */
  updatesPerSecond: number;
  /** Token bucket capacity (burst). Default = updatesPerSecond. */
  burst?: number;
  /** Debounce for writing the doc to disk. Default 2000 ms. */
  persistDebounceMs: number;
  /** Refresh interval for the last-good in-memory snapshot. Default 2000 ms. */
  snapshotIntervalMs: number;
  /** Unload (after flushing) docs of rooms with no sockets for this long. Default 5 min. */
  idleUnloadMs: number;
}

export const DEFAULT_YJS_LIMITS: YjsLimits = {
  maxUpdateBytes: 1024 * 1024,
  maxDocBytes: 20 * 1024 * 1024,
  updatesPerSecond: 60,
  persistDebounceMs: 2000,
  snapshotIntervalMs: 2000,
  idleUnloadMs: 5 * 60_000
};

export interface YjsStats {
  applied: number;
  droppedNotHost: number;
  droppedRate: number;
  droppedTooLarge: number;
  invalid: number;
  restored: number;
  synced: number;
}
