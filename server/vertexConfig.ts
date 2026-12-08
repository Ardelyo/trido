/**
 * Single source of truth for "is Vertex AI configured?" and how to build a Vertex URL.
 * Shared by the Express adapters (server/*) and the Vercel handlers (api/ai/*).
 *
 * NOTE: relative imports use explicit ".js" suffixes so this file also resolves when it is
 * pulled into a native-ESM serverless bundle.
 */
import fs from 'fs';
import { CONFIG } from '../constants.js';
import { sanitizeGcpIdentifier, sanitizeModelId } from './modelAllowlist.js';

const clean = (val?: string | null): string | undefined => {
  const t = typeof val === 'string' ? val.trim() : '';
  return t ? t : undefined;
};

export const VERTEX_DEFAULT_MODEL = CONFIG.ai.vertex.model;
export const VERTEX_FALLBACK_MODEL = 'gemini-2.5-flash';

/** Parses a service account JSON string (raw JSON, or base64-encoded JSON). Never logs content. */
export const parseServiceAccountJson = (raw?: string | null): Record<string, any> | undefined => {
  const text = clean(raw);
  if (!text) return undefined;
  const candidates = [text];
  if (!text.startsWith('{')) {
    try { candidates.push(Buffer.from(text, 'base64').toString('utf8')); } catch { /* ignore */ }
  }
  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch { /* try next */ }
  }
  return undefined;
};

/** Inline credentials from env (GOOGLE_APPLICATION_CREDENTIALS_JSON or GCP_SERVICE_ACCOUNT_KEY). */
export const getInlineCredentials = (): Record<string, any> | undefined =>
  parseServiceAccountJson(process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON) ||
  parseServiceAccountJson(process.env.GCP_SERVICE_ACCOUNT_KEY);

const credentialsFilePath = (): string | undefined => {
  const p = clean(process.env.GOOGLE_APPLICATION_CREDENTIALS);
  if (!p) return undefined;
  try { return fs.existsSync(p) ? p : undefined; } catch { return undefined; }
};

const fileProjectCache = new Map<string, string | undefined>();
const projectFromCredentialsFile = (p: string): string | undefined => {
  if (fileProjectCache.has(p)) return fileProjectCache.get(p);
  let project: string | undefined;
  try {
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    project = clean(parsed?.project_id) || clean(parsed?.quota_project_id);
  } catch { /* unreadable credentials file */ }
  fileProjectCache.set(p, project);
  return project;
};

/** True when a service-account JSON (env) or a credentials file (ADC path) is present. */
export const hasVertexCredentials = (): boolean =>
  !!getInlineCredentials() || !!credentialsFilePath();

const envProject = (): string | undefined =>
  clean(process.env.VERTEX_PROJECT_ID) || clean(process.env.GOOGLE_CLOUD_PROJECT);

const isVertexForced = (): boolean => process.env.AI_MODE === 'vertex';

/**
 * Resolves the Vertex project id: env project, then the credentials' own project_id.
 * The hard-coded project constant is used ONLY when AI_MODE=vertex is explicitly forced.
 */
export const resolveVertexProject = (): string | null => {
  const candidate =
    envProject() ||
    clean(getInlineCredentials()?.project_id) ||
    (() => { const f = credentialsFilePath(); return f ? projectFromCredentialsFile(f) : undefined; })() ||
    (isVertexForced() ? CONFIG.ai.vertex.projectId : undefined);
  if (!candidate) return null;
  const safe = sanitizeGcpIdentifier(candidate, '');
  return safe || null;
};

/** Vertex counts as configured only with an explicit project, credentials, or AI_MODE=vertex. */
export const isVertexConfigured = (): boolean =>
  !!envProject() || hasVertexCredentials() || isVertexForced();

export const resolveVertexLocation = (): string =>
  sanitizeGcpIdentifier(
    clean(process.env.VERTEX_LOCATION) || clean(process.env.GOOGLE_CLOUD_LOCATION) || CONFIG.ai.vertex.location,
    CONFIG.ai.vertex.location
  );

/** Resolves the model: client-supplied (allowlisted) -> VERTEX_MODEL env -> default. */
export const resolveVertexModel = (clientModel?: unknown): string => {
  const envModel = sanitizeModelId(process.env.VERTEX_MODEL, VERTEX_DEFAULT_MODEL);
  return sanitizeModelId(clientModel, envModel);
};

export const buildVertexUrl = (
  projectId: string,
  location: string,
  model: string,
  method: 'generateContent' | 'streamGenerateContent' = 'generateContent'
): string => {
  const proj = sanitizeGcpIdentifier(projectId, '');
  const loc = sanitizeGcpIdentifier(location, '');
  const mdl = sanitizeModelId(model, '');
  if (!proj || !loc || !mdl) {
    const err: any = new Error('Invalid Vertex AI project, location or model identifier.');
    err.status = 400;
    throw err;
  }
  const host = loc === 'global' ? 'aiplatform.googleapis.com' : `${loc}-aiplatform.googleapis.com`;
  return `https://${host}/v1/projects/${encodeURIComponent(proj)}/locations/${encodeURIComponent(loc)}/publishers/google/models/${encodeURIComponent(mdl)}:${method}`;
};
