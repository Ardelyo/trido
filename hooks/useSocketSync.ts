import { useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { useStore } from '../store';
import { CONFIG } from '../constants';
import { CanvasJson, ClientToServerEvents, DomElementState, ServerToClientEvents } from '../types';
import { createLogger } from '../utils/logger';
import { getFabric } from '../utils/fabricRuntime';
import { applyRemoteCanvas, withoutEvents, isPlaceholder } from '../utils/scene';
import { createYjsBoardBinding, type YjsBoardBinding } from './useYjsBoard';
import { toast } from '../utils/toast';
import { useQuizResultsStore } from '../stores/quizResultsStore';
import {
  readStoredNickname, readStoredStudentId, storeStudentId, useStudentQuizStore
} from '../stores/studentQuizStore';
import {
  emitQuizAnswer, emitQuizControl, emitStudentJoin, registerQuizTransport, requestQuizResults
} from '../stores/quizSocketBridge';

const logger = createLogger('socket-sync');

type BoardSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
/**
 * The server keeps a room's canvas as a plain array of objects (deltas push into it), but fabric's
 * loadFromJSON needs `{ version, objects }`. Passing the bare array loads nothing, so late joiners
 * would never see shapes drawn before they arrived.
 */
export function toFabricJson(data: unknown): any {
  if (Array.isArray(data)) return { version: '5.3.0', objects: data };
  return data;
}

export type SocketRole = 'host' | 'viewer' | 'pending';
export type SocketConnection = 'disabled' | 'connecting' | 'connected' | 'reconnecting';

const HOST_TOKEN_PREFIX = 'trido_host_token_';
const HOST_ROOM_SESSION_KEY = 'trido_host_room';
/** `sync-error` codes that mean "your student-join was refused". */
const STUDENT_JOIN_ERRORS = new Set(['invalid_nickname', 'room_full', 'not_in_room', 'rate_limited', 'host_cannot_join']);
const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{4,64}$/;

const VIEWPORT_EMIT_MS = 100;
const DOM_EMIT_MS = Math.min(150, CONFIG.ui.socketSyncDebounceMs ?? 150);

/** Unguessable room id: 12 chars from a CSPRNG (never Math.random). */
export const generateRoomId = (): string => {
  const c: any = typeof globalThis !== 'undefined' ? (globalThis as any).crypto : undefined;
  if (c && typeof c.randomUUID === 'function') {
    return c.randomUUID().replace(/-/g, '').slice(0, 12);
  }
  if (c && typeof c.getRandomValues === 'function') {
    const bytes = new Uint8Array(12);
    c.getRandomValues(bytes);
    return Array.from(bytes, (b: number) => (b % 36).toString(36)).join('');
  }
  throw new Error('Secure random generator unavailable; cannot create a collaboration room.');
};

const readHostToken = (roomId: string): string | undefined => {
  try {
    return localStorage.getItem(HOST_TOKEN_PREFIX + roomId) || undefined;
  } catch {
    return undefined;
  }
};

const saveHostToken = (roomId: string, token: string) => {
  try {
    localStorage.setItem(HOST_TOKEN_PREFIX + roomId, token);
  } catch {
    /* storage unavailable: hosting still works for this page load */
  }
};

const shallowEqualDom = (a: Record<string, DomElementState>, b: Record<string, DomElementState>): boolean => {
  if (a === b) return true;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (a[k] !== b[k]) return false;
  }
  return true;
};

/** Trailing throttle: at most one call per `ms`, always delivering the latest value. */
const createTrailingEmitter = <T,>(ms: number, send: (value: T) => void) => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let latest: T | undefined;
  let hasValue = false;
  return {
    push(value: T) {
      latest = value;
      hasValue = true;
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        if (hasValue) {
          hasValue = false;
          send(latest as T);
        }
      }, ms);
    },
    cancel() {
      if (timer) clearTimeout(timer);
      timer = null;
      hasValue = false;
    },
  };
};

export const useSocketSync = (canvasRef: React.RefObject<any>) => {
  const [roomId, setRoomId] = useState<string>('');
  const [isViewer, setIsViewer] = useState(false);
  const [role, setRole] = useState<SocketRole>('pending');
  const [connection, setConnection] = useState<SocketConnection>('disabled');
  const socketRef = useRef<BoardSocket | null>(null);

  const initialDataRef = useRef<CanvasJson | null>(null);
  const isViewerRef = useRef(false);
  const roleRef = useRef<SocketRole>('pending');
  const roomIdRef = useRef('');
  /** Set while the server runs the opt-in CRDT transport for this room (`room-role.crdt`). */
  const yBindingRef = useRef<YjsBoardBinding | null>(null);

  // Viewer: apply the initial snapshot as soon as the canvas has mounted.
  useEffect(() => {
    if (!isViewer) return;

    const interval = setInterval(() => {
      const canvas = canvasRef.current;
      if (canvas && initialDataRef.current) {
        try {
          applyRemoteCanvas(canvas, initialDataRef.current);
          initialDataRef.current = null;
          clearInterval(interval);
        } catch (e) {
          logger.debug('Failed to load initial canvas data', e);
        }
      }
    }, 100);

    return () => clearInterval(interval);
  }, [isViewer, canvasRef]);

  useEffect(() => {
    // Check if we are in a room from URL
    const params = new URLSearchParams(window.location.search);
    const rawRoom = params.get('room');
    const roomParam = rawRoom && ROOM_ID_PATTERN.test(rawRoom) ? rawRoom : null;

    let currentRoomId: string;
    let startsAsViewer = false;

    if (roomParam) {
      currentRoomId = roomParam;
      startsAsViewer = true;
      isViewerRef.current = true;
      setIsViewer(true);
      useStore.getState().setIsViewerUrl(true);
    } else {
      // Board creator: keep the same room across reloads of this tab so the host token stays valid.
      let stored: string | null = null;
      try { stored = sessionStorage.getItem(HOST_ROOM_SESSION_KEY); } catch { /* ignore */ }
      currentRoomId = stored && ROOM_ID_PATTERN.test(stored) ? stored : generateRoomId();
      try { sessionStorage.setItem(HOST_ROOM_SESSION_KEY, currentRoomId); } catch { /* ignore */ }
    }
    roomIdRef.current = currentRoomId;
    setRoomId(currentRoomId);

    // Attempt socket connection on localhost, local LAN IPs, or configured backend
    const hostname = window.location.hostname;
    const isLocalNetwork =
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname.startsWith('192.168.') ||
      hostname.startsWith('10.') ||
      hostname.startsWith('172.') ||
      hostname.endsWith('.local');
    const customApiUrl = (import.meta as any).env.VITE_API_URL;
    const isVercel = hostname.includes('vercel.app');

    // On Vercel without a custom stateful backend, serverless environment does not support WebSockets
    if (isVercel && !customApiUrl) {
      logger.debug('Socket sync disabled: running on Vercel without external VITE_API_URL stateful backend');
      return;
    }

    const shouldConnect = Boolean(customApiUrl || isLocalNetwork || (startsAsViewer && !isVercel));

    if (!shouldConnect) {
      logger.debug('Running in standalone client mode (socket sync disabled)');
      return;
    }

    const socketUrl = customApiUrl || window.location.origin;
    let hadConnection = false;
    let announcedOutage = false;
    let legacyRoleTimer: ReturnType<typeof setTimeout> | null = null;

    setConnection('connecting');

    // Let socket.io keep retrying with backoff: a Wi-Fi blip must not permanently kill sync.
    const socket: BoardSocket = io(socketUrl, {
      path: '/socket.io',
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 15000,
      randomizationFactor: 0.5,
      timeout: 5000,
      transports: ['websocket', 'polling']
    });

    socketRef.current = socket;

    // Let quiz UI (host widgets, student panel) emit through this socket without prop drilling.
    const unregisterTransport = registerQuizTransport({
      roomId: currentRoomId,
      isConnected: () => socket.connected,
      studentJoin: (nickname, studentId) => {
        socket.emit('student-join', { roomId: currentRoomId, nickname, ...(studentId ? { studentId } : {}) });
        return true;
      },
      answer: (widgetId, questionId, answer) => {
        socket.emit('quiz-answer', { roomId: currentRoomId, widgetId, questionId, answer });
        return true;
      },
      control: (widgetId, action, extra) => {
        if (roleRef.current !== 'host') return false;
        socket.emit('quiz-control', { roomId: currentRoomId, widgetId, action, ...(extra ?? {}) });
        return true;
      },
      requestResults: (widgetId) => {
        if (roleRef.current !== 'host') return false;
        socket.emit('quiz-results-request', { roomId: currentRoomId, ...(widgetId ? { widgetId } : {}) });
        return true;
      },
    });

    const applyRole = (nextRole: 'host' | 'viewer') => {
      roleRef.current = nextRole;
      setRole(nextRole);
      const viewer = nextRole === 'viewer';
      isViewerRef.current = viewer;
      setIsViewer(viewer);
      useStore.getState().setIsViewerUrl(viewer);
      useQuizResultsStore.getState().setHostReady(nextRole === 'host' && socket.connected, currentRoomId);
    };

    socket.on('connect', () => {
      logger.info('Connected to socket server', { socketId: socket.id });
      hadConnection = true;
      if (announcedOutage) {
        announcedOutage = false;
        toast.success('Sinkronisasi papan tersambung kembali.');
      }
      setConnection('connected');
      socket.emit('join-room', { roomId: currentRoomId, hostToken: readHostToken(currentRoomId) });
      // Student mode: a viewer that already picked a nickname in this tab session rejoins silently (also after a reconnect).
      if (startsAsViewer) {
        const quiz = useStudentQuizStore.getState();
        const nickname = quiz.nickname || readStoredNickname();
        if (nickname && !quiz.dismissed) {
          quiz.beginJoin(nickname);
          socket.emit('student-join', { roomId: currentRoomId, nickname, studentId: quiz.studentId ?? readStoredStudentId(currentRoomId) });
        }
      }
      // Older relay servers never answer with `room-role`: the board creator keeps working as host.
      if (legacyRoleTimer) clearTimeout(legacyRoleTimer);
      legacyRoleTimer = setTimeout(() => {
        if (roleRef.current === 'pending' && !startsAsViewer) applyRole('host');
      }, 4000);
    });

    socket.on('room-role', (payload) => {
      if (!payload || payload.roomId !== currentRoomId) return;
      if (payload.role === 'host') {
        if (payload.hostToken) saveHostToken(currentRoomId, payload.hostToken);
        applyRole('host');
      } else if (payload.role === 'viewer') {
        applyRole('viewer');
      }
      // Opt-in CRDT transport. Absent/false: the legacy protocol below is untouched.
      if (payload.crdt === true && (payload.role === 'host' || payload.role === 'viewer')) {
        let binding = yBindingRef.current;
        // Same role after a reconnect: keep the doc (offline edits) and just re-sync through state vectors.
        if (!binding || binding.role !== payload.role) {
          binding?.dispose();
          binding = createYjsBoardBinding({
            roomId: currentRoomId,
            role: payload.role,
            send: (ev, p) => (socket as any).emit(ev, p),
            getCanvas: () => canvasRef.current,
            store: {
              getWidgets: () => useStore.getState().domElements,
              setWidgets: (w) => useStore.getState().setDomElements(w),
              getPageIndex: () => useStore.getState().currentPageIndex,
              getViewport: () => useStore.getState().viewportTransform,
              setViewport: (vp) => useStore.getState().setViewport(vp[0] || 1, vp),
            },
          });
          yBindingRef.current = binding;
        }
        binding.start();
      } else if (yBindingRef.current) {
        yBindingRef.current.dispose();
        yBindingRef.current = null;
      }
    });

    socket.on('y-update', (p) => { yBindingRef.current?.handle('y-update', p); });
    socket.on('y-sync-reply', (p) => { yBindingRef.current?.handle('y-sync-reply', p); });

    socket.on('canvas-init', (raw) => {
      if (yBindingRef.current) return; // CRDT room: state arrives through y-update
      const data = toFabricJson(raw);
      if (isViewerRef.current && data) {
         if (canvasRef.current) {
             try {
               applyRemoteCanvas(canvasRef.current, data);
             } catch(e) {
               logger.debug('Failed to apply canvas init', e);
             }
         } else {
             initialDataRef.current = data;
         }
      }
    });

    socket.on('canvas-update', (raw) => {
      if (yBindingRef.current) return; // CRDT room: state arrives through y-update
      const data = toFabricJson(raw);
      if (isViewerRef.current && canvasRef.current && data) {
         try {
           applyRemoteCanvas(canvasRef.current, data);
         } catch(e) {
           logger.debug('Failed to apply canvas update', e);
         }
      }
    });

    socket.on('canvas-delta', (delta) => {
      if (yBindingRef.current) return;
      if (isViewerRef.current && canvasRef.current && delta) {
         const canvas = canvasRef.current;
         try {
           // Widgets are synced through `dom-elements-*` (store + reconciler); placeholder deltas from older hosts are ignored.
           if (delta.objectData?.isDomPlaceholder) return;
           if (delta.action === 'remove') {
             const toRemove = canvas.getObjects().find((o: any) => o.id === delta.objectId);
             if (toRemove && !isPlaceholder(toRemove)) {
               withoutEvents(canvas, () => canvas.remove(toRemove));
               canvas.requestRenderAll();
             }
           } else if (delta.action === 'add' || delta.action === 'modify') {
             const existing = canvas.getObjects().find((o: any) => o.id === delta.objectId);
             if (existing) {
               if (isPlaceholder(existing)) return;
               existing.set(delta.objectData);
               existing.setCoords();
               canvas.requestRenderAll();
             } else {
               getFabric().util.enlivenObjects([delta.objectData], (objects: any[]) => {
                 if (objects && objects[0]) {
                   const obj = objects[0];
                   obj.id = delta.objectId;
                   withoutEvents(canvas, () => canvas.add(obj));
                   canvas.requestRenderAll();
                 }
               }, '');
             }
           }
         } catch(e) {
           logger.debug('Failed to apply canvas delta update', e);
         }
      }
    });

    socket.on('viewport-update', ({ viewport }) => {
      if (isViewerRef.current && viewport && Array.isArray(viewport)) {
        useStore.getState().setViewport(viewport[0] || 1, viewport);
        if (canvasRef.current) {
          canvasRef.current.setViewportTransform(viewport);
          canvasRef.current.requestRenderAll();
        }
      }
    });

    socket.on('dom-elements-init', (data) => {
        if (yBindingRef.current) return;
        if (isViewerRef.current && data) {
            useStore.getState().setDomElements(data);
        }
    });

    socket.on('dom-elements-update', (data) => {
        if (yBindingRef.current) return;
        if (isViewerRef.current && data) {
            useStore.getState().setDomElements(data);
        }
    });

    // ── Student mode ────────────────────────────────────────────────────────
    socket.on('student-ack', (payload) => {
      if (!payload || typeof payload.studentId !== 'string') return;
      storeStudentId(currentRoomId, payload.studentId);
      const quiz = useStudentQuizStore.getState();
      quiz.onJoinAck(payload);
      // Re-send answers that never got an ack (connection dropped mid-flight).
      for (const p of useStudentQuizStore.getState().pendingAnswers()) {
        socket.emit('quiz-answer', { roomId: currentRoomId, widgetId: p.widgetId, questionId: p.questionId, answer: p.answer });
      }
    });
    socket.on('quiz-answer-ack', (payload) => { if (payload) useStudentQuizStore.getState().onAnswerAck(payload); });
    socket.on('quiz-state', (payload) => { if (payload) useStudentQuizStore.getState().onQuizState(payload); });
    socket.on('quiz-reveal', (payload) => { if (payload) useStudentQuizStore.getState().onReveal(payload); });

    // Host side: roster + aggregated results (the server only ever sends these to host sockets).
    socket.on('participants-update', (payload) => {
      if (payload && Array.isArray(payload.participants)) useQuizResultsStore.getState().setParticipants(payload.participants);
    });
    socket.on('quiz-results', (payload) => { if (payload) useQuizResultsStore.getState().setResults(payload); });

    socket.on('connect_error', (err) => {
      if (!hadConnection) {
        logger.debug('Socket connection unavailable, retrying with backoff (standalone mode meanwhile)', err.message);
      } else if (!announcedOutage) {
        announcedOutage = true;
        toast.info('Koneksi sinkronisasi terputus. Mencoba menyambung kembali…');
      }
      setConnection(hadConnection ? 'reconnecting' : 'connecting');
    });

    socket.on('disconnect', (reason) => {
      logger.debug('Socket disconnected', { reason });
      if (reason === 'io client disconnect') return; // our own cleanup
      yBindingRef.current?.handleDisconnect();
      useQuizResultsStore.getState().setHostReady(false);
      setConnection('reconnecting');
      if (!announcedOutage) {
        announcedOutage = true;
        toast.info('Koneksi sinkronisasi terputus. Mencoba menyambung kembali…');
      }
    });

    socket.on('sync-error', ({ message, code }) => {
      logger.debug('Socket sync error', { message, code });
      if (code && STUDENT_JOIN_ERRORS.has(code)) useStudentQuizStore.getState().onJoinError(code);
    });

    return () => {
      try {
        if (legacyRoleTimer) clearTimeout(legacyRoleTimer);
        unregisterTransport();
        yBindingRef.current?.dispose();
        yBindingRef.current = null;
        useQuizResultsStore.getState().setHostReady(false);
        if (socketRef.current === socket) socketRef.current = null;
        socket.removeAllListeners();
        socket.disconnect();
      } catch {}
    };
    // Runs once on mount: canvasRef is a stable ref object and all other inputs are read from window/env.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync local canvas deltas if host (waits for canvasRef.current to mount if needed)
  useEffect(() => {
     if (isViewer || !socketRef.current || !roomId) return;
     const socket = socketRef.current;
     let attachedCanvas: any = null;
     let pollTimer: ReturnType<typeof setInterval> | null = null;

     const emitDelta = (action: 'add' | 'modify' | 'remove', obj: any) => {
       if (!obj || obj.id === 'agent_cursor' || obj.id === 'spatial_indicator') return;
       if (obj.isDomPlaceholder) return; // derived from the widgets, which sync via dom-elements-update
       const yb = yBindingRef.current;
       if (yb) { // CRDT room: no legacy write events; the binding diffs the whole current scene into the doc
         if (!obj.id && action !== 'remove') obj.id = `obj_${Date.now()}_${generateRoomId().slice(0, 7)}`;
         yb.notifyLocalChange();
         return;
       }
       if (!socket.connected || roleRef.current !== 'host') return;

       if (!obj.id) {
         obj.id = `obj_${Date.now()}_${generateRoomId().slice(0, 7)}`;
       }

       const delta = {
         action,
         objectId: obj.id,
         objectData: action !== 'remove' ? obj.toObject(['id', 'zIndex', 'isDomPlaceholder']) : undefined
       };

       socket.emit('canvas-delta', { roomId, delta });
     };

     const handleObjectAdded = (e: any) => emitDelta('add', e.target);
     const handleObjectModified = (e: any) => emitDelta('modify', e.target);
     const handleObjectRemoved = (e: any) => emitDelta('remove', e.target);

     const attachListeners = (canvas: any) => {
       if (attachedCanvas === canvas) return;
       attachedCanvas = canvas;
       canvas.on('object:added', handleObjectAdded);
       canvas.on('object:modified', handleObjectModified);
       canvas.on('object:removed', handleObjectRemoved);
     };

     if (canvasRef.current) {
       attachListeners(canvasRef.current);
     } else {
       pollTimer = setInterval(() => {
         if (canvasRef.current) {
           attachListeners(canvasRef.current);
           if (pollTimer) {
             clearInterval(pollTimer);
             pollTimer = null;
           }
         }
       }, 100);
     }

     return () => {
        if (pollTimer) clearInterval(pollTimer);
        if (attachedCanvas) {
          attachedCanvas.off('object:added', handleObjectAdded);
          attachedCanvas.off('object:modified', handleObjectModified);
          attachedCanvas.off('object:removed', handleObjectRemoved);
        }
     };
  }, [roomId, isViewer, canvasRef]);

  // Sync viewport + DOM overlay state if host (trailing-throttled; server also enforces host-only writes)
  useEffect(() => {
      if (isViewer || !socketRef.current || !roomId) return;
      const socket = socketRef.current;

      const canEmit = () => socket.connected && roleRef.current === 'host';

      const viewportEmitter = createTrailingEmitter<number[]>(VIEWPORT_EMIT_MS, (viewport) => {
        if (canEmit()) socket.emit('viewport-update', { roomId, viewport });
      });
      const domEmitter = createTrailingEmitter<Record<string, DomElementState>>(DOM_EMIT_MS, (domElements) => {
        if (canEmit()) socket.emit('dom-elements-update', { roomId, domElements });
      });

      // Panning only changes `meta.lastViewport`: throttle it so a pan does not re-serialise the board every frame.
      const crdtViewportEmitter = createTrailingEmitter<boolean>(VIEWPORT_EMIT_MS, () => yBindingRef.current?.notifyLocalChange());

      const unsubscribe = useStore.subscribe((state, prevState) => {
        const yb = yBindingRef.current;
        if (yb) {
          if (state.viewportTransform !== prevState.viewportTransform) crdtViewportEmitter.push(true);
          if (state.currentPageIndex !== prevState.currentPageIndex ||
              (state.domElements !== prevState.domElements && !shallowEqualDom(state.domElements, prevState.domElements))) {
            yb.notifyLocalChange();
          }
          return;
        }
        if (state.viewportTransform !== prevState.viewportTransform) {
          viewportEmitter.push(state.viewportTransform);
        }
        if (state.domElements !== prevState.domElements && !shallowEqualDom(state.domElements, prevState.domElements)) {
          domEmitter.push(state.domElements);
        }
      });

      return () => {
        unsubscribe();
        viewportEmitter.cancel();
        domEmitter.cancel();
        crdtViewportEmitter.cancel();
      };
  }, [roomId, isViewer]);

  return { roomId, isViewer, role, connection, emitStudentJoin, emitQuizAnswer, emitQuizControl, requestQuizResults };
};
