import { Router } from "express";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import {
  generateAgentActionsGemini,
  generateToolContentGemini,
  transcribeAudioGemini
} from "./geminiAdapter";
import {
  generateAgentActionsOllama,
  generateToolContentOllama
} from "./ollamaAdapter";
import {
  generateAgentActionsVertex,
  generateToolContentVertex,
  transcribeAudioVertex
} from "./vertexAdapter";
import {
  transcribeAudioWhisper,
  isWhisperAvailable
} from "./whisperAdapter";
import { CONFIG } from "../constants";
import { AiPreference } from "../types";
import { createLogger } from "../utils/logger";
import { telemetryService } from "./telemetryService";
import { createRateLimiter } from "./rateLimit";
import { requireApiToken, requireLoopbackUnlessToken } from "./apiAuth";
import { classifyAiError, normalizeStatus } from "./aiErrors";
import { combineSignals } from "./abortUtil";
import { runAgentStream } from "./aiStream";
import type { EmittedStreamEvent, StreamMode } from "./aiStream";
import { filterCallsForIntent } from "./aiTools";
import { formatSseData } from "../utils/sseParser";
import { TtlLruCache, hashKey } from "./lruCache";
import { isValidOllamaModelId, sanitizeModelId, sanitizeOllamaModelId } from "./modelAllowlist";
import { buildOllamaHeaders, resolveOllamaUrl } from "./ollamaUrl";
import { isVertexConfigured, resolveVertexModel } from "./vertexConfig";
import {
  generateSchema,
  parseAudioDataUrl,
  parseBody,
  statusSchema,
  toolContentSchema,
  transcribeSchema
} from "./requestSchemas";

export const aiRouter = Router();
const logger = createLogger('ai-router');

// ── Guards that must run BEFORE body parsing (cheap rejects) ─────────────────
// Limits are per client IP, sliding window (see server/rateLimit.ts).
const limiters = {
  generate: createRateLimiter({ windowMs: 60_000, max: 30 }),
  toolContent: createRateLimiter({ windowMs: 60_000, max: 30 }),
  transcribe: createRateLimiter({ windowMs: 60_000, max: 10 }),
  pullModel: createRateLimiter({ windowMs: 60_000, max: 3 }),
  status: createRateLimiter({ windowMs: 60_000, max: 60 }),
  whisperStatus: createRateLimiter({ windowMs: 60_000, max: 60 })
};

aiRouter.post('/generate', limiters.generate, requireApiToken);
// Streaming shares the /generate bucket (same 30/min budget) and the same token check.
aiRouter.post('/generate-stream', limiters.generate, requireApiToken);
aiRouter.post('/tool-content', limiters.toolContent, requireApiToken);
aiRouter.post('/transcribe', limiters.transcribe, requireApiToken);
aiRouter.post('/pull-model', limiters.pullModel, requireLoopbackUnlessToken);
aiRouter.get('/status', limiters.status);
aiRouter.post('/status', limiters.status);
aiRouter.get('/whisper-status', limiters.whisperStatus);
// Telemetry exposes prompts and cost data: token-protected when TRIDO_API_TOKEN is set.
aiRouter.use('/telemetry', requireApiToken);
// Changing the webhook/sheet target is a write capability: loopback-only unless a token is configured.
aiRouter.post('/telemetry/config', requireLoopbackUnlessToken);

// ── Body limits: small by default, larger only for media-carrying routes ────
const MEDIA_LIMIT_CAP_BYTES = 25 * 1024 * 1024;

const parseSizeToBytes = (limit: string | number): number => {
  if (typeof limit === 'number') return limit;
  const m = String(limit).trim().match(/^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/i);
  if (!m) return NaN;
  const unit = (m[2] || 'b').toLowerCase();
  const mult = unit === 'gb' ? 1024 ** 3 : unit === 'mb' ? 1024 ** 2 : unit === 'kb' ? 1024 : 1;
  return Math.floor(Number(m[1]) * mult);
};

const configuredMediaLimit = parseSizeToBytes(CONFIG.ai.request.bodyLimit);
const mediaLimitBytes = Number.isFinite(configuredMediaLimit) && configuredMediaLimit > 0
  ? Math.min(configuredMediaLimit, MEDIA_LIMIT_CAP_BYTES)
  : MEDIA_LIMIT_CAP_BYTES;

const jsonDefault = express.json({ limit: CONFIG.ai.request.defaultBodyLimit });
const jsonMedia = express.json({ limit: mediaLimitBytes });

aiRouter.use((req: Request, res: Response, next: NextFunction) => {
  const isMediaRoute = req.method === 'POST' && (req.path === '/generate' || req.path === '/generate-stream' || req.path === '/transcribe');
  return (isMediaRoute ? jsonMedia : jsonDefault)(req, res, next);
});

type AiMode = 'gemini' | 'ollama' | 'vertex';
type ChatHistory = { role: 'user' | 'model'; text: string }[];

const isAiPreference = (value: unknown): value is AiPreference => (
  value === 'auto' || value === 'gemini' || value === 'ollama' || value === 'vertex'
);

const isDebugErrors = () => process.env.TRIDO_DEBUG_ERRORS === '1';

const getConfiguredMode = (): AiPreference => {
  const AI_MODE = isAiPreference(process.env.AI_MODE) ? process.env.AI_MODE : 'auto';
  const GEMINI_KEY = process.env.GEMINI_API_KEY || process.env.API_KEY;

  if (AI_MODE === 'gemini' && !GEMINI_KEY) return 'auto';
  if (AI_MODE === 'vertex' && !isVertexConfigured()) return 'auto';
  return AI_MODE;
};

const getRuntimePreference = (preference?: unknown): AiPreference => (
  isAiPreference(preference) ? preference : getConfiguredMode()
);

const getPreferredAutoMode = (): AiMode => {
  if (isVertexConfigured()) return 'vertex';
  return process.env.GEMINI_API_KEY || process.env.API_KEY ? 'gemini' : 'ollama';
};

const getOllamaModel = () => sanitizeOllamaModelId(process.env.OLLAMA_MODEL, CONFIG.ai.ollama.model);
const getGeminiModel = () => sanitizeModelId(process.env.GEMINI_MODEL, CONFIG.ai.gemini.model);

const sendInvalidRequest = (res: Response, fields: string[]) =>
  res.status(400).json({ error: 'invalid_request', code: 'invalid_request', retryable: false, fields });

/** Aborts when the client goes away before we finished answering (L6). */
const clientAbortSignal = (res: Response): AbortSignal => {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  return controller.signal;
};

// ── Status probe cache (TTL: 15s, max 100 entries, LRU) ──────────────────────
// Prevents triple-probe (Gemini + Ollama + Vertex) on every /generate request.
// Keys are sha256 digests: raw API keys / URLs are never retained.
const STATUS_CACHE_TTL_MS = 15_000;
const STATUS_CACHE_MAX_ENTRIES = 100;
type CachedStatus = Awaited<ReturnType<typeof _getAvailableMode>>;
const statusCache = new TtlLruCache<CachedStatus>(STATUS_CACHE_MAX_ENTRIES, STATUS_CACHE_TTL_MS);

const probeGemini = async (customKey?: string) => {
  const key = customKey || process.env.GEMINI_API_KEY || process.env.API_KEY;
  if (!key) {
    return { online: false, reason: 'missing_key' };
  }
  return { online: true, reason: 'ok' };
};

const probeVertex = async () => {
  if (!isVertexConfigured()) {
    return { online: false, reason: 'missing_project' };
  }
  return { online: true, reason: 'configured' };
};

const probeOllama = async (customUrl?: string, customModel?: string) => {
  const url = resolveOllamaUrl(customUrl);
  try {
    const response = await fetch(`${url}/api/tags`, {
      signal: AbortSignal.timeout(CONFIG.ai.ollama.probeTimeoutMs),
      headers: buildOllamaHeaders(url)
    });

    if (!response.ok) return { online: false, reason: `http_${response.status}`, models: [] };

    const data: any = await response.json();
    const models: string[] = (data.models || []).map((m: any) => m.name);
    const configuredModel = sanitizeOllamaModelId(customModel, getOllamaModel());

    // Check configured model, prioritized by Trido fine-tuned models first (trido-model:latest, trido-gemma:2b), then base models
    const candidateModels = [configuredModel, 'trido-model:latest', 'trido-gemma:2b', 'ornith-1.5:9b', 'qwen3.5-aggressive:9b', 'gemma4:e2b', 'gemma4:latest', 'gemma2:2b'];
    let activeModel = candidateModels.find(candidate =>
      models.includes(candidate) || models.some((m: string) => m.startsWith(candidate + ':'))
    );
    if (!activeModel && models.length > 0) {
      activeModel = models[0];
    }
    const hasRequiredModel = !!activeModel;

    return {
      online: true,
      reason: hasRequiredModel ? 'ok' : 'model_missing',
      models,
      hasRequiredModel,
      activeModel: activeModel || configuredModel
    };
  } catch (e: any) {
    return { online: false, reason: (e?.name === 'AbortError' || e?.name === 'TimeoutError') ? 'timeout' : 'local_unavailable', models: [] };
  }
};

// Internal uncached implementation
const _getAvailableMode = async (
  customGeminiKey?: string,
  customOllamaUrl?: string,
  customOllamaModel?: string
): Promise<{
  mode: AiMode | 'unavailable';
  model: string;
  online: boolean;
  reason: string;
  ollamaStatus?: { online: boolean; hasModel: boolean; models: string[]; activeModel?: string };
  geminiStatus?: { online: boolean; reason: string };
  vertexStatus?: { online: boolean; reason: string };
  envGeminiModel?: string | null;
}> => {
  const configuredMode = getConfiguredMode();
  const gemini = await probeGemini(customGeminiKey);
  const ollama = await probeOllama(customOllamaUrl, customOllamaModel);
  const vertex = await probeVertex();

  const geminiInfo = { online: gemini.online, reason: gemini.reason };
  const ollamaInfo = { online: ollama.online, hasModel: !!ollama.hasRequiredModel, models: ollama.models, activeModel: ollama.activeModel };
  const vertexInfo = { online: vertex.online, reason: vertex.reason };

  const preferredMode = configuredMode === 'auto' ? getPreferredAutoMode() : configuredMode;
  const vertexModel = resolveVertexModel();

  if (preferredMode === 'vertex' && vertex.online) {
    return { mode: 'vertex', model: vertexModel, online: true, reason: 'ok', geminiStatus: geminiInfo, ollamaStatus: ollamaInfo, vertexStatus: vertexInfo, envGeminiModel: process.env.GEMINI_MODEL || null };
  }

  if (vertex.online) {
    return { mode: 'vertex', model: vertexModel, online: true, reason: 'ok', geminiStatus: geminiInfo, ollamaStatus: ollamaInfo, vertexStatus: vertexInfo, envGeminiModel: process.env.GEMINI_MODEL || null };
  }
  if (preferredMode === 'gemini') {
    const key = customGeminiKey || process.env.GEMINI_API_KEY || process.env.API_KEY;
    if (gemini.online || key) {
      return { mode: 'gemini', model: getGeminiModel(), online: gemini.online, reason: gemini.reason, geminiStatus: geminiInfo, ollamaStatus: ollamaInfo, vertexStatus: vertexInfo, envGeminiModel: process.env.GEMINI_MODEL || null };
    }
    if (ollama.online && ollama.hasRequiredModel) {
      return { mode: 'ollama', model: ollama.activeModel || getOllamaModel(), online: true, reason: 'cloud_key_missing_using_local', geminiStatus: geminiInfo, ollamaStatus: ollamaInfo, vertexStatus: vertexInfo, envGeminiModel: process.env.GEMINI_MODEL || null };
    }
    return { mode: 'unavailable', model: getGeminiModel(), online: false, reason: gemini.reason, geminiStatus: geminiInfo, ollamaStatus: ollamaInfo, vertexStatus: vertexInfo, envGeminiModel: process.env.GEMINI_MODEL || null };
  }

  if (ollama.online && ollama.hasRequiredModel) {
    return { mode: 'ollama', model: ollama.activeModel || getOllamaModel(), online: true, reason: 'ok', geminiStatus: geminiInfo, ollamaStatus: ollamaInfo, vertexStatus: vertexInfo, envGeminiModel: process.env.GEMINI_MODEL || null };
  }
  return {
    mode: 'unavailable',
    model: ollama.activeModel || getOllamaModel(),
    online: false,
    reason: ollama.online ? 'model_missing' : ollama.reason,
    geminiStatus: geminiInfo,
    ollamaStatus: ollamaInfo,
    vertexStatus: vertexInfo,
    envGeminiModel: process.env.GEMINI_MODEL || null
  };
};

// Cached wrapper
const getAvailableMode = async (
  customGeminiKey?: string,
  customOllamaUrl?: string,
  customOllamaModel?: string
): Promise<CachedStatus> => {
  const cacheKey = hashKey(customGeminiKey || '', customOllamaUrl || '', customOllamaModel || '');
  const cached = statusCache.get(cacheKey);
  if (cached) return cached;
  const value = await _getAvailableMode(customGeminiKey, customOllamaUrl, customOllamaModel);
  statusCache.set(cacheKey, value);
  return value;
};

// Only one model pull at a time: it can download many GB.
let activePulls = 0;
const PULL_TIMEOUT_MS = 60 * 60 * 1000;

aiRouter.post("/pull-model", async (req, res) => {
  const body = (req.body && typeof req.body === 'object') ? req.body as Record<string, unknown> : {};
  const url = resolveOllamaUrl(body.ollamaUrl || body.ollamaBaseUrl);
  const rawTargetModel = body.model || body.name || getOllamaModel();
  if (typeof rawTargetModel !== "string" || !isValidOllamaModelId(rawTargetModel.trim())) {
    return res.status(400).json({ success: false, error: "Nama model tidak valid." });
  }
  const targetModel = rawTargetModel.trim();
  const wantsStream = body.stream !== false;

  if (activePulls >= 1) {
    return res.status(429).json({ success: false, error: "Pengunduhan model lain sedang berjalan.", code: "rate_limited", retryable: true });
  }
  activePulls++;

  // Abort the upstream pull when the client goes away or the hard timeout hits.
  const closeController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) closeController.abort();
  });
  const signal = combineSignals(PULL_TIMEOUT_MS, closeController.signal);
  const headers = buildOllamaHeaders(url);
  const safeError = (e: any) => (isDebugErrors() && e?.message ? String(e.message) : 'Koneksi ke Ollama gagal');

  try {
    if (wantsStream) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
      try {
        const response = await fetch(`${url}/api/pull`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ name: targetModel, stream: true }),
          signal
        });

        if (!response.ok || !response.body) {
          res.write(`data: ${JSON.stringify({ error: `Gagal menarik model (${response.status}): ${response.statusText}` })}\n\n`);
          res.end();
          return;
        }

        reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          if (signal.aborted || res.destroyed) break;
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (!line.trim()) continue;
            try {
              const parsed = JSON.parse(line);
              const percent = parsed.total && parsed.completed ? Math.round((parsed.completed / parsed.total) * 100) : null;
              res.write(`data: ${JSON.stringify({ ...parsed, percent, model: targetModel })}\n\n`);
            } catch {}
          }
        }

        if (!signal.aborted && !res.destroyed) {
          res.write(`data: ${JSON.stringify({ status: 'success', completed: true, model: targetModel })}\n\n`);
        }
        res.end();
      } catch (e: any) {
        if (!res.destroyed && !res.writableEnded) {
          res.write(`data: ${JSON.stringify({ error: safeError(e) })}\n\n`);
          res.end();
        }
      } finally {
        // Stop reading the upstream body (frees the connection and halts the download relay).
        if (reader) await reader.cancel().catch(() => {});
      }
    } else {
      try {
        const response = await fetch(`${url}/api/pull`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ name: targetModel, stream: false }),
          signal
        });

        if (response.ok) {
          res.json({ success: true, message: `Model ${targetModel} sedang diunduh atau sudah ada.` });
        } else {
          res.status(response.status).json({ success: false, error: `Gagal menarik model: ${response.statusText}` });
        }
      } catch (e: any) {
        if (!res.headersSent) res.status(500).json({ success: false, error: safeError(e) });
      }
    }
  } finally {
    activePulls = Math.max(0, activePulls - 1);
  }
});

const sendAiError = (res: Response, error: unknown) => {
  if (res.headersSent) return;
  const classified = classifyAiError(error);
  if (classified.retryable && (classified.status === 429 || classified.status === 503)) {
    res.setHeader('Retry-After', '10');
  }
  res.status(classified.status).json({
    error: classified.message,
    code: classified.code,
    retryable: classified.retryable,
    // Raw upstream detail only with an explicit opt-in flag (never keyed on NODE_ENV).
    detail: isDebugErrors() ? (error instanceof Error ? error.message : String(error)) : undefined
  });
};

const getCandidateModes = (
  configuredMode: AiPreference,
  status: CachedStatus,
  customGeminiKey?: string
): AiMode[] => {
  const candidateModes: AiMode[] = [];
  const geminiKeyExists = !!(customGeminiKey || process.env.GEMINI_API_KEY || process.env.API_KEY);

  if (configuredMode !== 'auto') {
    // STRICT MODE: When user explicitly chooses a provider (e.g. 'ollama'),
    // DO NOT secretly fallback to cloud (Vertex/Gemini). Respect the user's explicit choice!
    candidateModes.push(configuredMode as AiMode);
  } else {
    // Under 'auto', start with the probed preferred mode, then others
    if (status.mode !== 'unavailable') {
      candidateModes.push(status.mode as AiMode);
    }
    if (status.vertexStatus?.online && !candidateModes.includes('vertex')) {
      candidateModes.push('vertex');
    }
    if ((status.geminiStatus?.online || geminiKeyExists) && !candidateModes.includes('gemini')) {
      candidateModes.push('gemini');
    }
    if (status.ollamaStatus?.online && status.ollamaStatus?.hasModel && !candidateModes.includes('ollama')) {
      candidateModes.push('ollama');
    }
  }
  return candidateModes;
};

aiRouter.get("/status", async (_req, res) => {
  res.json(await getAvailableMode());
});

aiRouter.post("/status", async (req, res) => {
  const parsed = parseBody(statusSchema, req.body);
  if (parsed.ok === false) return sendInvalidRequest(res, parsed.fields);
  const { aiPreference, geminiApiKey, ollamaBaseUrl, selectedOllamaModel, selectedVertexModel, selectedGeminiModel } = parsed.data;
  // Clone: the cached object must never be mutated per request.
  const status = { ...(await getAvailableMode(geminiApiKey, ollamaBaseUrl, selectedOllamaModel)) };

  // Strictly honor explicit user preference if the preferred backend is available
  if (aiPreference === 'ollama' && status.ollamaStatus?.online) {
    status.mode = 'ollama';
    status.model = sanitizeOllamaModelId(selectedOllamaModel || status.ollamaStatus?.activeModel, 'trido-model:latest');
    status.online = true;
    status.reason = 'ok';
  } else if (aiPreference === 'vertex' && status.vertexStatus?.online) {
    status.mode = 'vertex';
    status.model = sanitizeModelId(selectedVertexModel, status.model);
  } else if (aiPreference === 'gemini' && (status.geminiStatus?.online || geminiApiKey)) {
    status.mode = 'gemini';
    status.model = sanitizeModelId(selectedGeminiModel, status.model);
  } else if (selectedVertexModel && status.mode === 'vertex') {
    status.model = sanitizeModelId(selectedVertexModel, status.model);
  } else if (selectedGeminiModel && status.mode === 'gemini') {
    status.model = sanitizeModelId(selectedGeminiModel, status.model);
  }
  res.json(status);
});

aiRouter.get("/whisper-status", async (_req, res) => {
  const available = await isWhisperAvailable();
  res.json({
    available,
    engine: "faster-whisper",
    model: "base",
    device: "cpu",
    supportedLanguages: ["id", "en", "ar", "zh", "fr", "ru", "es", "ja", "ko", "de", "pt"]
  });
});

aiRouter.post("/generate", async (req, res) => {
  const startTime = Date.now();
  const parsedBody = parseBody(generateSchema, req.body);
  if (parsedBody.ok === false) return sendInvalidRequest(res, parsedBody.fields);
  const {
    prompt, canvasImageBase64, canvasObjects, viewport, highResInputImage, history, pageContext, domElements,
    aiPreference, geminiApiKey, ollamaBaseUrl, selectedGeminiModel, selectedOllamaModel, selectedVertexModel,
    intent, forceTools, lessonContext, sessionId, boardObservation
  } = parsedBody.data;
  const activeSessionId = sessionId || (req.headers['x-session-id'] as string) || 'session_default';
  const signal = clientAbortSignal(res);
  let activeMode: 'vertex' | 'gemini' | 'ollama' | 'unknown' = 'unknown';
  let activeModel = 'unknown';

  try {
    const configuredMode = getRuntimePreference(aiPreference);
    const status = await getAvailableMode(geminiApiKey, ollamaBaseUrl, selectedOllamaModel);

    const candidateModes = getCandidateModes(configuredMode, status, geminiApiKey);

    if (candidateModes.length === 0 || status.mode === 'unavailable') {
      let reason = 'no_internet';
      let serviceName = 'AI';

      if (configuredMode === 'gemini') {
        reason = status.geminiStatus?.reason || 'no_internet';
        serviceName = 'Gemini';
      } else if (configuredMode === 'vertex') {
        reason = status.vertexStatus?.reason || 'no_internet';
        serviceName = 'Vertex AI';
      } else {
        reason = status.ollamaStatus?.online ? 'model_missing' : 'local_unavailable';
        serviceName = 'Ollama';
      }

      telemetryService.recordEvent({
        sessionId: activeSessionId,
        endpoint: '/api/ai/generate',
        provider: 'unknown',
        model: 'unavailable',
        prompt: prompt || '',
        latencyMs: Date.now() - startTime,
        status: 'error',
        errorCode: reason,
        errorMessage: `Layanan ${serviceName} tidak tersedia.`
      });

      return res.status(503).json({
        error: `Layanan ${serviceName} tidak tersedia.`,
        code: reason === 'invalid_key' || reason === 'missing_project' ? 'invalid_key' : 'no_internet',
        retryable: true
      });
    }

    let result: any;
    let lastError: any = null;
    let success = false;
    let clientGone = false;

    for (const mode of candidateModes) {
      if (clientGone) break;
      let modeSuccess = false;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          logger.info(`Attempting /generate with mode: ${mode}${attempt > 0 ? ' (retry)' : ''}`);
          activeMode = mode;
          if (mode === 'vertex') {
            activeModel = resolveVertexModel(selectedVertexModel);
            result = await generateAgentActionsVertex(
              prompt, canvasImageBase64, canvasObjects as any, viewport, highResInputImage, history as ChatHistory, pageContext, domElements, intent, forceTools, lessonContext, activeModel, signal, boardObservation
            );
          } else if (mode === 'gemini') {
            activeModel = sanitizeModelId(selectedGeminiModel, getGeminiModel());
            result = await generateAgentActionsGemini(
              prompt, canvasImageBase64, canvasObjects as any, viewport, highResInputImage, history as ChatHistory, pageContext, domElements, geminiApiKey, intent, forceTools, lessonContext, activeModel, signal, boardObservation
            );
          } else if (mode === 'ollama') {
            activeModel = sanitizeOllamaModelId(selectedOllamaModel || status.ollamaStatus?.activeModel, getOllamaModel());
            result = await generateAgentActionsOllama(
              prompt, canvasImageBase64, canvasObjects as any, viewport, highResInputImage, history as ChatHistory, pageContext, domElements, ollamaBaseUrl, intent, forceTools, lessonContext, activeModel, signal, boardObservation
            );
          }
          modeSuccess = true;
          break;
        } catch (err: any) {
          if (signal.aborted) {
            // Client disconnected: stop burning provider quota on other modes/retries.
            clientGone = true;
            lastError = err;
            break;
          }
          const is500 = normalizeStatus(err) === 500 || err?.message?.includes('"code":500');
          if (attempt === 0 && is500) {
            logger.warn(`[Retry] 500 from ${mode}, retrying in 1.2s...`);
            await new Promise(r => setTimeout(r, 1200));
            continue;
          }
          logger.warn(`Generate failed with mode: ${mode}. Error: ${JSON.stringify({ error: err?.message || String(err) })}`);
          lastError = err;
          break;
        }
      }
      if (modeSuccess) { success = true; break; }
    }

    if (clientGone) return;

    if (!success) {
      throw lastError || new Error('Semua penyedia AI yang dikonfigurasi gagal memproses permintaan.');
    }

    // Self-correction turns may only re-arrange existing content (enforced here as well as in the prompt).
    if (result && Array.isArray(result.functionCalls)) {
      result = { ...result, functionCalls: filterCallsForIntent(result.functionCalls, intent) };
    }

    const duration = Date.now() - startTime;
    const usage = result?.usageMetadata || {};
    const promptTokens = usage.promptTokenCount || Math.round((prompt?.length || 0) / 4);
    const outputTokens = usage.candidatesTokenCount || Math.round((result?.textResponse?.length || 0) / 4);

    const teleRecord = telemetryService.recordEvent({
      sessionId: activeSessionId,
      endpoint: '/api/ai/generate',
      provider: activeMode,
      model: activeModel,
      prompt: prompt || '',
      promptTokens,
      outputTokens,
      thinkingTokens: result?.thought ? Math.round(result.thought.length / 4) : 0,
      latencyMs: duration,
      status: 'success',
      functionCalls: result?.functionCalls || [],
      responseText: result?.textResponse || '',
      canvasObjectsCount: Array.isArray(canvasObjects) ? canvasObjects.length : 0,
      domElementsCount: domElements ? Object.keys(domElements).length : 0
    });

    res.json({
      ...result,
      telemetry: {
        id: teleRecord.id,
        promptTokens: teleRecord.promptTokens,
        outputTokens: teleRecord.outputTokens,
        totalTokens: teleRecord.totalTokens,
        costUsd: teleRecord.costUsd,
        costIdr: teleRecord.costIdr,
        latencyMs: teleRecord.latencyMs,
        provider: teleRecord.provider,
        model: teleRecord.model,
        sheetSyncStatus: teleRecord.sheetSyncStatus
      }
    });
  } catch (error: any) {
    const duration = Date.now() - startTime;
    telemetryService.recordEvent({
      sessionId: activeSessionId,
      endpoint: '/api/ai/generate',
      provider: activeMode,
      model: activeModel,
      prompt: prompt || '',
      latencyMs: duration,
      status: 'error',
      errorCode: classifyAiError(error).code,
      errorMessage: error?.message || String(error)
    });
    logger.error("Generate error", { name: error?.name, status: normalizeStatus(error) });
    sendAiError(res, error);
  }
});

const streamHeartbeatMs = (): number => {
  const v = Number(process.env.TRIDO_STREAM_HEARTBEAT_MS);
  return Number.isFinite(v) && v >= 20 ? v : CONFIG.ai.stream.heartbeatMs;
};

/**
 * Streaming twin of POST /generate (same validated body, same auth / rate-limit / body-limit).
 * Replies `text/event-stream`; every `data:` line is one JSON event (see server/aiStream.ts for the contract):
 *   {type:'text',delta} | {type:'functionCall',call} | {type:'done',...telemetry} | {type:'error',error,code,retryable}
 * A `: ping` comment is sent every 15 s; the upstream call is cancelled when the client disconnects.
 */
aiRouter.post("/generate-stream", async (req, res) => {
  const startTime = Date.now();
  const parsedBody = parseBody(generateSchema, req.body);
  if (parsedBody.ok === false) return sendInvalidRequest(res, parsedBody.fields);
  const {
    prompt, canvasImageBase64, canvasObjects, viewport, highResInputImage, history, pageContext, domElements,
    aiPreference, geminiApiKey, ollamaBaseUrl, selectedGeminiModel, selectedOllamaModel, selectedVertexModel,
    intent, forceTools, lessonContext, sessionId, boardObservation
  } = parsedBody.data;
  const activeSessionId = sessionId || (req.headers['x-session-id'] as string) || 'session_default';
  const signal = clientAbortSignal(res);
  let activeMode: 'vertex' | 'gemini' | 'ollama' | 'unknown' = 'unknown';
  let activeModel = 'unknown';

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const writeRaw = (chunk: string) => {
    if (res.writableEnded || res.destroyed) return;
    res.write(chunk);
  };
  const send = (payload: unknown) => writeRaw(formatSseData(payload));
  writeRaw(': connected\n\n');
  const heartbeat = setInterval(() => writeRaw(': ping\n\n'), streamHeartbeatMs());
  heartbeat.unref?.();
  const close = () => {
    clearInterval(heartbeat);
    if (!res.writableEnded && !res.destroyed) res.end();
  };
  res.on('close', () => clearInterval(heartbeat));

  const sendError = (error: unknown) => {
    const classified = classifyAiError(error);
    send({ type: 'error', error: classified.message, code: classified.code, retryable: classified.retryable });
  };

  try {
    const configuredMode = getRuntimePreference(aiPreference);
    const status = await getAvailableMode(geminiApiKey, ollamaBaseUrl, selectedOllamaModel);
    const candidateModes = getCandidateModes(configuredMode, status, geminiApiKey);

    if (candidateModes.length === 0 || status.mode === 'unavailable') {
      let reason = 'no_internet';
      let serviceName = 'AI';
      if (configuredMode === 'gemini') {
        reason = status.geminiStatus?.reason || 'no_internet';
        serviceName = 'Gemini';
      } else if (configuredMode === 'vertex') {
        reason = status.vertexStatus?.reason || 'no_internet';
        serviceName = 'Vertex AI';
      } else {
        reason = status.ollamaStatus?.online ? 'model_missing' : 'local_unavailable';
        serviceName = 'Ollama';
      }
      telemetryService.recordEvent({
        sessionId: activeSessionId,
        endpoint: '/api/ai/generate-stream',
        provider: 'unknown',
        model: 'unavailable',
        prompt: prompt || '',
        latencyMs: Date.now() - startTime,
        status: 'error',
        errorCode: reason,
        errorMessage: `Layanan ${serviceName} tidak tersedia.`
      });
      send({
        type: 'error',
        error: `Layanan ${serviceName} tidak tersedia.`,
        code: reason === 'invalid_key' || reason === 'missing_project' ? 'invalid_key' : 'no_internet',
        retryable: true
      });
      return;
    }

    const modelFor = (mode: StreamMode): string => {
      if (mode === 'vertex') return resolveVertexModel(selectedVertexModel);
      if (mode === 'gemini') return sanitizeModelId(selectedGeminiModel, getGeminiModel());
      return sanitizeOllamaModelId(selectedOllamaModel || status.ollamaStatus?.activeModel, getOllamaModel());
    };

    const outcome = await runAgentStream({
      candidateModes: candidateModes as StreamMode[],
      modelFor,
      params: {
        prompt,
        canvasImageBase64,
        canvasObjects: canvasObjects as any,
        viewport,
        highResInputImage,
        history: history as ChatHistory,
        pageContext,
        domElements,
        intent,
        forceTools,
        lessonContext,
        boardObservation
      },
      geminiApiKey,
      ollamaBaseUrl,
      signal,
      emit: (event: EmittedStreamEvent) => send(event),
      onMode: (mode, model) => { activeMode = mode; activeModel = model; }
    });

    if (signal.aborted || outcome.aborted) return; // client left: nothing to answer, upstream already cancelled

    if (!outcome.ok) {
      const error = outcome.error ?? new Error('Semua penyedia AI yang dikonfigurasi gagal memproses permintaan.');
      telemetryService.recordEvent({
        sessionId: activeSessionId,
        endpoint: '/api/ai/generate-stream',
        provider: activeMode,
        model: activeModel,
        prompt: prompt || '',
        latencyMs: Date.now() - startTime,
        status: 'error',
        errorCode: classifyAiError(error).code,
        errorMessage: (error as any)?.message || String(error)
      });
      logger.error("Generate-stream error", { name: (error as any)?.name, status: normalizeStatus(error) });
      sendError(error);
      return;
    }

    const usage = outcome.usageMetadata || {};
    const promptTokens = Number(usage.promptTokenCount) || Math.round((prompt?.length || 0) / 4);
    const outputTokens = Number(usage.candidatesTokenCount) || Math.round((outcome.textResponse?.length || 0) / 4);
    const teleRecord = telemetryService.recordEvent({
      sessionId: activeSessionId,
      endpoint: '/api/ai/generate-stream',
      provider: outcome.mode || activeMode,
      model: outcome.model || activeModel,
      prompt: prompt || '',
      promptTokens,
      outputTokens,
      thinkingTokens: outcome.thought ? Math.round(outcome.thought.length / 4) : 0,
      latencyMs: Date.now() - startTime,
      status: 'success',
      functionCalls: outcome.functionCalls,
      responseText: outcome.textResponse,
      canvasObjectsCount: Array.isArray(canvasObjects) ? canvasObjects.length : 0,
      domElementsCount: domElements ? Object.keys(domElements).length : 0
    });

    send({
      type: 'done',
      textResponse: outcome.textResponse,
      thought: outcome.thought || undefined,
      functionCallCount: outcome.functionCalls.length,
      validationErrors: outcome.validationErrors,
      usageMetadata: outcome.usageMetadata,
      streamed: outcome.streamed,
      provider: outcome.mode,
      model: outcome.model,
      telemetry: {
        id: teleRecord.id,
        promptTokens: teleRecord.promptTokens,
        outputTokens: teleRecord.outputTokens,
        totalTokens: teleRecord.totalTokens,
        costUsd: teleRecord.costUsd,
        costIdr: teleRecord.costIdr,
        latencyMs: teleRecord.latencyMs,
        provider: teleRecord.provider,
        model: teleRecord.model,
        sheetSyncStatus: teleRecord.sheetSyncStatus
      }
    });
  } catch (error: any) {
    if (!signal.aborted) {
      telemetryService.recordEvent({
        sessionId: activeSessionId,
        endpoint: '/api/ai/generate-stream',
        provider: activeMode,
        model: activeModel,
        prompt: prompt || '',
        latencyMs: Date.now() - startTime,
        status: 'error',
        errorCode: classifyAiError(error).code,
        errorMessage: error?.message || String(error)
      });
      logger.error("Generate-stream error", { name: error?.name, status: normalizeStatus(error) });
      sendError(error);
    }
  } finally {
    close();
  }
});

aiRouter.post("/tool-content", async (req, res) => {
  const startTime = Date.now();
  const parsedBody = parseBody(toolContentSchema, req.body);
  if (parsedBody.ok === false) return sendInvalidRequest(res, parsedBody.fields);
  const { toolId, prompt, aiPreference, geminiApiKey, ollamaBaseUrl, selectedGeminiModel, selectedOllamaModel, selectedVertexModel, sessionId } = parsedBody.data;
  const activeSessionId = sessionId || (req.headers['x-session-id'] as string) || 'session_default';
  const signal = clientAbortSignal(res);
  let activeMode: 'vertex' | 'gemini' | 'ollama' | 'unknown' = 'unknown';
  let activeModel = 'unknown';

  try {
    const configuredMode = getRuntimePreference(aiPreference);
    const status = await getAvailableMode(geminiApiKey, ollamaBaseUrl, selectedOllamaModel);

    const candidateModes = getCandidateModes(configuredMode, status, geminiApiKey);

    if (candidateModes.length === 0 || status.mode === 'unavailable') {
      telemetryService.recordEvent({
        sessionId: activeSessionId,
        endpoint: `/api/ai/tool-content?tool=${toolId}`,
        provider: 'unknown',
        model: 'unavailable',
        prompt: prompt || '',
        latencyMs: Date.now() - startTime,
        status: 'error',
        errorCode: 'no_internet',
        errorMessage: 'Layanan AI belum tersedia.'
      });
      return res.status(503).json({ error: 'Layanan AI belum tersedia.', code: 'no_internet', retryable: true });
    }

    let result;
    let lastError: any = null;
    let success = false;

    for (const mode of candidateModes) {
      try {
        logger.info(`Attempting /tool-content with mode: ${mode}`);
        activeMode = mode;
        if (mode === 'vertex') {
          activeModel = resolveVertexModel(selectedVertexModel);
          result = await generateToolContentVertex(toolId, prompt, activeModel, signal);
        } else if (mode === 'gemini') {
          activeModel = sanitizeModelId(selectedGeminiModel, getGeminiModel());
          result = await generateToolContentGemini(toolId, prompt, geminiApiKey, activeModel, signal);
        } else if (mode === 'ollama') {
          activeModel = sanitizeOllamaModelId(selectedOllamaModel || status.ollamaStatus?.activeModel, getOllamaModel());
          result = await generateToolContentOllama(toolId, prompt, ollamaBaseUrl, activeModel, signal);
        }
        success = true;
        break;
      } catch (err: any) {
        logger.warn(`Tool-content failed with mode: ${mode}. Error: ${err?.message || String(err)}`);
        lastError = err;
        if (signal.aborted) return;
      }
    }

    if (!success) {
      throw lastError || new Error("Semua penyedia AI yang dikonfigurasi gagal memproses konten alat.");
    }

    const duration = Date.now() - startTime;
    const promptTokens = Math.round((prompt?.length || 0) / 4);
    const outputTokens = Math.round(JSON.stringify(result || '').length / 4);

    const teleRecord = telemetryService.recordEvent({
      sessionId: activeSessionId,
      endpoint: `/api/ai/tool-content?tool=${toolId}`,
      provider: activeMode,
      model: activeModel,
      prompt: `[Tool: ${toolId}] ${prompt}`,
      promptTokens,
      outputTokens,
      latencyMs: duration,
      status: 'success',
      responseText: typeof result === 'string' ? result : JSON.stringify(result)
    });

    res.json({
      result,
      telemetry: {
        id: teleRecord.id,
        totalTokens: teleRecord.totalTokens,
        costUsd: teleRecord.costUsd,
        costIdr: teleRecord.costIdr,
        latencyMs: teleRecord.latencyMs,
        provider: teleRecord.provider,
        model: teleRecord.model
      }
    });
  } catch (error: any) {
    const duration = Date.now() - startTime;
    telemetryService.recordEvent({
      sessionId: activeSessionId,
      endpoint: `/api/ai/tool-content?tool=${toolId}`,
      provider: activeMode,
      model: activeModel,
      prompt: prompt || '',
      latencyMs: duration,
      status: 'error',
      errorCode: classifyAiError(error).code,
      errorMessage: error?.message || String(error)
    });
    logger.error("Tool content error", { name: error?.name, status: normalizeStatus(error) });
    sendAiError(res, error);
  }
});

aiRouter.post("/transcribe", async (req, res) => {
  const startTime = Date.now();
  const parsedBody = parseBody(transcribeSchema, req.body);
  if (parsedBody.ok === false) {
    // Keep the historic `error` text for a missing audio payload.
    if (parsedBody.fields.includes('base64Audio')) {
      return res.status(400).json({ error: 'No audio provided', code: 'invalid_request', retryable: false, fields: parsedBody.fields });
    }
    return sendInvalidRequest(res, parsedBody.fields);
  }
  const { base64Audio, language, aiPreference, geminiApiKey, ollamaBaseUrl, selectedGeminiModel, selectedOllamaModel, selectedVertexModel, sessionId } = parsedBody.data;
  const { mimeType: audioMimeType, data: cleanAudio } = parseAudioDataUrl(base64Audio);
  const activeSessionId = sessionId || (req.headers['x-session-id'] as string) || 'session_default';
  const signal = clientAbortSignal(res);
  let activeMode: 'vertex' | 'gemini' | 'ollama' | 'unknown' = 'unknown';
  let activeModel = 'unknown';

  try {
    const configuredMode = getRuntimePreference(aiPreference);
    const status = await getAvailableMode(geminiApiKey, ollamaBaseUrl, selectedOllamaModel);

    const candidateModes = getCandidateModes(configuredMode, status, geminiApiKey);

    if (candidateModes.length === 0 || status.mode === 'unavailable') {
      return res.status(503).json({ error: 'Transkripsi suara membutuhkan Gemini atau layanan lokal yang tersedia.', code: 'no_internet', retryable: true });
    }

    let text = "";
    let lastError: any = null;
    let success = false;

    for (const mode of candidateModes) {
      try {
        logger.info(`Attempting /transcribe with mode: ${mode}`);
        activeMode = mode;
        if (mode === 'vertex') {
          activeModel = resolveVertexModel(selectedVertexModel);
          text = await transcribeAudioVertex(cleanAudio, audioMimeType, activeModel, signal);
        } else if (mode === 'gemini') {
          activeModel = sanitizeModelId(selectedGeminiModel, getGeminiModel());
          text = await transcribeAudioGemini(cleanAudio, geminiApiKey, activeModel, audioMimeType, signal);
        } else if (mode === 'ollama') {
          activeModel = sanitizeOllamaModelId(selectedOllamaModel || status.ollamaStatus?.activeModel, getOllamaModel());
          logger.info(`[Router] Attempting offline Faster-Whisper transcription for language: ${language}...`);
          // Throws on failure (python missing, engine error, timeout) so the client sees an error, not ''.
          text = await transcribeAudioWhisper(base64Audio, language);
        }
        success = true;
        break;
      } catch (err: any) {
        logger.warn(`Transcribe failed with mode: ${mode}. Error: ${err?.message || String(err)}`);
        lastError = err;
        if (signal.aborted) return;
      }
    }

    if (!success) {
      throw lastError || new Error("Semua penyedia AI yang dikonfigurasi gagal melakukan transkripsi.");
    }

    const duration = Date.now() - startTime;
    const approxTokens = Math.round((text.length / 4) + 256);

    const teleRecord = telemetryService.recordEvent({
      sessionId: activeSessionId,
      endpoint: '/api/ai/transcribe',
      provider: activeMode,
      model: activeModel,
      prompt: '[Audio Recording Transcription]',
      promptTokens: 256,
      outputTokens: Math.round(text.length / 4),
      latencyMs: duration,
      status: 'success',
      // Student speech is personal data: telemetry keeps only its length.
      responseText: `[transcript ${text.length} chars]`
    });

    res.json({
      text,
      telemetry: {
        id: teleRecord.id,
        totalTokens: approxTokens,
        costUsd: teleRecord.costUsd,
        costIdr: teleRecord.costIdr,
        latencyMs: teleRecord.latencyMs
      }
    });
  } catch (error: any) {
    const duration = Date.now() - startTime;
    telemetryService.recordEvent({
      sessionId: activeSessionId,
      endpoint: '/api/ai/transcribe',
      provider: activeMode,
      model: activeModel,
      prompt: '[Audio Recording Transcription]',
      latencyMs: duration,
      status: 'error',
      errorCode: classifyAiError(error).code,
      errorMessage: error?.message || String(error)
    });
    logger.error("Transcribe error", { name: error?.name, status: normalizeStatus(error) });
    sendAiError(res, error);
  }
});

// ── TELEMETRY & GOOGLE SHEETS API ROUTES ───────────────────────────────────
// The webhook URL is a write capability: it is NEVER returned (see telemetryService.getPublicConfig()).

aiRouter.get("/telemetry", (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
  res.json({
    summary: telemetryService.getSummary(),
    recentLogs: telemetryService.getRecentRecords(limit),
    config: telemetryService.getPublicConfig()
  });
});

aiRouter.get("/telemetry/download", (req, res) => {
  const format = req.query.format === 'json' ? 'json' : 'csv';
  const dateStr = new Date().toISOString().slice(0, 10);

  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="trido_telemetry_${dateStr}.json"`);
    return res.send(JSON.stringify(telemetryService.getAllRecords(), null, 2));
  } else {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="trido_telemetry_${dateStr}.csv"`);
    return res.send(telemetryService.generateCsv());
  }
});

aiRouter.post("/telemetry/feedback", (req, res) => {
  const { logId, rating, feedback } = (req.body && typeof req.body === 'object') ? req.body : {} as any;
  if (typeof logId !== 'string' || !logId || logId.length > 64 || !(rating === 'good' || rating === 'bad' || rating === 'neutral')) {
    return res.status(400).json({ error: 'Missing logId or rating' });
  }
  const note = typeof feedback === 'string' ? feedback.slice(0, 1000) : undefined;
  const ok = telemetryService.recordFeedback(logId, rating, note);
  res.json({ success: ok });
});

aiRouter.post("/telemetry/sync", async (_req, res) => {
  try {
    const result = await telemetryService.syncPending();
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(500).json({ success: false, error: isDebugErrors() && err?.message ? String(err.message) : 'Sinkronisasi gagal.' });
  }
});

aiRouter.get("/telemetry/config", (_req, res) => {
  res.json({
    config: telemetryService.getPublicConfig(),
    appsScriptTemplate: telemetryService.getAppsScriptCode()
  });
});

aiRouter.post("/telemetry/config", (req, res) => {
  const result = telemetryService.updateConfig(req.body);
  if (result.ok === false) {
    return res.status(400).json({ success: false, error: result.error, code: 'invalid_request', field: result.field });
  }
  res.json({ success: true, config: telemetryService.getPublicConfig() });
});

// Body-parser / unexpected errors inside the AI router: JSON, no stack, no internals.
aiRouter.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err);
  const status = Number(err?.status || err?.statusCode) || 500;
  if (status === 413) return res.status(413).json({ error: 'payload_too_large', code: 'invalid_request', retryable: false });
  if (status >= 400 && status < 500) return res.status(status).json({ error: 'invalid_request', code: 'invalid_request', retryable: false });
  logger.error('AI router error', { name: err?.name });
  return res.status(500).json({ error: 'server_error', code: 'server_error', retryable: false });
});
