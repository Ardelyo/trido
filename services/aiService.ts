import { CanvasObjectData } from "../types";
import { useStore } from "../store";
import { CONFIG } from "../constants";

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
  lessonContext?: {
    subject?: string;
    topic?: string;
    gradeLevel?: string;
    phase?: string;
    existingMindmapNodes?: string[];
    completedSteps?: string[];
  },
  signal?: AbortSignal
) => {
  const { aiPreference, geminiApiKey, ollamaBaseUrl, selectedGeminiModel, selectedOllamaModel, selectedVertexModel } = useStore.getState() as any;
  const apiUrl = (import.meta as any).env.VITE_API_URL || '';
  return requestJson<any>(`${apiUrl}/api/ai/generate`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt,
      canvasImageBase64,
      canvasObjects,
      viewport,
      highResInputImage,
      history,
      pageContext,
      domElements,
      aiPreference,
      geminiApiKey: geminiKeyForPreference(aiPreference, geminiApiKey),
      ollamaBaseUrl,
      selectedGeminiModel,
      selectedOllamaModel,
      selectedVertexModel,
      intent,
      forceTools,
      lessonContext
    })
  });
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


