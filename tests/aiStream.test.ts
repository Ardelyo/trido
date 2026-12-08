// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

import { NdjsonParser, SseParser, formatSseData, parseSseJson, parseSseText } from '../utils/sseParser';
import { ThinkTagFilter, StreamUnsupportedError, looksLikeStreamUnsupported, looksLikeStructuredPayload } from '../server/aiStreamTypes';

// ── Adapter mocks (hoisted): the route and orchestrator run for real, providers are fakes ──────────
const mocks = vi.hoisted(() => ({
  streamGemini: vi.fn(),
  streamVertex: vi.fn(),
  streamOllama: vi.fn(),
  genGemini: vi.fn(),
  genVertex: vi.fn(),
  genOllama: vi.fn(),
  recordEvent: vi.fn((e: any) => ({
    id: 'tel_test', promptTokens: e.promptTokens ?? 1, outputTokens: e.outputTokens ?? 1, totalTokens: 2,
    costUsd: 0, costIdr: 0, latencyMs: e.latencyMs ?? 1, provider: e.provider, model: e.model, sheetSyncStatus: 'disabled'
  }))
}));

vi.mock('../server/geminiAdapter', () => ({
  generateAgentActionsGemini: mocks.genGemini,
  streamAgentActionsGemini: mocks.streamGemini,
  generateToolContentGemini: vi.fn(),
  transcribeAudioGemini: vi.fn()
}));
vi.mock('../server/vertexAdapter', () => ({
  generateAgentActionsVertex: mocks.genVertex,
  streamAgentActionsVertex: mocks.streamVertex,
  generateToolContentVertex: vi.fn(),
  transcribeAudioVertex: vi.fn()
}));
vi.mock('../server/ollamaAdapter', () => ({
  generateAgentActionsOllama: mocks.genOllama,
  streamAgentActionsOllama: mocks.streamOllama,
  generateToolContentOllama: vi.fn()
}));
vi.mock('../server/whisperAdapter', () => ({ transcribeAudioWhisper: vi.fn(), isWhisperAvailable: vi.fn(async () => false) }));
vi.mock('../server/telemetryService', () => ({ telemetryService: { recordEvent: mocks.recordEvent } }));

import { aiRouter } from '../server/aiRouter';
import { runAgentStream } from '../server/aiStream';
import type { EmittedStreamEvent } from '../server/aiStream';
import { stopAllRateLimiters } from '../server/rateLimit';

// ── helpers ────────────────────────────────────────────────────────────────────────────────────
async function* gen<T>(items: Array<T | (() => Promise<void> | void)>): AsyncGenerator<T> {
  for (const item of items) {
    if (typeof item === 'function') { await (item as () => Promise<void> | void)(); continue; }
    yield item as T;
  }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

let server: http.Server;
let baseUrl = '';

const baseBody = (extra: Record<string, unknown> = {}) => ({
  prompt: 'buat peta konsep fotosintesis',
  aiPreference: 'gemini',
  geminiApiKey: 'test-key-aistream',
  viewport: { width: 1920, height: 1080 },
  ...extra
});

const postStream = async (body: unknown, init: { signal?: AbortSignal; headers?: Record<string, string> } = {}) =>
  fetch(`${baseUrl}/api/ai/generate-stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
    body: JSON.stringify(body),
    signal: init.signal
  });

const readEvents = async (res: Response) => {
  const text = await res.text();
  return { text, events: parseSseJson<any>(parseSseText(text)) };
};

beforeAll(async () => {
  process.env.AI_MODE = 'gemini';
  process.env.GEMINI_API_KEY = 'env-test-key';
  delete process.env.TRIDO_API_TOKEN;
  const app = express();
  app.use('/api/ai', aiRouter);
  server = http.createServer(app);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  stopAllRateLimiters();
  await new Promise<void>(r => server.close(() => r()));
});

beforeEach(() => {
  Object.values(mocks).forEach(m => (m as any).mockReset?.());
  mocks.recordEvent.mockImplementation((e: any) => ({
    id: 'tel_test', promptTokens: e.promptTokens ?? 1, outputTokens: e.outputTokens ?? 1, totalTokens: 2,
    costUsd: 0, costIdr: 0, latencyMs: e.latencyMs ?? 1, provider: e.provider, model: e.model, sheetSyncStatus: 'disabled'
  }));
  delete process.env.TRIDO_STREAM_UPSTREAM;
  delete process.env.TRIDO_STREAM_HEARTBEAT_MS;
  delete process.env.TRIDO_API_TOKEN;
});

afterEach(() => {
  delete process.env.TRIDO_STREAM_UPSTREAM;
  delete process.env.TRIDO_STREAM_HEARTBEAT_MS;
  delete process.env.TRIDO_API_TOKEN;
});

// ── SSE / NDJSON parsers ───────────────────────────────────────────────────────────────────────
describe('SseParser (pure)', () => {
  it('parses simple events', () => {
    const evs = parseSseText('data: {"a":1}\n\ndata: {"b":2}\n\n');
    expect(evs.map(e => e.data)).toEqual(['{"a":1}', '{"b":2}']);
  });

  it('handles events split across arbitrary chunk boundaries', () => {
    const p = new SseParser();
    const out = [
      ...p.push('da'), ...p.push('ta: hel'), ...p.push('lo\n'), ...p.push('\ndata: wor'), ...p.push('ld\n\n')
    ];
    expect(out.map(e => e.data)).toEqual(['hello', 'world']);
  });

  it('handles CRLF, a CR split from its LF, and bare CR', () => {
    const p = new SseParser();
    const a = p.push('data: one\r');
    const b = p.push('\n\r\n');
    const c = p.push('data: two\r\r'); // a trailing CR may be half a CRLF: held back until more data / flush
    expect([...a, ...b, ...c, ...p.flush()].map(e => e.data)).toEqual(['one', 'two']);
  });

  it('ignores comments / heartbeats and unknown fields', () => {
    const evs = parseSseText(': ping\n\nfoo: bar\n\n: connected\ndata: x\n\n');
    expect(evs).toEqual([{ data: 'x' }]);
  });

  it('joins multi-line data with newlines and keeps event/id/retry', () => {
    const [ev] = parseSseText('event: msg\nid: 7\nretry: 1500\ndata: a\ndata: b\n\n');
    expect(ev).toEqual({ event: 'msg', id: '7', retry: 1500, data: 'a\nb' });
  });

  it('strips exactly one leading space and allows empty data lines', () => {
    const [ev] = parseSseText('data:  two spaces\ndata:\n\n');
    expect(ev.data).toBe(' two spaces\n');
  });

  it('flush() releases a trailing unterminated event, but never an event without data', () => {
    const p = new SseParser();
    expect(p.push('data: tail')).toEqual([]);
    expect(p.flush()).toEqual([{ data: 'tail' }]);
    const q = new SseParser();
    q.push('event: only\n');
    expect(q.flush()).toEqual([]);
  });

  it('parseSseJson skips malformed payloads instead of throwing', () => {
    const evs = parseSseText('data: {"ok":true}\n\ndata: {oops\n\ndata: [1]\n\n');
    expect(parseSseJson(evs)).toEqual([{ ok: true }, [1]]);
  });

  it('formatSseData round-trips through the parser (including newlines inside strings)', () => {
    const payload = { type: 'text', delta: 'baris 1\nbaris 2 ✓' };
    expect(parseSseJson(parseSseText(formatSseData(payload)))).toEqual([payload]);
  });

  it('is chunking-invariant: every split point yields the same events', () => {
    const doc = ': hi\n\ndata: {"n":1}\n\nid: 3\ndata: {"n":2}\r\n\r\ndata: {"n":3}\n\n';
    const expected = parseSseText(doc);
    for (let i = 0; i <= doc.length; i++) {
      const p = new SseParser();
      const got = [...p.push(doc.slice(0, i)), ...p.push(doc.slice(i)), ...p.flush()];
      expect(got).toEqual(expected);
    }
  });
});

describe('NdjsonParser', () => {
  it('splits lines across chunks and skips junk', () => {
    const p = new NdjsonParser();
    expect(p.push('{"a":1}\n{"b"')).toEqual([{ a: 1 }]);
    expect(p.push(':2}\nnot json\n')).toEqual([{ b: 2 }]);
    expect(p.push('{"c":3}')).toEqual([]);
    expect(p.flush()).toEqual([{ c: 3 }]);
  });
});

describe('ThinkTagFilter', () => {
  it('removes think blocks even when tags are split across chunks', () => {
    const f = new ThinkTagFilter();
    let out = '';
    for (const c of ['Halo <th', 'ink>rahasia ', 'pikiran</thi', 'nk> dunia']) out += f.push(c);
    out += f.flush();
    expect(out).toBe('Halo  dunia');
    expect(f.swallowed).toBe('rahasia pikiran');
  });

  it('releases a lone "<" that never became a tag', () => {
    const f = new ThinkTagFilter();
    expect(f.push('a < b') + f.flush()).toBe('a < b');
  });

  it('drops an unterminated think block', () => {
    const f = new ThinkTagFilter();
    expect(f.push('ok <think>never closed') + f.flush()).toBe('ok ');
  });
});

describe('helpers', () => {
  it('looksLikeStructuredPayload detects raw JSON answers', () => {
    expect(looksLikeStructuredPayload('  {"functionCalls": []}')).toBe(true);
    expect(looksLikeStructuredPayload('```json\n[]')).toBe(true);
    expect(looksLikeStructuredPayload('Tentu, ini petanya')).toBe(false);
  });

  it('looksLikeStreamUnsupported only flags stream-specific failures', () => {
    expect(looksLikeStreamUnsupported(new StreamUnsupportedError())).toBe(true);
    expect(looksLikeStreamUnsupported({ message: 'model does not support tools' })).toBe(true);
    expect(looksLikeStreamUnsupported({ status: 501, message: 'x' })).toBe(true);
    expect(looksLikeStreamUnsupported({ status: 429, message: 'quota' })).toBe(false);
    expect(looksLikeStreamUnsupported({ status: 401, message: 'bad key' })).toBe(false);
  });
});

// ── Orchestrator (runAgentStream) ──────────────────────────────────────────────────────────────
const baseParams = {
  prompt: 'x',
  canvasImageBase64: '',
  canvasObjects: [] as any[],
  viewport: { width: 1920, height: 1080 },
  history: [] as any[],
  domElements: {} as Record<string, any>
};

const collect = () => {
  const events: EmittedStreamEvent[] = [];
  return { events, emit: (e: EmittedStreamEvent) => events.push(e) };
};

describe('runAgentStream', () => {
  it('validates every function call and drops unknown tools, keeping order', async () => {
    mocks.streamGemini.mockImplementation(() => gen<any>([
      { type: 'text', delta: 'Siap. ' },
      { type: 'functionCall', call: { name: 'definitely_not_a_tool', args: {} } },
      { type: 'functionCall', call: { name: 'render_mermaid', args: { title: 'T', code: 'mindmap\n  root((Topik))\n    A' } } },
      { type: 'functionCall', call: { name: 'spin_wheel', args: { title: 'Roda' } } },
      { type: 'usage', usage: { promptTokenCount: 10, candidatesTokenCount: 5 } }
    ]));
    const { events, emit } = collect();
    const out = await runAgentStream({
      candidateModes: ['gemini'], modelFor: () => 'gemini-3.8-flash', params: baseParams,
      signal: new AbortController().signal, emit
    });
    expect(out.ok).toBe(true);
    expect(events.map(e => (e.type === 'functionCall' ? `fc:${e.call.name}` : e.type))).toEqual(['text', 'fc:render_mermaid', 'fc:spin_wheel']);
    expect(out.validationErrors.join(' ')).toMatch(/unknown tool/);
    expect(out.usageMetadata).toMatchObject({ promptTokenCount: 10 });
    expect(out.textResponse).toBe('Siap.');
  });

  it('on a self_correct request only layout tools survive (create/delete calls are dropped)', async () => {
    mocks.streamGemini.mockImplementation(() => gen<any>([
      { type: 'functionCall', call: { name: 'render_mermaid', args: { title: 'T', code: 'mindmap\n  root((A))' } } },
      { type: 'functionCall', call: { name: 'modify_object', args: { objectId: 'o1', action: 'DELETE' } } },
      { type: 'functionCall', call: { name: 'modify_object', args: { objectId: 'o1', action: 'RESIZE', value: '300x200' } } },
      { type: 'functionCall', call: { name: 'drag_element', args: { objectId: 'o1', toX: 10, toY: 20 } } }
    ]));
    const { events, emit } = collect();
    await runAgentStream({
      candidateModes: ['gemini'], modelFor: () => 'm',
      params: { ...baseParams, canvasObjects: [{ id: 'o1', type: 'rect', left: 0, top: 0, fill: '#000' }] as any, intent: 'self_correct', boardObservation: '{}' },
      signal: new AbortController().signal, emit
    });
    const names = events.filter(e => e.type === 'functionCall').map((e: any) => `${e.call.name}:${e.call.args.action ?? ''}`);
    expect(names).toEqual(['modify_object:RESIZE', 'drag_element:']);
  });

  it('falls back to the next provider when the first fails BEFORE emitting anything', async () => {
    mocks.streamVertex.mockImplementation(() => gen<any>([() => { throw Object.assign(new Error('unavailable'), { status: 503 }); }]));
    mocks.streamGemini.mockImplementation(() => gen<any>([{ type: 'text', delta: 'dari gemini' }]));
    const { events, emit } = collect();
    const modes: string[] = [];
    const out = await runAgentStream({
      candidateModes: ['vertex', 'gemini'], modelFor: m => `${m}-model`, params: baseParams,
      signal: new AbortController().signal, emit, onMode: m => modes.push(m)
    });
    expect(out.ok).toBe(true);
    expect(out.mode).toBe('gemini');
    expect(modes).toEqual(['vertex', 'gemini']);
    expect(events).toEqual([{ type: 'text', delta: 'dari gemini' }]);
  });

  it('never switches provider once output reached the client (mid-stream error is final)', async () => {
    mocks.streamVertex.mockImplementation(() => gen<any>([
      { type: 'text', delta: 'sebagian' },
      () => { throw Object.assign(new Error('boom'), { status: 503 }); }
    ]));
    mocks.streamGemini.mockImplementation(() => gen<any>([{ type: 'text', delta: 'JANGAN' }]));
    const { events, emit } = collect();
    const out = await runAgentStream({
      candidateModes: ['vertex', 'gemini'], modelFor: () => 'm', params: baseParams, signal: new AbortController().signal, emit
    });
    expect(out.ok).toBe(false);
    expect(out.emittedAny).toBe(true);
    expect(out.textResponse).toBe('sebagian');
    expect(events).toEqual([{ type: 'text', delta: 'sebagian' }]);
    expect(mocks.streamGemini).not.toHaveBeenCalled();
  });

  it('streaming unsupported -> ONE blocking call, same event types', async () => {
    mocks.streamOllama.mockImplementation(() => gen<any>([() => { throw new StreamUnsupportedError('does not support tools'); }]));
    mocks.genOllama.mockResolvedValue({
      textResponse: 'Selesai.',
      functionCalls: [{ name: 'spin_wheel', args: { title: 'R' } }],
      thought: '', validationErrors: [], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 4 }
    });
    const { events, emit } = collect();
    const out = await runAgentStream({
      candidateModes: ['ollama'], modelFor: () => 'gemma2:2b', params: baseParams, signal: new AbortController().signal, emit
    });
    expect(out.ok).toBe(true);
    expect(out.streamed).toBe(false);
    expect(mocks.genOllama).toHaveBeenCalledTimes(1);
    expect(events.map(e => e.type)).toEqual(['text', 'functionCall']);
  });

  it('TRIDO_STREAM_UPSTREAM=0 never opens an upstream stream', async () => {
    process.env.TRIDO_STREAM_UPSTREAM = '0';
    mocks.genGemini.mockResolvedValue({ textResponse: 'hi', functionCalls: [], thought: '', validationErrors: [] });
    const { events, emit } = collect();
    const out = await runAgentStream({ candidateModes: ['gemini'], modelFor: () => 'm', params: baseParams, signal: new AbortController().signal, emit });
    expect(out.ok).toBe(true);
    expect(out.streamed).toBe(false);
    expect(mocks.streamGemini).not.toHaveBeenCalled();
    expect(events).toEqual([{ type: 'text', delta: 'hi' }]);
  });

  it('caps the number of tool calls at the model capability', async () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ type: 'functionCall', call: { name: 'spin_wheel', args: { title: `R${i}` } } }));
    mocks.streamGemini.mockImplementation(() => gen<any>(many));
    const { events, emit } = collect();
    const out = await runAgentStream({ candidateModes: ['gemini'], modelFor: () => 'gemini-3.8-flash', params: baseParams, signal: new AbortController().signal, emit });
    expect(events.length).toBe(60);
    expect(out.validationErrors.some(e => /cap reached/i.test(e))).toBe(true);
  });

  it('abort: stops consuming the provider stream and reports aborted', async () => {
    const ctl = new AbortController();
    let closed = false;
    mocks.streamGemini.mockImplementation(async function* () {
      try {
        yield { type: 'text', delta: 'a' };
        ctl.abort();
        yield { type: 'text', delta: 'b' };
        yield { type: 'text', delta: 'c' };
      } finally {
        closed = true;
      }
    });
    const { events, emit } = collect();
    const out = await runAgentStream({ candidateModes: ['gemini'], modelFor: () => 'm', params: baseParams, signal: ctl.signal, emit });
    expect(out.aborted).toBe(true);
    expect(closed).toBe(true);
    expect(events.map((e: any) => e.delta)).toEqual(['a']);
  });
});

// ── HTTP route ─────────────────────────────────────────────────────────────────────────────────
describe('POST /api/ai/generate-stream', () => {
  it('streams text, then calls, then done with telemetry (event order + SSE headers)', async () => {
    mocks.streamGemini.mockImplementation(() => gen<any>([
      { type: 'text', delta: 'Halo ' },
      { type: 'text', delta: 'dunia' },
      { type: 'functionCall', call: { name: 'render_mermaid', args: { title: 'Peta', code: 'mindmap\n  root((Peta))\n    A' } } },
      { type: 'usage', usage: { promptTokenCount: 12, candidatesTokenCount: 7 } }
    ]));
    const res = await postStream(baseBody());
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(res.headers.get('cache-control')).toContain('no-cache');
    expect(res.headers.get('x-ratelimit-limit')).toBe('30');
    const { events } = await readEvents(res);
    expect(events.map(e => e.type)).toEqual(['text', 'text', 'functionCall', 'done']);
    expect(events[2].call.name).toBe('render_mermaid');
    const done = events[3];
    expect(done.textResponse).toBe('Halo dunia');
    expect(done.functionCallCount).toBe(1);
    expect(done.streamed).toBe(true);
    expect(done.provider).toBe('gemini');
    expect(done.telemetry).toMatchObject({ id: 'tel_test' });
    expect(mocks.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ endpoint: '/api/ai/generate-stream', status: 'success', promptTokens: 12, outputTokens: 7 }));
  });

  it('forwards boardObservation / intent to the provider and keeps /generate params compatible', async () => {
    mocks.streamGemini.mockImplementation(() => gen<any>([{ type: 'text', delta: 'ok' }]));
    const obs = JSON.stringify({ v: 1, issues: [{ k: 'overlap', ids: ['a', 'b'] }] });
    const res = await postStream(baseBody({ intent: 'self_correct', boardObservation: obs }));
    await readEvents(res);
    const arg = mocks.streamGemini.mock.calls[0][0];
    expect(arg.intent).toBe('self_correct');
    expect(arg.boardObservation).toBe(obs);
    expect(arg.customKey).toBe('test-key-aistream');
  });

  it('rejects an invalid body with a plain 400 JSON (no stream opened)', async () => {
    const res = await postStream({ prompt: 123 });
    expect(res.status).toBe(400);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect((await res.json()).error).toBe('invalid_request');
    const tooLong = await postStream(baseBody({ boardObservation: 'x'.repeat(5000) }));
    expect(tooLong.status).toBe(400);
  });

  it('enforces the same API token as /generate', async () => {
    process.env.TRIDO_API_TOKEN = 'secret-token-value';
    const denied = await postStream(baseBody());
    expect(denied.status).toBe(401);
    mocks.streamGemini.mockImplementation(() => gen<any>([{ type: 'text', delta: 'ok' }]));
    const allowed = await postStream(baseBody(), { headers: { 'x-trido-token': 'secret-token-value' } });
    expect(allowed.status).toBe(200);
    await readEvents(allowed);
  });

  it('reports a provider failure as an in-stream error event with code + retryable', async () => {
    mocks.streamGemini.mockImplementation(() => gen<any>([() => { throw Object.assign(new Error('quota exceeded'), { status: 429 }); }]));
    const res = await postStream(baseBody());
    expect(res.status).toBe(200);
    const { events } = await readEvents(res);
    const last = events[events.length - 1];
    expect(last.type).toBe('error');
    expect(last.code).toBe('rate_limited');
    expect(last.retryable).toBe(true);
    expect(typeof last.error).toBe('string');
    expect(mocks.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' }));
  });

  it('falls back to one blocking call when the provider cannot stream', async () => {
    mocks.streamGemini.mockImplementation(() => gen<any>([() => { throw new StreamUnsupportedError(); }]));
    mocks.genGemini.mockResolvedValue({
      textResponse: 'Tanpa stream.',
      functionCalls: [{ name: 'spin_wheel', args: { title: 'Roda' } }],
      thought: '', validationErrors: [], usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 2 }
    });
    const res = await postStream(baseBody());
    const { events } = await readEvents(res);
    expect(events.map(e => e.type)).toEqual(['text', 'functionCall', 'done']);
    expect(events[2].streamed).toBe(false);
    expect(mocks.genGemini).toHaveBeenCalledTimes(1);
  });

  it('sends heartbeat comments while the upstream is quiet', async () => {
    process.env.TRIDO_STREAM_HEARTBEAT_MS = '25';
    mocks.streamGemini.mockImplementation(() => gen<any>([
      async () => { await sleep(160); },
      { type: 'text', delta: 'lambat' }
    ]));
    const res = await postStream(baseBody());
    const { text, events } = await readEvents(res);
    expect(text.startsWith(': connected')).toBe(true);
    expect((text.match(/: ping/g) || []).length).toBeGreaterThanOrEqual(2);
    expect(events.map(e => e.type)).toEqual(['text', 'done']);
  });

  it('aborts the upstream call when the client disconnects', async () => {
    let upstreamAborted = false;
    let generatorClosed = false;
    let started!: () => void;
    const startedP = new Promise<void>(r => (started = r));
    mocks.streamGemini.mockImplementation((params: any) => (async function* () {
      try {
        yield { type: 'text', delta: 'mulai' };
        started();
        await new Promise<void>(resolve => {
          if (params.signal.aborted) return resolve();
          params.signal.addEventListener('abort', () => { upstreamAborted = true; resolve(); }, { once: true });
        });
        yield { type: 'text', delta: 'tidak pernah terkirim' };
      } finally {
        generatorClosed = true;
      }
    })());

    const ctl = new AbortController();
    const res = await postStream(baseBody(), { signal: ctl.signal });
    const reader = res.body!.getReader();
    await reader.read(); // ": connected" comment (headers + first bytes arrived)
    await startedP;
    ctl.abort();
    await reader.cancel().catch(() => {});
    for (let i = 0; i < 40 && !generatorClosed; i++) await sleep(25);
    expect(upstreamAborted).toBe(true);
    expect(generatorClosed).toBe(true);
    // the aborted request is not recorded as a completed success
    expect(mocks.recordEvent).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'success' }));
  });

  it('is registered on the shared 30/min bucket (limit header identical to /generate)', async () => {
    mocks.genGemini.mockResolvedValue({ textResponse: 'x', functionCalls: [], thought: '', validationErrors: [] });
    const gres = await fetch(`${baseUrl}/api/ai/generate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(baseBody())
    });
    expect(gres.headers.get('x-ratelimit-limit')).toBe('30');
    await gres.text();
  });
});
