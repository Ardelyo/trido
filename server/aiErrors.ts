/**
 * AI error classification (pure, unit-testable).
 *
 * Order of precedence (B20):
 *   1. an explicit `aiCode`/`publicMessage` set by our own adapters
 *   2. a numeric HTTP status (also parsed from "429" strings and gRPC names like RESOURCE_EXHAUSTED)
 *   3. anchored message patterns (word boundaries; "generateContent" no longer matches "rate")
 */

export type AiErrorCode =
  | 'invalid_key'
  | 'no_internet'
  | 'rate_limited'
  | 'model_not_found'
  | 'local_unavailable'
  | 'server_error';

export interface ClassifiedAiError {
  code: AiErrorCode;
  status: number;
  message: string;
  retryable: boolean;
}

/** Error thrown by our own adapters when they already know the public classification. */
export class AiRequestError extends Error {
  status: number;
  aiCode: AiErrorCode;
  publicMessage?: string;
  retryable: boolean;
  constructor(
    message: string,
    opts: { status?: number; aiCode?: AiErrorCode; publicMessage?: string; retryable?: boolean } = {}
  ) {
    super(message);
    this.name = 'AiRequestError';
    this.status = opts.status ?? 500;
    this.aiCode = opts.aiCode ?? 'server_error';
    this.publicMessage = opts.publicMessage;
    this.retryable = opts.retryable ?? false;
  }
}

const GRPC_STATUS: Record<string, number> = {
  UNAUTHENTICATED: 401,
  PERMISSION_DENIED: 403,
  NOT_FOUND: 404,
  RESOURCE_EXHAUSTED: 429,
  UNAVAILABLE: 503,
  DEADLINE_EXCEEDED: 504,
  INTERNAL: 500,
  INVALID_ARGUMENT: 400
};

const toHttpStatus = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599) return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{3}$/.test(trimmed)) {
      const n = Number(trimmed);
      if (n >= 100 && n <= 599) return n;
    }
    const mapped = GRPC_STATUS[trimmed.toUpperCase()];
    if (mapped) return mapped;
  }
  return undefined;
};

/** Extracts a numeric HTTP status from the usual places errors hide it. */
export const normalizeStatus = (error: any): number | undefined => {
  const candidates = [
    error?.status,
    error?.statusCode,
    error?.code,
    error?.cause?.status,
    error?.response?.status,
    error?.error?.code,
    error?.error?.status
  ];
  for (const c of candidates) {
    const s = toHttpStatus(c);
    if (s !== undefined) return s;
  }
  return undefined;
};

const SPENDING_CAP_RE = /\b(spending[ _-]?cap|spend[ _-]?cap)\b/i;
const RATE_RE = /\b(rate[ _-]?limit(?:ed|s)?|quota|resource[ _-]?exhausted|too many requests)\b/i;
const AUTH_RE = /\b(api[ _-]?key|permission[ _-]?denied|unauthenticated|unauthorized)\b/i;
const NOT_FOUND_RE = /\b(not[ _-]?found|does not exist)\b/i;
const NETWORK_RE = /\b(fetch failed|network|timeout|timed out|econnrefused|econnreset|enotfound|socket hang up)\b/i;
const LOCAL_RE = /(localhost|127\.0\.0\.1|\[::1\]|11434)/i;

const KEY_MESSAGE = 'Kunci API Gemini tidak valid atau tidak memiliki izin.';
const MODEL_MESSAGE = 'Model AI yang dikonfigurasi tidak ditemukan.';
const RATE_MESSAGE = 'Kuota atau batas permintaan AI sedang tercapai. Coba lagi sebentar.';
const CAP_MESSAGE =
  'Batas anggaran bulanan (spending cap) untuk kunci API Gemini Anda di Google AI Studio telah terlampaui. Silakan gunakan penyedia AI lain (seperti Vertex AI atau Ollama lokal) di menu Pengaturan, atau perbarui kunci API Anda.';
const LOCAL_MESSAGE = 'Ollama lokal belum dapat dihubungi.';
const NET_MESSAGE = 'Koneksi internet ke layanan AI sedang bermasalah.';
const UNEXPECTED_MESSAGE = 'Layanan AI mengalami kesalahan tak terduga.';

export const classifyAiError = (error: any): ClassifiedAiError => {
  const raw = String(error?.message || error || '');

  // 1. Errors raised by our own adapters carry their classification.
  if (error && typeof error === 'object' && typeof error.aiCode === 'string') {
    return {
      code: error.aiCode as AiErrorCode,
      status: toHttpStatus(error.status) ?? 500,
      retryable: Boolean(error.retryable),
      message: typeof error.publicMessage === 'string' && error.publicMessage ? error.publicMessage : UNEXPECTED_MESSAGE
    };
  }

  const status = normalizeStatus(error);

  // 2. Numeric status first.
  if (status === 401 || status === 403) {
    return { code: 'invalid_key', status: 401, retryable: false, message: KEY_MESSAGE };
  }
  if (status === 429) {
    if (SPENDING_CAP_RE.test(raw)) {
      return { code: 'rate_limited', status: 429, retryable: false, message: CAP_MESSAGE };
    }
    return { code: 'rate_limited', status: 429, retryable: true, message: RATE_MESSAGE };
  }
  if (status === 404) {
    return { code: 'model_not_found', status: 404, retryable: false, message: MODEL_MESSAGE };
  }

  // 3. Anchored message patterns (only when no decisive status was available).
  if (SPENDING_CAP_RE.test(raw)) {
    return { code: 'rate_limited', status: 429, retryable: false, message: CAP_MESSAGE };
  }
  if (RATE_RE.test(raw)) {
    return { code: 'rate_limited', status: 429, retryable: true, message: RATE_MESSAGE };
  }
  if (AUTH_RE.test(raw)) {
    return { code: 'invalid_key', status: 401, retryable: false, message: KEY_MESSAGE };
  }
  if (NOT_FOUND_RE.test(raw)) {
    return { code: 'model_not_found', status: 404, retryable: false, message: MODEL_MESSAGE };
  }
  const isAbort = error?.name === 'AbortError' || error?.name === 'TimeoutError';
  if (isAbort || NETWORK_RE.test(raw)) {
    const local = LOCAL_RE.test(raw);
    return {
      code: local ? 'local_unavailable' : 'no_internet',
      status: 503,
      retryable: true,
      message: local ? LOCAL_MESSAGE : NET_MESSAGE
    };
  }

  return {
    code: 'server_error',
    status: status && status >= 400 ? status : 500,
    retryable: false,
    message: UNEXPECTED_MESSAGE
  };
};
