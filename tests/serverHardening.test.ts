// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

import {
  isValidGcpIdentifier,
  isValidOllamaModelId,
  sanitizeGcpIdentifier,
  sanitizeModelId,
  sanitizeOllamaModelId
} from '../server/modelAllowlist';
import { SlidingWindowLimiter, createRateLimiter, stopAllRateLimiters } from '../server/rateLimit';
import {
  isMaskedWebhookPlaceholder,
  isValidSheetId,
  isValidWebhookUrl,
  maskWebhookUrl,
  neutralizeFormula,
  neutralizeRow,
  validateTelemetryConfigInput
} from '../server/telemetrySafety';
import { AiRequestError, classifyAiError, normalizeStatus } from '../server/aiErrors';
import {
  canWriteToRoom,
  decideJoinRole,
  generateHostToken,
  hashHostToken,
  parseJoinPayload,
  verifyHostToken,
  withinSizeLimit
} from '../server/roomAuth';
import { RoomStore } from '../server/roomStore';
import { TtlLruCache, hashKey } from '../server/lruCache';
import { buildOllamaHeaders, resolveOllamaUrl } from '../server/ollamaUrl';
import { buildVertexUrl, isVertexConfigured, resolveVertexProject } from '../server/vertexConfig';
import { generateSchema, parseAudioDataUrl, parseBody, toolContentSchema } from '../server/requestSchemas';
import { extractToken, isLoopbackAddress, tokenMatches } from '../server/apiAuth';

describe('model / identifier allowlists (S5)', () => {
  it('accepts normal Vertex/Gemini model ids', () => {
    expect(sanitizeModelId('gemini-3.8-flash', 'x')).toBe('gemini-3.8-flash');
    expect(sanitizeModelId('  gemma4:e2b ', 'x')).toBe('gemma4:e2b');
    expect(sanitizeModelId('gemini-2.5-pro', 'x')).toBe('gemini-2.5-pro');
  });

  it('rejects path traversal, slashes, dots-only and oversized ids', () => {
    for (const bad of ['../../v1/projects/evil', 'a/b', '..', '.', '-lead', '', 'a..b', 'a'.repeat(65), 'a b', 'x?y=1', 'x#y', '%2e%2e']) {
      expect(sanitizeModelId(bad, 'fallback')).toBe('fallback');
    }
    expect(sanitizeModelId(undefined, 'fallback')).toBe('fallback');
    expect(sanitizeModelId({ id: 'x' } as any, 'fallback')).toBe('fallback');
  });

  it('Ollama ids may be namespaced but never traverse', () => {
    expect(isValidOllamaModelId('hf.co/org/model:Q4')).toBe(true);
    expect(isValidOllamaModelId('trido-model:latest')).toBe(true);
    expect(isValidOllamaModelId('../x')).toBe(false);
    expect(isValidOllamaModelId('a//b')).toBe(false);
    expect(isValidOllamaModelId('a/./b')).toBe(false);
    expect(isValidOllamaModelId('a/')).toBe(false);
    expect(sanitizeOllamaModelId('x y', 'fallback')).toBe('fallback');
  });

  it('validates GCP project/location identifiers', () => {
    expect(isValidGcpIdentifier('gemma4good-494311')).toBe(true);
    expect(isValidGcpIdentifier('us-central1')).toBe(true);
    expect(isValidGcpIdentifier('Evil/../x')).toBe(false);
    expect(isValidGcpIdentifier('UPPER')).toBe(false);
    expect(sanitizeGcpIdentifier('a b', 'global')).toBe('global');
  });

  it('builds an encoded Vertex URL and refuses bad segments', () => {
    const url = buildVertexUrl('my-proj', 'global', 'gemini-3.8-flash');
    expect(url).toBe('https://aiplatform.googleapis.com/v1/projects/my-proj/locations/global/publishers/google/models/gemini-3.8-flash:generateContent');
    expect(buildVertexUrl('my-proj', 'us-east1', 'm1')).toContain('https://us-east1-aiplatform.googleapis.com/');
    expect(() => buildVertexUrl('my-proj', 'global', '../../x')).toThrow();
    expect(() => buildVertexUrl('p/../q', 'global', 'm')).toThrow();
    expect(() => buildVertexUrl('p', 'glo bal', 'm')).toThrow();
  });
});

describe('sliding window rate limiter (S6)', () => {
  afterEach(() => stopAllRateLimiters());

  it('allows up to max hits per window then blocks with retry info', () => {
    const l = new SlidingWindowLimiter({ windowMs: 1000, max: 3 });
    expect(l.hit('a', 0).allowed).toBe(true);
    expect(l.hit('a', 100).allowed).toBe(true);
    expect(l.hit('a', 200).remaining).toBe(0);
    const blocked = l.hit('a', 300);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBe(700);
    // another client is unaffected
    expect(l.hit('b', 300).allowed).toBe(true);
    // window slides: first hit expired at t=1000
    expect(l.hit('a', 1001).allowed).toBe(true);
  });

  it('bounds the key map and sweeps expired keys', () => {
    const l = new SlidingWindowLimiter({ windowMs: 1000, max: 5, maxKeys: 3 });
    for (let i = 0; i < 10; i++) l.hit(`k${i}`, i);
    expect(l.size).toBe(3);
    expect(l.sweep(10_000)).toBe(3);
    expect(l.size).toBe(0);
  });

  it('middleware answers 429 with Retry-After', () => {
    const mw = createRateLimiter({ windowMs: 60_000, max: 1 });
    const headers: Record<string, string> = {};
    let status = 0;
    let body: any;
    const res: any = {
      setHeader: (k: string, v: string) => { headers[k] = v; },
      status(code: number) { status = code; return this; },
      json(b: any) { body = b; return this; }
    };
    const req: any = { ip: '10.0.0.1', method: 'POST', socket: {} };
    let nextCalls = 0;
    mw(req, res, () => { nextCalls++; });
    mw(req, res, () => { nextCalls++; });
    expect(nextCalls).toBe(1);
    expect(status).toBe(429);
    expect(body.code).toBe('rate_limited');
    expect(Number(headers['Retry-After'])).toBeGreaterThan(0);
    mw.stop();
  });
});

describe('telemetry config validation & formula neutralisation (S8/S17)', () => {
  const goodHook = 'https://script.google.com/macros/s/AKfycbx_AbC-123/exec';

  it('accepts only the Apps Script webhook shape', () => {
    expect(isValidWebhookUrl(goodHook)).toBe(true);
    for (const bad of [
      'http://script.google.com/macros/s/abc/exec',
      'https://evil.com/macros/s/abc/exec',
      'https://script.google.com.evil.com/macros/s/abc/exec',
      'https://script.google.com/macros/s/abc/exec?x=1',
      'https://script.google.com/macros/s/abc/dev',
      'https://script.google.com/macros/s//exec',
      'https://user@script.google.com/macros/s/abc/exec',
      ''
    ]) {
      expect(isValidWebhookUrl(bad)).toBe(false);
    }
  });

  it('validates sheet ids and whole config bodies', () => {
    expect(isValidSheetId('1AbC_dEf-123')).toBe(true);
    expect(isValidSheetId('abc/../def')).toBe(false);
    expect(isValidSheetId('abc?x=1')).toBe(false);

    const ok = validateTelemetryConfigInput({ googleSheetId: '1AbC', googleSheetWebhookUrl: goodHook, autoSync: false, extra: 'dropped' });
    expect(ok).toEqual({ ok: true, value: { googleSheetId: '1AbC', googleSheetWebhookUrl: goodHook, autoSync: false } });

    expect(validateTelemetryConfigInput({ googleSheetWebhookUrl: 'https://evil.example/x' }).ok).toBe(false);
    expect(validateTelemetryConfigInput({ googleSheetId: 'a/b' }).ok).toBe(false);
    expect(validateTelemetryConfigInput({ autoSync: 'yes' }).ok).toBe(false);
    expect(validateTelemetryConfigInput(null).ok).toBe(false);
    expect(validateTelemetryConfigInput({ googleSheetWebhookUrl: '' })).toEqual({ ok: true, value: { googleSheetWebhookUrl: '' } });
  });

  it('never exposes the webhook id and ignores the echoed placeholder', () => {
    const masked = maskWebhookUrl(goodHook);
    expect(masked).not.toContain('AbC-123');
    expect(masked.length).toBeLessThan(goodHook.length);
    expect(isMaskedWebhookPlaceholder(masked)).toBe(true);
    expect(maskWebhookUrl('')).toBe('');
    // echoing the masked placeholder back leaves the stored webhook unchanged
    expect(validateTelemetryConfigInput({ googleSheetWebhookUrl: masked })).toEqual({ ok: true, value: {} });
  });

  it('prefixes a quote to cells that a spreadsheet would execute', () => {
    expect(neutralizeFormula('=SUM(A1:A9)')).toBe("'=SUM(A1:A9)");
    expect(neutralizeFormula('+1')).toBe("'+1");
    expect(neutralizeFormula('-2')).toBe("'-2");
    expect(neutralizeFormula('@cmd')).toBe("'@cmd");
    expect(neutralizeFormula('\tx')).toBe("'\tx");
    expect(neutralizeFormula('\rx')).toBe("'\rx");
    expect(neutralizeFormula('hello =1')).toBe('hello =1');
    expect(neutralizeFormula(42)).toBe(42);
    expect(neutralizeRow({ a: '=1', b: 'ok', c: 3 })).toEqual({ a: "'=1", b: 'ok', c: 3 });
  });
});

describe('AI error classification (B20)', () => {
  it('uses the numeric status first, including string statuses', () => {
    expect(classifyAiError({ status: 429, message: 'whatever model' }).code).toBe('rate_limited');
    expect(classifyAiError({ status: '429', message: 'x' }).code).toBe('rate_limited');
    expect(classifyAiError({ status: 'RESOURCE_EXHAUSTED', message: 'x' }).code).toBe('rate_limited');
    expect(classifyAiError({ status: 401 }).code).toBe('invalid_key');
    expect(classifyAiError({ status: 403 }).code).toBe('invalid_key');
    expect(classifyAiError({ status: 404 }).code).toBe('model_not_found');
    expect(normalizeStatus({ cause: { status: '503' } })).toBe(503);
    expect(normalizeStatus({ status: 'nope' })).toBeUndefined();
  });

  it('does not misclassify a quota error that mentions "model" or "generateContent"', () => {
    const c = classifyAiError(new Error('models.generateContent: quota exceeded for model gemini-3.8-flash'));
    expect(c.code).toBe('rate_limited');
    expect(c.retryable).toBe(true);
    expect(classifyAiError({ status: 429, message: 'model overloaded' }).status).toBe(429);
  });

  it('only treats "rate" as a rate limit when it is a whole phrase', () => {
    expect(classifyAiError(new Error('failed to generate content')).code).toBe('server_error');
    expect(classifyAiError(new Error('Rate limit reached')).code).toBe('rate_limited');
  });

  it('marks spending caps as non-retryable', () => {
    const c = classifyAiError({ status: 429, message: 'Your project has exceeded its spending cap' });
    expect(c.code).toBe('rate_limited');
    expect(c.retryable).toBe(false);
  });

  it('"model" alone is not a 404; "not found" is', () => {
    expect(classifyAiError(new Error('the model returned an empty answer')).code).toBe('server_error');
    expect(classifyAiError(new Error('models/foo is not found for API version v1beta')).code).toBe('model_not_found');
  });

  it('classifies network failures and aborts', () => {
    expect(classifyAiError(new Error('fetch failed')).code).toBe('no_internet');
    expect(classifyAiError(new Error('connect ECONNREFUSED 127.0.0.1:11434')).code).toBe('local_unavailable');
    const abort = new Error('This operation was aborted');
    abort.name = 'AbortError';
    expect(classifyAiError(abort).status).toBe(503);
  });

  it('honours classifications set by our own adapters', () => {
    const c = classifyAiError(new AiRequestError('boom', { status: 503, aiCode: 'local_unavailable', publicMessage: 'Whisper belum tersedia.', retryable: true }));
    expect(c).toEqual({ code: 'local_unavailable', status: 503, retryable: true, message: 'Whisper belum tersedia.' });
  });
});

describe('room authorisation (S4/L2)', () => {
  it('parses both join payload forms', () => {
    expect(parseJoinPayload('room-1')).toEqual({ roomId: 'room-1' });
    expect(parseJoinPayload({ roomId: 'room-1', hostToken: 'abc' })).toEqual({ roomId: 'room-1', hostToken: 'abc' });
    expect(parseJoinPayload({ roomId: 'room-1' })).toEqual({ roomId: 'room-1', hostToken: undefined });
    expect(parseJoinPayload('')).toBeNull();
    expect(parseJoinPayload('x'.repeat(129))).toBeNull();
    expect(parseJoinPayload({ roomId: 5 })).toBeNull();
    expect(parseJoinPayload(null)).toBeNull();
    expect(parseJoinPayload(['room'])).toBeNull();
  });

  it('first joiner of a new room becomes host and receives a token', () => {
    const d = decideJoinRole(undefined);
    expect(d.role).toBe('host');
    if (d.role !== 'host' || !('hostToken' in d)) throw new Error('expected token issue');
    expect(d.reason).toBe('new-room');
    expect(d.hostToken.length).toBeGreaterThanOrEqual(32);
    expect(d.hostTokenHash).toBe(hashHostToken(d.hostToken));
    expect(d.hostTokenHash).not.toContain(d.hostToken);
  });

  it('later joiners are viewers unless they present the matching token', () => {
    const token = generateHostToken();
    const room = { hostSocketId: 'sock-host', hostTokenHash: hashHostToken(token) };
    expect(decideJoinRole(room)).toEqual({ role: 'viewer', reason: 'no-token' });
    expect(decideJoinRole(room, 'wrong')).toEqual({ role: 'viewer', reason: 'bad-token' });
    expect(decideJoinRole(room, token)).toEqual({ role: 'host', reason: 'token' });
    expect(verifyHostToken(room, token)).toBe(true);
    expect(verifyHostToken(room, token + 'x')).toBe(false);
    expect(verifyHostToken({ hostTokenHash: null }, token)).toBe(false);
  });

  it('a legacy room without an owner is claimed by its first joiner', () => {
    const d = decideJoinRole({ hostSocketId: null, hostTokenHash: null });
    expect(d.role).toBe('host');
    expect(d.reason).toBe('legacy-claim');
  });

  it('write events need room membership AND host rights', () => {
    const base = { roomId: 'r1', socketInRoom: true, socketId: 's1', roomHostSocketId: 's1', hostRooms: new Set<string>() };
    expect(canWriteToRoom(base)).toBe(true); // host socket id
    expect(canWriteToRoom({ ...base, roomHostSocketId: 'other', hostRooms: new Set(['r1']) })).toBe(true); // token verified at join
    expect(canWriteToRoom({ ...base, roomHostSocketId: 'other' })).toBe(false); // viewer
    expect(canWriteToRoom({ ...base, socketInRoom: false })).toBe(false); // not joined
    expect(canWriteToRoom({ ...base, roomHostSocketId: null })).toBe(false);
    expect(canWriteToRoom({ ...base, hostRooms: new Set(['other-room']), roomHostSocketId: 'x' })).toBe(false);
    expect(canWriteToRoom({ ...base, roomId: 5 })).toBe(false);
    expect(canWriteToRoom({ ...base, roomId: '' })).toBe(false);
    expect(canWriteToRoom({ ...base, hostRooms: undefined, roomHostSocketId: 'x' })).toBe(false);
  });

  it('size guard rejects oversized or unserialisable payloads', () => {
    expect(withinSizeLimit({ a: 'x'.repeat(10) }, 100)).toBe(true);
    expect(withinSizeLimit({ a: 'x'.repeat(200) }, 100)).toBe(false);
    const cyclic: any = {};
    cyclic.self = cyclic;
    expect(withinSizeLimit(cyclic, 100)).toBe(false);
  });
});

describe('RoomStore (L2): eviction + async coalesced persistence + sync flush', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trido-rooms-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  const makeStore = (extra: Partial<ConstructorParameters<typeof RoomStore>[0]> = {}) =>
    new RoomStore({ filePath: path.join(dir, 'rooms.json'), maxRooms: 3, ttlMs: 1000, persistDebounceMs: 10, ...extra });

  it('evicts only idle rooms without sockets and enforces the cap', () => {
    const store = makeStore();
    store.createRoom('old-empty', 'h1', null, 0);
    store.createRoom('old-busy', 'h2', null, 0);
    store.createRoom('fresh', 'h3', null, 5000);
    expect(store.isFull()).toBe(true);
    const evicted = store.evictExpired(id => id === 'old-busy', 5500);
    expect(evicted).toEqual(['old-empty']);
    expect(store.rooms.has('old-busy')).toBe(true);
    expect(store.rooms.has('fresh')).toBe(true);
    expect(store.isFull()).toBe(false);
    store.flushSync();
  });

  it('flushSync persists atomically and load restores (without socket ids / viewports)', () => {
    const store = makeStore();
    const room = store.createRoom('r1', 'hash', 'sock-1');
    room.state = [{ id: 'o1' }] as any;
    room.viewports['sock-1'] = [1, 0, 0, 1, 0, 0];
    store.flushSync();
    expect(fs.readdirSync(dir).filter(f => f.endsWith('.tmp'))).toEqual([]);

    const reloaded = makeStore();
    reloaded.load();
    const r = reloaded.rooms.get('r1')!;
    expect(r.state).toEqual([{ id: 'o1' }]);
    expect(r.hostTokenHash).toBe('hash');
    expect(r.hostSocketId).toBeNull();
    expect(r.viewports).toEqual({});
    reloaded.flushSync();
  });

  it('loads the legacy persistence format as an unowned room', () => {
    fs.writeFileSync(path.join(dir, 'rooms.json'), JSON.stringify([['legacy', { state: [], viewports: {}, domElements: {}, lastViewport: null }]]));
    const store = makeStore();
    store.load();
    expect(store.rooms.get('legacy')?.hostTokenHash).toBeNull();
    store.flushSync();
  });

  it('coalesces many schedulePersist calls into a debounced async write', async () => {
    const store = makeStore();
    store.createRoom('r1', 'h', null);
    for (let i = 0; i < 50; i++) store.schedulePersist();
    expect(fs.existsSync(path.join(dir, 'rooms.json'))).toBe(false); // nothing written synchronously
    await new Promise(r => setTimeout(r, 80));
    await store.idle();
    expect(fs.existsSync(path.join(dir, 'rooms.json'))).toBe(true);
    store.flushSync();
  });
});

describe('status cache (L5)', () => {
  it('is bounded, expires, and keys never contain the raw API key', () => {
    const cache = new TtlLruCache<number>(3, 1000);
    for (let i = 0; i < 5; i++) cache.set(`k${i}`, i, 0);
    expect(cache.size).toBe(3);
    expect(cache.get('k0', 1)).toBeUndefined();
    expect(cache.get('k4', 1)).toBe(4);
    expect(cache.get('k4', 5000)).toBeUndefined(); // TTL

    cache.set('a', 1, 0); cache.set('b', 2, 0); cache.set('c', 3, 0);
    cache.get('a', 1); // refresh a
    cache.set('d', 4, 2); // evicts LRU = b
    expect(cache.get('b', 3)).toBeUndefined();
    expect(cache.get('a', 3)).toBe(1);

    const secret = 'AIzaSyVerySecretKey123';
    const key = hashKey(secret, 'http://localhost:11434', 'm');
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).not.toContain(secret);
  });
});

describe('Ollama URL pinning (S12)', () => {
  const base = 'http://localhost:11434';
  it('keeps overrides on the configured host AND port only', () => {
    expect(resolveOllamaUrl(undefined, base)).toBe(base);
    expect(resolveOllamaUrl('http://localhost:11434', base)).toBe('http://localhost:11434');
    expect(resolveOllamaUrl('http://127.0.0.1:11434', base)).toBe('http://127.0.0.1:11434');
    expect(resolveOllamaUrl('http://localhost:8080', base)).toBe(base); // other local service
    expect(resolveOllamaUrl('http://127.0.0.1:6379', base)).toBe(base);
    expect(resolveOllamaUrl('http://evil.example:11434', base)).toBe(base);
    expect(resolveOllamaUrl('file:///etc/passwd', base)).toBe(base);
    expect(resolveOllamaUrl('not a url', base)).toBe(base);
    expect(resolveOllamaUrl('http://user:pw@localhost:11434', base)).toBe('http://localhost:11434');
  });

  it('only sends OLLAMA_API_KEY to the configured origin', () => {
    const prev = process.env.OLLAMA_API_KEY;
    process.env.OLLAMA_API_KEY = 'sekret';
    try {
      expect(buildOllamaHeaders('http://localhost:11434', base).Authorization).toBe('Bearer sekret');
      expect(buildOllamaHeaders('http://127.0.0.1:11434', base).Authorization).toBeUndefined();
      expect(buildOllamaHeaders('http://evil.example', base).Authorization).toBeUndefined();
    } finally {
      if (prev === undefined) delete process.env.OLLAMA_API_KEY; else process.env.OLLAMA_API_KEY = prev;
    }
  });
});

describe('Vertex availability (B23)', () => {
  const keys = ['VERTEX_PROJECT_ID', 'GOOGLE_CLOUD_PROJECT', 'GOOGLE_APPLICATION_CREDENTIALS_JSON', 'GCP_SERVICE_ACCOUNT_KEY', 'GOOGLE_APPLICATION_CREDENTIALS', 'AI_MODE'];
  let saved: Record<string, string | undefined>;
  beforeEach(() => { saved = {}; for (const k of keys) { saved[k] = process.env[k]; delete process.env[k]; } });
  afterEach(() => { for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

  it('is NOT configured by default (no hard-coded project fallback)', () => {
    expect(isVertexConfigured()).toBe(false);
    expect(resolveVertexProject()).toBeNull();
  });

  it('is configured by an env project, inline credentials, or an ADC file', () => {
    process.env.VERTEX_PROJECT_ID = 'my-proj';
    expect(isVertexConfigured()).toBe(true);
    expect(resolveVertexProject()).toBe('my-proj');
    delete process.env.VERTEX_PROJECT_ID;

    process.env.GCP_SERVICE_ACCOUNT_KEY = JSON.stringify({ type: 'service_account', project_id: 'sa-proj' });
    expect(isVertexConfigured()).toBe(true);
    expect(resolveVertexProject()).toBe('sa-proj');
    delete process.env.GCP_SERVICE_ACCOUNT_KEY;

    process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON = Buffer.from(JSON.stringify({ project_id: 'b64-proj' })).toString('base64');
    expect(resolveVertexProject()).toBe('b64-proj');
    delete process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;

    const file = path.join(os.tmpdir(), `trido-adc-${process.pid}.json`);
    fs.writeFileSync(file, JSON.stringify({ project_id: 'file-proj' }));
    try {
      process.env.GOOGLE_APPLICATION_CREDENTIALS = file;
      expect(isVertexConfigured()).toBe(true);
      expect(resolveVertexProject()).toBe('file-proj');
    } finally {
      fs.rmSync(file, { force: true });
    }
    process.env.GOOGLE_APPLICATION_CREDENTIALS = '/nonexistent/creds.json';
    expect(isVertexConfigured()).toBe(false);
  });

  it('uses the built-in project only when AI_MODE=vertex is forced', () => {
    process.env.AI_MODE = 'vertex';
    expect(isVertexConfigured()).toBe(true);
    expect(resolveVertexProject()).toBe('gemma4good-494311');
  });
});

describe('request validation (B21)', () => {
  it('fills defaults for the optional generate fields', () => {
    const r = parseBody(generateSchema, { prompt: 'hi' });
    if (r.ok === false) throw new Error('expected ok');
    expect(r.data.history).toEqual([]);
    expect(r.data.canvasObjects).toEqual([]);
    expect(r.data.domElements).toEqual({});
    expect(r.data.viewport).toMatchObject({ width: 1920, height: 1080 });
    expect(r.data.canvasImageBase64).toBe('');
  });

  it('normalises history roles and tolerates null optionals', () => {
    const r = parseBody(generateSchema, {
      prompt: 'p', history: [{ role: 'assistant', text: 'a' }, { role: 'user', text: 'b' }],
      canvasImageBase64: null, highResInputImage: null, viewport: null, canvasObjects: null, geminiApiKey: null
    });
    if (r.ok === false) throw new Error('expected ok');
    expect(r.data.history.map(h => h.role)).toEqual(['model', 'user']);
    expect(r.data.geminiApiKey).toBeUndefined();
  });

  it('rejects malformed bodies without echoing values', () => {
    for (const bad of [{}, { prompt: 5 }, { prompt: 'x'.repeat(20_001) }, { prompt: 'p', canvasObjects: 'nope' }, { prompt: 'p', canvasObjects: [null] }, { prompt: 'p', history: [1] }]) {
      const r = parseBody(generateSchema, bad);
      expect(r.ok).toBe(false);
    }
    const r = parseBody(generateSchema, { prompt: 'p', canvasObjects: 'nope' });
    if (r.ok === true) throw new Error('expected failure');
    expect(r.fields).toContain('canvasObjects');
  });

  it('requires a known toolId for /tool-content', () => {
    expect(parseBody(toolContentSchema, { toolId: 'quiz', prompt: 'x' }).ok).toBe(true);
    expect(parseBody(toolContentSchema, { toolId: 'nuke', prompt: 'x' }).ok).toBe(false);
    expect(parseBody(toolContentSchema, undefined).ok).toBe(false);
  });

  it('extracts the real audio mime type (also with codec params)', () => {
    expect(parseAudioDataUrl('data:audio/mpeg;base64,AAAA')).toEqual({ mimeType: 'audio/mpeg', data: 'AAAA' });
    expect(parseAudioDataUrl('data:audio/webm;codecs=opus;base64,BBBB')).toEqual({ mimeType: 'audio/webm', data: 'BBBB' });
    expect(parseAudioDataUrl('CCCC')).toEqual({ mimeType: 'audio/webm', data: 'CCCC' });
  });
});

describe('API token + loopback helpers (S6/S7/S8)', () => {
  it('recognises loopback addresses only', () => {
    for (const ok of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) expect(isLoopbackAddress(ok)).toBe(true);
    for (const bad of ['192.168.1.5', '10.0.0.1', '::ffff:10.0.0.1', '', undefined, '8.8.8.8']) expect(isLoopbackAddress(bad as any)).toBe(false);
  });

  it('extracts tokens from either header and compares in constant time', () => {
    expect(extractToken({ 'x-trido-token': 'abc' })).toBe('abc');
    expect(extractToken({ authorization: 'Bearer xyz' })).toBe('xyz');
    expect(extractToken({})).toBeUndefined();
    expect(tokenMatches('abc', 'abc')).toBe(true);
    expect(tokenMatches('abd', 'abc')).toBe(false);
    expect(tokenMatches(undefined, 'abc')).toBe(false);
  });
});
