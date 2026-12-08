// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Provider streaming with mocked SDK / fetch: NEVER touches a live endpoint.
const mocks = vi.hoisted(() => ({
  generateContentStream: vi.fn(),
  generateContent: vi.fn(),
  getAccessToken: vi.fn(async () => ({ token: 'test-token' }))
}));

vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    models = { generateContentStream: mocks.generateContentStream, generateContent: mocks.generateContent };
  },
  FunctionCallingConfigMode: { AUTO: 'AUTO' }
}));
vi.mock('google-auth-library', () => ({
  GoogleAuth: class {
    async getClient() { return { getAccessToken: mocks.getAccessToken }; }
  }
}));

import { streamAgentActionsGemini } from '../server/geminiAdapter';
import { streamAgentActionsVertex } from '../server/vertexAdapter';
import { streamAgentActionsOllama } from '../server/ollamaAdapter';
import { StreamUnsupportedError } from '../server/aiStreamTypes';
import type { AgentGenerateParams, ProviderStreamEvent } from '../server/aiStreamTypes';
import { SELF_CORRECT_TOOL_NAMES } from '../server/aiTools';

const baseParams = (extra: Partial<AgentGenerateParams> = {}): AgentGenerateParams => ({
  prompt: 'buat timer 5 menit',
  canvasImageBase64: '',
  canvasObjects: [],
  viewport: { width: 1920, height: 1080 },
  history: [],
  domElements: {},
  ...extra
});

const drain = async (g: AsyncGenerator<ProviderStreamEvent>) => {
  const out: ProviderStreamEvent[] = [];
  for await (const ev of g) out.push(ev);
  return out;
};

const textStream = (chunks: string[], onCancel?: () => void) => {
  const enc = new TextEncoder();
  let i = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < chunks.length) controller.enqueue(enc.encode(chunks[i++]));
      else controller.close();
    },
    cancel() { onCancel?.(); }
  });
};

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('Gemini streaming adapter', () => {
  beforeEach(() => {
    mocks.generateContentStream.mockReset();
  });

  it('maps SDK chunks to text / thought / functionCall / usage events', async () => {
    mocks.generateContentStream.mockResolvedValue((async function* () {
      yield { candidates: [{ content: { parts: [{ text: 'Merenung', thought: true }] } }] };
      yield { candidates: [{ content: { parts: [{ text: 'Halo ' }] } }] };
      yield { candidates: [{ content: { parts: [{ text: 'kelas!' }, { functionCall: { name: 'add_component', args: { componentType: 'TIMER', gridPosition: 'CENTER' } } }] } }] };
      yield { candidates: [{ content: { parts: [{ functionCall: { name: 'spin_wheel', args: { title: 'R' } } }] } }], usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 4 } };
    })());
    const events = await drain(streamAgentActionsGemini({ ...baseParams(), customKey: 'k' }));
    expect(events).toEqual([
      { type: 'thought', delta: 'Merenung' },
      { type: 'text', delta: 'Halo ' },
      { type: 'text', delta: 'kelas!' },
      { type: 'functionCall', call: { name: 'add_component', args: { componentType: 'TIMER', gridPosition: 'CENTER' } } },
      { type: 'functionCall', call: { name: 'spin_wheel', args: { title: 'R' } } },
      { type: 'usage', usage: { promptTokenCount: 9, candidatesTokenCount: 4 } }
    ]);
    const req = mocks.generateContentStream.mock.calls[0][0];
    expect(req.model).toBe('gemini-3.8-flash');
    expect(req.config.abortSignal).toBeInstanceOf(AbortSignal);
    expect(req.contents[req.contents.length - 1].parts.some((p: any) => /buat timer/.test(p.text || ''))).toBe(true);
  });

  it('allow-lists the client model id', async () => {
    mocks.generateContentStream.mockResolvedValue((async function* () { /* empty */ })());
    await drain(streamAgentActionsGemini({ ...baseParams({ model: '../../evil' }) }));
    expect(mocks.generateContentStream.mock.calls[0][0].model).toBe('gemini-3.8-flash');
  });

  it('self_correct: restricted tool list + instruction block prepended to the system prompt', async () => {
    mocks.generateContentStream.mockResolvedValue((async function* () { /* empty */ })());
    await drain(streamAgentActionsGemini(baseParams({ intent: 'self_correct', boardObservation: '{"v":1,"issues":[]}' })));
    const cfg = mocks.generateContentStream.mock.calls[0][0].config;
    const names = cfg.tools[0].functionDeclarations.map((t: any) => t.name).sort();
    expect(names).toEqual([...SELF_CORRECT_TOOL_NAMES].sort());
    expect(cfg.systemInstruction.startsWith('## SELF-CORRECTION MODE')).toBe(true);
    expect(cfg.systemInstruction).toContain('You are fixing layout problems listed below.');
    expect(cfg.systemInstruction).toContain('"v":1');
  });

  it('propagates SDK failures (the route decides about retry / fallback)', async () => {
    mocks.generateContentStream.mockRejectedValue(Object.assign(new Error('quota'), { status: 429 }));
    await expect(drain(streamAgentActionsGemini(baseParams()))).rejects.toMatchObject({ status: 429 });
  });
});

describe('Vertex streaming adapter (REST :streamGenerateContent?alt=sse)', () => {
  beforeEach(() => {
    process.env.VERTEX_PROJECT_ID = 'proj-test';
    process.env.VERTEX_LOCATION = 'us-central1';
    delete process.env.VERTEX_MODEL;
  });

  it('builds the SSE URL with the shared allowlist/URL builder and parses chunked SSE', async () => {
    const chunk1 = { candidates: [{ content: { parts: [{ text: 'Sia' }] } }] };
    const chunk2 = { candidates: [{ content: { parts: [{ text: 'p!' }, { functionCall: { name: 'plot_math_function', args: { type: 'QUADRATIC', a: 1, b: 0, c: -4 } } }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3 } };
    const wire = `data: ${JSON.stringify(chunk1)}\r\n\r\ndata: ${JSON.stringify(chunk2)}\r\n\r\n`;
    // split mid-event, mid-CRLF
    const cut = [7, wire.length >> 1, wire.length - 3];
    const pieces = [wire.slice(0, cut[0]), wire.slice(cut[0], cut[1]), wire.slice(cut[1], cut[2]), wire.slice(cut[2])];
    const fetchMock = vi.fn(async () => new Response(textStream(pieces), { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    globalThis.fetch = fetchMock as any;

    const events = await drain(streamAgentActionsVertex(baseParams()));
    expect(events).toEqual([
      { type: 'text', delta: 'Sia' },
      { type: 'text', delta: 'p!' },
      { type: 'functionCall', call: { name: 'plot_math_function', args: { type: 'QUADRATIC', a: 1, b: 0, c: -4 } } },
      { type: 'usage', usage: { promptTokenCount: 5, candidatesTokenCount: 3 } }
    ]);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://us-central1-aiplatform.googleapis.com/v1/projects/proj-test/locations/us-central1/publishers/google/models/gemini-3.8-flash:streamGenerateContent?alt=sse');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-token');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(String(init.body));
    expect(body.tools[0].functionDeclarations.length).toBeGreaterThan(10);
  });

  it('rejects a path-traversal model override (URL builder allowlist still applies)', async () => {
    globalThis.fetch = vi.fn(async () => new Response(textStream([]), { status: 200 })) as any;
    // sanitizeModelId falls back to the default model rather than putting "../" in the URL
    await drain(streamAgentActionsVertex(baseParams({ model: '../../x' })));
    const url = String((globalThis.fetch as any).mock.calls[0][0]);
    expect(url).not.toContain('..');
    expect(url).toContain('/models/gemini-3.8-flash:streamGenerateContent');
  });

  it('surfaces HTTP errors with status (array-wrapped Vertex error body)', async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify([{ error: { code: 429, message: 'Resource exhausted' } }]), { status: 429, headers: { 'content-type': 'application/json' } })) as any;
    await expect(drain(streamAgentActionsVertex(baseParams()))).rejects.toMatchObject({ status: 429, message: 'Resource exhausted' });
  });

  it('surfaces an error object that arrives inside the stream', async () => {
    const wire = `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'a' }] } }] })}\n\ndata: ${JSON.stringify({ error: { code: 503, message: 'overloaded' } })}\n\n`;
    globalThis.fetch = vi.fn(async () => new Response(textStream([wire]), { status: 200 })) as any;
    const seen: ProviderStreamEvent[] = [];
    await expect((async () => { for await (const e of streamAgentActionsVertex(baseParams())) seen.push(e); })()).rejects.toMatchObject({ status: 503 });
    expect(seen).toEqual([{ type: 'text', delta: 'a' }]);
  });

  it('cancels the HTTP body when the consumer stops early (client disconnect)', async () => {
    let cancelled = false;
    const wire = `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'x' }] } }] })}\n\n`;
    // never-ending upstream: keeps producing events until cancelled
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) { controller.enqueue(new TextEncoder().encode(wire)); },
      cancel() { cancelled = true; }
    });
    globalThis.fetch = vi.fn(async () => new Response(endless, { status: 200 })) as any;
    const g = streamAgentActionsVertex(baseParams());
    const first = await g.next();
    expect(first.value).toEqual({ type: 'text', delta: 'x' });
    await g.return(undefined);
    expect(cancelled).toBe(true);
  });

  it('self_correct request body carries the restricted tools and the instruction block', async () => {
    globalThis.fetch = vi.fn(async () => new Response(textStream([]), { status: 200 })) as any;
    await drain(streamAgentActionsVertex(baseParams({ intent: 'self_correct', boardObservation: '{"v":1}' })));
    const body = JSON.parse(String(((globalThis.fetch as any).mock.calls[0] as any)[1].body));
    expect(body.tools[0].functionDeclarations.map((t: any) => t.name).sort()).toEqual([...SELF_CORRECT_TOOL_NAMES].sort());
    expect(body.systemInstruction.parts[0].text.startsWith('## SELF-CORRECTION MODE')).toBe(true);
  });
});

describe('Ollama streaming adapter (/api/chat NDJSON)', () => {
  const ndjson = (objs: unknown[]) => objs.map(o => JSON.stringify(o)).join('\n') + '\n';
  const mockFetchWith = (chunks: string[], init: ResponseInit = { status: 200 }) => {
    const fn = vi.fn(async () => new Response(textStream(chunks), init));
    globalThis.fetch = fn as any;
    return fn;
  };

  it('streams text deltas and native tool_calls, then usage', async () => {
    const wire = ndjson([
      { message: { role: 'assistant', content: 'Baik, ' }, done: false },
      { message: { role: 'assistant', content: 'saya buat.' }, done: false },
      { message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'add_component', arguments: { componentType: 'TIMER', configJson: '{"seconds":300}' } } }] }, done: false },
      { message: { role: 'assistant', content: '' }, done: true, prompt_eval_count: 40, eval_count: 12 }
    ]);
    // split inside a JSON line
    const fetchMock = mockFetchWith([wire.slice(0, 30), wire.slice(30, 200), wire.slice(200)]);
    const events = await drain(streamAgentActionsOllama({ ...baseParams({ model: 'gemma4:e2b' }) }));
    expect(events).toEqual([
      { type: 'text', delta: 'Baik, ' },
      { type: 'text', delta: 'saya buat.' },
      { type: 'functionCall', call: { name: 'add_component', args: { componentType: 'TIMER', configJson: '{"seconds":300}' } } },
      { type: 'usage', usage: { promptTokenCount: 40, candidatesTokenCount: 12, totalTokenCount: 52 } }
    ]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/api\/chat$/);
    const body = JSON.parse(String(init.body));
    expect(body.stream).toBe(true);
    expect(body.tools.length).toBeGreaterThan(10);
  });

  it('parses stringified tool arguments leniently', async () => {
    mockFetchWith([ndjson([
      { message: { content: '', tool_calls: [{ function: { name: 'spin_wheel', arguments: '{"title": "Roda",}' } }] }, done: true }
    ])]);
    const events = await drain(streamAgentActionsOllama(baseParams()));
    expect(events[0]).toEqual({ type: 'functionCall', call: { name: 'spin_wheel', args: { title: 'Roda' } } });
  });

  it('hides <think> reasoning from the text stream', async () => {
    mockFetchWith([ndjson([
      { message: { content: '<think>hmm ' }, done: false },
      { message: { content: 'ya</think>Jawaban' }, done: false },
      { message: { content: ' akhir' }, done: true }
    ])]);
    const events = await drain(streamAgentActionsOllama(baseParams()));
    const text = events.filter(e => e.type === 'text').map((e: any) => e.delta).join('');
    expect(text).toBe('Jawaban akhir');
    expect(events.some(e => e.type === 'thought')).toBe(true);
  });

  it('buffers a raw-JSON answer and extracts the tool calls at the end (no JSON flashes in chat)', async () => {
    const json = '```json\n{"textResponse":"Ini timernya","functionCalls":[{"name":"add_component","args":{"componentType":"TIMER"}}]}\n```';
    mockFetchWith([ndjson([
      { message: { content: json.slice(0, 20) }, done: false },
      { message: { content: json.slice(20) }, done: true }
    ])]);
    const events = await drain(streamAgentActionsOllama(baseParams()));
    expect(events.filter(e => e.type === 'text')).toEqual([]);
    expect(events).toContainEqual({ type: 'functionCall', call: { name: 'add_component', args: { componentType: 'TIMER' } } });
    expect(events).toContainEqual({ type: 'final', textResponse: 'Ini timernya' });
  });

  it('models without tool support -> StreamUnsupportedError (route falls back to one blocking call)', async () => {
    mockFetchWith([JSON.stringify({ error: 'registry.ollama.ai/library/gemma2:2b does not support tools' })], { status: 400 });
    await expect(drain(streamAgentActionsOllama(baseParams()))).rejects.toBeInstanceOf(StreamUnsupportedError);
  });

  it('other HTTP / in-stream errors are plain errors', async () => {
    mockFetchWith([JSON.stringify({ error: 'model not found' })], { status: 404 });
    await expect(drain(streamAgentActionsOllama(baseParams()))).rejects.toThrow(/model not found/);
    mockFetchWith([ndjson([{ message: { content: 'a' } }, { error: 'out of memory' }])]);
    await expect(drain(streamAgentActionsOllama(baseParams()))).rejects.toThrow(/out of memory/);
  });
});
