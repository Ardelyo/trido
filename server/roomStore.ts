import fs from 'fs';
import path from 'path';
import { RoomState } from '../types';
import { createLogger } from '../utils/logger';
import { QuizRoomState } from './quizState';

const logger = createLogger('room-store');

/** In-memory room: client-visible state plus server-only auth/lifecycle metadata. */
export interface ServerRoom extends RoomState {
  /** sha256 hex of the host token (persisted). null for legacy rooms with no owner yet. */
  hostTokenHash: string | null;
  /** Most recent authenticated host socket (runtime only, never persisted). */
  hostSocketId: string | null;
  createdAt: number;
  /** Last join/write/disconnect time; drives TTL eviction. */
  lastActive: number;
  /** Student mode: participants + quiz answers (runtime only, in memory, never persisted). */
  quiz: QuizRoomState;
}

export interface RoomStoreOptions {
  filePath: string;
  maxRooms: number;
  ttlMs: number;
  /** Debounce for coalesced async writes. Default 2000ms. */
  persistDebounceMs?: number;
}

interface PersistedRoom {
  state: unknown;
  viewports?: Record<string, unknown>;
  domElements?: Record<string, unknown>;
  lastViewport?: unknown;
  hostTokenHash?: string | null;
  createdAt?: number;
  lastActive?: number;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

export class RoomStore {
  readonly rooms = new Map<string, ServerRoom>();

  private readonly opts: Required<RoomStoreOptions>;
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<void> | null = null;
  private dirtyWhileWriting = false;
  private seq = 0;
  private closed = false;

  constructor(opts: RoomStoreOptions) {
    this.opts = { persistDebounceMs: 2000, ...opts };
  }

  /** Path of the rooms persistence file (sibling data such as CRDT docs lives next to it). */
  get filePath(): string {
    return this.opts.filePath;
  }

  // ── lifecycle ──────────────────────────────────────────────────────────────

  createRoom(roomId: string, hostTokenHash: string | null, hostSocketId: string | null, now = Date.now()): ServerRoom {
    const room: ServerRoom = {
      state: [],
      viewports: {},
      domElements: {},
      lastViewport: null,
      hostTokenHash,
      hostSocketId,
      createdAt: now,
      lastActive: now,
      quiz: new QuizRoomState()
    };
    this.rooms.set(roomId, room);
    return room;
  }

  isFull(): boolean {
    return this.rooms.size >= this.opts.maxRooms;
  }

  touch(roomId: string, now = Date.now()): void {
    const room = this.rooms.get(roomId);
    if (room) room.lastActive = now;
  }

  /**
   * Removes rooms idle for longer than the TTL that currently have no connected sockets.
   * `hasSockets(roomId)` is supplied by the caller (Socket.IO adapter).
   */
  evictExpired(hasSockets: (roomId: string) => boolean, now = Date.now()): string[] {
    const evicted: string[] = [];
    for (const [id, room] of this.rooms) {
      if (now - room.lastActive > this.opts.ttlMs && !hasSockets(id)) {
        this.rooms.delete(id);
        evicted.push(id);
      }
    }
    if (evicted.length) this.schedulePersist();
    return evicted;
  }

  // ── persistence ────────────────────────────────────────────────────────────

  load(): void {
    try {
      if (!fs.existsSync(this.opts.filePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.opts.filePath, 'utf8'));
      if (!Array.isArray(parsed)) return;
      const now = Date.now();
      for (const entry of parsed) {
        if (this.rooms.size >= this.opts.maxRooms) break;
        if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue;
        const [id, raw] = entry as [string, PersistedRoom];
        if (!isPlainObject(raw)) continue;
        this.rooms.set(id, {
          state: (Array.isArray(raw.state) || isPlainObject(raw.state) ? raw.state : []) as RoomState['state'],
          viewports: {},
          domElements: (isPlainObject(raw.domElements) ? raw.domElements : {}) as RoomState['domElements'],
          lastViewport: (Array.isArray(raw.lastViewport) ? raw.lastViewport : null) as RoomState['lastViewport'],
          hostTokenHash: typeof raw.hostTokenHash === 'string' ? raw.hostTokenHash : null,
          hostSocketId: null,
          createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
          // Restart resets idle timers so a redeploy never instantly evicts everything.
          lastActive: now,
          quiz: new QuizRoomState()
        });
      }
    } catch (e: any) {
      logger.error('Failed to load rooms', { name: e?.name });
    }
  }

  private serialize(): string {
    const entries = Array.from(this.rooms.entries()).map(([id, r]) => [
      id,
      {
        state: r.state,
        domElements: r.domElements,
        lastViewport: r.lastViewport ?? null,
        hostTokenHash: r.hostTokenHash,
        createdAt: r.createdAt,
        lastActive: r.lastActive
      }
    ]);
    return JSON.stringify(entries);
  }

  /** Debounced, coalesced async persistence (at most one write in flight). */
  schedulePersist(): void {
    if (this.closed) return;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.writeAsync();
    }, this.opts.persistDebounceMs);
    this.timer.unref();
  }

  private async writeAsync(): Promise<void> {
    if (this.closed) return;
    if (this.inFlight) {
      this.dirtyWhileWriting = true;
      return;
    }
    const tmp = `${this.opts.filePath}.${process.pid}.${++this.seq}.tmp`;
    this.inFlight = (async () => {
      try {
        const data = this.serialize();
        await fs.promises.mkdir(path.dirname(this.opts.filePath), { recursive: true });
        await fs.promises.writeFile(tmp, data, { encoding: 'utf8', mode: 0o600 });
        if (this.closed) {
          // A synchronous shutdown flush owns the final file; never clobber it with an older snapshot.
          await fs.promises.unlink(tmp).catch(() => {});
          return;
        }
        await fs.promises.rename(tmp, this.opts.filePath);
      } catch (e: any) {
        logger.error('Async save rooms failed', { name: e?.name, code: e?.code });
        await fs.promises.unlink(tmp).catch(() => {});
      }
    })().finally(() => {
      this.inFlight = null;
      if (this.dirtyWhileWriting && !this.closed) {
        this.dirtyWhileWriting = false;
        this.schedulePersist();
      }
    });
    await this.inFlight;
  }

  /** Resolves when the currently running async write (if any) has finished. */
  async idle(): Promise<void> {
    if (this.inFlight) await this.inFlight.catch(() => {});
  }

  /** Synchronous final flush (SIGTERM/SIGINT). After this the store accepts no further persistence. */
  flushSync(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.closed = true;
    try {
      fs.mkdirSync(path.dirname(this.opts.filePath), { recursive: true });
      const tmp = `${this.opts.filePath}.${process.pid}.final.tmp`;
      fs.writeFileSync(tmp, this.serialize(), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, this.opts.filePath);
    } catch (e: any) {
      logger.error('Final flush of rooms failed', { name: e?.name, code: e?.code });
    }
  }
}
