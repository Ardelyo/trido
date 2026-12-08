import { useStore } from '../store';
import { getAiAuthHeaders } from './aiService';
import { getSessionFromDb, saveSessionToDb, getSessionIndex } from './db';
import {
  KDF_ITERATIONS,
  SyncCryptoError,
  base64UrlToBytes,
  blobToEnvelope,
  bytesToBase64Url,
  computeWorkspaceId,
  decryptJson,
  deriveDataKey,
  deriveIdKey,
  deriveRootKey,
  encryptJson,
  envelopeToBlob,
  generateSalt,
  makeKeyCheck,
  verifyKeyCheck
} from './syncCrypto';
import type { Envelope } from './syncCrypto';
import type { BoardSession } from '../types';

/**
 * Optional zero-knowledge backup/sync of boards (see docs/SYNC.md).
 *
 * The passphrase is used once to derive keys and is never stored. Derived CryptoKeys live in memory only,
 * unless the teacher explicitly opts in to "remember on this device" (non-extractable keys in IndexedDB).
 * The server only receives ciphertext + opaque ids/versions/timestamps.
 */

// ── types ────────────────────────────────────────────────────────────────────

export type SyncErrorCode =
  | 'not_connected' | 'bad_url' | 'sync_disabled' | 'workspace_not_found' | 'weak_passphrase' | 'bad_header'
  | 'unauthorized' | 'rate_limited' | 'quota_exceeded' | 'board_limit' | 'too_large' | 'network' | 'server'
  | 'conflict' | 'decrypt_failed' | 'not_found' | 'board_open' | 'unsupported' | 'invalid_data';

export class SyncError extends Error {
  readonly code: SyncErrorCode;
  readonly status?: number;
  readonly retryAfterSeconds?: number;
  constructor(code: SyncErrorCode, message: string, extra: { status?: number; retryAfterSeconds?: number } = {}) {
    super(message);
    this.name = 'SyncError';
    this.code = code;
    this.status = extra.status;
    this.retryAfterSeconds = extra.retryAfterSeconds;
  }
}

export interface RemoteBoard {
  boardId: string;
  version: number;
  updatedAt: number;
  size: number;
  /** From the encrypted manifest; undefined when the manifest has no entry. */
  title?: string;
  pageCount?: number;
}

export interface BoardOutcome {
  boardId: string;
  status: 'pushed' | 'unchanged' | 'restored' | 'fast-forwarded' | 'copied' | 'failed';
  /** For 'copied': the new local board that holds the other device's version. */
  copyId?: string;
  copyTitle?: string;
  error?: SyncErrorCode;
}

export interface SyncSummary {
  outcomes: BoardOutcome[];
  pushed: number;
  restored: number;
  fastForwarded: number;
  copied: number;
  unchanged: number;
  failed: number;
  /** False when the encrypted title manifest could not be updated (boards themselves are fine). */
  manifestOk: boolean;
}

export interface SyncSnapshot {
  connected: boolean;
  serverUrl: string;
  /** First 6 chars only (display / support). */
  workspaceHint: string;
  lastSyncAt: number | null;
  autoSync: boolean;
  busy: boolean;
  lastError: SyncErrorCode | null;
  lastErrorMessage: string | null;
}

export interface ConnectOptions {
  /** 'create' = new workspace (fails if weak passphrase), 'join' = must already exist, 'auto' = create when missing. */
  mode?: 'create' | 'join' | 'auto';
  /** Optional public label mixed into the id derivation (separates users who pick the same passphrase). */
  workspaceName?: string;
}

// ── constants / persistence ──────────────────────────────────────────────────

export const SYNC_STATE_KEY = 'trido_sync_state_v1';
export const MANIFEST_ID = '_manifest';
export const AUTO_PUSH_DEBOUNCE_MS = 10_000;
export const COPY_SUFFIX = ' (dari perangkat lain)';
const MAX_BLOB_BYTES = 8 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 60_000;
const MIN_PASSPHRASE_LENGTH = 10;

interface BoardSyncState {
  /** lastSyncedVersion: server version this device last uploaded or downloaded. */
  version: number;
  /** Local `updatedAt` at that moment; a larger local value means "changed since last sync". */
  localUpdatedAt: number;
}
interface WorkspaceState {
  lastSyncAt?: number;
  autoSync?: boolean;
  boards: Record<string, BoardSyncState>;
}
interface PersistedState {
  v: 1;
  server?: string;
  workspaces: Record<string, WorkspaceState>;
}

const readPersisted = (): PersistedState => {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(SYNC_STATE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.v === 1 && parsed.workspaces && typeof parsed.workspaces === 'object') return parsed;
    }
  } catch { /* corrupt or unavailable */ }
  return { v: 1, workspaces: {} };
};

const writePersisted = (s: PersistedState) => {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(SYNC_STATE_KEY, JSON.stringify(s));
  } catch { /* quota / private mode: sync still works for this session */ }
};

/** The sync state is keyed by a hash so the raw workspace id never sits in localStorage. */
const stateKeyFor = async (workspaceId: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`trido-sync-state|${workspaceId}`));
  return bytesToBase64Url(new Uint8Array(digest)).slice(0, 16);
};

// ── connection + snapshot ────────────────────────────────────────────────────

interface Connection {
  serverUrl: string;
  workspaceId: string;
  dataKey: CryptoKey;
  idKey: CryptoKey;
  stateKey: string;
}

let conn: Connection | null = null;
let busyCount = 0;
let lastError: { code: SyncErrorCode; message: string } | null = null;
let snapshot: SyncSnapshot = makeSnapshot();
const listeners = new Set<() => void>();

function makeSnapshot(): SyncSnapshot {
  const ws = conn ? readPersisted().workspaces[conn.stateKey] : undefined;
  return {
    connected: !!conn,
    serverUrl: conn?.serverUrl ?? '',
    workspaceHint: conn ? conn.workspaceId.slice(0, 6) : '',
    lastSyncAt: ws?.lastSyncAt ?? null,
    autoSync: !!conn && !!ws?.autoSync,
    busy: busyCount > 0,
    lastError: lastError?.code ?? null,
    lastErrorMessage: lastError?.message ?? null
  };
}

const publish = () => {
  snapshot = makeSnapshot();
  listeners.forEach(l => l());
};

/** For `useSyncExternalStore`. The returned object only changes identity when something changed. */
export const getSyncSnapshot = (): SyncSnapshot => snapshot;
export const subscribeSync = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};

export const isConnected = (): boolean => conn !== null;
export const getSavedServerUrl = (): string => readPersisted().server ?? '';

const requireConn = (): Connection => {
  if (!conn) throw new SyncError('not_connected', 'Belum tersambung ke ruang kerja sinkronisasi.');
  return conn;
};

const mutateWorkspaceState = (c: Connection, fn: (ws: WorkspaceState) => void) => {
  const all = readPersisted();
  const ws = all.workspaces[c.stateKey] ?? { boards: {} };
  fn(ws);
  all.workspaces[c.stateKey] = ws;
  writePersisted(all);
};

const getBoardState = (c: Connection, boardId: string): BoardSyncState | undefined =>
  readPersisted().workspaces[c.stateKey]?.boards?.[boardId];

const setBoardState = (c: Connection, boardId: string, st: BoardSyncState) =>
  mutateWorkspaceState(c, ws => { ws.boards[boardId] = st; });

const touchLastSync = (c: Connection) => mutateWorkspaceState(c, ws => { ws.lastSyncAt = Date.now(); });

// ── HTTP ─────────────────────────────────────────────────────────────────────

export const normalizeServerUrl = (input?: string): string => {
  const raw = (input ?? '').trim();
  if (!raw) return '';
  if (!/^https?:\/\/[^\s/]+/i.test(raw)) throw new SyncError('bad_url', 'Alamat server harus diawali http:// atau https://');
  return raw.replace(/\/+$/, '');
};

interface HttpResult { status: number; json: any }

async function http(serverUrl: string, method: string, path: string, body?: unknown): Promise<HttpResult> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS) : null;
  try {
    const res = await fetch(`${serverUrl}/api/sync${path}`, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...getAiAuthHeaders() },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl?.signal,
      credentials: 'omit',
      cache: 'no-store'
    });
    let json: any = null;
    try { json = await res.json(); } catch { /* empty body */ }
    return { status: res.status, json };
  } catch {
    throw new SyncError('network', 'Tidak dapat menjangkau server sinkronisasi.');
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const toSyncError = (r: HttpResult): SyncError => {
  const code = r.json?.code as string | undefined;
  const opts = { status: r.status };
  if (r.status === 401) return new SyncError('unauthorized', 'Token API server tidak valid atau belum diisi.', opts);
  if (r.status === 404 && code === 'sync_disabled') return new SyncError('sync_disabled', 'Sinkronisasi tidak diaktifkan di server ini.', opts);
  if (r.status === 404 && code === 'workspace_not_found') return new SyncError('workspace_not_found', 'Ruang kerja tidak ditemukan.', opts);
  if (r.status === 404) return new SyncError('not_found', 'Data tidak ditemukan di server.', opts);
  if (r.status === 429) return new SyncError('rate_limited', 'Terlalu banyak permintaan. Coba lagi sebentar.', { ...opts, retryAfterSeconds: r.json?.retryAfterSeconds });
  if (r.status === 413 && code === 'quota_exceeded') return new SyncError('quota_exceeded', 'Kuota penyimpanan ruang kerja penuh.', opts);
  if (r.status === 413 && code === 'board_limit') return new SyncError('board_limit', 'Jumlah papan di ruang kerja sudah mencapai batas.', opts);
  if (r.status === 413) return new SyncError('too_large', 'Papan terlalu besar untuk diunggah (maks. 8 MB terenkripsi).', opts);
  if (r.status === 503 && code === 'workspace_limit') return new SyncError('quota_exceeded', 'Server sudah mencapai batas jumlah ruang kerja.', opts);
  if (r.status === 409) return new SyncError('conflict', 'Konflik versi.', opts);
  return new SyncError('server', `Server mengembalikan kesalahan (${r.status}).`, opts);
};

const ws = (c: { workspaceId: string }) => `/${c.workspaceId}`;

// ── status ───────────────────────────────────────────────────────────────────

/** Checks whether the server has sync enabled (no credentials involved). */
export async function fetchSyncStatus(serverUrl = ''): Promise<{ enabled: boolean }> {
  const base = normalizeServerUrl(serverUrl);
  const r = await http(base, 'GET', '/status');
  if (r.status === 200 && typeof r.json?.enabled === 'boolean') return { enabled: r.json.enabled };
  // Older servers (no sync router) answer the SPA / 404.
  return { enabled: false };
}

// ── connect / disconnect ─────────────────────────────────────────────────────

interface WireHeader {
  v: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  check: Envelope;
}

const isWireHeader = (h: any): h is WireHeader =>
  !!h && h.v === 1 && h.kdf === 'PBKDF2-SHA256' && typeof h.iterations === 'number' && typeof h.salt === 'string' &&
  !!h.check && h.check.v === 1 && h.check.alg === 'AES-256-GCM' && typeof h.check.iv === 'string' && typeof h.check.ct === 'string';

async function openConnection(c: Connection): Promise<void> {
  conn = c;
  lastError = null;
  const st = readPersisted();
  st.server = c.serverUrl;
  writePersisted(st);
  publish();
  if (readPersisted().workspaces[c.stateKey]?.autoSync) startAutoSync();
}

/**
 * Derives the keys from `passphrase` (never stored) and fetches or creates the workspace header.
 * Throws SyncError: `workspace_not_found` (join mode, no such workspace), `weak_passphrase`, `bad_header`, ...
 */
export async function connect(passphrase: string, serverUrl = '', opts: ConnectOptions = {}): Promise<{ created: boolean }> {
  const base = normalizeServerUrl(serverUrl);
  const mode = opts.mode ?? 'auto';
  const status = await fetchSyncStatus(base);
  if (!status.enabled) throw new SyncError('sync_disabled', 'Sinkronisasi tidak diaktifkan di server ini (butuh TRIDO_SYNC=1).');

  if (mode !== 'join' && passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new SyncError('weak_passphrase', `Passphrase minimal ${MIN_PASSPHRASE_LENGTH} karakter.`);
  }

  let root: CryptoKey;
  try {
    root = await deriveRootKey(passphrase, opts.workspaceName ?? '', KDF_ITERATIONS);
  } catch (e) {
    if (e instanceof SyncCryptoError) throw new SyncError('unsupported', e.message);
    throw e;
  }
  const idKey = await deriveIdKey(root);
  const workspaceId = await computeWorkspaceId(idKey);

  const fetchHeader = async (): Promise<WireHeader | null> => {
    const r = await http(base, 'GET', `${ws({ workspaceId })}/header`);
    if (r.status === 200) {
      if (!isWireHeader(r.json)) throw new SyncError('bad_header', 'Header ruang kerja tidak valid.');
      return r.json;
    }
    if (r.status === 404 && r.json?.code === 'workspace_not_found') return null;
    throw toSyncError(r);
  };

  let header = await fetchHeader();
  let created = false;
  if (!header) {
    if (mode === 'join') {
      throw new SyncError('workspace_not_found', 'Ruang kerja tidak ditemukan. Periksa passphrase (dan nama ruang kerja), atau buat ruang kerja baru di perangkat pertama.');
    }
    const salt = generateSalt();
    const dataKey = await deriveDataKey(root, salt);
    const newHeader: WireHeader = {
      v: 1,
      kdf: 'PBKDF2-SHA256',
      iterations: KDF_ITERATIONS,
      salt: bytesToBase64Url(salt),
      check: await makeKeyCheck(dataKey)
    };
    const put = await http(base, 'PUT', `${ws({ workspaceId })}/header`, newHeader);
    if (put.status === 201 || put.status === 200) {
      created = put.status === 201;
      header = newHeader;
    } else if (put.status === 409) {
      header = await fetchHeader(); // another device created it a moment ago
      if (!header) throw toSyncError(put);
    } else {
      throw toSyncError(put);
    }
  }

  if (header.iterations !== KDF_ITERATIONS) {
    throw new SyncError('bad_header', 'Parameter KDF ruang kerja tidak cocok dengan versi Trido ini.');
  }
  const dataKey = await deriveDataKey(root, base64UrlToBytes(header.salt));
  if (!(await verifyKeyCheck(dataKey, header.check))) {
    throw new SyncError('bad_header', 'Header ruang kerja rusak atau bukan milik passphrase ini.');
  }

  await openConnection({ serverUrl: base, workspaceId, dataKey, idKey, stateKey: await stateKeyFor(workspaceId) });
  return { created };
}

/** Forgets the in-memory keys and stops auto-push. Local boards and sync bookkeeping are kept. */
export function disconnect(opts: { forgetRemembered?: boolean } = {}): void {
  stopAutoSync();
  conn = null;
  lastError = null;
  publish();
  if (opts.forgetRemembered) void forgetRemembered();
}

// ── "remember on this device" (explicit opt-in; non-extractable keys only) ──

const KEY_DB = 'trido-sync-keys';
const KEY_STORE = 'keys';
const KEY_ID = 'default';

const openKeyDb = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('no_idb'));
    const req = indexedDB.open(KEY_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(KEY_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const idbRun = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await openKeyDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(KEY_STORE, mode);
      const req = fn(tx.objectStore(KEY_STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
};

/** True when this browser can structured-clone a non-extractable CryptoKey into IndexedDB. */
export async function isRememberSupported(): Promise<boolean> {
  try {
    if (typeof indexedDB === 'undefined' || !globalThis.crypto?.subtle) return false;
    const probe = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    await idbRun('readwrite', s => s.put(probe, '__probe'));
    await idbRun('readwrite', s => s.delete('__probe'));
    return true;
  } catch {
    return false;
  }
}

export async function hasRemembered(): Promise<boolean> {
  try {
    return !!(await idbRun('readonly', s => s.get(KEY_ID)));
  } catch {
    return false;
  }
}

/** Stores ONLY the non-extractable derived keys (never the passphrase) after an explicit user opt-in. */
export async function rememberOnDevice(): Promise<boolean> {
  const c = requireConn();
  if (!(await isRememberSupported())) return false;
  try {
    await idbRun('readwrite', s => s.put({ serverUrl: c.serverUrl, dataKey: c.dataKey, idKey: c.idKey, savedAt: Date.now() }, KEY_ID));
    return true;
  } catch {
    return false;
  }
}

export async function forgetRemembered(): Promise<void> {
  try { await idbRun('readwrite', s => s.delete(KEY_ID)); } catch { /* nothing stored / unsupported */ }
}

/** Reconnects with remembered keys. Verifies them against the server header; returns false when unusable. */
export async function restoreRemembered(): Promise<boolean> {
  try {
    const saved = (await idbRun('readonly', s => s.get(KEY_ID))) as { serverUrl: string; dataKey: CryptoKey; idKey: CryptoKey } | undefined;
    if (!saved?.dataKey || !saved?.idKey) return false;
    const workspaceId = await computeWorkspaceId(saved.idKey);
    const r = await http(saved.serverUrl, 'GET', `${ws({ workspaceId })}/header`);
    if (r.status !== 200 || !isWireHeader(r.json) || !(await verifyKeyCheck(saved.dataKey, r.json.check))) return false;
    await openConnection({ serverUrl: saved.serverUrl, workspaceId, dataKey: saved.dataKey, idKey: saved.idKey, stateKey: await stateKeyFor(workspaceId) });
    return true;
  } catch {
    return false;
  }
}

// ── serialisation of operations ──────────────────────────────────────────────

let opChain: Promise<unknown> = Promise.resolve();

function runExclusive<T>(fn: () => Promise<T>): Promise<T> {
  busyCount += 1;
  publish();
  const run = opChain.catch(() => undefined).then(fn);
  opChain = run.catch(() => undefined);
  return run.then(
    v => {
      busyCount -= 1;
      lastError = null;
      publish();
      return v;
    },
    (err: unknown) => {
      busyCount -= 1;
      const e = err instanceof SyncError ? err : toSyncErrorFromUnknown(err);
      lastError = { code: e.code, message: e.message };
      publish();
      throw e;
    }
  );
}

function toSyncErrorFromUnknown(err: unknown): SyncError {
  if (err instanceof SyncError) return err;
  if (err instanceof SyncCryptoError) {
    return new SyncError(err.code === 'decrypt_failed' ? 'decrypt_failed' : err.code === 'unsupported' ? 'unsupported' : 'invalid_data', err.message);
  }
  return new SyncError('server', err instanceof Error ? err.message : 'Kesalahan tidak dikenal.');
}

// ── board payloads ───────────────────────────────────────────────────────────

interface BoardPayload { schema: 1; board: BoardSession }

const isBoardPayload = (p: any, expectedId: string): p is BoardPayload =>
  !!p && p.schema === 1 && !!p.board && typeof p.board.id === 'string' && p.board.id === expectedId &&
  Array.isArray(p.board.pages) && p.board.pages.length > 0 && typeof p.board.title === 'string' && Number.isFinite(p.board.updatedAt);

/** Never upload list stubs: callers load the FULL session first; this also strips list-only fields. */
const cleanForUpload = (s: BoardSession): BoardSession => {
  const clean: BoardSession = { ...s };
  delete clean.isMeta;
  delete clean.metaSourceId;
  delete clean.pageCount;
  return clean;
};

const newLocalId = () => `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(0, 16);

const refreshStoreList = async () => {
  try { await useStore.getState().loadSessions(); } catch { /* UI list refreshes on next load */ }
};

async function fetchRemoteBoard(c: Connection, boardId: string): Promise<{ version: number; updatedAt: number; blob: string } | null> {
  const r = await http(c.serverUrl, 'GET', `${ws(c)}/boards/${boardId}`);
  if (r.status === 200 && typeof r.json?.blob === 'string') return { version: r.json.version, updatedAt: r.json.updatedAt, blob: r.json.blob };
  if (r.status === 404 && r.json?.code === 'board_not_found') return null;
  throw toSyncError(r);
}

async function decryptBoard(c: Connection, boardId: string, remote: { version: number; blob: string }): Promise<BoardSession> {
  let payload: unknown;
  try {
    payload = await decryptJson(c.dataKey, boardId, remote.version, blobToEnvelope(remote.blob));
  } catch (e) {
    throw toSyncErrorFromUnknown(e);
  }
  if (!isBoardPayload(payload, boardId)) throw new SyncError('invalid_data', 'Isi papan dari server tidak valid.');
  return payload.board;
}

// ── manifest (encrypted titles; the server list stays metadata-only) ─────────

interface ManifestEntry { title: string; updatedAt: number; pageCount: number; sizeBytes: number }
interface Manifest { schema: 1; boards: Record<string, ManifestEntry> }

const entryFromSession = (s: BoardSession): ManifestEntry => ({
  title: s.title,
  updatedAt: s.updatedAt,
  pageCount: Array.isArray(s.pages) ? s.pages.length : (s.pageCount ?? 1),
  sizeBytes: s.sizeBytes
});

async function loadManifest(c: Connection): Promise<{ version: number; manifest: Manifest }> {
  const remote = await fetchRemoteBoard(c, MANIFEST_ID);
  if (!remote) return { version: 0, manifest: { schema: 1, boards: {} } };
  const payload = await decryptJson<Manifest>(c.dataKey, MANIFEST_ID, remote.version, blobToEnvelope(remote.blob));
  if (!payload || payload.schema !== 1 || typeof payload.boards !== 'object') throw new SyncError('invalid_data', 'Manifest tidak valid.');
  return { version: remote.version, manifest: payload };
}

/** Optimistic read-modify-write of the manifest; returns false when it could not be updated (non-fatal). */
async function updateManifest(c: Connection, mutate: (m: Manifest) => void): Promise<boolean> {
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      const { version, manifest } = await loadManifest(c);
      mutate(manifest);
      const next = version + 1;
      const env = await encryptJson(c.dataKey, MANIFEST_ID, next, manifest);
      const r = await http(c.serverUrl, 'PUT', `${ws(c)}/boards/${MANIFEST_ID}`, {
        baseVersion: version,
        version: next,
        updatedAt: Date.now(),
        blob: envelopeToBlob(env)
      });
      if (r.status === 200) return true;
      if (r.status !== 409) return false;
    }
  } catch {
    /* manifest is best-effort */
  }
  return false;
}

// ── push ─────────────────────────────────────────────────────────────────────

async function saveRemoteAsCopy(c: Connection, boardId: string, remote: { version: number; blob: string }): Promise<{ copyId: string; copyTitle: string }> {
  const remoteBoard = await decryptBoard(c, boardId, remote);
  const copyId = newLocalId();
  const copyTitle = `${remoteBoard.title}${COPY_SUFFIX}`;
  const now = Date.now();
  await saveSessionToDb({ ...cleanForUpload(remoteBoard), id: copyId, title: copyTitle, updatedAt: now });
  return { copyId, copyTitle };
}

interface PushOutcome extends BoardOutcome { entry?: ManifestEntry }

async function pushOne(c: Connection, boardId: string): Promise<PushOutcome> {
  const local = await getSessionFromDb(boardId); // always the FULL session, never an index stub
  if (!local || local.isMeta || !Array.isArray(local.pages) || local.pages.length === 0) {
    throw new SyncError('not_found', 'Papan lokal tidak ditemukan.');
  }
  const entry = entryFromSession(local);
  let st = getBoardState(c, boardId);
  if (st && st.localUpdatedAt === local.updatedAt) return { boardId, status: 'unchanged', entry };

  let copy: { copyId: string; copyTitle: string } | undefined;
  for (let attempt = 0; attempt < 4; attempt++) {
    const baseVersion = st?.version ?? 0;
    const version = baseVersion + 1;
    const payload: BoardPayload = { schema: 1, board: cleanForUpload(local) };
    const env = await encryptJson(c.dataKey, boardId, version, payload);
    const blob = envelopeToBlob(env);
    if ((blob.length * 3) / 4 > MAX_BLOB_BYTES) throw new SyncError('too_large', 'Papan terlalu besar untuk diunggah (maks. 8 MB terenkripsi).');

    const r = await http(c.serverUrl, 'PUT', `${ws(c)}/boards/${boardId}`, { baseVersion, version, updatedAt: local.updatedAt, blob });
    if (r.status === 200) {
      setBoardState(c, boardId, { version, localUpdatedAt: local.updatedAt });
      return { boardId, status: copy ? 'copied' : 'pushed', ...copy, entry };
    }
    if (r.status !== 409) throw toSyncError(r);

    const serverVersion: number = r.json?.serverVersion ?? 0;
    const serverUpdatedAt: number = r.json?.serverUpdatedAt ?? 0;
    if (serverVersion === 0) {
      // Deleted on the server (e.g. from another device): keep the local board and re-upload it.
      st = { version: 0, localUpdatedAt: st?.localUpdatedAt ?? 0 };
      continue;
    }
    if (!st && serverUpdatedAt === local.updatedAt) {
      // Same board, same edit time: just learn the server version.
      setBoardState(c, boardId, { version: serverVersion, localUpdatedAt: local.updatedAt });
      return { boardId, status: 'unchanged', entry };
    }
    // Remote changed since our last sync AND local changed too: keep both, then upload local on top.
    const remote = await fetchRemoteBoard(c, boardId);
    if (!remote) { st = { version: 0, localUpdatedAt: st?.localUpdatedAt ?? 0 }; continue; }
    if (!copy) copy = await saveRemoteAsCopy(c, boardId, remote);
    st = { version: remote.version, localUpdatedAt: st?.localUpdatedAt ?? 0 };
  }
  throw new SyncError('conflict', 'Papan terus berubah di perangkat lain. Coba sinkronkan lagi.');
}

const summarize = (outcomes: BoardOutcome[], manifestOk: boolean): SyncSummary => ({
  outcomes,
  pushed: outcomes.filter(o => o.status === 'pushed').length,
  restored: outcomes.filter(o => o.status === 'restored').length,
  fastForwarded: outcomes.filter(o => o.status === 'fast-forwarded').length,
  copied: outcomes.filter(o => o.status === 'copied').length,
  unchanged: outcomes.filter(o => o.status === 'unchanged').length,
  failed: outcomes.filter(o => o.status === 'failed').length,
  manifestOk
});

const FATAL: ReadonlySet<SyncErrorCode> = new Set(['unauthorized', 'network', 'rate_limited', 'quota_exceeded', 'board_limit', 'sync_disabled', 'workspace_not_found']);

/** Uploads one board (full session read from IndexedDB). */
export function pushBoard(boardId: string): Promise<SyncSummary> {
  return runExclusive(async () => {
    const c = requireConn();
    const out = await pushOne(c, boardId);
    let manifestOk = true;
    if (out.entry && out.status !== 'unchanged') {
      const entry = out.entry;
      manifestOk = await updateManifest(c, m => { m.boards[boardId] = entry; });
    }
    touchLastSync(c);
    if (out.status === 'copied') await refreshStoreList();
    const { entry: _entry, ...outcome } = out;
    return summarize([outcome], manifestOk);
  });
}

/** Uploads every local board that changed since its last sync. */
export function backupAll(onProgress?: (done: number, total: number) => void): Promise<SyncSummary> {
  return runExclusive(async () => {
    const c = requireConn();
    const index = await getSessionIndex();
    const outcomes: BoardOutcome[] = [];
    const entries: Record<string, ManifestEntry> = {};
    let done = 0;
    for (const meta of index) {
      try {
        const out = await pushOne(c, meta.id);
        if (out.entry) entries[meta.id] = out.entry;
        const { entry: _e, ...o } = out;
        outcomes.push(o);
      } catch (e) {
        const se = toSyncErrorFromUnknown(e);
        outcomes.push({ boardId: meta.id, status: 'failed', error: se.code });
        if (FATAL.has(se.code)) throw se;
      }
      onProgress?.(++done, index.length);
    }
    const manifestOk = Object.keys(entries).length
      ? await updateManifest(c, m => {
          for (const [id, e] of Object.entries(entries)) {
            const prev = m.boards[id];
            if (!prev || prev.updatedAt <= e.updatedAt) m.boards[id] = e;
          }
        })
      : true;
    touchLastSync(c);
    if (outcomes.some(o => o.status === 'copied')) await refreshStoreList();
    return summarize(outcomes, manifestOk);
  });
}

// ── list / delete ────────────────────────────────────────────────────────────

/** Remote boards (metadata from the server + titles from the encrypted manifest, when readable). */
export function listRemote(): Promise<RemoteBoard[]> {
  return runExclusive(async () => {
    const c = requireConn();
    const r = await http(c.serverUrl, 'GET', `${ws(c)}/boards`);
    if (r.status !== 200 || !Array.isArray(r.json)) throw toSyncError(r);
    let titles: Record<string, ManifestEntry> = {};
    try {
      titles = (await loadManifest(c)).manifest.boards;
    } catch { /* titles are optional */ }
    return (r.json as RemoteBoard[])
      .filter(b => b.boardId !== MANIFEST_ID)
      .map(b => ({
        boardId: b.boardId,
        version: b.version,
        updatedAt: b.updatedAt,
        size: b.size,
        title: titles[b.boardId]?.title,
        pageCount: titles[b.boardId]?.pageCount
      }));
  });
}

export function deleteRemote(boardId: string): Promise<void> {
  return runExclusive(async () => {
    const c = requireConn();
    const r = await http(c.serverUrl, 'DELETE', `${ws(c)}/boards/${boardId}`);
    if (r.status !== 200 && r.status !== 404) throw toSyncError(r);
    mutateWorkspaceState(c, w => { delete w.boards[boardId]; });
    await updateManifest(c, m => { delete m.boards[boardId]; });
    touchLastSync(c);
  });
}

// ── pull / restore ───────────────────────────────────────────────────────────

const isOpenBoard = (id: string): boolean => useStore.getState().currentSessionId === id;

/**
 * Applies one remote board to local storage.
 *  - no local copy                      -> restored (same id)
 *  - local unchanged since last sync    -> fast-forward (unless it is the open board -> copy)
 *  - local changed too / unknown        -> keep both: remote saved as "<title> (dari perangkat lain)"
 */
async function applyRemote(
  c: Connection,
  info: { boardId: string; version: number; updatedAt: number },
  localUpdatedAt: number | undefined,
  force: 'auto' | 'overwrite' | 'copy'
): Promise<BoardOutcome> {
  const { boardId } = info;
  const st = getBoardState(c, boardId);
  if (force === 'auto' && localUpdatedAt !== undefined && st && st.version === info.version) {
    return { boardId, status: 'unchanged' };
  }
  if (force === 'auto' && localUpdatedAt !== undefined && !st && localUpdatedAt === info.updatedAt) {
    setBoardState(c, boardId, { version: info.version, localUpdatedAt });
    return { boardId, status: 'unchanged' };
  }

  const remote = await fetchRemoteBoard(c, boardId);
  if (!remote) throw new SyncError('not_found', 'Papan tidak ada lagi di server.');

  if (localUpdatedAt === undefined) {
    const board = await decryptBoard(c, boardId, remote);
    await saveSessionToDb(cleanForUpload(board));
    setBoardState(c, boardId, { version: remote.version, localUpdatedAt: board.updatedAt });
    return { boardId, status: 'restored' };
  }

  const localChanged = !st || localUpdatedAt > st.localUpdatedAt;
  const open = isOpenBoard(boardId);
  if (force === 'overwrite') {
    if (open) throw new SyncError('board_open', 'Papan ini sedang dibuka. Buka papan lain dulu, atau pulihkan sebagai salinan.');
    const board = await decryptBoard(c, boardId, remote);
    await saveSessionToDb(cleanForUpload(board));
    setBoardState(c, boardId, { version: remote.version, localUpdatedAt: board.updatedAt });
    return { boardId, status: 'fast-forwarded' };
  }
  if (force === 'auto' && !localChanged && !open) {
    const board = await decryptBoard(c, boardId, remote);
    await saveSessionToDb(cleanForUpload(board));
    setBoardState(c, boardId, { version: remote.version, localUpdatedAt: board.updatedAt });
    return { boardId, status: 'fast-forwarded' };
  }
  // Keep both. The local board keeps its id; the other device's version becomes a new local board.
  const copy = await saveRemoteAsCopy(c, boardId, remote);
  setBoardState(c, boardId, { version: remote.version, localUpdatedAt: st?.localUpdatedAt ?? 0 });
  return { boardId, status: 'copied', ...copy };
}

/** Downloads every remote board that is new or newer than what this device last synced. */
export function pullAll(): Promise<SyncSummary> {
  return runExclusive(async () => {
    const c = requireConn();
    const r = await http(c.serverUrl, 'GET', `${ws(c)}/boards`);
    if (r.status !== 200 || !Array.isArray(r.json)) throw toSyncError(r);
    const index = await getSessionIndex();
    const localById = new Map(index.map(m => [m.id, m.updatedAt] as const));
    const outcomes: BoardOutcome[] = [];
    for (const info of r.json as Array<{ boardId: string; version: number; updatedAt: number }>) {
      if (info.boardId === MANIFEST_ID) continue;
      try {
        outcomes.push(await applyRemote(c, info, localById.get(info.boardId), 'auto'));
      } catch (e) {
        const se = toSyncErrorFromUnknown(e);
        outcomes.push({ boardId: info.boardId, status: 'failed', error: se.code });
        if (FATAL.has(se.code)) throw se;
      }
    }
    touchLastSync(c);
    if (outcomes.some(o => o.status !== 'unchanged' && o.status !== 'failed')) await refreshStoreList();
    return summarize(outcomes, true);
  });
}

/**
 * Restores one remote board. Default policy = same as pull (restore / fast-forward / keep both).
 * `overwrite` replaces the local board (refused for the board currently open), `copy` always adds a copy.
 */
export function restoreBoard(boardId: string, opts: { mode?: 'auto' | 'overwrite' | 'copy' } = {}): Promise<BoardOutcome> {
  return runExclusive(async () => {
    const c = requireConn();
    const index = await getSessionIndex();
    const local = index.find(m => m.id === boardId);
    const r = await http(c.serverUrl, 'GET', `${ws(c)}/boards`);
    if (r.status !== 200 || !Array.isArray(r.json)) throw toSyncError(r);
    const info = (r.json as Array<{ boardId: string; version: number; updatedAt: number }>).find(b => b.boardId === boardId);
    if (!info) throw new SyncError('not_found', 'Papan tidak ada di server.');
    const mode = opts.mode ?? 'auto';
    const outcome = await applyRemote(c, info, local?.updatedAt, mode);
    touchLastSync(c);
    if (outcome.status !== 'unchanged') await refreshStoreList();
    return outcome;
  });
}

// ── optional auto-push ───────────────────────────────────────────────────────

let unsubscribeStore: (() => void) | null = null;
const pushTimers = new Map<string, ReturnType<typeof setTimeout>>();
const lastSeenUpdatedAt = new Map<string, number>();

const currentBoardUpdatedAt = (state: ReturnType<typeof useStore.getState>): { id: string; updatedAt: number } | null => {
  const id = state.currentSessionId;
  if (!id) return null;
  const item = state.sessions.find(s => s.id === id);
  return item ? { id, updatedAt: item.updatedAt } : null;
};

/** Pushes the open board 10 s after its `updatedAt` changes. Read-only subscription: never writes the store. */
export function startAutoSync(): void {
  if (unsubscribeStore || !conn) return;
  const initial = currentBoardUpdatedAt(useStore.getState());
  if (initial) lastSeenUpdatedAt.set(initial.id, initial.updatedAt); // baseline: do not push just because we started
  unsubscribeStore = useStore.subscribe((state, prev) => {
    if (state.sessions === prev.sessions && state.currentSessionId === prev.currentSessionId) return;
    const cur = currentBoardUpdatedAt(state);
    if (!cur) return;
    const seen = lastSeenUpdatedAt.get(cur.id);
    lastSeenUpdatedAt.set(cur.id, cur.updatedAt);
    if (seen === undefined || seen === cur.updatedAt) return;
    const existing = pushTimers.get(cur.id);
    if (existing) clearTimeout(existing);
    pushTimers.set(cur.id, setTimeout(() => {
      pushTimers.delete(cur.id);
      if (!conn || !unsubscribeStore) return;
      pushBoard(cur.id).catch(() => undefined); // error is surfaced through the snapshot (lastError)
    }, AUTO_PUSH_DEBOUNCE_MS));
  });
  if (conn) mutateWorkspaceState(conn, w => { w.autoSync = true; });
  publish();
}

function clearAutoSyncRuntime() {
  if (unsubscribeStore) {
    unsubscribeStore();
    unsubscribeStore = null;
  }
  for (const t of pushTimers.values()) clearTimeout(t);
  pushTimers.clear();
  lastSeenUpdatedAt.clear();
}

/** Stops auto-push (timers and subscription). Does not change the saved preference. */
export function stopAutoSync(): void {
  clearAutoSyncRuntime();
}

/** Persists the user's choice and starts/stops auto-push accordingly. */
export function setAutoSync(enabled: boolean): void {
  const c = requireConn();
  if (enabled) {
    startAutoSync();
  } else {
    clearAutoSyncRuntime();
    mutateWorkspaceState(c, w => { w.autoSync = false; });
    publish();
  }
}
