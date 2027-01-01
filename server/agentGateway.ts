/**
 * Default AI for Trido's agent network (spec §4 "Default inference").
 *
 * The open agentic web runtime in the teacher's browser sends OpenAI-style chat requests to a
 * router. With no key of their own, it sends them here. They go to Gemini on Vertex AI, which the
 * publisher pays for, with hard limits:
 *  - the model, output size and request fields are fixed or allowlisted by the server
 *  - everyday commands go to a cheap model; writing lessons and questions goes to a stronger one
 *  - a daily budget in dollars for the whole site and a share of it for each visitor
 *  - a per-visitor rate limit
 *  - browser requests from the site itself only
 *  - a kill switch (AGENT_GATEWAY=off)
 *  - a pause after Google refuses the sign-in
 * No key is stored anywhere: see vertexAuth.ts.
 *
 * Shared by the Vercel handler (api/agent/v1/*) and the Express server (server.ts).
 * Relative imports use ".js" suffixes so the module also resolves in a native-ESM bundle.
 */
import { SERVER_AI_COOKIE, SERVER_AI_EFFORTS, SERVER_AI_MODELS, type ServerAiModel } from '../constants.js';
import { combineSignals } from './abortUtil.js';
import { counterKeys, firestoreStore, memoryStore, reserve, resetMemoryBudget, type BudgetStore } from './aiBudget.js';
import { cleanMessages, cleanTools, estimateInputTokens, relayStream, usageFrom, withEndNote, type Usage } from './geminiWire.js';
import { SlidingWindowLimiter } from './rateLimit.js';
import { cloudAuthAvailable, getCloudToken, resetCloudToken } from './vertexAuth.js';
import { resolveVertexProject } from './vertexConfig.js';

const FAST_MODEL = 'gemini-3.5-flash-lite';
const CAREFUL_MODEL = 'gemini-3.8-flash';
/** The agents in the classroom network that write teaching material. */
export const WRITER_ROLES = /You design lessons for|You write assessment items for/;

/** Added to every request: the site's AI is paid for classrooms, not as a free general chatbot. */
export const CLASSROOM_RULE =
  'This assistant is part of Trido, a classroom whiteboard for teachers. Help only with teaching, learning, and running a lesson. Politely decline anything else.';

const DAY_MS = 24 * 60 * 60 * 1000;

const findModel = (id: string | undefined, now: number): ServerAiModel | undefined =>
  SERVER_AI_MODELS.find((m) => m.id === id && !(m.retires && now >= Date.parse(m.retires)));

const num = (value: string | undefined, fallback: number): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/** Limits and switches, read on each request so an env change applies on the next deploy. */
export const gatewayConfig = (now: number = Date.now()) => {
  const dailyUsd = num(process.env.AGENT_DAILY_USD, 2);
  return {
    enabled: (process.env.AGENT_GATEWAY || 'on').toLowerCase() !== 'off',
    /** Model calls per visitor per minute (one teacher request is several calls). */
    perMinute: Math.floor(num(process.env.AGENT_RATE_PER_MIN, 20)),
    /** What the whole site may spend in one day (UTC). */
    dailyUsd,
    /** What one visitor may spend in one day: an eighth of the site's, unless set. */
    clientDailyUsd: num(process.env.AGENT_CLIENT_DAILY_USD, dailyUsd / 8),
    model: findModel(process.env.AGENT_MODEL, now)?.id ?? FAST_MODEL,
    writerModel: findModel(process.env.AGENT_WRITER_MODEL, now)?.id ?? CAREFUL_MODEL,
    /** Includes the model's thinking, which counts as output. */
    maxOutputTokens: Math.min(Math.floor(num(process.env.AGENT_MAX_TOKENS, 8192)), 16_000),
    effort: SERVER_AI_EFFORTS.find((e) => e === String(process.env.AGENT_EFFORT || '').toLowerCase()),
    project: resolveVertexProject(),
    /** Firestore database for the counters. Unset: counted in memory. */
    budgetDatabase: process.env.AGENT_BUDGET_DB?.trim() || '',
    /** Extra browser origins allowed besides the site itself (comma separated). */
    extraOrigins: (process.env.AGENT_ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
  };
};

let minuteLimiter: SlidingWindowLimiter | null = null;
/** Until when no call is sent, after Google refused the sign-in. */
let pausedUntil = 0;
const PAUSE_MS = 10 * 60_000;

const today = (now = Date.now()): string => new Date(now).toISOString().slice(0, 10);

/** Test hook: forget every counter. */
export const resetGatewayLimits = (): void => {
  minuteLimiter = null;
  pausedUntil = 0;
  resetMemoryBudget();
  resetCloudToken();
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

const OWN_KEY = 'Isi kunci AI sendiri di Pengaturan → Asisten AI, atau coba lagi nanti.';
const unavailable = () => fail(503, 'default_ai_unavailable', `AI bawaan Trido sedang tidak tersedia. ${OWN_KEY}`);

/** Whether the default AI can serve requests right now (cheap: no upstream call). */
export const gatewayStatus = (now = Date.now()): { available: boolean; reason?: string } => {
  const cfg = gatewayConfig(now);
  if (!cfg.enabled) return { available: false, reason: 'disabled' };
  if (!cfg.project || !cloudAuthAvailable()) return { available: false, reason: 'not_configured' };
  // The public site must never run without a shared budget.
  if (process.env.VERCEL && !cfg.budgetDatabase) return { available: false, reason: 'not_configured' };
  if (now < pausedUntil) return { available: false, reason: 'paused' };
  return { available: true };
};

const hostOf = (value: string): string => {
  try { return new URL(value).host.toLowerCase(); } catch { return ''; }
};

/**
 * Browsers send Origin on every POST. Accept the site itself, local development, and listed extras.
 * This keeps other websites from using the endpoint in their visitors' browsers; it does not stop a
 * script that fakes headers, which the budget covers.
 */
export const originAllowed = (origin: string | null | undefined, host: string | null | undefined): boolean => {
  if (!origin) return !process.env.VERCEL; // the hosted site answers browsers only
  const originHost = hostOf(origin);
  if (!originHost) return false;
  if (host && originHost === host.toLowerCase()) return true;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(originHost)) return true;
  return (process.env.AGENT_ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean)
    .some((o) => hostOf(o) === originHost || o === origin);
};

/**
 * The model and thinking depth a visitor chose (cookie "model:effort"). Anything outside the lists
 * is ignored, so the cookie can never pick a model the site did not offer.
 */
export const trialChoice = (cookie: string | null | undefined, now = Date.now()): { model?: string; effort?: (typeof SERVER_AI_EFFORTS)[number] } => {
  const found = String(cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(`${SERVER_AI_COOKIE}=`));
  if (!found) return {};
  const [model, effort] = found.slice(SERVER_AI_COOKIE.length + 1).split(':');
  return { model: findModel(model, now)?.id, effort: SERVER_AI_EFFORTS.find((e) => e === effort) };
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
): { ok: true; payload: { messages: any[]; tools: unknown[]; toolsOff: boolean; maxTokens: number }; stream: boolean } | { ok: false; reason: string } => {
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

  const messages = cleanMessages(b.messages);
  if (!messages.some((m) => m.role === 'user')) return { ok: false, reason: 'messages needs something from the user.' };
  const requestedMax = Number(b.max_tokens ?? b.max_completion_tokens);
  return {
    ok: true,
    payload: {
      messages,
      tools: cleanTools(b.tools),
      toolsOff: b.tool_choice === 'none',
      maxTokens: Number.isFinite(requestedMax) && requestedMax > 0 ? Math.min(Math.floor(requestedMax), cfg.maxOutputTokens) : cfg.maxOutputTokens,
    },
    stream: b.stream === true,
  };
};

/**
 * The Vertex request for one shaped payload.
 *
 * :return: The body for the OpenAI-compatible endpoint, without "stream".
 */
export const buildVertexRequest = (
  payload: { messages: any[]; tools: unknown[]; toolsOff: boolean; maxTokens: number },
  choice: ReturnType<typeof trialChoice> = {},
  cfg = gatewayConfig(),
) => {
  const system = payload.messages.filter((m) => m.role === 'system').map((m) => JSON.stringify(m.content)).join('\n');
  const model = choice.model ?? (WRITER_ROLES.test(system) ? cfg.writerModel : cfg.model);
  const effort = choice.effort ?? cfg.effort;
  return {
    model: `google/${model}`,
    messages: [{ role: 'system', content: CLASSROOM_RULE }, ...payload.messages],
    max_tokens: payload.maxTokens,
    ...(payload.tools.length ? { tools: payload.tools, tool_choice: payload.toolsOff ? 'none' : 'auto' } : {}),
    // The 2.5 models take a token budget instead of a level, so they keep their default.
    ...(effort && !model.startsWith('gemini-2.5') ? { reasoning_effort: effort } : {}),
  };
};

export interface GatewayInput {
  ip: string;
  origin?: string | null;
  host?: string | null;
  cookie?: string | null;
  /** Vercel's identity token for this request (x-vercel-oidc-token). */
  oidcToken?: string;
  body: unknown;
  signal?: AbortSignal;
}

/**
 * Handle one chat-completions request from a teacher's browser.
 *
 * :param input: The client's address, headers, parsed body and abort signal.
 * :param fetchImpl: fetch, replaceable in tests.
 * :return: The status, headers and body to send back.
 */
export async function handleAgentChat(input: GatewayInput, fetchImpl: typeof fetch = fetch, now: number = Date.now()): Promise<GatewayResult> {
  const cfg = gatewayConfig(now);
  const state = gatewayStatus(now);
  if (!state.available) {
    return fail(503, 'default_ai_unavailable', 'Trido belum menyediakan AI bawaan di server ini. Isi kunci AI sendiri di Pengaturan → Asisten AI.');
  }
  if (!originAllowed(input.origin, input.host)) {
    return fail(403, 'origin_not_allowed', 'AI bawaan Trido hanya bisa dipakai dari situs Trido sendiri.');
  }

  const choice = trialChoice(input.cookie, now);
  const built = buildUpstreamPayload(input.body, cfg);
  if (built.ok === false) return fail(400, 'invalid_request', built.reason);

  minuteLimiter ??= new SlidingWindowLimiter({ windowMs: 60_000, max: cfg.perMinute });
  const ip = input.ip || 'unknown';
  const minute = minuteLimiter.hit(ip, now);
  if (!minute.allowed) {
    const wait = Math.max(1, Math.ceil(minute.retryAfterMs / 1000));
    return fail(429, 'rate_limited', `Terlalu cepat. Coba lagi sebentar lagi (${wait} detik).`, { 'Retry-After': String(wait) });
  }

  const request = buildVertexRequest(built.payload, choice, cfg);
  const model = SERVER_AI_MODELS.find((m) => request.model === `google/${m.id}`)!;
  /** Millionths of a dollar: price per million tokens times tokens. */
  const cost = (usage: Usage) => usage.input * model.input + usage.output * model.output;
  const project = cfg.project!;
  const token = () => getCloudToken(input.oidcToken, fetchImpl, now);

  // Money is held before the call, so a failing or slow upstream cannot be used to overspend.
  let held;
  try {
    const store: BudgetStore = cfg.budgetDatabase ? firestoreStore(project, cfg.budgetDatabase, token, fetchImpl, now) : memoryStore;
    const estimate = Math.ceil(cost({ input: estimateInputTokens(request.messages, built.payload.tools), output: built.payload.maxTokens }));
    held = await reserve(store, counterKeys(ip, today(now), project), estimate, {
      everyone: cfg.dailyUsd * 1e6,
      client: cfg.clientDailyUsd * 1e6,
    });
  } catch (err: any) {
    // Without a working counter nothing is spent.
    console.error('[agent-gateway] budget unavailable', { name: err?.name, message: String(err?.message).slice(0, 200) });
    if (err?.signIn) pausedUntil = now + PAUSE_MS;
    return unavailable();
  }
  if (held.ok === false) {
    const until = Math.ceil((DAY_MS - (now % DAY_MS)) / 1000);
    return held.over === 'everyone'
      ? fail(429, 'global_daily_limit', 'Jatah AI bawaan Trido hari ini sudah habis untuk semua pengguna. Isi kunci AI sendiri di Pengaturan → Asisten AI, atau coba lagi besok.', { 'Retry-After': String(until) })
      : fail(429, 'daily_limit', 'Jatah AI bawaan Trido untuk Anda hari ini sudah habis. Pilih model yang lebih hemat atau isi kunci AI sendiri di Pengaturan → Asisten AI, atau coba lagi besok.', { 'Retry-After': String(until) });
  }
  const { settle } = held;

  const abort = new AbortController();
  const signal = combineSignals(110_000, input.signal, abort.signal);
  const url = `https://aiplatform.googleapis.com/v1/projects/${encodeURIComponent(project)}/locations/global/endpoints/openapi/chat/completions`;
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(built.stream ? { ...request, stream: true, stream_options: { include_usage: true } } : request),
      signal,
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      await settle(0);
      return upstreamFailure(response.status, detail, now);
    }
    if (built.stream && response.body) {
      return {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' },
        // No usage reported (a broken stream) leaves the held amount counted.
        body: relayStream(response.body, async (usage) => { if (usage) await settle(cost(usage)); }, () => abort.abort()),
      };
    }
    const completion: any = await response.json();
    const usage = usageFrom(completion.usage);
    if (usage) await settle(cost(usage));
    withEndNote(completion.choices?.[0], 'message');
    return json(200, completion);
  } catch (err: any) {
    console.error('[agent-gateway] upstream error', { name: err?.name, status: err?.status });
    if (err?.signIn) {
      await settle(0);
      pausedUntil = now + PAUSE_MS;
      return unavailable();
    }
    if (signal.aborted) return fail(504, 'gateway_error', 'AI bawaan Trido terlalu lama menjawab. Coba permintaan yang lebih kecil.');
    await settle(0);
    return fail(502, 'gateway_error', `AI bawaan Trido tidak bisa dihubungi. ${OWN_KEY}`);
  }
}

/** A provider error as a message for the teacher. The provider's own text is never passed on. */
const upstreamFailure = (status: number, detail: string, now: number): GatewayResult => {
  // For a rejected request the provider names the bad field: keep that, in the server log only.
  console.error('[agent-gateway] upstream refused', { status, ...(status === 400 || status === 404 ? { detail: detail.slice(0, 300) } : {}) });
  if (status === 401 || status === 403) {
    pausedUntil = now + PAUSE_MS;
    resetCloudToken();
    return unavailable();
  }
  if (status === 429) return fail(429, 'upstream_error', 'Gemini sedang penuh. Coba lagi sebentar lagi.');
  if (status === 404) return fail(400, 'upstream_error', 'Model itu sudah tidak tersedia. Pilih "Otomatis" di Pengaturan → Asisten AI.');
  if (status < 500) return fail(400, 'upstream_error', `AI bawaan Trido menolak permintaan itu. ${OWN_KEY}`);
  return fail(502, 'gateway_error', `AI bawaan Trido tidak bisa dihubungi. ${OWN_KEY}`);
};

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
