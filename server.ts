import { requireLoopbackUnlessToken } from './server/apiAuth';
import "dotenv/config";

// Suppress @google/genai SDK internal warning about non-text function-call parts.
// The SDK logs this unconditionally at response construction — we extract parts
// directly from candidates[0].content.parts so this warning is a false positive.
const _consoleWarn = console.warn.bind(console);
console.warn = (...args: any[]) => {
  const msg = typeof args[0] === 'string' ? args[0] : '';
  if (msg.includes('non-text parts') && msg.includes('functionCall')) return;
  _consoleWarn(...args);
};

import express from "express";
import path from "path";
import fs from "fs";

import { createServer } from "http";
import { Server } from "socket.io";
import os from "os";
import { aiRouter } from "./server/aiRouter";
import { CONFIG } from "./constants";
import { ClientToServerEvents, ServerToClientEvents, SocketInterServerEvents } from "./types";
import { createLogger } from "./utils/logger";
import { RoomStore, ServerRoom } from "./server/roomStore";
import {
  canWriteToRoom,
  decideJoinRole,
  isValidRoomId,
  parseJoinPayload,
  withinSizeLimit
} from "./server/roomAuth";
import { SlidingWindowLimiter, createRateLimiter, stopAllRateLimiters } from "./server/rateLimit";
import { clientIp, gatewayStatus, handleAgentChat, sendGatewayResult } from "./server/agentGateway";

const logger = createLogger('server');

// ── Socket.IO contract (server side) ──────────────────────────────────────────
// `join-room` accepts the legacy string form or `{ roomId, hostToken? }`; the server answers with `room-role`.
type JoinRoomPayload = string | { roomId: string; hostToken?: string };
type RoomRolePayload = { roomId: string; role: 'host' | 'viewer'; hostToken?: string };
type ServerClientToServer = Omit<ClientToServerEvents, 'join-room'> & { 'join-room': (payload: JoinRoomPayload) => void };
type ServerServerToClient = ServerToClientEvents & { 'room-role': (payload: RoomRolePayload) => void };
interface RoomSocketData { hostRooms: Set<string> }

// Rooms file: configurable via env, defaults to cwd.
// On ephemeral hosts (Render, Railway) this resets on deploy — that is expected
// for a demo environment. Point ROOMS_FILE_PATH to a mounted volume for persistence.
const ROOMS_FILE = process.env.ROOMS_FILE_PATH ||
  path.join(process.cwd(), CONFIG.server.roomsPersistenceFile);

/** One port source of truth: PORT (Heroku/Render/Railway) -> SERVER_PORT (Electron/dev) -> default. */
const resolvePort = (): number => {
  const n = Number(process.env.PORT || process.env.SERVER_PORT || CONFIG.server.defaultPort);
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : CONFIG.server.defaultPort;
};

const MAX_ROOMS_PER_SOCKET = 8;
const MAX_DELTA_OBJECTS = 50_000;

const isFiniteNumberArray = (v: unknown, maxLen: number): v is number[] =>
  Array.isArray(v) && v.length > 0 && v.length <= maxLen && v.every(n => typeof n === 'number' && Number.isFinite(n));

const trim = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' ? v.slice(0, max) : undefined;

async function startServer() {
  const app = express();
  const PORT = resolvePort();
  app.disable('x-powered-by');

  // Behind a reverse proxy (Heroku/Render/nginx) set TRUST_PROXY to the number of proxy hops
  // (or "loopback"/CIDR list) so rate limiting and the loopback checks see the real client IP.
  if (process.env.TRUST_PROXY) {
    const raw = process.env.TRUST_PROXY.trim();
    app.set('trust proxy', /^\d+$/.test(raw) ? Number(raw) : raw === 'true' ? 1 : raw);
  }

  // CORS: lock to specific origin in production via ALLOWED_ORIGIN env var.
  // Falls back to * in development only.
  const allowedOrigin = process.env.ALLOWED_ORIGIN ||
    (process.env.NODE_ENV === 'production' ? false : '*');

  const httpServer = createServer(app);
  const io = new Server<ServerClientToServer, ServerServerToClient, SocketInterServerEvents, RoomSocketData>(httpServer, {
    cors: {
      origin: allowedOrigin,
      methods: ["GET", "POST"]
    },
    // Engine-level hard cap per message; the JSON guards below are stricter per event type.
    maxHttpBufferSize: CONFIG.server.maxCanvasPayloadChars + 1_000_000
  });

  // ── Room state ──────────────────────────────────────────────────────────────
  const store = new RoomStore({
    filePath: ROOMS_FILE,
    maxRooms: CONFIG.server.maxRooms,
    ttlMs: CONFIG.server.roomTtlMs
  });
  store.load();
  const rooms = store.rooms;
  const roomCreateLimiter = new SlidingWindowLimiter({ windowMs: 10 * 60_000, max: 60 });

  const roomHasSockets = (roomId: string) => (io.sockets.adapter.rooms.get(roomId)?.size ?? 0) > 0;

  // Evict idle rooms with no connected sockets (unref'd so it never keeps the process alive).
  const sweepTimer = setInterval(() => {
    const evicted = store.evictExpired(roomHasSockets);
    if (evicted.length) logger.info('Evicted idle rooms', { count: evicted.length });
    roomCreateLimiter.sweep();
  }, CONFIG.server.roomSweepIntervalMs);
  sweepTimer.unref();

  io.use((socket, next) => {
    socket.data.hostRooms = new Set<string>();
    next();
  });

  io.on("connection", (socket) => {
    logger.info("Client connected", { socketId: socket.id });

    /** Returns the room only if this socket joined it AND holds host rights; otherwise null (silent reject). */
    const authorizeWrite = (roomId: unknown): ServerRoom | null => {
      if (!isValidRoomId(roomId)) return null;
      const room = rooms.get(roomId);
      if (!room) return null;
      const allowed = canWriteToRoom({
        roomId,
        socketInRoom: socket.rooms.has(roomId),
        socketId: socket.id,
        roomHostSocketId: room.hostSocketId,
        hostRooms: socket.data.hostRooms
      });
      return allowed ? room : null;
    };

    socket.on("join-room", (payload) => {
      const parsed = parseJoinPayload(payload);
      if (!parsed) return;
      const { roomId, hostToken } = parsed;

      let room = rooms.get(roomId);

      if (!room) {
        // Creating a room: enforce per-socket, per-IP and global caps.
        if (socket.rooms.size > MAX_ROOMS_PER_SOCKET) return;
        if (!roomCreateLimiter.hit(socket.handshake.address || socket.id).allowed) {
          socket.emit("sync-error", { message: "Terlalu banyak ruangan dibuat. Coba lagi nanti." });
          return;
        }
        if (store.isFull()) store.evictExpired(roomHasSockets);
        if (store.isFull()) {
          socket.emit("sync-error", { message: "Server sedang penuh. Coba lagi nanti." });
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
      socket.emit("room-role", {
        roomId,
        role: decision.role,
        ...(issuedToken ? { hostToken: issuedToken } : {})
      });

      // Send current state to newly joined client
      socket.emit("canvas-init", current.state || []);
      if (current.lastViewport) {
        socket.emit("viewport-update", { socketId: 'host', viewport: current.lastViewport });
      }
      if (current.domElements) {
        socket.emit("dom-elements-init", current.domElements);
      }

      logger.info("Socket joined room", { socketId: socket.id, roomId, role: decision.role });
    });

    // Receive full canvas snapshots (host only)
    socket.on("canvas-update", (payload) => {
      if (!payload || typeof payload !== 'object') return;
      const { roomId, data } = payload as { roomId: unknown; data: unknown };
      const room = authorizeWrite(roomId);
      if (!room) return;
      if (!data || typeof data !== 'object') return;
      if (!withinSizeLimit(data, CONFIG.server.maxCanvasPayloadChars)) {
        logger.warn("Rejected oversized canvas-update", { socketId: socket.id });
        return;
      }
      room.state = data as ServerRoom['state'];
      room.lastActive = Date.now();
      store.schedulePersist();
      socket.to(roomId as string).emit("canvas-update", room.state);
    });

    // Receive incremental canvas object delta updates (host only)
    socket.on("canvas-delta", (payload) => {
      if (!payload || typeof payload !== 'object') return;
      const { roomId, delta } = payload as { roomId: unknown; delta: any };
      const room = authorizeWrite(roomId);
      if (!room || !delta || typeof delta !== 'object') return;
      if (!withinSizeLimit(delta, CONFIG.server.maxDeltaPayloadChars)) {
        logger.warn("Rejected oversized canvas-delta", { socketId: socket.id });
        return;
      }
      const action = delta.action;
      if (action !== "add" && action !== "modify" && action !== "remove") return;
      if ((typeof delta.objectId !== 'string' && typeof delta.objectId !== 'number')) return;
      if (action !== "remove" && (!delta.objectData || typeof delta.objectData !== 'object')) return;

      const applyToList = (objects: any[]): any[] => {
        if (action === "add" || action === "modify") {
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
      socket.to(roomId as string).emit("canvas-delta", delta);
    });

    // Receive viewport updates (host only)
    socket.on("viewport-update", (payload) => {
      if (!payload || typeof payload !== 'object') return;
      const { roomId, viewport } = payload as { roomId: unknown; viewport: unknown };
      const room = authorizeWrite(roomId);
      if (!room || !isFiniteNumberArray(viewport, 16)) return;
      if (!withinSizeLimit(viewport, CONFIG.server.maxViewportPayloadChars)) return;
      room.viewports[socket.id] = viewport;
      room.lastViewport = viewport;
      room.lastActive = Date.now();
      store.schedulePersist();
      socket.to(roomId as string).emit("viewport-update", {
        socketId: socket.id,
        viewport
      });
    });

    socket.on("dom-elements-update", (payload) => {
      if (!payload || typeof payload !== 'object') return;
      const { roomId, domElements } = payload as { roomId: unknown; domElements: unknown };
      const room = authorizeWrite(roomId);
      if (!room || !domElements || typeof domElements !== "object" || Array.isArray(domElements)) return;
      if (!withinSizeLimit(domElements, CONFIG.server.maxCanvasPayloadChars)) {
        logger.warn("Rejected oversized dom-elements-update", { socketId: socket.id });
        return;
      }
      room.domElements = domElements as ServerRoom['domElements'];
      room.lastActive = Date.now();
      store.schedulePersist();
      socket.to(roomId as string).emit("dom-elements-update", room.domElements);
    });

    // `disconnecting` still has socket.rooms populated (it is empty by `disconnect`).
    socket.on("disconnecting", () => {
      const now = Date.now();
      for (const roomId of socket.rooms) {
        if (roomId === socket.id) continue;
        const room = rooms.get(roomId);
        if (!room) continue;
        delete room.viewports[socket.id];
        if (room.hostSocketId === socket.id) room.hostSocketId = null;
        room.lastActive = now;
      }
    });

    socket.on("disconnect", () => {
      logger.info("Client disconnected", { socketId: socket.id });
    });
  });

  // API routes FIRST
  app.get("/api/health", (_req, res) => {
    res.json({
      status: "ok",
      env: process.env.NODE_ENV || 'development',
      aiMode: process.env.AI_MODE || 'auto',
      version: process.env.npm_package_version || '1.0.0'
    });
  });

  app.get("/api/network-info", (_req, res) => {
    const interfaces = os.networkInterfaces();
    const addresses: string[] = [];

    for (const name of Object.keys(interfaces)) {
      for (const iface of interfaces[name] || []) {
        if (iface.family === 'IPv4' && !iface.internal) {
          addresses.push(iface.address);
        }
      }
    }

    const primaryIp = addresses[0] || 'localhost';

    res.json({
      primaryIp,
      addresses,
      port: PORT,
      primaryUrl: `http://${primaryIp}:${PORT}`,
      hostname: os.hostname()
    });
  });

  // Client error reports: tiny body, whitelisted + truncated fields, rate limited.
  const logErrorLimiter = createRateLimiter({ windowMs: 60_000, max: 20 });
  app.post("/api/log-error", logErrorLimiter, express.json({ limit: "10kb" }), (req, res) => {
    const body = (req.body && typeof req.body === 'object') ? req.body as Record<string, unknown> : {};
    logger.warn("[Client Error Log]", {
      error: trim(body.error ?? body.message, 500),
      stack: trim(body.stack, 2000),
      componentStack: trim(body.componentStack, 2000),
      url: trim(body.url, 300)
    });
    res.status(200).json({ ok: true });
  });

  // Open agentic web: public agent files are readable by other sites (CORS), and the runtime's
  // sandbox worker runs under a locked-down CSP. Mirrors the "headers" block in vercel.json.
  const AGENT_PUBLIC = /^\/(agent-manifest\.json|trido_classroom\.network\.json|links\.json|agent-mcp\.json|\.well-known\/.+|knowledge\/.+)$/;
  app.use((req, res, next) => {
    if (AGENT_PUBLIC.test(req.path)) res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.path === '/runtime/sandbox-worker.js') {
      res.setHeader('Content-Security-Policy', "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'");
    }
    next();
  });
  // Classmates on the same Wi-Fi may watch a shared board; only this computer may use the AI (and its
  // keys), unless a token is set or the server is deliberately shared (TRIDO_AI_LAN=on).
  const localAi: express.RequestHandler = (req, res, next) =>
    process.env.TRIDO_AI_LAN === 'on' ? next() : requireLoopbackUnlessToken(req, res, next);
  app.use("/api/ai", localAi, aiRouter);

  // Default AI for the agent network (OpenAI-compatible; limits in server/agentGateway.ts).
  app.get("/api/agent/v1/status", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(gatewayStatus());
  });
  app.post("/api/agent/v1/chat/completions", localAi, express.json({ limit: "400kb" }), async (req, res) => {
    const controller = new AbortController();
    res.on("close", () => { if (!res.writableEnded) controller.abort(); });
    const result = await handleAgentChat({
      ip: clientIp(req),
      origin: req.headers.origin,
      host: req.headers.host,
      cookie: req.headers.cookie,
      body: req.body,
      signal: controller.signal,
    });
    await sendGatewayResult(res, result);
  });

  // APP_DIST_PATH is set by Electron before requiring this bundle.
  // Falls back to process.cwd()/dist for normal tsx production runs.
  const distPath = process.env.APP_DIST_PATH || path.join(process.cwd(), 'dist');
  const hasDistBuild = fs.existsSync(path.join(distPath, 'index.html'));
  const isProd = process.env.NODE_ENV === "production";

  if (isProd && !hasDistBuild) {
    // Never fall back to Vite (a devDependency) in production.
    throw new Error(
      `Production build not found: ${path.join(distPath, 'index.html')} does not exist. ` +
      `Run "npm run build" before starting with NODE_ENV=production (or point APP_DIST_PATH at a built dist folder).`
    );
  }

  if (!isProd) {
    // Vite middleware for development
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });

    // Ensure SPA route requests (like /app) serve the transformed HTML shell
    app.use(async (req, res, next) => {
      const url = req.originalUrl;
      const accept = req.headers.accept || '';
      if (accept.includes('text/html') && !url.startsWith('/api') && !url.startsWith('/@') && !url.includes('.')) {
        try {
          const indexPath = path.join(process.cwd(), 'index.html');
          let template = await fs.promises.readFile(indexPath, 'utf-8');
          template = await vite.transformIndexHtml(url, template);
          res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
          return;
        } catch (e) {
          return next(e);
        }
      }
      next();
    });

    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath, { dotfiles: "allow" }));
    app.get(/^\/(?!api).*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Final error handler: JSON for body-parser errors (413/400), never leak stacks.
  app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) return next(err);
    const status = Number(err?.status || err?.statusCode) || 500;
    if (status === 413) return res.status(413).json({ error: 'payload_too_large' });
    if (status >= 400 && status < 500) return res.status(status).json({ error: 'bad_request' });
    logger.error('Unhandled server error', { name: err?.name });
    return res.status(500).json({ error: 'server_error' });
  });

  httpServer.listen(PORT, CONFIG.server.host, () => {
    logger.info(`Server running on http://localhost:${PORT}`);
  });

  // ── Graceful shutdown: flush rooms synchronously once, then close ───────────
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`Received ${signal}, flushing rooms and shutting down`);
    clearInterval(sweepTimer);
    stopAllRateLimiters();
    store.flushSync();
    const force = setTimeout(() => process.exit(0), 5000);
    force.unref();
    try {
      io.close(() => process.exit(0));
    } catch {
      process.exit(0);
    }
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  logger.error('Failed to start server', { name: err?.name, message: err?.message });
  process.exit(1);
});
