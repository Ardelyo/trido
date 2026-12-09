import type { Server, Socket } from 'socket.io';
import { CONFIG } from '../constants';
import type {
  ClientToServerEvents,
  QuizAnswerRejectReason,
  QuizAnswerValue,
  ServerToClientEvents,
  SocketInterServerEvents
} from '../types';
import { createLogger } from '../utils/logger';
import { canWriteToRoom, decideJoinRole, isValidRoomId, parseJoinPayload, withinSizeLimit } from './roomAuth';
import type { RoomStore, ServerRoom } from './roomStore';
import { SlidingWindowLimiter } from './rateLimit';
import {
  answerFitsQuestion,
  extractCorrectAnswers,
  extractExplanations,
  extractQuestions,
  isQuizType,
  sanitizeAnswer
} from './quizModel';
import { redactQuizConfigForViewers } from './quizRedact';
import { sanitizeNickname } from './quizState';
import { createYjsTransport, isCrdtEnabled, type YjsTransport } from './yjsHandlers';
import type { YjsLimits } from './yjsTypes';

const logger = createLogger('socket-handlers');

// ── Socket.IO contract (server side) ──────────────────────────────────────────
// `join-room` accepts the legacy string form or `{ roomId, hostToken? }`; the server answers with `room-role`.
export type JoinRoomPayload = string | { roomId: string; hostToken?: string };
export type ServerClientToServer = Omit<ClientToServerEvents, 'join-room'> & { 'join-room': (payload: JoinRoomPayload) => void };
export type ServerServerToClient = ServerToClientEvents;
export interface RoomSocketData {
  /** Rooms in which this socket proved host rights at join time. */
  hostRooms: Set<string>;
  /** roomId -> studentId for rooms in which this socket registered as a student. */
  students: Map<string, string>;
}
export type RoomServer = Server<ServerClientToServer, ServerServerToClient, SocketInterServerEvents, RoomSocketData>;
type RoomSocket = Socket<ServerClientToServer, ServerServerToClient, SocketInterServerEvents, RoomSocketData>;

export const MAX_ROOMS_PER_SOCKET = 8;
const MAX_DELTA_OBJECTS = 50_000;
const MAX_ID_LENGTH = 128;
const MAX_REVEAL_JSON = 50_000;
const MAX_EXPLANATION_LENGTH = 2_000;

export interface SocketHandlerLimits {
  /** `quiz-answer` events per socket per window. Default 20 per 10 s. */
  answersPerWindow: number;
  answerWindowMs: number;
  /** `student-join` events per socket per window. Default 10 per 10 s. */
  joinsPerWindow: number;
  /** host `quiz-control` + `quiz-results-request` per socket per window. Default 60 per 10 s. */
  controlPerWindow: number;
  windowMs: number;
  /** Trailing coalescing of host-bound `quiz-results` / `participants-update`; <= 0 emits synchronously. */
  hostUpdateDebounceMs: number;
}

export const DEFAULT_SOCKET_LIMITS: SocketHandlerLimits = {
  answersPerWindow: 20,
  answerWindowMs: 10_000,
  joinsPerWindow: 10,
  controlPerWindow: 60,
  windowMs: 10_000,
  hostUpdateDebounceMs: 100
};

export interface SocketHandlerDeps {
  store: RoomStore;
  /** Limits room creation per client address. Created on demand (60 per 10 min) when omitted. */
  roomCreateLimiter?: SlidingWindowLimiter;
  limits?: Partial<SocketHandlerLimits>;
  /**
   * Opt-in Yjs (CRDT) board transport. `enabled` defaults to `process.env.TRIDO_CRDT === '1'`; with it off nothing
   * about the legacy protocol changes (no extra listeners, no `crdt` field on `room-role`).
   */
  crdt?: { enabled?: boolean; limits?: Partial<YjsLimits>; /** test hook */ applyUpdate?: (doc: any, update: Uint8Array, origin: unknown) => void };
}

export interface SocketHandlers {
  /** Stops timers (and, with CRDT on, synchronously flushes persisted docs); call on shutdown / after tests. */
  dispose: () => void;
  /** Present only when the CRDT transport is enabled: `flushSync()`, `idle()`, `stats()`. */
  crdt?: YjsTransport;
}

const isFiniteNumberArray = (v: unknown, maxLen: number): v is number[] =>
  Array.isArray(v) && v.length > 0 && v.length <= maxLen && v.every(n => typeof n === 'number' && Number.isFinite(n));

const idString = (v: unknown): string | null =>
  typeof v === 'string' && v.length > 0 && v.length <= MAX_ID_LENGTH ? v : null;

const CONTROL_ACTIONS = new Set(['lock', 'unlock', 'reset', 'reveal']);

/** Trailing coalescer keyed by string; `ms <= 0` runs the task immediately. */
const createCoalescer = (ms: number) => {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  return {
    schedule(key: string, task: () => void) {
      if (ms <= 0) { task(); return; }
      if (timers.has(key)) return;
      const t = setTimeout(() => { timers.delete(key); task(); }, ms);
      t.unref?.();
      timers.set(key, t);
    },
    dispose() {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
    }
  };
};

/**
 * Registers every Socket.IO handler of the collaboration layer on `io`:
 * room join + host/viewer roles, board sync (host only), and Student mode (nicknames, quiz answers, results).
 */
export function registerSocketHandlers(io: RoomServer, deps: SocketHandlerDeps): SocketHandlers {
  const { store } = deps;
  const rooms = store.rooms;
  const limits: SocketHandlerLimits = { ...DEFAULT_SOCKET_LIMITS, ...deps.limits };
  const roomCreateLimiter = deps.roomCreateLimiter ?? new SlidingWindowLimiter({ windowMs: 10 * 60_000, max: 60 });
  const answerLimiter = new SlidingWindowLimiter({ windowMs: limits.answerWindowMs, max: limits.answersPerWindow });
  const joinLimiter = new SlidingWindowLimiter({ windowMs: limits.windowMs, max: limits.joinsPerWindow });
  const controlLimiter = new SlidingWindowLimiter({ windowMs: limits.windowMs, max: limits.controlPerWindow });
  const coalescer = createCoalescer(limits.hostUpdateDebounceMs);

  const sweepTimer = setInterval(() => {
    answerLimiter.sweep();
    joinLimiter.sweep();
    controlLimiter.sweep();
  }, 60_000);
  sweepTimer.unref();

  const roomHasSockets = (roomId: string) => (io.sockets.adapter.rooms.get(roomId)?.size ?? 0) > 0;

  // ── helpers ────────────────────────────────────────────────────────────────

  const forEachMember = (roomId: string, cb: (s: RoomSocket) => void) => {
    const ids = io.sockets.adapter.rooms.get(roomId);
    if (!ids) return;
    for (const id of Array.from(ids)) {
      const s = io.sockets.sockets.get(id);
      if (s) cb(s);
    }
  };

  const isHostOf = (s: RoomSocket, roomId: string, room: ServerRoom): boolean =>
    canWriteToRoom({
      roomId,
      socketInRoom: s.rooms.has(roomId),
      socketId: s.id,
      roomHostSocketId: room.hostSocketId,
      hostRooms: s.data.hostRooms
    });

  const crdt: YjsTransport | undefined = (deps.crdt?.enabled ?? isCrdtEnabled())
    ? createYjsTransport({
      store,
      isHostOf: (s, roomId, room) => isHostOf(s as RoomSocket, roomId, room),
      forEachMember: (roomId, cb) => forEachMember(roomId, cb),
      hasSockets: roomHasSockets,
      limits: deps.crdt?.limits,
      applyUpdate: deps.crdt?.applyUpdate
    })
    : undefined;

  const emitToHosts = <E extends keyof ServerToClientEvents>(
    roomId: string, event: E, ...args: Parameters<ServerToClientEvents[E]>
  ) => {
    const room = rooms.get(roomId);
    if (!room) return;
    forEachMember(roomId, s => {
      if (isHostOf(s, roomId, room)) (s.emit as (...a: unknown[]) => boolean)(event, ...args);
    });
  };

  const widgetSpecs = (room: ServerRoom, widgetId: string) => {
    const el = room.domElements?.[widgetId];
    if (!el || typeof el !== 'object' || !isQuizType(el.componentType)) return null;
    return { el, specs: extractQuestions(el.componentType, el.config) };
  };

  const emitResults = (roomId: string, widgetId: string) => {
    const room = rooms.get(roomId);
    if (!room) return;
    const found = widgetSpecs(room, widgetId);
    if (!found || found.specs.length === 0) return;
    emitToHosts(roomId, 'quiz-results', room.quiz.buildResults(widgetId, found.specs));
  };

  const scheduleResults = (roomId: string, widgetId: string) =>
    coalescer.schedule(`r:${roomId}:${widgetId}`, () => emitResults(roomId, widgetId));

  const emitParticipants = (roomId: string) => {
    const room = rooms.get(roomId);
    if (!room) return;
    emitToHosts(roomId, 'participants-update', { participants: room.quiz.participants() });
  };

  const scheduleParticipants = (roomId: string) =>
    coalescer.schedule(`p:${roomId}`, () => emitParticipants(roomId));

  const quizStatePayload = (room: ServerRoom, widgetId: string) => ({
    widgetId,
    locked: room.quiz.isLocked(widgetId),
    revealed: room.quiz.isRevealed(widgetId),
    epoch: room.quiz.epoch(widgetId)
  });

  /** Lock/reveal state a late joiner needs (viewers only: reveal data is public once revealed). */
  const sendQuizStateTo = (target: RoomSocket, room: ServerRoom) => {
    for (const widgetId of room.quiz.stateful()) {
      target.emit('quiz-state', quizStatePayload(room, widgetId));
      const reveal = room.quiz.getReveal(widgetId);
      if (reveal) {
        target.emit('quiz-reveal', {
          widgetId,
          correct: reveal.correct,
          ...(reveal.explanations && Object.keys(reveal.explanations).length ? { explanations: reveal.explanations } : {})
        });
      }
    }
  };

  // ── connection ─────────────────────────────────────────────────────────────

  io.use((socket, next) => {
    socket.data.hostRooms = new Set<string>();
    socket.data.students = new Map<string, string>();
    next();
  });

  io.on('connection', (rawSocket) => {
    const socket = rawSocket as RoomSocket;
    logger.info('Client connected', { socketId: socket.id });
    crdt?.attach(socket);

    /** Returns the room only if this socket joined it AND holds host rights; otherwise null (silent reject). */
    const authorizeWrite = (roomId: unknown): ServerRoom | null => {
      if (!isValidRoomId(roomId)) return null;
      const room = rooms.get(roomId);
      if (!room) return null;
      return isHostOf(socket, roomId, room) ? room : null;
    };

    socket.on('join-room', (payload) => {
      const parsed = parseJoinPayload(payload);
      if (!parsed) return;
      const { roomId, hostToken } = parsed;

      let room = rooms.get(roomId);

      if (!room) {
        // Creating a room: enforce per-socket, per-IP and global caps.
        if (socket.rooms.size > MAX_ROOMS_PER_SOCKET) return;
        if (!roomCreateLimiter.hit(socket.handshake.address || socket.id).allowed) {
          socket.emit('sync-error', { message: 'Terlalu banyak ruangan dibuat. Coba lagi nanti.', code: 'rate_limited' });
          return;
        }
        if (store.isFull()) store.evictExpired(roomHasSockets);
        if (store.isFull()) {
          socket.emit('sync-error', { message: 'Server sedang penuh. Coba lagi nanti.', code: 'server_full' });
          return;
        }
      } else if (!socket.rooms.has(roomId) && socket.rooms.size > MAX_ROOMS_PER_SOCKET) {
        return;
      }

      const decision = decideJoinRole(room, hostToken);
      let issuedToken: string | undefined;

      if (decision.role === 'host') {
        if ('hostTokenHash' in decision) {
          issuedToken = decision.hostToken;
          if (room) room.hostTokenHash = decision.hostTokenHash;
          else room = store.createRoom(roomId, decision.hostTokenHash, socket.id);
        }
        const hostRoom = room as ServerRoom;
        hostRoom.hostSocketId = socket.id;
        socket.data.hostRooms.add(roomId);
      }

      const current = room as ServerRoom;
      current.lastActive = Date.now();
      socket.join(roomId);
      if (decision.role === 'host' && issuedToken) store.schedulePersist();

      // Role first, so the client knows its rights before the initial state arrives.
      // `crdt: true` (additive) tells the client it may use the y-sync / y-update transport.
      (socket.emit as (...a: unknown[]) => boolean)('room-role', {
        roomId,
        role: decision.role,
        ...(issuedToken ? { hostToken: issuedToken } : {}),
        ...(crdt ? { crdt: true } : {})
      });
      crdt?.ensureRoom(roomId);

      const isHost = decision.role === 'host';

      // Send current state to newly joined client. Non-host sockets never receive quiz answer keys.
      socket.emit('canvas-init', current.state || []);
      if (current.lastViewport) {
        socket.emit('viewport-update', { socketId: 'host', viewport: current.lastViewport });
      }
      if (current.domElements) {
        socket.emit('dom-elements-init', isHost ? current.domElements : redactQuizConfigForViewers(current.domElements));
      }

      if (isHost) {
        scheduleParticipants(roomId);
        for (const widgetId of current.quiz.answeredWidgets()) scheduleResults(roomId, widgetId);
      } else {
        sendQuizStateTo(socket, current);
      }

      logger.info('Socket joined room', { socketId: socket.id, roomId, role: decision.role });
    });

    // Receive full canvas snapshots (host only)
    socket.on('canvas-update', (payload) => {
      if (!payload || typeof payload !== 'object') return;
      const { roomId, data } = payload as { roomId: unknown; data: unknown };
      const room = authorizeWrite(roomId);
      if (!room) return;
      if (!data || typeof data !== 'object') return;
      if (!withinSizeLimit(data, CONFIG.server.maxCanvasPayloadChars)) {
        logger.warn('Rejected oversized canvas-update', { socketId: socket.id });
        return;
      }
      room.state = data as ServerRoom['state'];
      room.lastActive = Date.now();
      store.schedulePersist();
      socket.to(roomId as string).emit('canvas-update', room.state);
    });

    // Receive incremental canvas object delta updates (host only)
    socket.on('canvas-delta', (payload) => {
      if (!payload || typeof payload !== 'object') return;
      const { roomId, delta } = payload as { roomId: unknown; delta: any };
      const room = authorizeWrite(roomId);
      if (!room || !delta || typeof delta !== 'object') return;
      if (!withinSizeLimit(delta, CONFIG.server.maxDeltaPayloadChars)) {
        logger.warn('Rejected oversized canvas-delta', { socketId: socket.id });
        return;
      }
      const action = delta.action;
      if (action !== 'add' && action !== 'modify' && action !== 'remove') return;
      if ((typeof delta.objectId !== 'string' && typeof delta.objectId !== 'number')) return;
      if (action !== 'remove' && (!delta.objectData || typeof delta.objectData !== 'object')) return;

      const applyToList = (objects: any[]): any[] => {
        if (action === 'add' || action === 'modify') {
          const idx = objects.findIndex((o: any) => o && o.id === delta.objectId);
          if (idx >= 0) {
            objects[idx] = delta.objectData;
          } else if (objects.length < MAX_DELTA_OBJECTS) {
            objects.push(delta.objectData);
          }
          return objects;
        }
        return objects.filter((o: any) => !o || o.id !== delta.objectId);
      };

      if (room.state && !Array.isArray(room.state)) {
        const stateObj = room.state as Record<string, any>;
        stateObj.objects = applyToList(Array.isArray(stateObj.objects) ? stateObj.objects : []);
      } else if (Array.isArray(room.state)) {
        room.state = applyToList(room.state as any[]);
      }
      room.lastActive = Date.now();
      store.schedulePersist();
      socket.to(roomId as string).emit('canvas-delta', delta);
    });

    // Receive viewport updates (host only)
    socket.on('viewport-update', (payload) => {
      if (!payload || typeof payload !== 'object') return;
      const { roomId, viewport } = payload as { roomId: unknown; viewport: unknown };
      const room = authorizeWrite(roomId);
      if (!room || !isFiniteNumberArray(viewport, 16)) return;
      if (!withinSizeLimit(viewport, CONFIG.server.maxViewportPayloadChars)) return;
      room.viewports[socket.id] = viewport;
      room.lastViewport = viewport;
      room.lastActive = Date.now();
      store.schedulePersist();
      socket.to(roomId as string).emit('viewport-update', {
        socketId: socket.id,
        viewport
      });
    });

    socket.on('dom-elements-update', (payload) => {
      if (!payload || typeof payload !== 'object') return;
      const { roomId, domElements } = payload as { roomId: unknown; domElements: unknown };
      const room = authorizeWrite(roomId);
      if (!room || !domElements || typeof domElements !== 'object' || Array.isArray(domElements)) return;
      if (!withinSizeLimit(domElements, CONFIG.server.maxCanvasPayloadChars)) {
        logger.warn('Rejected oversized dom-elements-update', { socketId: socket.id });
        return;
      }
      room.domElements = domElements as ServerRoom['domElements'];
      room.lastActive = Date.now();
      store.schedulePersist();

      // Host sockets get the full data; everyone else gets the answer-redacted copy (computed once).
      let redacted: ServerRoom['domElements'] | null = null;
      forEachMember(roomId as string, s => {
        if (s.id === socket.id) return;
        if (isHostOf(s, roomId as string, room)) {
          s.emit('dom-elements-update', room.domElements);
        } else {
          redacted ??= redactQuizConfigForViewers(room.domElements);
          s.emit('dom-elements-update', redacted);
        }
      });
    });

    // ── Student mode ─────────────────────────────────────────────────────────

    socket.on('student-join', (payload) => {
      if (!payload || typeof payload !== 'object') return;
      const { roomId, nickname, studentId } = payload as { roomId: unknown; nickname: unknown; studentId?: unknown };
      if (!isValidRoomId(roomId)) return;
      if (!joinLimiter.hit(socket.id).allowed) {
        socket.emit('sync-error', { message: 'Terlalu banyak percobaan bergabung. Tunggu sebentar.', code: 'rate_limited' });
        return;
      }
      const room = rooms.get(roomId);
      if (!room || !socket.rooms.has(roomId)) {
        socket.emit('sync-error', { message: 'Belum tergabung di ruangan ini.', code: 'not_in_room' });
        return;
      }
      if (isHostOf(socket, roomId, room)) {
        socket.emit('sync-error', { message: 'Host tidak dapat bergabung sebagai siswa.', code: 'host_cannot_join' });
        return;
      }
      const nick = sanitizeNickname(nickname);
      if (!nick) {
        socket.emit('sync-error', { message: 'Nama panggilan harus 1-24 karakter.', code: 'invalid_nickname' });
        return;
      }
      const resumeId = typeof studentId === 'string' && studentId.length <= MAX_ID_LENGTH ? studentId : undefined;
      const student = room.quiz.join(socket.id, nick, resumeId);
      if (!student) {
        socket.emit('sync-error', { message: 'Ruangan sudah penuh.', code: 'room_full' });
        return;
      }
      socket.data.students.set(roomId, student.id);
      room.lastActive = Date.now();
      socket.emit('student-ack', { studentId: student.id, nickname: student.nickname });
      sendQuizStateTo(socket, room);
      scheduleParticipants(roomId);
    });

    socket.on('quiz-answer', (payload) => {
      if (!payload || typeof payload !== 'object') return;
      const { roomId, widgetId, questionId, answer } = payload as {
        roomId: unknown; widgetId: unknown; questionId: unknown; answer: unknown;
      };
      const wid = idString(widgetId);
      const qid = idString(questionId);
      if (!isValidRoomId(roomId) || !wid || !qid) return;

      const ack = (accepted: boolean, reason?: QuizAnswerRejectReason) =>
        socket.emit('quiz-answer-ack', { widgetId: wid, questionId: qid, accepted, ...(reason ? { reason } : {}) });

      if (!answerLimiter.hit(socket.id).allowed) return ack(false, 'rate_limited');

      const room = rooms.get(roomId);
      const studentId = socket.data.students.get(roomId);
      const student = room && studentId ? room.quiz.students.get(studentId) : undefined;
      if (!room || !student || student.socketId !== socket.id || !socket.rooms.has(roomId)) return ack(false, 'not_joined');

      const found = widgetSpecs(room, wid);
      if (!found) return ack(false, 'unknown_widget');
      const spec = found.specs.find(s => s.id === qid);
      if (!spec) return ack(false, 'unknown_question');

      const clean = sanitizeAnswer(answer);
      if (clean === null || !answerFitsQuestion(spec, clean)) return ack(false, 'invalid_answer');

      const result = room.quiz.submit(wid, qid, student.id, clean);
      if (result.ok === false) return ack(false, result.reason);

      room.lastActive = Date.now();
      ack(true);
      scheduleResults(roomId, wid);
    });

    socket.on('quiz-control', (payload) => {
      if (!payload || typeof payload !== 'object') return;
      const { roomId, widgetId, action, correct, explanations } = payload as {
        roomId: unknown; widgetId: unknown; action: unknown; correct?: unknown; explanations?: unknown;
      };
      const room = authorizeWrite(roomId);
      const wid = idString(widgetId);
      if (!room || !wid || typeof action !== 'string' || !CONTROL_ACTIONS.has(action)) return;
      if (!controlLimiter.hit(socket.id).allowed) return;
      const found = widgetSpecs(room, wid);
      if (!found) return;
      const rid = roomId as string;

      switch (action) {
        case 'lock':
          room.quiz.lock(wid);
          break;
        case 'unlock':
          room.quiz.unlock(wid);
          break;
        case 'reset':
          room.quiz.reset(wid);
          break;
        case 'reveal': {
          // Host-supplied keys win; whatever it leaves out is derived from the widget config the host synced.
          const ids = new Set(found.specs.map(s => s.id));
          const keys: Record<string, QuizAnswerValue> = Object.create(null);
          Object.assign(keys, extractCorrectAnswers(found.el.componentType, found.el.config));
          if (correct && typeof correct === 'object' && !Array.isArray(correct) && withinSizeLimit(correct, MAX_REVEAL_JSON)) {
            for (const [qid, v] of Object.entries(correct as Record<string, unknown>)) {
              const clean = ids.has(qid) ? sanitizeAnswer(v) : null;
              if (clean !== null) keys[qid] = clean;
            }
          }
          const notes: Record<string, string> = Object.create(null);
          Object.assign(notes, extractExplanations(found.el.componentType, found.el.config));
          if (explanations && typeof explanations === 'object' && !Array.isArray(explanations) && withinSizeLimit(explanations, MAX_REVEAL_JSON)) {
            for (const [qid, v] of Object.entries(explanations as Record<string, unknown>)) {
              if (ids.has(qid) && typeof v === 'string') notes[qid] = v.slice(0, MAX_EXPLANATION_LENGTH);
            }
          }
          room.quiz.reveal(wid, { correct: keys, ...(Object.keys(notes).length ? { explanations: notes } : {}) });
          const reveal = room.quiz.getReveal(wid)!;
          io.to(rid).emit('quiz-reveal', {
            widgetId: wid,
            correct: reveal.correct,
            ...(reveal.explanations ? { explanations: reveal.explanations } : {})
          });
          break;
        }
      }

      room.lastActive = Date.now();
      io.to(rid).emit('quiz-state', quizStatePayload(room, wid));
      emitResults(rid, wid);
    });

    socket.on('quiz-results-request', (payload) => {
      if (!payload || typeof payload !== 'object') return;
      const { roomId, widgetId } = payload as { roomId: unknown; widgetId?: unknown };
      const room = authorizeWrite(roomId);
      if (!room) return;
      if (!controlLimiter.hit(socket.id).allowed) return;
      const wid = widgetId === undefined ? null : idString(widgetId);
      if (widgetId !== undefined && !wid) return;

      const targets = wid ? [wid] : room.quiz.answeredWidgets();
      for (const id of targets) {
        const found = widgetSpecs(room, id);
        if (!found || found.specs.length === 0) continue;
        socket.emit('quiz-results', room.quiz.buildResults(id, found.specs));
      }
      socket.emit('participants-update', { participants: room.quiz.participants() });
    });

    // `disconnecting` still has socket.rooms populated (it is empty by `disconnect`).
    socket.on('disconnecting', () => {
      const now = Date.now();
      for (const roomId of socket.rooms) {
        if (roomId === socket.id) continue;
        const room = rooms.get(roomId);
        if (!room) continue;
        delete room.viewports[socket.id];
        if (room.hostSocketId === socket.id) room.hostSocketId = null;
        room.lastActive = now;
      }
      for (const roomId of socket.data.students.keys()) {
        const room = rooms.get(roomId);
        if (room?.quiz.disconnect(socket.id)) scheduleParticipants(roomId);
      }
    });

    socket.on('disconnect', () => {
      logger.info('Client disconnected', { socketId: socket.id });
    });
  });

  return {
    dispose() {
      clearInterval(sweepTimer);
      coalescer.dispose();
      crdt?.dispose();
    },
    ...(crdt ? { crdt } : {})
  };
}
