/**
 * Default AI for Trido's agent network (spec §4 "Default inference").
 *
 * The open agentic web runtime in the teacher's browser sends OpenAI-style chat requests to a
 * router. With no key of their own, it sends them here. This forwards them to Vertex AI's
 * OpenAI-compatible endpoint, which Trido's own server AI already pays for, with hard limits:
 *  - the model, output size and request fields are fixed or allowlisted by the server
 *  - per-client and global daily budgets (in memory: best effort on serverless instances)
 *  - same-origin requests only
 *  - a kill switch (AGENT_GATEWAY=off)
 *
 * Shared by the Vercel handler (api/agent/v1/*) and the Express server (server.ts).
 * Relative imports use ".js" suffixes so the module also resolves in a native-ESM bundle.
 */
import { CONFIG, SERVER_AI_COOKIE, SERVER_AI_EFFORTS, SERVER_AI_MODELS } from '../constants.js';
import { combineSignals } from './abortUtil.js';
import { SlidingWindowLimiter } from './rateLimit.js';
import {
  getInlineCredentials,
  isVertexConfigured,
  resolveVertexLocation,
  resolveVertexProject,
} from './vertexConfig.js';
import { sanitizeGcpIdentifier, sanitizeModelId } from './modelAllowlist.js';

const num = (value: string | undefined, fallback: number): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
};

/** Limits and switches, read on each request so a redeploy-free env change applies. */
export const gatewayConfig = () => ({
  enabled: (process.env.AGENT_GATEWAY || 'on').toLowerCase() !== 'off',
  /** Model calls per client per minute (one teacher request is several calls). */
  perMinute: num(process.env.AGENT_RATE_PER_MIN, 20),
  /** Model calls per client per day. */
  perClientDaily: num(process.env.AGENT_DAILY_PER_IP, 200),
  /** Model calls for everyone per day: the worst-case spend is this many calls. */
  globalDaily: num(process.env.AGENT_DAILY_GLOBAL, 3000),
  model: sanitizeModelId(process.env.AGENT_MODEL, CONFIG.ai.vertex.model),
  maxOutputTokens: Math.min(num(process.env.AGENT_MAX_TOKENS, 4096), 8192),
  /** How long the model may think before answering. "low" keeps a sub-agent call well under the
   *  function time limit (a call at the default took 60 s and timed out with 504 in production). */
  reasoningEffort: (['none', 'low', 'medium', 'high'].includes(String(process.env.AGENT_REASONING || '').toLowerCase())
    ? String(process.env.AGENT_REASONING).toLowerCase() : 'low') as 'none' | 'low' | 'medium' | 'high',
  /** Extra browser origins allowed besides the site itself (comma separated). */
  extraOrigins: (process.env.AGENT_ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
});

const DAY_MS = 24 * 60 * 60 * 1000;
let minuteLimiter: SlidingWindowLimiter | null = null;
let dayLimiter: SlidingWindowLimiter | null = null;
let globalDay = { key: '', count: 0 };

const today = (now = Date.now()): string => new Date(now).toISOString().slice(0, 10);

/** Test hook: forget every counter. */
export const resetGatewayLimits = (): void => {
  minuteLimiter = null;
  dayLimiter = null;
  globalDay = { key: '', count: 0 };
};

export interface GatewayResult {
  status: number;
  headers: Record<string, string>;
  /** A JSON string for plain replies, or the upstream's streaming body. */
  body: string | ReadableStream<Uint8Array> | null;
}

const json = (status: number, payload: unknown, headers: Record<string, string> = {}): GatewayResult => ({
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  body: JSON.stringify(payload),
});

/** OpenAI-style error body, which the runtime turns into a readable message. */
const fail = (status: number, code: string, message: string, headers: Record<string, string> = {}): GatewayResult =>
  json(status, { error: { message, type: code, code } }, headers);

/** Whether the default AI can serve requests right now (cheap: no upstream call). */
export const gatewayStatus = (): { available: boolean; reason?: string } => {
  const cfg = gatewayConfig();
  if (!cfg.enabled) return { available: false, reason: 'disabled' };
  if (!isVertexConfigured() || !resolveVertexProject()) return { available: false, reason: 'not_configured' };
  return { available: true };
};

const hostOf = (value: string): string => {
  try { return new URL(value).host.toLowerCase(); } catch { return ''; }
};

/**
 * Browsers send Origin on cross-origin and same-origin POSTs. Accept the site itself, local
 * development, and listed extras. This keeps other websites from using the endpoint in their
 * visitors' browsers; it does not stop a script that fakes headers, which the limits cover.
 */
export const originAllowed = (origin: string | null | undefined, host: string | null | undefined): boolean => {
  if (!origin) return true; // not a browser fetch (server tools, curl): limits still apply
  const originHost = hostOf(origin);
  if (!originHost) return false;
  if (host && originHost === host.toLowerCase()) return true;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(originHost)) return true;
  return gatewayConfig().extraOrigins.some((o) => hostOf(o) === originHost || o === origin);
};

/**
 * The model and thinking time a visitor chose to try (cookie "model:effort"). Anything outside the
 * lists is ignored, so the cookie can never pick a model the site did not offer.
 */
export const trialChoice = (cookie: string | null | undefined): { model?: string; effort?: (typeof SERVER_AI_EFFORTS)[number] } => {
  const found = String(cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(`${SERVER_AI_COOKIE}=`));
  if (!found) return {};
  const [model, effort] = found.slice(SERVER_AI_COOKIE.length + 1).split(':');
  return {
    model: SERVER_AI_MODELS.some((m) => m.id === model) ? model : undefined,
    effort: SERVER_AI_EFFORTS.find((e) => e === effort),
  };
};

const ALLOWED_ROLES = new Set(['system', 'user', 'assistant', 'tool']);
const MAX_BODY_CHARS = 300_000;

/**
 * Check and shrink a client request to the fields the gateway forwards.
 *
 * :param body: The parsed request body.
 * :param cfg: The gateway limits.
 * :return: The upstream payload (without model), or a reason the request is refused.
 */
export const buildUpstreamPayload = (
  body: unknown,
  cfg = gatewayConfig(),
): { ok: true; payload: Record<string, unknown>; stream: boolean } | { ok: false; reason: string } => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, reason: 'The request body must be a JSON object.' };
  const b = body as Record<string, any>;
  if (!Array.isArray(b.messages) || b.messages.length < 1 || b.messages.length > 80) {
    return { ok: false, reason: 'messages must be a list of 1 to 80 messages.' };
  }
  for (const m of b.messages) {
    if (!m || typeof m !== 'object' || !ALLOWED_ROLES.has(m.role)) return { ok: false, reason: 'Every message needs a valid role.' };
  }
  if (b.tools !== undefined && (!Array.isArray(b.tools) || b.tools.length > 40)) return { ok: false, reason: 'tools must be a list of at most 40 tools.' };
  let size = 0;
  try { size = JSON.stringify(b).length; } catch { return { ok: false, reason: 'The request is not valid JSON.' }; }
  if (size > MAX_BODY_CHARS) return { ok: false, reason: 'The request is too large.' };

  const requestedMax = Number(b.max_tokens ?? b.max_completion_tokens);
  const temperature = Number(b.temperature);
  const payload: Record<string, unknown> = {
    messages: b.messages,
    max_tokens: Number.isFinite(requestedMax) && requestedMax > 0 ? Math.min(Math.floor(requestedMax), cfg.maxOutputTokens) : cfg.maxOutputTokens,
    temperature: Number.isFinite(temperature) ? Math.min(Math.max(temperature, 0), 1) : 0.3,
    reasoning_effort: cfg.reasoningEffort,
  };
  if (b.tools !== undefined && b.tools.length) payload.tools = b.tools;
  if (b.tool_choice !== undefined && (typeof b.tool_choice === 'string' || typeof b.tool_choice === 'object')) payload.tool_choice = b.tool_choice;
  const stream = b.stream === true;
  if (stream) {
    payload.stream = true;
    payload.stream_options = { include_usage: true };
  }
  return { ok: true, payload, stream };
};

const getAccessToken = async (): Promise<string | null | undefined> => {
  const { GoogleAuth } = await import('google-auth-library');
  const credentials = getInlineCredentials();
  const auth = new GoogleAuth({
    ...(credentials ? { credentials } : {}),
    scopes: ['https://www.googleapis.com/auth/cloud-platform'],
  });
  const client = await auth.getClient();
  return (await client.getAccessToken()).token;
};

/** Vertex AI's OpenAI-compatible chat endpoint for the configured project and location. */
export const buildOpenAiUrl = (projectId: string, location: string): string => {
  const proj = sanitizeGcpIdentifier(projectId, '');
  const loc = sanitizeGcpIdentifier(location, '');
  if (!proj || !loc) throw new Error('Invalid Vertex AI project or location.');
  const host = loc === 'global' ? 'aiplatform.googleapis.com' : `${loc}-aiplatform.googleapis.com`;
  return `https://${host}/v1/projects/${encodeURIComponent(proj)}/locations/${encodeURIComponent(loc)}/endpoints/openapi/chat/completions`;
};

/**
 * Handle one chat-completions request from a teacher's browser.
 *
 * :param input: The client's address, Origin and Host headers, parsed body and abort signal.
 * :param fetchImpl: fetch, replaceable in tests.
 * :return: The status, headers and body to send back.
 */
export async function handleAgentChat(
  input: { ip: string; origin?: string | null; host?: string | null; cookie?: string | null; body: unknown; signal?: AbortSignal },
  fetchImpl: typeof fetch = fetch,
  now: number = Date.now(),
  getToken: () => Promise<string | null | undefined> = getAccessToken,
): Promise<GatewayResult> {
  const cfg = gatewayConfig();
  const state = gatewayStatus();
  if (!state.available) {
    return fail(503, 'default_ai_unavailable', 'Trido belum menyediakan AI bawaan di server ini. Isi kunci AI sendiri di Pengaturan → Agen Kelas.');
  }
  if (!originAllowed(input.origin, input.host)) {
    return fail(403, 'origin_not_allowed', 'AI bawaan Trido hanya bisa dipakai dari situs Trido sendiri.');
  }

  const choice = trialChoice(input.cookie);
  const built = buildUpstreamPayload(input.body, { ...cfg, reasoningEffort: choice.effort ?? cfg.reasoningEffort });
  if (built.ok === false) return fail(400, 'invalid_request', built.reason);

  // Budgets are checked and charged before the upstream call, so a failing upstream cannot be hammered.
  minuteLimiter ??= new SlidingWindowLimiter({ windowMs: 60_000, max: cfg.perMinute });
  dayLimiter ??= new SlidingWindowLimiter({ windowMs: DAY_MS, max: cfg.perClientDaily, maxKeys: 20_000 });
  const key = input.ip || 'unknown';
  const minute = minuteLimiter.hit(key, now);
  if (!minute.allowed) {
    const wait = Math.max(1, Math.ceil(minute.retryAfterMs / 1000));
    return fail(429, 'rate_limited', `Terlalu cepat. Coba lagi sebentar lagi (${wait} detik).`, { 'Retry-After': String(wait) });
  }
  const day = dayLimiter.hit(key, now);
  if (!day.allowed) {
    return fail(429, 'daily_limit', 'Jatah AI bawaan Trido untuk Anda hari ini sudah habis. Isi kunci AI sendiri di Pengaturan → Agen Kelas untuk lanjut, atau coba lagi besok.', {
      'Retry-After': String(Math.ceil(day.retryAfterMs / 1000)),
    });
  }
  const dayKey = today(now);
  if (globalDay.key !== dayKey) globalDay = { key: dayKey, count: 0 };
  if (globalDay.count >= cfg.globalDaily) {
    return fail(429, 'global_daily_limit', 'Jatah AI bawaan Trido hari ini sudah habis untuk semua pengguna. Isi kunci AI sendiri di Pengaturan → Agen Kelas, atau coba lagi besok.', {
      'Retry-After': '3600',
    });
  }
  globalDay.count += 1;

  try {
    const projectId = resolveVertexProject();
    if (!projectId) throw new Error('no project');
    const url = buildOpenAiUrl(projectId, resolveVertexLocation());
    const token = await getToken();
    const timeoutMs = Math.min(((CONFIG.ai.vertex as any).generateTimeoutMs ?? 120_000), 110_000);
    const upstream = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...built.payload, model: `google/${choice.model ?? cfg.model}` }),
      signal: combineSignals(timeoutMs, input.signal),
    });
    if (!upstream.ok) {
      // Never forward the provider's body: it can name the project.
      await upstream.body?.cancel().catch(() => {});
      const status = upstream.status === 429 ? 429 : upstream.status >= 500 ? 502 : 400;
      console.error('[agent-gateway] upstream error', { status: upstream.status });
      return fail(status, 'upstream_error', status === 429
        ? 'Penyedia AI Trido sedang penuh. Coba lagi sebentar lagi.'
        : 'AI bawaan Trido sedang bermasalah. Coba lagi, atau isi kunci AI sendiri di Pengaturan → Agen Kelas.');
    }
    if (built.stream && upstream.body) {
      return {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' },
        body: upstream.body,
      };
    }
    return { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, body: await upstream.text() };
  } catch (err: any) {
    console.error('[agent-gateway] failed', { name: err?.name });
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return fail(timedOut ? 504 : 502, 'gateway_error', timedOut
      ? 'AI bawaan Trido terlalu lama menjawab. Coba permintaan yang lebih kecil.'
      : 'AI bawaan Trido tidak bisa dihubungi. Coba lagi nanti.');
  }
}

/** Write a GatewayResult to a Node response (Vercel and Express share these methods). */
export async function sendGatewayResult(res: any, result: GatewayResult): Promise<void> {
  for (const [name, value] of Object.entries(result.headers)) res.setHeader(name, value);
  res.statusCode = result.status;
  const body = result.body;
  if (body === null) return void res.end();
  if (typeof body === 'string') return void res.end(body);
  const reader = body.getReader();
  res.on?.('close', () => { reader.cancel().catch(() => {}); });
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) res.write(Buffer.from(value));
    }
  } catch {
    /* the client went away or the upstream dropped: end what was sent */
  } finally {
    if (!res.writableEnded) res.end();
  }
}

/** Client address from the proxy header (Vercel) or the socket. */
export const clientIp = (req: any): string => {
  const forwarded = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req.ip || req.socket?.remoteAddress || 'unknown';
};
