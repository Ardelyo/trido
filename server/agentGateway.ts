/**
 * Default AI for Trido's agent network (spec §4 "Default inference").
 *
 * The open agentic web runtime in the teacher's browser sends OpenAI-style chat requests to a
 * router. With no key of their own, it sends them here. This translates them for the Claude API
 * (see claudeChat.ts), which the publisher pays for, with hard limits:
 *  - the model, output size and request fields are fixed or allowlisted by the server
 *  - everyday commands go to the fast model; writing lessons and questions goes to the careful one
 *  - per-client and global daily budgets (in memory: best effort on serverless instances)
 *  - same-origin requests only
 *  - a kill switch (AGENT_GATEWAY=off)
 *  - a pause after the provider refuses the key or the credit has run out
 *
 * Shared by the Vercel handler (api/agent/v1/*) and the Express server (server.ts).
 * Relative imports use ".js" suffixes so the module also resolves in a native-ESM bundle.
 */
import Anthropic from '@anthropic-ai/sdk';
import { SERVER_AI_COOKIE, SERVER_AI_EFFORTS, SERVER_AI_MODELS } from '../constants.js';
import { toClaudeMessages, toClaudeTools, toCompletion, toOpenAiStream } from './claudeChat.js';
import { combineSignals } from './abortUtil.js';
import { SlidingWindowLimiter } from './rateLimit.js';

const FAST_MODEL = 'claude-haiku-5-5';
const CAREFUL_MODEL = 'claude-sonnet-5-5';
/** The agents in the classroom network that write teaching material. */
export const WRITER_ROLES = /You design lessons for|You write assessment items for/;

const offered = (value: string | undefined, fallback: string): string =>
  SERVER_AI_MODELS.some((m) => m.id === value) ? (value as string) : fallback;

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
  perClientDaily: num(process.env.AGENT_DAILY_PER_IP, 100),
  /** Model calls for everyone per day: the worst-case spend is this many calls. */
  globalDaily: num(process.env.AGENT_DAILY_GLOBAL, 300),
  model: offered(process.env.AGENT_MODEL, FAST_MODEL),
  writerModel: offered(process.env.AGENT_WRITER_MODEL, CAREFUL_MODEL),
  /** Includes the model's thinking, which counts as output. */
  maxOutputTokens: Math.min(num(process.env.AGENT_MAX_TOKENS, 8192), 16_000),
  effort: SERVER_AI_EFFORTS.find((e) => e === String(process.env.AGENT_EFFORT || '').toLowerCase()) ?? 'medium',
  /** Extra browser origins allowed besides the site itself (comma separated). */
  extraOrigins: (process.env.AGENT_ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
});

const DAY_MS = 24 * 60 * 60 * 1000;
let minuteLimiter: SlidingWindowLimiter | null = null;
let dayLimiter: SlidingWindowLimiter | null = null;
let globalDay = { key: '', count: 0 };
/** Until when no call is sent, after the provider refused the key or the credit. */
let pausedUntil = 0;
const PAUSE_MS = 10 * 60_000;

const today = (now = Date.now()): string => new Date(now).toISOString().slice(0, 10);

/** Test hook: forget every counter. */
export const resetGatewayLimits = (): void => {
  minuteLimiter = null;
  dayLimiter = null;
  globalDay = { key: '', count: 0 };
  pausedUntil = 0;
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
export const gatewayStatus = (now = Date.now()): { available: boolean; reason?: string } => {
  const cfg = gatewayConfig();
  if (!cfg.enabled) return { available: false, reason: 'disabled' };
  if (!process.env.ANTHROPIC_API_KEY?.trim()) return { available: false, reason: 'not_configured' };
  if (now < pausedUntil) return { available: false, reason: 'paused' };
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
  const payload: Record<string, unknown> = {
    messages: b.messages,
    max_tokens: Number.isFinite(requestedMax) && requestedMax > 0 ? Math.min(Math.floor(requestedMax), cfg.maxOutputTokens) : cfg.maxOutputTokens,
  };
  if (b.tools !== undefined && b.tools.length) payload.tools = b.tools;
  // The current models refuse a forced tool call, so only "let it decide" and "no tools" are passed on.
  if (b.tool_choice === 'none') payload.tool_choice = 'none';
  return { ok: true, payload, stream: b.stream === true };
};

/**
 * The Claude request for one shaped payload.
 *
 * :param payload: What buildUpstreamPayload accepted.
 * :param choice: The model and effort a visitor asked to try, if any.
 * :param cfg: The gateway limits and models.
 * :return: Parameters for the Messages API, without "stream".
 */
export const buildClaudeRequest = (
  payload: Record<string, any>,
  choice: ReturnType<typeof trialChoice> = {},
  cfg = gatewayConfig(),
) => {
  const { system, messages } = toClaudeMessages(payload.messages);
  const model = choice.model ?? (WRITER_ROLES.test(system) ? cfg.writerModel : cfg.model);
  const tools = toClaudeTools(payload.tools);
  // Only Sonnet offers the server-side retry on another model after a safety refusal.
  const fallback = model === CAREFUL_MODEL;
  return {
    model,
    max_tokens: payload.max_tokens as number,
    ...(system ? { system } : {}),
    messages,
    ...(tools.length ? { tools, tool_choice: { type: payload.tool_choice === 'none' ? ('none' as const) : ('auto' as const) } } : {}),
    // "drop_block": if the history was edited, leave the old thinking out instead of failing.
    thinking: { type: 'adaptive' as const, block_binding: { prefix_mismatch_behavior: 'drop_block' as const } },
    output_config: { effort: choice.effort ?? cfg.effort },
    cache_control: { type: 'ephemeral' as const },
    betas: ['thinking-binding-controls-2026-08-01', ...(fallback ? ['server-side-fallback-2026-07-01'] : [])],
    ...(fallback ? { fallbacks: 'default' as const } : {}),
  };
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
): Promise<GatewayResult> {
  const cfg = gatewayConfig();
  const state = gatewayStatus(now);
  if (!state.available) {
    return fail(503, 'default_ai_unavailable', 'Trido belum menyediakan AI bawaan di server ini. Isi kunci AI sendiri di Pengaturan → Asisten AI.');
  }
  if (!originAllowed(input.origin, input.host)) {
    return fail(403, 'origin_not_allowed', 'AI bawaan Trido hanya bisa dipakai dari situs Trido sendiri.');
  }

  const choice = trialChoice(input.cookie);
  const built = buildUpstreamPayload(input.body, cfg);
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
    return fail(429, 'daily_limit', 'Jatah AI bawaan Trido untuk Anda hari ini sudah habis. Isi kunci AI sendiri di Pengaturan → Asisten AI untuk lanjut, atau coba lagi besok.', {
      'Retry-After': String(Math.ceil(day.retryAfterMs / 1000)),
    });
  }
  const dayKey = today(now);
  if (globalDay.key !== dayKey) globalDay = { key: dayKey, count: 0 };
  if (globalDay.count >= cfg.globalDaily) {
    return fail(429, 'global_daily_limit', 'Jatah AI bawaan Trido hari ini sudah habis untuk semua pengguna. Isi kunci AI sendiri di Pengaturan → Asisten AI, atau coba lagi besok.', {
      'Retry-After': '3600',
    });
  }
  globalDay.count += 1;

  const abort = new AbortController();
  const signal = combineSignals(110_000, input.signal, abort.signal);
  try {
    const client = new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY?.trim(),
      authToken: null,
      fetch: fetchImpl,
      maxRetries: 1,
      timeout: 110_000,
    });
    const request = buildClaudeRequest(built.payload, choice, cfg);
    if (built.stream) {
      // Resolves once Claude has accepted the request, so a refusal still gets a proper status.
      const events = await client.beta.messages.create({ ...request, stream: true }, { signal });
      return {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' },
        body: toOpenAiStream(events, () => abort.abort()),
      };
    }
    const message = await client.beta.messages.create(request, { signal });
    return json(200, toCompletion(message));
  } catch (err: any) {
    return upstreamFailure(err, now);
  }
}

/** A provider error as a message for the teacher. The provider's own text is never passed on. */
const upstreamFailure = (err: any, now: number): GatewayResult => {
  const status: number | undefined = err instanceof Anthropic.APIError ? err.status : undefined;
  // For a rejected request the provider names the bad field: keep that, in the server log only.
  const detail = status === 400 || status === 404 ? { detail: String(err?.message).slice(0, 300) } : {};
  console.error('[agent-gateway] upstream error', { status, name: err?.name, type: err?.type, ...detail });
  const ownKey = 'Isi kunci AI sendiri di Pengaturan → Asisten AI, atau coba lagi nanti.';
  if (status === 401 || status === 402 || status === 403 || /credit balance/i.test(String(err?.message))) {
    pausedUntil = now + PAUSE_MS;
    return fail(503, 'default_ai_unavailable', `AI bawaan Trido sedang tidak tersedia. ${ownKey}`);
  }
  if (status === 429) return fail(429, 'upstream_error', 'Penyedia AI Trido sedang penuh. Coba lagi sebentar lagi.');
  if (err instanceof Anthropic.APIConnectionTimeoutError || err instanceof Anthropic.APIUserAbortError) {
    return fail(504, 'gateway_error', 'AI bawaan Trido terlalu lama menjawab. Coba permintaan yang lebih kecil.');
  }
  if (status !== undefined && status < 500) return fail(400, 'upstream_error', `AI bawaan Trido menolak permintaan itu. ${ownKey}`);
  return fail(502, 'gateway_error', `AI bawaan Trido tidak bisa dihubungi. ${ownKey}`);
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
