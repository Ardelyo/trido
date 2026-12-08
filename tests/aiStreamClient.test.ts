import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiServiceError, generateStream, isStreamingEnabled } from '../services/aiService';
import type { GenerateParams } from '../services/aiService';
import { formatSseData } from '../utils/sseParser';

const params: GenerateParams = {
  prompt: 'buat timer',
  canvasImageBase64: '',
  canvasObjects: [],
  viewport: { width: 1920, height: 1080 }
};

const sseResponse = (pieces: string[], status = 200) => {
  const enc = new TextEncoder();
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(c) { if (i < pieces.length) c.enqueue(enc.encode(pieces[i++])); else c.close(); }
  });
  return new Response(body, { status, headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
};

const wire = (...events: unknown[]) => events.map(formatSseData).join('');
const split = (text: string, size: number) => text.match(new RegExp(`[\\s\\S]{1,${size}}`, 'g')) || [];

const originalFetch = globalThis.fetch;
beforeEach(() => {
  localStorage.removeItem('trido_stream');
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('generateStream (client)', () => {
  it('dispatches text deltas and function calls in order, then done; final server text wins', async () => {
    const text = wire(
      { type: 'text', delta: 'Halo ' },
      { type: 'functionCall', call: { name: 'add_component', args: { componentType: 'TIMER' } } },
      { type: 'text', delta: 'dunia {"x":1}' },
      { type: 'done', textResponse: 'Halo dunia', functionCallCount: 1, validationErrors: [], streamed: true, telemetry: { id: 't1', totalTokens: 9 }, model: 'm', provider: 'gemini' }
    );
    const fetchMock = vi.fn(async () => sseResponse(split(text, 7))); // tiny chunks
    globalThis.fetch = fetchMock as any;

    const order: string[] = [];
    const res = await generateStream(params, {
      onText: (d, full) => order.push(`text:${d}|${full}`),
      onFunctionCall: c => order.push(`call:${c.name}`),
      onDone: d => order.push(`done:${d.textResponse}`)
    });

    expect(order).toEqual(['text:Halo |Halo ', 'call:add_component', 'text:dunia {"x":1}|Halo dunia {"x":1}', 'done:Halo dunia']);
    expect(res.textResponse).toBe('Halo dunia');
    expect(res.functionCalls).toEqual([{ name: 'add_component', args: { componentType: 'TIMER' } }]);
    expect(res.telemetry).toMatchObject({ id: 't1' });
    expect(res.streamed).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/api\/ai\/generate-stream$/);
    expect((init.headers as Record<string, string>).Accept).toBe('text/event-stream');
    expect(JSON.parse(String(init.body)).prompt).toBe('buat timer');
  });

  it('sends intent and boardObservation for the self-correction request', async () => {
    const fetchMock = vi.fn(async () => sseResponse([wire({ type: 'done', textResponse: '' })]));
    globalThis.fetch = fetchMock as any;
    await generateStream({ ...params, intent: 'self_correct', boardObservation: '{"v":1}' });
    const body = JSON.parse(String((fetchMock.mock.calls[0] as any)[1].body));
    expect(body.intent).toBe('self_correct');
    expect(body.boardObservation).toBe('{"v":1}');
  });

  it('ignores heartbeats and malformed events', async () => {
    globalThis.fetch = vi.fn(async () => sseResponse([
      ': connected\n\n', ': ping\n\n', 'data: {not json}\n\n',
      wire({ type: 'text', delta: 'ok' }, { type: 'done', textResponse: 'ok' })
    ])) as any;
    const got: string[] = [];
    const res = await generateStream(params, { onText: d => got.push(d) });
    expect(got).toEqual(['ok']);
    expect(res.textResponse).toBe('ok');
  });

  it('falls back to the blocking /generate when the endpoint does not exist (404)', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      String(url).endsWith('/generate-stream')
        ? new Response('Not found', { status: 404 })
        : new Response(JSON.stringify({ textResponse: 'tanpa stream', functionCalls: [{ name: 'spin_wheel', args: {} }], telemetry: { id: 't2' } }), { status: 200, headers: { 'content-type': 'application/json' } })
    );
    globalThis.fetch = fetchMock as any;
    const events: string[] = [];
    const res = await generateStream(params, {
      onText: d => events.push(`text:${d}`), onFunctionCall: c => events.push(`call:${c.name}`), onDone: () => events.push('done')
    });
    expect(events).toEqual(['text:tanpa stream', 'call:spin_wheel', 'done']);
    expect(res.streamed).toBe(false);
    expect(fetchMock.mock.calls.map(c => String(c[0]).split('/').pop())).toEqual(['generate-stream', 'generate']);
  });

  it('falls back when a 200 response is not an event stream (e.g. an HTML shell)', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      String(url).endsWith('/generate-stream')
        ? new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } })
        : new Response(JSON.stringify({ textResponse: 'ok', functionCalls: [] }), { status: 200, headers: { 'content-type': 'application/json' } })
    );
    globalThis.fetch = fetchMock as any;
    const res = await generateStream(params);
    expect(res.streamed).toBe(false);
    expect(res.textResponse).toBe('ok');
  });

  it('rejects with an AiServiceError when the stream fails before any output', async () => {
    globalThis.fetch = vi.fn(async () => sseResponse([wire({ type: 'error', error: 'Kunci tidak valid', code: 'invalid_key', retryable: false })])) as any;
    const onError = vi.fn();
    await expect(generateStream(params, { onError })).rejects.toMatchObject({ name: 'AiServiceError', code: 'invalid_key', retryable: false });
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('resolves with the partial result when the stream breaks AFTER output arrived (never replays the request)', async () => {
    const fetchMock = vi.fn(async () => sseResponse([
      wire({ type: 'text', delta: 'sebagian' }, { type: 'functionCall', call: { name: 'spin_wheel', args: {} } },
        { type: 'error', error: 'putus', code: 'server_error', retryable: true })
    ]));
    globalThis.fetch = fetchMock as any;
    const calls: string[] = [];
    const res = await generateStream(params, { onFunctionCall: c => calls.push(c.name) });
    expect(res.error).toBeInstanceOf(AiServiceError);
    expect(res.textResponse).toBe('sebagian');
    expect(calls).toEqual(['spin_wheel']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('treats a connection that ends without a done event as an error', async () => {
    globalThis.fetch = vi.fn(async () => sseResponse([wire({ type: 'text', delta: 'x' })])) as any;
    const res = await generateStream(params);
    expect(res.error?.code).toBe('no_internet');
    expect(res.textResponse).toBe('x');
  });

  it('retries a retryable HTTP failure that happens before the stream starts', async () => {
    let n = 0;
    globalThis.fetch = vi.fn(async () => {
      n++;
      if (n === 1) return new Response(JSON.stringify({ error: 'sibuk', code: 'server_error', retryable: true }), { status: 503, headers: { 'content-type': 'application/json' } });
      return sseResponse([wire({ type: 'text', delta: 'berhasil' }, { type: 'done', textResponse: 'berhasil' })]);
    }) as any;
    const res = await generateStream(params);
    expect(n).toBe(2);
    expect(res.textResponse).toBe('berhasil');
  });

  it('does not retry non-retryable HTTP errors (401)', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: 'Token API tidak valid.', code: 'unauthorized', retryable: false }), { status: 401, headers: { 'content-type': 'application/json' } }));
    globalThis.fetch = fetchMock as any;
    await expect(generateStream(params)).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('abort: rejects with AbortError, stops reading and never calls handlers afterwards', async () => {
    let cancelled = false;
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(enc.encode(wire({ type: 'text', delta: 'a' }))); },
      cancel() { cancelled = true; }
    });
    globalThis.fetch = vi.fn(async (_u: string, init: RequestInit) => {
      init.signal?.addEventListener('abort', () => { /* real fetch would error the body; the reader below sees cancel */ });
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }) as any;
    const ctl = new AbortController();
    const seen: string[] = [];
    const p = generateStream(params, {
      onText: d => { seen.push(d); ctl.abort(); }
    }, ctl.signal);
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(seen).toEqual(['a']);
    // the reader is released once the generator is done
    await new Promise(r => setTimeout(r, 10));
    expect(cancelled).toBe(true);
  });

  it('an already-aborted signal never hits the network', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as any;
    const ctl = new AbortController();
    ctl.abort();
    await expect(generateStream(params, {}, ctl.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('streaming opt-out', () => {
  it('is on by default and off with localStorage trido_stream=0', () => {
    expect(isStreamingEnabled()).toBe(true);
    localStorage.setItem('trido_stream', '0');
    expect(isStreamingEnabled()).toBe(false);
    localStorage.setItem('trido_stream', '1');
    expect(isStreamingEnabled()).toBe(true);
  });
});
