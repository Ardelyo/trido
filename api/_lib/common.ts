/**
 * Shared helpers for the Vercel serverless handlers in api/ai/*.
 * (Files under an underscore-prefixed folder are not exposed as routes.)
 *
 * Relative imports use explicit ".js" suffixes so they resolve under native ESM.
 */
import { CONFIG } from '../../constants.js';
import { AiRequestError, classifyAiError, normalizeStatus } from '../../server/aiErrors.js';
import { extractToken, getApiToken, tokenMatches } from '../../server/apiAuth.js';
import { combineSignals } from '../../server/abortUtil.js';
import { checkUsage, type UsageKind } from '../../server/usageLimit.js';
import {
  buildVertexUrl,
  getInlineCredentials,
  resolveVertexLocation,
  resolveVertexModel,
  resolveVertexProject
} from '../../server/vertexConfig.js';

export const LEGACY_MODEL_ALIASES: Record<string, string> = { 'gemini-3.7-flash': 'gemini-3.8-flash' };

/**
 * CORS: same-origin by default (no header). Set ALLOWED_ORIGIN to allow one specific origin.
 * Returns true when the request was a preflight that has been fully answered.
 */
export const applyCors = (req: any, res: any, methods: string): boolean => {
  const allowed = process.env.ALLOWED_ORIGIN;
  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', allowed);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-trido-token, x-session-id');
  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return true;
  }
  return false;
};

export const readBody = (req: any): Record<string, any> => {
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = undefined; }
  }
  return body && typeof body === 'object' ? body : {};
};

/** Enforces TRIDO_API_TOKEN when configured. Returns true if the request may proceed. */
export const checkApiToken = (req: any, res: any): boolean => {
  const expected = getApiToken();
  if (!expected) return true;
  if (tokenMatches(extractToken(req.headers || {}), expected)) return true;
  res.status(401).json({ error: 'Token API tidak valid.', code: 'unauthorized', retryable: false });
  return false;
};

/** Refuses other websites and callers over their budget. Returns true if the request may proceed. */
export const checkUsageBudget = (req: any, res: any, kind: UsageKind): boolean => {
  const refusal = checkUsage(req, kind);
  if (!refusal) return true;
  if (refusal.retryAfter) res.setHeader('Retry-After', String(refusal.retryAfter));
  res.status(refusal.status).json({ error: refusal.error, code: refusal.code, retryable: refusal.status === 429 });
  return false;
};

export const sendInvalidRequest = (res: any, fields: string[]) =>
  res.status(400).json({ error: 'invalid_request', code: 'invalid_request', retryable: false, fields });

/** Abort signal that fires when the client disconnects before the response was written. */
export const clientAbortSignal = (res: any): AbortSignal => {
  const controller = new AbortController();
  res.on?.('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  return controller.signal;
};

export const resolveApiModel = (clientModel: unknown): string => {
  const model = resolveVertexModel(clientModel);
  return LEGACY_MODEL_ALIASES[model] || model;
};

export const getVertexTarget = () => {
  const projectId = resolveVertexProject();
  if (!projectId) {
    throw new AiRequestError('Vertex AI project is not configured', {
      status: 503,
      aiCode: 'no_internet',
      publicMessage: 'Vertex AI belum dikonfigurasi di server ini.'
    });
  }
  return { projectId, location: resolveVertexLocation() };
};

const getAccessToken = async (): Promise<string | null | undefined> => {
  const { GoogleAuth } = await import('google-auth-library');
  const credentials = getInlineCredentials();
  const auth = new GoogleAuth({
    ...(credentials ? { credentials } : {}),
    scopes: ['https://www.googleapis.com/auth/cloud-platform']
  });
  const client = await auth.getClient();
  return (await client.getAccessToken()).token;
};

/** POSTs a generateContent payload to Vertex with a hard timeout; errors carry `.status`. */
/** The public site's AI goes through server/agentGateway.ts. These older routes stay off there unless asked for. */
export const hostedVertexOn = (): boolean => process.env.HOSTED_VERTEX === 'on';

export const callVertex = async (model: string, payload: unknown, signal?: AbortSignal): Promise<any> => {
  if (!hostedVertexOn()) {
    const err: any = new Error('Vertex AI is switched off on this site.');
    err.status = 503;
    err.switchedOff = true;
    throw err;
  }
  const { projectId, location } = getVertexTarget();
  const url = buildVertexUrl(projectId, location, model);
  const token = await getAccessToken();
  const timeoutMs = (CONFIG.ai.vertex as any).generateTimeoutMs ?? 120_000;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload),
    signal: combineSignals(timeoutMs, signal)
  });

  const data: any = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err: any = new Error(String(data?.error?.message || response.statusText || `HTTP ${response.status}`).slice(0, 500));
    err.status = response.status;
    const retryAfter = response.headers.get('retry-after');
    if (retryAfter) err.retryAfter = retryAfter;
    throw err;
  }
  return data;
};

/** Logs a sanitised line (never the message/body) and answers with the shared error shape. */
export const sendHandlerError = (res: any, endpoint: string, err: any) => {
  if (res.headersSent) return;
  if (err?.switchedOff) {
    res.status(503).json({ error: 'AI cadangan tidak ada di situs ini. Pilih AI di Pengaturan → Asisten AI.', code: 'unavailable', retryable: false });
    return;
  }
  const classified = classifyAiError(err);
  console.error(`[${endpoint}] failed`, { name: err?.name, status: normalizeStatus(err), code: classified.code });
  if (classified.status === 429 || classified.status === 503) {
    res.setHeader('Retry-After', String(err?.retryAfter && /^\d+$/.test(String(err.retryAfter)) ? err.retryAfter : 10));
  }
  res.status(classified.status).json({
    error: classified.message,
    code: classified.code,
    retryable: classified.retryable,
    detail: process.env.TRIDO_DEBUG_ERRORS === '1' ? String(err?.message || err) : undefined
  });
};
