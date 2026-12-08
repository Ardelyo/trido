/**
 * Client-side crypto for zero-knowledge board sync (pure WebCrypto; no dependencies).
 *
 *   passphrase --PBKDF2-SHA256 (>=310k iters, fixed domain salt + optional workspace name)--> root key (HKDF)
 *   root --HKDF 'trido-sync-id-v1'--------------------------> HMAC id key
 *        workspaceId = base64url(HMAC(idKey, 'trido-workspace-v1')).slice(0, 32)
 *   root --HKDF(salt = random 16B from the workspace header, 'trido-sync-data-v1')--> AES-256-GCM data key
 *
 * Why the PBKDF2 salt is not the random header salt: a second device must be able to find the header
 * knowing only the passphrase, so the workspace id (the header's address) cannot depend on a random salt
 * that lives inside that header. The random salt therefore feeds the *data key* derivation (rotation /
 * domain separation); the id derivation is salted with a fixed domain string plus an optional
 * user-chosen workspace name. See docs/SYNC.md ("Threat model").
 *
 * Board encryption: JSON -> UTF-8 -> optional gzip (CompressionStream when available; first plaintext byte
 * marks raw/gzip so it is authenticated) -> AES-GCM(random 96-bit IV, AAD = `${boardId}|${version}`).
 * Envelope: { v: 1, alg: 'AES-256-GCM', iv, ct } (base64url). On the wire a compact binary form is used:
 * base64( 0x01 | 0x01 | iv(12) | ct ).
 */

export const KDF_ITERATIONS = 310_000;
export const ENVELOPE_VERSION = 1;
export const ENVELOPE_ALG = 'AES-256-GCM';
const MAX_DECOMPRESSED_BYTES = 256 * 1024 * 1024;
const COMPRESS_MIN_BYTES = 256;

export interface Envelope {
  v: 1;
  alg: 'AES-256-GCM';
  iv: string;
  ct: string;
}

export class SyncCryptoError extends Error {
  readonly code: 'decrypt_failed' | 'bad_envelope' | 'unsupported';
  constructor(code: 'decrypt_failed' | 'bad_envelope' | 'unsupported', message: string) {
    super(message);
    this.name = 'SyncCryptoError';
    this.code = code;
  }
}

const enc = new TextEncoder();
const dec = new TextDecoder();

const getSubtle = (): SubtleCrypto => {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new SyncCryptoError('unsupported', 'WebCrypto (crypto.subtle) tidak tersedia. Gunakan HTTPS atau localhost.');
  return subtle;
};

// ── base64 helpers ───────────────────────────────────────────────────────────

export const bytesToBase64 = (bytes: Uint8Array): string => {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
};

export const base64ToBytes = (b64: string): Uint8Array => {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

export const bytesToBase64Url = (bytes: Uint8Array): string =>
  bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const base64UrlToBytes = (s: string): Uint8Array => {
  const padded = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  return base64ToBytes(padded);
};

export const randomBytes = (n: number): Uint8Array => {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out);
  return out;
};

export const generateSalt = (): Uint8Array => randomBytes(16);

// ── key derivation ───────────────────────────────────────────────────────────

const normalizeSecret = (s: string): string => s.normalize('NFKC');

/** PBKDF2 stage. The result is an HKDF key from which the id and data keys are derived. */
export async function deriveRootKey(
  passphrase: string,
  workspaceName = '',
  iterations: number = KDF_ITERATIONS
): Promise<CryptoKey> {
  if (!passphrase) throw new SyncCryptoError('bad_envelope', 'Passphrase kosong.');
  const subtle = getSubtle();
  const pw = await subtle.importKey('raw', enc.encode(normalizeSecret(passphrase)), 'PBKDF2', false, ['deriveBits']);
  const salt = enc.encode(`trido-sync-root-v1|${normalizeSecret(workspaceName).trim().toLowerCase()}`);
  const bits = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, pw, 256);
  return subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey', 'deriveBits']);
}

/** HMAC key used only to compute the workspace id. Non-extractable. */
export async function deriveIdKey(root: CryptoKey): Promise<CryptoKey> {
  return getSubtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode('trido-sync-id-v1') },
    root,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign']
  );
}

/** workspaceId = base64url(HMAC(idKey, 'trido-workspace-v1')).slice(0, 32) - what the server sees instead of the passphrase. */
export async function computeWorkspaceId(idKey: CryptoKey): Promise<string> {
  const mac = await getSubtle().sign('HMAC', idKey, enc.encode('trido-workspace-v1'));
  return bytesToBase64Url(new Uint8Array(mac)).slice(0, 32);
}

/** AES-256-GCM data key bound to the header salt. Non-extractable. */
export async function deriveDataKey(root: CryptoKey, headerSalt: Uint8Array): Promise<CryptoKey> {
  return getSubtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: headerSalt as BufferSource, info: enc.encode('trido-sync-data-v1') },
    root,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

// ── compression ──────────────────────────────────────────────────────────────

export const isCompressionAvailable = (): boolean =>
  typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';

async function pump(input: Uint8Array, stream: { writable: WritableStream<any>; readable: ReadableStream<any> }, maxOut: number): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const writing = writer.write(input).then(() => writer.close());
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reading = (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += (value as Uint8Array).length;
      if (total > maxOut) {
        await reader.cancel().catch(() => undefined);
        throw new SyncCryptoError('bad_envelope', 'Data terkompresi terlalu besar.');
      }
      chunks.push(value as Uint8Array);
    }
  })();
  await Promise.all([writing, reading]);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

const gzip = (bytes: Uint8Array) => pump(bytes, new CompressionStream('gzip'), Number.MAX_SAFE_INTEGER);
const gunzip = (bytes: Uint8Array) => pump(bytes, new DecompressionStream('gzip'), MAX_DECOMPRESSED_BYTES);

/** Frame = 1 marker byte (0 raw, 1 gzip) + payload. The marker is inside the authenticated plaintext. */
async function frame(plain: Uint8Array, compress: boolean): Promise<Uint8Array> {
  let marker = 0;
  let payload = plain;
  if (compress && isCompressionAvailable() && plain.length >= COMPRESS_MIN_BYTES) {
    try {
      const z = await gzip(plain);
      if (z.length < plain.length) {
        marker = 1;
        payload = z;
      }
    } catch {
      /* fall back to raw */
    }
  }
  const out = new Uint8Array(payload.length + 1);
  out[0] = marker;
  out.set(payload, 1);
  return out;
}

async function unframe(framed: Uint8Array): Promise<Uint8Array> {
  if (framed.length < 1) throw new SyncCryptoError('bad_envelope', 'Data kosong.');
  const body = framed.subarray(1);
  if (framed[0] === 0) return body;
  if (framed[0] === 1) {
    if (!isCompressionAvailable()) throw new SyncCryptoError('unsupported', 'Peramban tidak mendukung dekompresi gzip.');
    return gunzip(body);
  }
  throw new SyncCryptoError('bad_envelope', 'Format bingkai tidak dikenal.');
}

// ── encrypt / decrypt ────────────────────────────────────────────────────────

const aad = (boardId: string, version: number): Uint8Array => enc.encode(`${boardId}|${version}`);

export async function encryptBytes(
  dataKey: CryptoKey,
  additionalData: Uint8Array,
  plain: Uint8Array,
  compress = true
): Promise<Envelope> {
  const iv = randomBytes(12);
  const framed = await frame(plain, compress);
  const ct = await getSubtle().encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: additionalData as BufferSource },
    dataKey,
    framed as BufferSource
  );
  return { v: ENVELOPE_VERSION, alg: ENVELOPE_ALG, iv: bytesToBase64Url(iv), ct: bytesToBase64Url(new Uint8Array(ct)) };
}

export async function decryptBytes(dataKey: CryptoKey, additionalData: Uint8Array, env: Envelope): Promise<Uint8Array> {
  assertEnvelope(env);
  let framed: Uint8Array;
  try {
    const plain = await getSubtle().decrypt(
      { name: 'AES-GCM', iv: base64UrlToBytes(env.iv) as BufferSource, additionalData: additionalData as BufferSource },
      dataKey,
      base64UrlToBytes(env.ct) as BufferSource
    );
    framed = new Uint8Array(plain);
  } catch {
    // Wrong key, tampered ciphertext/IV or mismatched AAD are indistinguishable by design.
    throw new SyncCryptoError('decrypt_failed', 'Dekripsi gagal: passphrase salah atau data diubah.');
  }
  return unframe(framed);
}

export function assertEnvelope(env: unknown): asserts env is Envelope {
  const e = env as Partial<Envelope> | null;
  if (!e || typeof e !== 'object' || e.v !== ENVELOPE_VERSION || e.alg !== ENVELOPE_ALG ||
      typeof e.iv !== 'string' || typeof e.ct !== 'string' || !/^[A-Za-z0-9_-]+$/.test(e.iv) || !/^[A-Za-z0-9_-]+$/.test(e.ct)) {
    throw new SyncCryptoError('bad_envelope', 'Format enkripsi tidak dikenal.');
  }
}

/** Encrypts a JSON value for a board; AAD binds the ciphertext to `boardId|version`. */
export async function encryptJson(
  dataKey: CryptoKey,
  boardId: string,
  version: number,
  value: unknown,
  opts: { compress?: boolean } = {}
): Promise<Envelope> {
  return encryptBytes(dataKey, aad(boardId, version), enc.encode(JSON.stringify(value)), opts.compress !== false);
}

export async function decryptJson<T = unknown>(dataKey: CryptoKey, boardId: string, version: number, env: Envelope): Promise<T> {
  const plain = await decryptBytes(dataKey, aad(boardId, version), env);
  try {
    return JSON.parse(dec.decode(plain)) as T;
  } catch {
    throw new SyncCryptoError('bad_envelope', 'Isi papan tidak valid.');
  }
}

// ── wire form ────────────────────────────────────────────────────────────────

/** Compact binary form for the server: base64( v | alg | iv(12) | ct ). */
export function envelopeToBlob(env: Envelope): string {
  const iv = base64UrlToBytes(env.iv);
  const ct = base64UrlToBytes(env.ct);
  if (iv.length !== 12) throw new SyncCryptoError('bad_envelope', 'IV tidak valid.');
  const out = new Uint8Array(2 + 12 + ct.length);
  out[0] = ENVELOPE_VERSION;
  out[1] = 1; // alg id: AES-256-GCM
  out.set(iv, 2);
  out.set(ct, 14);
  return bytesToBase64(out);
}

export function blobToEnvelope(blob: string): Envelope {
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(blob);
  } catch {
    throw new SyncCryptoError('bad_envelope', 'Blob bukan base64 yang valid.');
  }
  if (bytes.length < 30 || bytes[0] !== ENVELOPE_VERSION || bytes[1] !== 1) {
    throw new SyncCryptoError('bad_envelope', 'Format blob tidak dikenal.');
  }
  return {
    v: ENVELOPE_VERSION,
    alg: ENVELOPE_ALG,
    iv: bytesToBase64Url(bytes.subarray(2, 14)),
    ct: bytesToBase64Url(bytes.subarray(14))
  };
}

// ── workspace header key check ───────────────────────────────────────────────

const KEY_CHECK_AAD = enc.encode('trido-sync-header|1');
const KEY_CHECK_PLAIN = enc.encode('trido-sync-key-check-v1');

export const makeKeyCheck = (dataKey: CryptoKey): Promise<Envelope> =>
  encryptBytes(dataKey, KEY_CHECK_AAD, KEY_CHECK_PLAIN, false);

export async function verifyKeyCheck(dataKey: CryptoKey, env: Envelope): Promise<boolean> {
  try {
    const plain = await decryptBytes(dataKey, KEY_CHECK_AAD, env);
    return dec.decode(plain) === dec.decode(KEY_CHECK_PLAIN);
  } catch {
    return false;
  }
}

// ── passphrase strength hint ────────────────────────────────────────────────

export interface PassphraseStrength {
  /** 0 (very weak) .. 4 (strong). */
  score: 0 | 1 | 2 | 3 | 4;
  bits: number;
}

const COMMON = /(password|passw0rd|kata ?sandi|qwerty|12345|admin|trido|letmein|sekolah|guru|indonesia)/i;

/** Rough, offline entropy estimate (not a guarantee). Used only for the UI hint. */
export function estimatePassphraseStrength(p: string): PassphraseStrength {
  if (!p) return { score: 0, bits: 0 };
  let pool = 0;
  if (/[a-z]/.test(p)) pool += 26;
  if (/[A-Z]/.test(p)) pool += 26;
  if (/[0-9]/.test(p)) pool += 10;
  if (/[^A-Za-z0-9\u0080-￿]/.test(p)) pool += 33;
  if (/[\u0080-￿]/.test(p)) pool += 100;
  const unique = new Set(p).size;
  const effective = unique + Math.max(0, p.length - unique) * 0.25;
  let bits = effective * Math.log2(Math.max(pool, 2));
  if (COMMON.test(p)) bits = Math.min(bits, bits / 2, 30);
  bits = Math.round(bits);
  const score = bits < 28 ? 0 : bits < 40 ? 1 : bits < 56 ? 2 : bits < 72 ? 3 : 4;
  return { score: score as PassphraseStrength['score'], bits };
}
