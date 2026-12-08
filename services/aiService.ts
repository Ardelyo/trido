import { CanvasObjectData } from "../types";
import { useStore } from "../store";
import { CONFIG } from "../constants";
import { SseParser } from "../utils/sseParser";

export interface ViewportBounds {
  width: number;
  height: number;
}

export type AiErrorCode = 'invalid_key' | 'no_internet' | 'rate_limited' | 'model_not_found' | 'local_unavailable' | 'server_error';

export class AiServiceError extends Error {
  code: AiErrorCode;
  retryable: boolean;
  status: number;

  constructor(message: string, code: AiErrorCode = 'server_error', status = 500, retryable = false) {
    super(message);
    this.name = 'AiServiceError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

/**
 * The Gemini key is only ever sent when the user's provider can actually use it ('gemini', or 'auto' which may
 * fall back to Gemini) - never for 'vertex' or 'ollama'. Returns undefined so JSON.stringify omits it.
 */
export const geminiKeyForPreference = (aiPreference: string | undefined, geminiApiKey: string | undefined): string | undefined => {
  if ((aiPreference === 'gemini' || aiPreference === 'auto') && geminiApiKey) return geminiApiKey;
  return undefined;
};

/** Optional shared-secret header for servers that require `x-trido-token` on /api/ai routes. */
export const getAiAuthHeaders = (): Record<string, string> => {
  try {
    const token = typeof localStorage !== 'undefined' ? localStorage.getItem('trido_api_token') : null;
    if (token && token.trim()) return { 'x-trido-token': token.trim() };
  } catch {
    /* storage unavailable */
  }
  return {};
};

const withAiAuth = (url: string, init: RequestInit): RequestInit => {
  if (!url.includes('/api/ai')) return init;
  const auth = getAiAuthHeaders();
  if (!auth['x-trido-token']) return init;
  const headers = new Headers(init.headers as HeadersInit | undefined);
  headers.set('x-trido-token', auth['x-trido-token']);
  return { ...init, headers };
};

/**
 * Builds the `history` sent to the server: excludes the just-added user message (it is sent as `prompt`),
 * limits to the last `depth` turns, and drops leading model turns so the history starts with a user turn.
 */
export const buildHistory = (
  messages: ReadonlyArray<{ role: 'user' | 'model'; text: string }>,
  opts: { currentPrompt?: string; depth?: number } = {}
): { role: 'user' | 'model'; text: string }[] => {
  const depth = opts.depth ?? 8;
  const list = messages.filter(m => m && typeof m.text === 'string' && m.text.trim().length > 0);
  const last = list[list.length - 1];
  if (last && last.role === 'user') {
    const cur = opts.currentPrompt?.trim();
    if (cur === undefined || last.text.trim() === cur || cur.includes(last.text.trim())) list.pop();
  }
  const tail = list.slice(-depth);
  while (tail.length > 0 && tail[0].role !== 'user') tail.shift();
  return tail.map(m => ({ role: m.role, text: m.text }));
};

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const friendlyMessageForStatus = (status: number, fallback?: string) => {
  if (fallback) return fallback;
  if (status === 401 || status === 403) return 'Kunci API atau izin layanan AI tidak valid.';
  if (status === 404) return 'Model AI yang dipilih tidak ditemukan.';
  if (status === 429) return 'Kuota AI sedang tercapai. Coba lagi sebentar.';
  if (status >= 500) return 'Layanan AI sedang bermasalah.';
  return 'Permintaan AI gagal diproses.';
};

const parseAiError = async (response: Response): Promise<AiServiceError> => {
  let body: any = null;
  try {
    body = await response.json();
  } catch {
    try {
      body = { error: await response.text() };
    } catch {
      body = null;
    }
  }

  const code = (body?.code || (response.status === 429 ? 'rate_limited' : response.status === 404 ? 'model_not_found' : response.status === 401 || response.status === 403 ? 'invalid_key' : 'server_error')) as AiErrorCode;
  const message = friendlyMessageForStatus(response.status, body?.error);
  const retryable = Boolean(body?.retryable ?? (response.status === 429 || response.status >= 500 || response.status === 503));
  return new AiServiceError(message, code, response.status, retryable);
};

const requestJson = async <T>(url: string, init: RequestInit = { method: 'GET' }, retries = CONFIG.ai.request.retryCount): Promise<T> => {
  for (let attempt = 0; attempt <= retries; attempt++) {
    // If user already aborted the operation, stop immediately
    if (init.signal?.aborted) {
      throw new DOMException('Permintaan dibatalkan oleh pengguna.', 'AbortError');
    }

    const controller = new AbortController();
    const timeoutMs = 120000;
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    // Forward caller's abort signal to local controller
    const onCallerAbort = () => controller.abort();
    if (init.signal) {
      init.signal.addEventListener('abort', onCallerAbort, { once: true });
    }

    try {
      const response = await fetch(url, {
        ...withAiAuth(url, init),
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      if (init.signal) {
        init.signal.removeEventListener('abort', onCallerAbort);
      }

      if (!response.ok) {
        const error = await parseAiError(response);
        if (!error.retryable || attempt === retries || init.signal?.aborted) throw error;
        await wait(CONFIG.ai.request.retryBaseDelayMs * Math.pow(2, attempt));
        continue;
      }
      return await response.json();
    } catch (error: any) {
      clearTimeout(timeoutId);
      if (init.signal) {
        init.signal.removeEventListener('abort', onCallerAbort);
      }

      // If user aborted, throw immediately without retrying
      if (init.signal?.aborted || error.name === 'AbortError' && init.signal?.aborted) {
        throw new DOMException('Permintaan dibatalkan oleh pengguna.', 'AbortError');
      }

      if (error instanceof AiServiceError) throw error;
      
      if (error.name === 'AbortError') {
        throw new AiServiceError(
          'Permintaan AI melebihi batas waktu (timeout 120 detik). Silakan coba lagi.',
          'server_error',
          408,
          false
        );
      }

      const networkError = new AiServiceError(
        'Tidak bisa menghubungi layanan AI. Periksa koneksi internet atau server lokal.',
        'no_internet',
        0,
        true
      );
      if (attempt === retries || init.signal?.aborted) throw networkError;
      await wait(CONFIG.ai.request.retryBaseDelayMs * Math.pow(2, attempt));
    }
  }

  throw new AiServiceError('Permintaan AI gagal setelah beberapa percobaan.', 'server_error', 500, false);
};

export interface GenerateParams {
  prompt: string;
  canvasImageBase64: string;
  canvasObjects: CanvasObjectData[];
  viewport: ViewportBounds;
  highResInputImage?: string | null;
  history?: { role: 'user' | 'model'; text: string }[];
  pageContext?: { current: number; total: number };
  domElements?: Record<string, any>;
  intent?: string;
  forceTools?: boolean;
  lessonContext?: {
    subject?: string;
    topic?: string;
    gradeLevel?: string;
    phase?: string;
    existingMindmapNodes?: string[];
    completedSteps?: string[];
  };
  /** Compact JSON text of board measurements; only meaningful with intent 'self_correct'. */
  boardObservation?: string;
}

const buildGenerateBody = (params: GenerateParams): string => {
  const { aiPreference, geminiApiKey, ollamaBaseUrl, selectedGeminiModel, selectedOllamaModel, selectedVertexModel } = useStore.getState() as any;
  return JSON.stringify({
    prompt: params.prompt,
    canvasImageBase64: params.canvasImageBase64,
    canvasObjects: params.canvasObjects,
    viewport: params.viewport,
    highResInputImage: params.highResInputImage,
    history: params.history ?? [],
    pageContext: params.pageContext,
    domElements: params.domElements ?? {},
    aiPreference,
    geminiApiKey: geminiKeyForPreference(aiPreference, geminiApiKey),
    ollamaBaseUrl,
    selectedGeminiModel,
    selectedOllamaModel,
    selectedVertexModel,
    intent: params.intent,
    forceTools: params.forceTools,
    lessonContext: params.lessonContext,
    boardObservation: params.boardObservation
  });
};

const apiBase = (): string => (import.meta as any).env?.VITE_API_URL || '';

/** Non-stream request (`POST /api/ai/generate`) from an object of parameters. */
export const generateActions = (params: GenerateParams, signal?: AbortSignal) =>
  requestJson<any>(`${apiBase()}/api/ai/generate`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: buildGenerateBody(params)
  });

export const generateAgentActions = async (
  prompt: string,
  canvasImageBase64: string,
  canvasObjects: CanvasObjectData[],
  viewport: ViewportBounds,
  highResInputImage?: string | null,
  history: { role: 'user' | 'model'; text: string }[] = [],
  pageContext?: { current: number; total: number },
  domElements: Record<string, any> = {},
  intent?: string,
  forceTools?: boolean,
  lessonContext?: GenerateParams['lessonContext'],
  signal?: AbortSignal
) =>
  generateActions({
    prompt, canvasImageBase64, canvasObjects, viewport, highResInputImage, history, pageContext, domElements,
    intent, forceTools, lessonContext
  }, signal);

// ── Streaming (`POST /api/ai/generate-stream`, Server-Sent Events) ──────────────────────────────

export const STREAM_STORAGE_KEY = 'trido_stream';

/** Streaming is ON unless `localStorage.trido_stream === '0'`. */
export const isStreamingEnabled = (): boolean => {
  try {
    return typeof localStorage === 'undefined' || localStorage.getItem(STREAM_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
};

export interface StreamedFunctionCall {
  name: string;
  args: Record<string, any>;
}

export interface StreamDoneInfo {
  textResponse: string;
  thought?: string;
  functionCallCount?: number;
  validationErrors?: string[];
  usageMetadata?: Record<string, unknown>;
  /** false when the server (or this client) answered with ONE blocking call. */
  streamed?: boolean;
  provider?: string;
  model?: string;
  telemetry?: {
    id?: string;
    promptTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    costUsd?: number;
    costIdr?: number;
    latencyMs?: number;
    provider?: string;
    model?: string;
    sheetSyncStatus?: string;
  };
}

export interface StreamHandlers {
  /** `delta` is the new text, `fullText` everything received so far. */
  onText?: (delta: string, fullText: string) => void;
  /** One fully validated tool call, as soon as the model finished it. */
  onFunctionCall?: (call: StreamedFunctionCall) => void;
  onDone?: (info: StreamDoneInfo) => void;
  onError?: (error: AiServiceError) => void;
}

export interface StreamResult {
  textResponse: string;
  functionCalls: StreamedFunctionCall[];
  thought: string;
  telemetry?: StreamDoneInfo['telemetry'];
  model?: string;
  provider?: string;
  validationErrors: string[];
  streamed: boolean;
  /** Set when the stream broke after partial output arrived (the partial output is still returned). */
  error?: AiServiceError;
}

/** Idle time (no bytes, heartbeats included) after which a stream is considered dead. */
const STREAM_IDLE_TIMEOUT_MS = CONFIG.ai.stream.clientIdleTimeoutMs;
/** HTTP statuses that mean "this server has no streaming endpoint": fall back to /generate. */
const STREAM_UNAVAILABLE_STATUSES = new Set([404, 405, 501]);

const abortError = () => new DOMException('Permintaan dibatalkan oleh pengguna.', 'AbortError');

class StreamFallbackSignal extends Error {}

const emptyResult = (): StreamResult => ({
  textResponse: '', functionCalls: [], thought: '', validationErrors: [], streamed: true
});

/** One blocking call replayed through the same handlers (used when streaming is unavailable). */
const generateViaBlocking = async (params: GenerateParams, handlers: StreamHandlers, signal?: AbortSignal): Promise<StreamResult> => {
  const data = await generateActions(params, signal);
  const text = typeof data?.textResponse === 'string' ? data.textResponse : '';
  const calls: StreamedFunctionCall[] = Array.isArray(data?.functionCalls) ? data.functionCalls : [];
  if (text) handlers.onText?.(text, text);
  for (const call of calls) handlers.onFunctionCall?.(call);
  const info: StreamDoneInfo = {
    textResponse: text,
    thought: data?.thought,
    functionCallCount: calls.length,
    validationErrors: data?.validationErrors,
    usageMetadata: data?.usageMetadata,
    streamed: false,
    provider: data?.telemetry?.provider || data?.provider,
    model: data?.telemetry?.model || data?.model,
    telemetry: data?.telemetry
  };
  handlers.onDone?.(info);
  return {
    textResponse: text,
    functionCalls: calls,
    thought: data?.thought || '',
    telemetry: data?.telemetry,
    model: info.model,
    provider: info.provider,
    validationErrors: data?.validationErrors || [],
    streamed: false
  };
};

const toAiError = (ev: any): AiServiceError =>
  new AiServiceError(
    typeof ev?.error === 'string' && ev.error ? ev.error : 'Layanan AI sedang bermasalah.',
    (ev?.code as AiErrorCode) || 'server_error',
    typeof ev?.status === 'number' ? ev.status : 500,
    Boolean(ev?.retryable)
  );

/**
 * Streaming generate. Calls `onText` for every text delta and `onFunctionCall` as each tool call completes.
 *  - Resolves with the aggregate (`streamed:false` when it had to fall back to the blocking `/generate`).
 *  - Rejects before any output arrived (AiServiceError, or AbortError when `signal` aborted).
 *  - If the stream breaks AFTER output arrived it resolves with the partial result and `error` set.
 * Retries retryable failures that happen before the first byte of output (same policy as `requestJson`).
 */
export const generateStream = async (
  params: GenerateParams,
  handlers: StreamHandlers = {},
  signal?: AbortSignal
): Promise<StreamResult> => {
  const url = `${apiBase()}/api/ai/generate-stream`;
  const retries = CONFIG.ai.request.retryCount;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (signal?.aborted) throw abortError();

    const controller = new AbortController();
    const onCallerAbort = () => controller.abort();
    signal?.addEventListener('abort', onCallerAbort, { once: true });
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    const armIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => controller.abort(), STREAM_IDLE_TIMEOUT_MS);
    };
    const cleanup = () => {
      if (idleTimer) clearTimeout(idleTimer);
      signal?.removeEventListener('abort', onCallerAbort);
    };

    const result = emptyResult();
    let gotOutput = false;

    try {
      armIdle();
      const init: RequestInit = withAiAuth(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: buildGenerateBody(params),
        signal: controller.signal
      });
      const response = await fetch(url, init);

      if (!response.ok) {
        if (STREAM_UNAVAILABLE_STATUSES.has(response.status)) throw new StreamFallbackSignal();
        throw await parseAiError(response);
      }
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.toLowerCase().includes('text/event-stream') || !response.body) throw new StreamFallbackSignal();

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const parser = new SseParser();
      let finished = false;
      let streamError: AiServiceError | null = null;

      const dispatch = (raw: string) => {
        let ev: any;
        try { ev = JSON.parse(raw); } catch { return; }
        if (!ev || typeof ev !== 'object') return;
        switch (ev.type) {
          case 'text':
            if (typeof ev.delta === 'string' && ev.delta) {
              gotOutput = true;
              result.textResponse += ev.delta;
              handlers.onText?.(ev.delta, result.textResponse);
            }
            break;
          case 'functionCall':
            if (ev.call && typeof ev.call.name === 'string') {
              gotOutput = true;
              const call = { name: ev.call.name, args: (ev.call.args && typeof ev.call.args === 'object') ? ev.call.args : {} };
              result.functionCalls.push(call);
              handlers.onFunctionCall?.(call);
            }
            break;
          case 'done': {
            finished = true;
            const info = ev as StreamDoneInfo;
            // The server's cleaned final text is authoritative (e.g. JSON stripped from a local model's answer).
            if (typeof info.textResponse === 'string') result.textResponse = info.textResponse;
            result.thought = info.thought || '';
            result.telemetry = info.telemetry;
            result.model = info.telemetry?.model || info.model;
            result.provider = info.telemetry?.provider || info.provider;
            result.validationErrors = info.validationErrors || [];
            result.streamed = info.streamed !== false;
            handlers.onDone?.({ ...info, textResponse: result.textResponse });
            break;
          }
          case 'error':
            finished = true;
            streamError = toAiError(ev);
            break;
          default:
            break;
        }
      };

      // A pending read must end when the caller aborts or the idle timer fires (not every runtime errors the body).
      const onLocalAbort = () => { reader.cancel().catch(() => {}); };
      controller.signal.addEventListener('abort', onLocalAbort, { once: true });
      try {
        while (!finished) {
          const { done, value } = await reader.read();
          if (done) break;
          armIdle();
          for (const sse of parser.push(decoder.decode(value, { stream: true }))) dispatch(sse.data);
        }
        for (const sse of parser.flush()) dispatch(sse.data);
      } finally {
        controller.signal.removeEventListener('abort', onLocalAbort);
        reader.cancel().catch(() => {});
      }

      if (signal?.aborted) throw abortError();
      if (streamError) {
        if (!gotOutput) throw streamError;
        handlers.onError?.(streamError);
        result.error = streamError;
        return result;
      }
      if (!finished) {
        const timedOut = controller.signal.aborted;
        const dropped = timedOut
          ? new AiServiceError('Layanan AI tidak merespons (timeout). Silakan coba lagi.', 'server_error', 408, false)
          : new AiServiceError('Koneksi ke layanan AI terputus.', 'no_internet', 0, true);
        if (!gotOutput) throw dropped;
        handlers.onError?.(dropped);
        result.error = dropped;
        return result;
      }
      return result;
    } catch (error: any) {
      if (signal?.aborted) throw abortError();
      if (error instanceof StreamFallbackSignal) {
        cleanup();
        return generateViaBlocking(params, handlers, signal);
      }
      // Output already reached the handlers: never replay the request (it would duplicate actions).
      if (gotOutput) {
        const err = error instanceof AiServiceError ? error : new AiServiceError('Koneksi ke layanan AI terputus.', 'no_internet', 0, true);
        result.error = err;
        handlers.onError?.(err);
        return result;
      }
      const aiError: AiServiceError =
        error instanceof AiServiceError
          ? error
          : error?.name === 'AbortError'
            ? new AiServiceError('Layanan AI tidak merespons (timeout). Silakan coba lagi.', 'server_error', 408, false)
            : new AiServiceError('Tidak bisa menghubungi layanan AI. Periksa koneksi internet atau server lokal.', 'no_internet', 0, true);
      if (!aiError.retryable || attempt === retries) {
        handlers.onError?.(aiError);
        throw aiError;
      }
      await wait(CONFIG.ai.request.retryBaseDelayMs * Math.pow(2, attempt));
    } finally {
      cleanup();
    }
  }
  throw new AiServiceError('Permintaan AI gagal setelah beberapa percobaan.', 'server_error', 500, false);
};

export const generateToolContent = async (toolId: string, prompt: string): Promise<any> => {
  const { aiPreference, geminiApiKey, ollamaBaseUrl, selectedGeminiModel, selectedOllamaModel, selectedVertexModel } = useStore.getState() as any;
  const apiUrl = (import.meta as any).env.VITE_API_URL || '';
  const data = await requestJson<{ result: any }>(`${apiUrl}/api/ai/tool-content`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ toolId, prompt, aiPreference, geminiApiKey: geminiKeyForPreference(aiPreference, geminiApiKey), ollamaBaseUrl, selectedGeminiModel, selectedOllamaModel, selectedVertexModel })
  });

  return data.result;
};

// ── Telemetry & Google Sheets Client Helpers ─────────────────────────────────

export interface TelemetryResponse {
  summary: {
    totalRequests: number;
    totalPromptTokens: number;
    totalOutputTokens: number;
    totalTokens: number;
    totalCostUsd: number;
    totalCostIdr: number;
    avgLatencyMs: number;
    successRate: number;
    providerCounts: Record<string, number>;
    modelCounts: Record<string, number>;
    syncedToSheetCount: number;
    pendingSheetCount: number;
  };
  recentLogs: any[];
  config: {
    googleSheetId?: string;
    googleSheetName?: string;
    googleSheetWebhookUrl?: string;
    autoSync: boolean;
  };
}

export const fetchTelemetryData = async (limit = 100): Promise<TelemetryResponse> => {
  const apiUrl = (import.meta as any).env.VITE_API_URL || '';
  return requestJson<TelemetryResponse>(`${apiUrl}/api/ai/telemetry?limit=${limit}`);
};

export const fetchTelemetryConfig = async (): Promise<{ config: any; appsScriptTemplate: string }> => {
  const apiUrl = (import.meta as any).env.VITE_API_URL || '';
  return requestJson<{ config: any; appsScriptTemplate: string }>(`${apiUrl}/api/ai/telemetry/config`);
};

export const updateTelemetryConfig = async (config: {
  googleSheetId?: string;
  googleSheetName?: string;
  googleSheetWebhookUrl?: string;
  autoSync?: boolean;
}): Promise<{ success: boolean; config: any }> => {
  const apiUrl = (import.meta as any).env.VITE_API_URL || '';
  return requestJson<{ success: boolean; config: any }>(`${apiUrl}/api/ai/telemetry/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config)
  });
};

export const triggerSheetSync = async (): Promise<{ success: boolean; synced: number; failed: number }> => {
  const apiUrl = (import.meta as any).env.VITE_API_URL || '';
  return requestJson<{ success: boolean; synced: number; failed: number }>(`${apiUrl}/api/ai/telemetry/sync`, {
    method: 'POST'
  });
};

export const submitLogFeedback = async (
  logId: string,
  rating: 'good' | 'bad' | 'neutral',
  feedback?: string
): Promise<{ success: boolean }> => {
  const apiUrl = (import.meta as any).env.VITE_API_URL || '';
  return requestJson<{ success: boolean }>(`${apiUrl}/api/ai/telemetry/feedback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ logId, rating, feedback })
  });
};

export const getTelemetryDownloadUrl = (format: 'csv' | 'json' = 'csv'): string => {
  const apiUrl = (import.meta as any).env.VITE_API_URL || '';
  return `${apiUrl}/api/ai/telemetry/download?format=${format}`;
};


