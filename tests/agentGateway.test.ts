import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildOpenAiUrl,
  buildUpstreamPayload,
  gatewayConfig,
  gatewayStatus,
  handleAgentChat,
  originAllowed,
  resetGatewayLimits,
  trialChoice,
} from '../server/agentGateway';

const ENV_KEYS = ['AGENT_GATEWAY', 'VERTEX_PROJECT_ID', 'AGENT_RATE_PER_MIN', 'AGENT_DAILY_PER_IP', 'AGENT_DAILY_GLOBAL', 'AGENT_MODEL', 'AGENT_ALLOWED_ORIGINS', 'AGENT_MAX_TOKENS'];
const saved: Record<string, string | undefined> = {};

const okBody = { messages: [{ role: 'user', content: 'halo' }], stream: false };
const token = async () => 'test-token';

/** A fetch that records what the gateway sent upstream. */
const fakeFetch = (reply: () => Response, calls: any[] = []) =>
  (async (url: any, init: any) => {
    calls.push({ url: String(url), init, body: JSON.parse(init.body) });
    return reply();
  }) as unknown as typeof fetch;

const jsonReply = () => new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 });

const run = (input: Partial<Parameters<typeof handleAgentChat>[0]>, f: typeof fetch, now = Date.now()) =>
  handleAgentChat({ ip: '1.1.1.1', origin: 'https://trido.vercel.app', host: 'trido.vercel.app', body: okBody, ...input }, f, now, token);

beforeEach(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  process.env.VERTEX_PROJECT_ID = 'test-project';
  delete process.env.AGENT_GATEWAY;
  resetGatewayLimits();
});
afterEach(() => {
  for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

describe('agent gateway: availability and origin', () => {
  it('is available when Vertex is configured, off with the kill switch', () => {
    expect(gatewayStatus().available).toBe(true);
    process.env.AGENT_GATEWAY = 'off';
    expect(gatewayStatus()).toEqual({ available: false, reason: 'disabled' });
  });

  it('reports not_configured without a Vertex project', () => {
    delete process.env.VERTEX_PROJECT_ID;
    delete process.env.GOOGLE_CLOUD_PROJECT;
    delete process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;
    delete process.env.GCP_SERVICE_ACCOUNT_KEY;
    delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
    expect(gatewayStatus().available).toBe(false);
  });

  it('allows the site itself and localhost, refuses other websites', () => {
    expect(originAllowed('https://trido.vercel.app', 'trido.vercel.app')).toBe(true);
    expect(originAllowed('http://localhost:3000', 'trido.vercel.app')).toBe(true);
    expect(originAllowed(undefined, 'trido.vercel.app')).toBe(true);
    expect(originAllowed('https://evil.example', 'trido.vercel.app')).toBe(false);
    expect(originAllowed('not a url', 'trido.vercel.app')).toBe(false);
    process.env.AGENT_ALLOWED_ORIGINS = 'https://partner.example';
    expect(originAllowed('https://partner.example', 'trido.vercel.app')).toBe(true);
  });
});

describe('agent gateway: request shaping', () => {
  it('forwards only allowlisted fields and caps output size', () => {
    const built = buildUpstreamPayload({
      messages: [{ role: 'user', content: 'x' }],
      model: 'gpt-evil', max_tokens: 999999, temperature: 7, stream: true,
      tools: [{ type: 'function', function: { name: 't' } }], user: 'someone', n: 50, logit_bias: { a: 1 },
    });
    expect(built.ok).toBe(true);
    if (built.ok) {
      expect(Object.keys(built.payload).sort()).toEqual(['max_tokens', 'messages', 'reasoning_effort', 'stream', 'stream_options', 'temperature', 'tools']);
      expect(built.payload.max_tokens).toBe(gatewayConfig().maxOutputTokens);
      expect(built.payload.temperature).toBe(1);
      expect(built.stream).toBe(true);
    }
  });

  it.each([
    ['null', null],
    ['no messages', { messages: [] }],
    ['bad role', { messages: [{ role: 'root', content: 'x' }] }],
    ['too many tools', { messages: [{ role: 'user', content: 'x' }], tools: new Array(41).fill({}) }],
    ['too large', { messages: [{ role: 'user', content: 'x'.repeat(310_000) }] }],
  ])('refuses %s', (_name, body) => {
    expect(buildUpstreamPayload(body).ok).toBe(false);
  });

  it('builds the Vertex OpenAI endpoint and rejects unsafe identifiers', () => {
    expect(buildOpenAiUrl('my-proj', 'global')).toBe('https://aiplatform.googleapis.com/v1/projects/my-proj/locations/global/endpoints/openapi/chat/completions');
    expect(buildOpenAiUrl('my-proj', 'us-central1')).toContain('https://us-central1-aiplatform.googleapis.com/');
    expect(() => buildOpenAiUrl('bad/../proj', 'global')).toThrow();
  });
});

describe('agent gateway: handling', () => {
  it('sends the server-chosen model upstream with the server token, ignoring the client model', async () => {
    const calls: any[] = [];
    const res = await run({ body: { ...okBody, model: 'gpt-evil' } }, fakeFetch(jsonReply, calls));
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].body.model).toBe(`google/${gatewayConfig().model}`);
    expect(calls[0].init.headers.Authorization).toBe('Bearer test-token');
    expect(calls[0].url).toContain('/projects/test-project/');
  });

  it('refuses other websites before any upstream call', async () => {
    const calls: any[] = [];
    const res = await run({ origin: 'https://evil.example' }, fakeFetch(jsonReply, calls));
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('answers 503 when disabled, and 400 for a bad body, without upstream calls', async () => {
    const calls: any[] = [];
    process.env.AGENT_GATEWAY = 'off';
    expect((await run({}, fakeFetch(jsonReply, calls))).status).toBe(503);
    delete process.env.AGENT_GATEWAY;
    expect((await run({ body: { messages: 'nope' } }, fakeFetch(jsonReply, calls))).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('limits calls per minute per client, with Retry-After', async () => {
    process.env.AGENT_RATE_PER_MIN = '2';
    const f = fakeFetch(jsonReply);
    const t = 1_700_000_000_000;
    expect((await run({}, f, t)).status).toBe(200);
    expect((await run({}, f, t + 1)).status).toBe(200);
    const third = await run({}, f, t + 2);
    expect(third.status).toBe(429);
    expect(Number(third.headers['Retry-After'])).toBeGreaterThan(0);
    // Another client is not affected, and the first can go again after the window.
    expect((await run({ ip: '2.2.2.2' }, f, t + 3)).status).toBe(200);
    expect((await run({}, f, t + 61_000)).status).toBe(200);
  });

  it('limits calls per day per client, and for everyone', async () => {
    process.env.AGENT_DAILY_PER_IP = '2';
    process.env.AGENT_RATE_PER_MIN = '100';
    const f = fakeFetch(jsonReply);
    const t = 1_700_000_000_000;
    await run({}, f, t); await run({}, f, t + 1000);
    const blocked = await run({}, f, t + 2000);
    expect(blocked.status).toBe(429);
    expect(String(blocked.body)).toContain('daily_limit');

    resetGatewayLimits();
    process.env.AGENT_DAILY_PER_IP = '100';
    process.env.AGENT_DAILY_GLOBAL = '3';
    for (const ip of ['a', 'b', 'c']) expect((await run({ ip }, f, t)).status).toBe(200);
    const global = await run({ ip: 'd' }, f, t);
    expect(global.status).toBe(429);
    expect(String(global.body)).toContain('global_daily_limit');
    // The next day the global counter starts again.
    expect((await run({ ip: 'e' }, f, t + 24 * 3600_000)).status).toBe(200);
  });

  it('hides the provider error body and does not leak the project', async () => {
    const f = fakeFetch(() => new Response(JSON.stringify({ error: { message: 'Project gemma4good-123 forbidden' } }), { status: 403 }));
    const res = await run({}, f);
    expect(res.status).toBe(400);
    expect(String(res.body)).not.toContain('gemma4good');
    expect(String(res.body)).not.toContain('forbidden');
  });

  it('maps upstream 429 and 5xx, and a thrown fetch, to retryable errors', async () => {
    expect((await run({}, fakeFetch(() => new Response('{}', { status: 429 })))).status).toBe(429);
    resetGatewayLimits();
    expect((await run({}, fakeFetch(() => new Response('{}', { status: 500 })))).status).toBe(502);
    resetGatewayLimits();
    const boom = (async () => { throw new Error('secret network detail'); }) as unknown as typeof fetch;
    const res = await run({}, boom);
    expect(res.status).toBe(502);
    expect(String(res.body)).not.toContain('secret');
  });

  it('streams the upstream body for stream requests', async () => {
    const sse = new Response('data: {"choices":[]}\n\ndata: [DONE]\n\n', { status: 200 });
    const res = await run({ body: { ...okBody, stream: true } }, fakeFetch(() => sse));
    expect(res.status).toBe(200);
    expect(res.headers['Content-Type']).toContain('text/event-stream');
    expect(typeof res.body).not.toBe('string');
  });
});

describe('model thinking time', () => {
  it('asks the model for low reasoning by default, so a call stays under the function limit', () => {
    const r: any = buildUpstreamPayload({ messages: [{ role: 'user', content: 'hai' }] }, gatewayConfig());
    expect(r.ok).toBe(true);
    expect(r.payload.reasoning_effort).toBe('low');
  });
});

describe('trial model choice', () => {
  it('accepts only the offered models and efforts', () => {
    expect(trialChoice('a=1; trido_ai=gemini-4-hydrogen:medium')).toEqual({ model: 'gemini-4-hydrogen', effort: 'medium' });
    expect(trialChoice('trido_ai=gemini-3.5-flash-lite:')).toEqual({ model: 'gemini-3.5-flash-lite', effort: undefined });
    expect(trialChoice('trido_ai=gemini-2.5-pro:high')).toEqual({ model: undefined, effort: undefined });
    expect(trialChoice('trido_ai=../../secret:low')).toEqual({ model: undefined, effort: 'low' });
    expect(trialChoice(undefined)).toEqual({});
  });
});
