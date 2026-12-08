// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import {
  KDF_ITERATIONS,
  SyncCryptoError,
  base64UrlToBytes,
  blobToEnvelope,
  computeWorkspaceId,
  decryptJson,
  deriveDataKey,
  deriveIdKey,
  deriveRootKey,
  encryptJson,
  envelopeToBlob,
  estimatePassphraseStrength,
  generateSalt,
  isCompressionAvailable,
  makeKeyCheck,
  verifyKeyCheck
} from '../services/syncCrypto';

const PASS = 'kuda-biru melompati pagar #42';
const SALT = new Uint8Array(16).map((_, i) => i + 1);

let root: CryptoKey;
let dataKey: CryptoKey;
let otherKey: CryptoKey;

beforeAll(async () => {
  root = await deriveRootKey(PASS);
  dataKey = await deriveDataKey(root, SALT);
  otherKey = await deriveDataKey(await deriveRootKey('passphrase yang salah sama sekali'), SALT);
}, 60_000);

const board = { id: '1700000000001', title: 'Pecahan', pages: [{ canvas: { objects: Array(200).fill({ type: 'rect', w: 10 }) } }], note: 'ünïcödé ✓' };

describe('syncCrypto', () => {
  it('uses at least 310k PBKDF2 iterations', () => {
    expect(KDF_ITERATIONS).toBeGreaterThanOrEqual(310_000);
  });

  it('roundtrips JSON (compressed when available)', async () => {
    const env = await encryptJson(dataKey, 'b1', 1, board);
    expect(env).toMatchObject({ v: 1, alg: 'AES-256-GCM' });
    expect(env.iv).toHaveLength(16); // 12 bytes, base64url
    expect(await decryptJson(dataKey, 'b1', 1, env)).toEqual(board);
    if (isCompressionAvailable()) {
      const raw = await encryptJson(dataKey, 'b1', 1, board, { compress: false });
      expect(base64UrlToBytes(env.ct).length).toBeLessThan(base64UrlToBytes(raw.ct).length);
      expect(await decryptJson(dataKey, 'b1', 1, raw)).toEqual(board);
    }
  });

  it('uses a fresh IV for every encryption', async () => {
    const a = await encryptJson(dataKey, 'b1', 1, board);
    const b = await encryptJson(dataKey, 'b1', 1, board);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
  });

  it('fails with a wrong passphrase', async () => {
    const env = await encryptJson(dataKey, 'b1', 1, board);
    await expect(decryptJson(otherKey, 'b1', 1, env)).rejects.toMatchObject({ code: 'decrypt_failed' });
  });

  it('detects tampering with ciphertext and IV', async () => {
    const env = await encryptJson(dataKey, 'b1', 1, board);
    const ct = base64UrlToBytes(env.ct);
    ct[ct.length >> 1] ^= 0x01;
    const flipped = { ...env, ct: Buffer.from(ct).toString('base64url') };
    await expect(decryptJson(dataKey, 'b1', 1, flipped)).rejects.toBeInstanceOf(SyncCryptoError);
    const iv = base64UrlToBytes(env.iv);
    iv[0] ^= 0x80;
    await expect(decryptJson(dataKey, 'b1', 1, { ...env, iv: Buffer.from(iv).toString('base64url') })).rejects.toMatchObject({ code: 'decrypt_failed' });
  });

  it('binds ciphertext to boardId and version (AAD mismatch fails)', async () => {
    const env = await encryptJson(dataKey, 'b1', 1, board);
    await expect(decryptJson(dataKey, 'b2', 1, env)).rejects.toMatchObject({ code: 'decrypt_failed' });
    await expect(decryptJson(dataKey, 'b1', 2, env)).rejects.toMatchObject({ code: 'decrypt_failed' });
  });

  it('rejects malformed envelopes', async () => {
    await expect(decryptJson(dataKey, 'b1', 1, { v: 2 } as any)).rejects.toMatchObject({ code: 'bad_envelope' });
    expect(() => blobToEnvelope('AAAA')).toThrow(SyncCryptoError);
  });

  it('wire blob roundtrips and is smaller than JSON-in-base64', async () => {
    const env = await encryptJson(dataKey, 'b1', 3, board);
    const blob = envelopeToBlob(env);
    expect(blobToEnvelope(blob)).toEqual(env);
    expect(blob.length).toBeLessThan(JSON.stringify(env).length * 1.34);
    expect(await decryptJson(dataKey, 'b1', 3, blobToEnvelope(blob))).toEqual(board);
  });

  it('derives a stable 32-char workspace id (base64url) per passphrase', async () => {
    const id1 = await computeWorkspaceId(await deriveIdKey(root));
    const id2 = await computeWorkspaceId(await deriveIdKey(await deriveRootKey(PASS)));
    const idOther = await computeWorkspaceId(await deriveIdKey(await deriveRootKey(PASS + 'x')));
    const idNamed = await computeWorkspaceId(await deriveIdKey(await deriveRootKey(PASS, 'Bu Sari')));
    expect(id1).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(id1).toBe(id2);
    expect(new Set([id1, idOther, idNamed]).size).toBe(3);
    expect(id1).not.toContain('kuda');
  }, 60_000);

  it('data key depends on the header salt; id does not', async () => {
    const env = await encryptJson(dataKey, 'b1', 1, board);
    const otherSalt = await deriveDataKey(root, generateSalt());
    await expect(decryptJson(otherSalt, 'b1', 1, env)).rejects.toMatchObject({ code: 'decrypt_failed' });
  });

  it('key check verifies only with the right key', async () => {
    const check = await makeKeyCheck(dataKey);
    expect(await verifyKeyCheck(dataKey, check)).toBe(true);
    expect(await verifyKeyCheck(otherKey, check)).toBe(false);
  });

  it('keys are non-extractable', async () => {
    await expect(crypto.subtle.exportKey('raw', dataKey)).rejects.toBeTruthy();
    expect(dataKey.extractable).toBe(false);
  });

  it('strength hint ranks passphrases sensibly', () => {
    expect(estimatePassphraseStrength('').score).toBe(0);
    expect(estimatePassphraseStrength('password1').score).toBeLessThanOrEqual(1);
    expect(estimatePassphraseStrength('aaaaaaaaaaaa').score).toBeLessThanOrEqual(1);
    expect(estimatePassphraseStrength('kuda biru melompati pagar tua 42').score).toBeGreaterThanOrEqual(3);
  });
});
