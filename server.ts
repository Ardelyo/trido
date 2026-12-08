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
import { createSyncRouter, readSyncConfigFromEnv } from "./server/syncRouter";
import { CONFIG } from "./constants";
import { SocketInterServerEvents } from "./types";
import { createLogger } from "./utils/logger";
import { RoomStore } from "./server/roomStore";
import { registerSocketHandlers, RoomServer, RoomSocketData, ServerClientToServer, ServerServerToClient } from "./server/socketHandlers";
import { SlidingWindowLimiter, createRateLimiter, stopAllRateLimiters } from "./server/rateLimit";

const logger = createLogger('server');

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
  const io: RoomServer = new Server<ServerClientToServer, ServerServerToClient, SocketInterServerEvents, RoomSocketData>(httpServer, {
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
  const roomCreateLimiter = new SlidingWindowLimiter({ windowMs: 10 * 60_000, max: 60 });

  const roomHasSockets = (roomId: string) => (io.sockets.adapter.rooms.get(roomId)?.size ?? 0) > 0;

  // Evict idle rooms with no connected sockets (unref'd so it never keeps the process alive).
  const sweepTimer = setInterval(() => {
    const evicted = store.evictExpired(roomHasSockets);
    if (evicted.length) logger.info('Evicted idle rooms', { count: evicted.length });
    roomCreateLimiter.sweep();
  }, CONFIG.server.roomSweepIntervalMs);
  sweepTimer.unref();

  const handlers = registerSocketHandlers(io, { store, roomCreateLimiter });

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

  app.get("/download", (_req, res) => {
    const localExe = path.join(process.cwd(), "dist-release", "Trido Setup 1.0.0.exe");
    if (fs.existsSync(localExe)) {
      return res.download(localExe, "Trido-Setup-1.0.0.exe");
    }
    res.redirect("https://github.com/Ardelyo/trido/releases/latest/download/Trido-Setup-1.0.0.exe");
  });

  app.use("/api/ai", aiRouter);

  // Optional zero-knowledge board backup (TRIDO_SYNC=1). Disabled by default: answers 404 {code:"sync_disabled"}.
  const syncRouter = createSyncRouter(readSyncConfigFromEnv());
  app.use("/api/sync", syncRouter);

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
    app.use(express.static(distPath));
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
    handlers.dispose();
    stopAllRateLimiters();
    syncRouter.dispose();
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
