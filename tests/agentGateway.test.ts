// @vitest-environment node
/**
 * The default-AI gateway. Google is always a pretend fetch here: no test reaches a real API.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  buildUpstreamPayload,
  buildVertexRequest,
  CLASSROOM_RULE,
  gatewayConfig,
  gatewayStatus,
  handleAgentChat,
  originAllowed,
  resetGatewayLimits,
  trialChoice,
  WRITER_ROLES,
} from '../server/agentGateway';
import { cleanMessages, NO_SIGNATURE, usageFrom } from '../server/geminiWire';
import { SERVER_AI_MODELS } from '../constants';

const NOW = Date.parse('2027-01-05T10:00:00Z');
const savedEnv = { ...process.env };
beforeEach(() => {
  for (const key of Object.keys(process.env)) if (/^(AGENT_|GCP_|GOOGLE_|VERTEX_|VERCEL)/.test(key)) delete process.env[key];
  process.env.VERTEX_PROJECT_ID = 'demo-project';
  process.env.GCP_WORKLOAD_PROVIDER = '//iam.googleapis.com/projects/1/locations/global/workloadIdentityPools/p/providers/v';
  process.env.GCP_SERVICE_ACCOUNT = 'web@demo-project.iam.gserviceaccount.com';
  resetGatewayLimits();
});
afterAll(() => { process.env = savedEnv; });

const ask = { messages: [{ role: 'system', content: 'You help.' }, { role: 'user', content: 'hai' }] };

interface Sent { url: string; body: any; headers: Headers }
const completion = (message: object, finish = 'stop', usage = { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1200 }) =>
  ({ id: 'c1', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', ...message }, finish_reason: finish }], usage });

const sse = (chunks: object[], end = true) =>
  new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + (end ? 'data: [DONE]\n\n' : ''), { headers: { 'content-type': 'text/event-stream' } });

/** A pretend Google: sign-in, the model, and the counter database. */
function google(reply: (body: any) => Response = () => Response.json(completion({ content: 'Halo!' }))) {
  const sent: Sent[] = [];
  const counters = new Map<string, number>();
  const fetchImpl = (async (url: any, init: any) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (u.startsWith('https://sts.googleapis.com')) return Response.json({ access_token: 'federated' });
    if (u.startsWith('https://iamcredentials.googleapis.com')) return Response.json({ accessToken: 'lent', expireTime: '2099-01-01T00:00:00Z' });
    if (u.startsWith('https://firestore.googleapis.com')) {
      return Response.json({ writeResults: body.writes.map((w: any) => {
        const name = w.update.name as string;
        const total = (counters.get(name) ?? 0) + Number(w.updateTransforms[0].increment.integerValue);
        counters.set(name, total);
        return { transformResults: [{ integerValue: String(total) }] };
      }) });
    }
    sent.push({ url: u, body, headers: new Headers(init.headers) });
    return reply(body);
  }) as typeof fetch;
  const spent = () => [...counters.entries()].find(([k]) => k.includes('/usage/all-'))?.[1] ?? 0;
  return { sent, counters, fetchImpl, spent };
}

const run = (input: Partial<Parameters<typeof handleAgentChat>[0]>, f: typeof fetch, now = NOW) =>
  handleAgentChat({ ip: '1.1.1.1', origin: 'https://trido.vercel.app', host: 'trido.vercel.app', oidcToken: 'vercel-jwt', body: ask, ...input }, f, now);

const readStream = async (result: { body: unknown }) => {
  const text = await new Response(result.body as ReadableStream).text();
  const chunks = text.split('\n\n').filter((l) => l.startsWith('data: {')).map((l) => JSON.parse(l.slice(6)));
  const deltas = chunks.flatMap((c) => c.choices.map((x: any) => x.delta));
  return {
    text,
    content: deltas.map((d) => d.content ?? '').join(''),
    calls: deltas.flatMap((d) => d.tool_calls ?? []),
  };
};

const errorOf = (result: { body: unknown }) => JSON.parse(String(result.body)).error;

describe('who may use it', () => {
  it('needs a project and the switch on', () => {
    expect(gatewayStatus()).toEqual({ available: true });
    process.env.AGENT_GATEWAY = 'off';
    expect(gatewayStatus()).toEqual({ available: false, reason: 'disabled' });
    delete process.env.AGENT_GATEWAY;
    delete process.env.VERTEX_PROJECT_ID;
    expect(gatewayStatus()).toEqual({ available: false, reason: 'not_configured' });
  });

  it('stays off on the hosted site without a shared budget', () => {
    process.env.VERCEL = '1';
    expect(gatewayStatus()).toEqual({ available: false, reason: 'not_configured' });
    process.env.AGENT_BUDGET_DB = 'limits';
    expect(gatewayStatus()).toEqual({ available: true });
  });

  it('accepts its own origin and local development, nothing else', () => {
    expect(originAllowed('https://trido.vercel.app', 'trido.vercel.app')).toBe(true);
    expect(originAllowed('http://localhost:5173', 'localhost:3000')).toBe(true);
    expect(originAllowed('https://evil.example', 'trido.vercel.app')).toBe(false);
    expect(originAllowed(undefined, 'localhost:3000')).toBe(true);
    process.env.VERCEL = '1';
    expect(originAllowed(undefined, 'trido.vercel.app')).toBe(false);
  });

  it('sends nothing when off, foreign or malformed', async () => {
    const { sent, fetchImpl } = google();
    expect((await run({ origin: 'https://evil.example' }, fetchImpl)).status).toBe(403);
    expect((await run({ body: { messages: [] } }, fetchImpl)).status).toBe(400);
    expect((await run({ body: { messages: [{ role: 'system', content: 'x' }] } }, fetchImpl)).status).toBe(400);
    process.env.AGENT_GATEWAY = 'off';
    expect((await run({}, fetchImpl)).status).toBe(503);
    expect(sent).toHaveLength(0);
  });

  it('limits calls per minute', async () => {
    const { fetchImpl } = google();
    process.env.AGENT_RATE_PER_MIN = '2';
    for (let i = 0; i < 2; i++) expect((await run({}, fetchImpl)).status).toBe(200);
    expect(errorOf(await run({}, fetchImpl)).code).toBe('rate_limited');
  });

  it('defaults to two dollars a day and an eighth of it per visitor', () => {
    expect(gatewayConfig()).toMatchObject({ dailyUsd: 2, clientDailyUsd: 0.25 });
  });
});

describe('the daily budget', () => {
  beforeEach(() => { process.env.AGENT_BUDGET_DB = 'limits'; });

  it('counts what a call really cost, thinking included', async () => {
    const { fetchImpl, spent } = google();
    await run({}, fetchImpl);
    // 1000 input at $0.30/M and 200 output (total minus prompt) at $2.50/M, in millionths.
    expect(spent()).toBe(800);
  });

  it('stops one visitor at their share and the site at its cap, before calling the model', async () => {
    process.env.AGENT_DAILY_USD = '0.05';
    process.env.AGENT_CLIENT_DAILY_USD = '0.022';
    const big = () => Response.json(completion({ content: 'x' }, 'stop', { prompt_tokens: 0, completion_tokens: 8000, total_tokens: 8000 }));
    const { sent, fetchImpl } = google(big); // 8000 out at $2.50/M = $0.02 a call
    expect((await run({}, fetchImpl)).status).toBe(200);
    expect(errorOf(await run({}, fetchImpl)).code).toBe('daily_limit');
    expect((await run({ ip: '2.2.2.2' }, fetchImpl)).status).toBe(200);
    expect(errorOf(await run({ ip: '3.3.3.3' }, fetchImpl)).code).toBe('global_daily_limit');
    expect(sent).toHaveLength(2);
  });

  it('charges more for a dearer model', async () => {
    const { fetchImpl, spent } = google();
    await run({ cookie: 'trido_ai=gemini-4-argon:low' }, fetchImpl);
    expect(spent()).toBe(1000 * 4 + 200 * 20);
  });

  it('gives the money back when Google refuses, and spends nothing without a counter', async () => {
    const refused = google(() => new Response('{"error":{}}', { status: 429 }));
    expect((await run({}, refused.fetchImpl)).status).toBe(429);
    expect(refused.spent()).toBe(0);

    resetGatewayLimits();
    const sent: string[] = [];
    const broken = (async (url: any, init: any) => {
      const u = String(url);
      if (u.startsWith('https://firestore.googleapis.com')) return new Response('', { status: 500 });
      if (u.startsWith('https://sts.')) return Response.json({ access_token: 'a' });
      if (u.startsWith('https://iamcredentials.')) return Response.json({ accessToken: 'b', expireTime: '2099-01-01T00:00:00Z' });
      sent.push(u + init);
      return Response.json(completion({ content: 'x' }));
    }) as typeof fetch;
    expect((await run({}, broken)).status).toBe(503);
    expect(sent).toHaveLength(0);
  });

  it('does not keep visitor addresses', async () => {
    const { fetchImpl, counters } = google();
    await run({ ip: '203.0.113.9' }, fetchImpl);
    expect([...counters.keys()].join(' ')).not.toContain('203.0.113.9');
  });
});

describe('what is sent to Gemini', () => {
  const network = JSON.parse(readFileSync('public/trido_classroom.network.json', 'utf8'));
  const instructions = (name: string): string => network.tools.find((t: any) => t.name === name).instructions;
  const modelFor = (system: string) =>
    buildVertexRequest({ messages: [{ role: 'system', content: system }, { role: 'user', content: 'x' }], tools: [], toolsOff: false, maxTokens: 100 }).model;

  it('uses the stronger model for the agents that write material and the cheap one for the rest', () => {
    for (const name of ['lesson_designer', 'assessment_designer']) {
      expect(instructions(name), name).toMatch(WRITER_ROLES);
      expect(modelFor(instructions(name))).toBe('google/gemini-3.8-flash');
    }
    for (const name of ['trido_assistant', 'inclusion_coach']) expect(modelFor(instructions(name))).toBe('google/gemini-3.5-flash-lite');
  });

  it('signs in with the borrowed account and adds the classroom rule', async () => {
    const { sent, fetchImpl } = google();
    await run({ body: { ...ask, model: 'someone-elses-model', temperature: 1.5, extra_body: { x: 1 } } }, fetchImpl);
    expect(sent[0].url).toBe('https://aiplatform.googleapis.com/v1/projects/demo-project/locations/global/endpoints/openapi/chat/completions');
    expect(sent[0].headers.get('authorization')).toBe('Bearer lent');
    expect(sent[0].body).toEqual({
      model: 'google/gemini-3.5-flash-lite',
      messages: [{ role: 'system', content: CLASSROOM_RULE }, ...ask.messages],
      max_tokens: 8192,
    });
  });

  it('offers every listed model and nothing else', () => {
    for (const m of SERVER_AI_MODELS) expect(trialChoice(`trido_ai=${m.id}:high`, NOW)).toEqual({ model: m.id, effort: 'high' });
    expect(trialChoice('trido_ai=gemini-9-secret:max', NOW)).toEqual({ model: undefined, effort: undefined });
    expect(trialChoice('trido_ai=gemini-3.6-flash:', Date.parse('2027-02-01'))).toEqual({ model: undefined, effort: undefined });
  });

  it('keeps only allowed fields and never forces a tool', async () => {
    const built: any = buildUpstreamPayload({ ...ask, max_tokens: 999_999, tool_choice: 'required', user: 'x', tools: [] });
    expect(built.payload.maxTokens).toBe(gatewayConfig().maxOutputTokens);
    const request = buildVertexRequest({ ...built.payload, tools: [{ type: 'function', function: { name: 'add_note', description: 'd', parameters: {} } }] });
    expect(request.tool_choice).toBe('auto');
  });

  it('keeps the thought signature on a replayed call, and supplies the documented stand-in without one', () => {
    const signed = { id: 'a', function: { name: 'add', arguments: '{"n":1}' }, extra_content: { google: { thought_signature: 'sig', other: 1 } } };
    const bare = { id: 'b', function: { name: 'add', arguments: 'broken' } };
    const out = cleanMessages([
      { role: 'assistant', content: 'leading' },
      { role: 'user', content: [{ type: 'text', text: 'buat' }, { type: 'image_url', image_url: { url: 'https://evil.example/x.png' } }] },
      { role: 'assistant', content: null, tool_calls: [signed] },
      { role: 'tool', tool_call_id: 'a', content: '' },
      { role: 'assistant', content: null, tool_calls: [bare] },
    ]);
    expect(out[0]).toEqual({ role: 'user', content: [{ type: 'text', text: 'buat' }] });
    expect(out[1].tool_calls[0].extra_content).toEqual({ google: { thought_signature: 'sig' } });
    expect(out[2].content).toBe('(tanpa hasil)');
    expect(out[3].tool_calls[0]).toMatchObject({ function: { arguments: '{}' }, extra_content: { google: { thought_signature: NO_SIGNATURE } } });
  });
});

describe('what comes back to the browser', () => {
  beforeEach(() => { process.env.AGENT_BUDGET_DB = 'limits'; });
  const streamed = { ...ask, stream: true };
  const call = { index: 0, id: 'call_1', type: 'function', function: { name: 'add_note', arguments: '{"title":"Air"}' }, extra_content: { google: { thought_signature: 'sig' } } };
  const usage = { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1200 };

  it('passes a stream on as it is and settles the cost before closing', async () => {
    const g = google(() => sse([
      { choices: [{ index: 0, delta: { content: 'Saya tambahkan.' } }] },
      { choices: [{ index: 0, delta: { tool_calls: [call] } }] },
      { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage },
    ]));
    const result = await run({ body: streamed }, g.fetchImpl);
    expect(result.headers['Content-Type']).toContain('text/event-stream');
    const out = await readStream(result);
    expect(out.content).toBe('Saya tambahkan.');
    expect(out.calls).toEqual([call]);
    expect(out.text.endsWith('data: [DONE]\n\n')).toBe(true);
    expect(g.sent[0].body.stream_options).toEqual({ include_usage: true });
    expect(g.spent()).toBe(800);
  });

  it('says when a reply was cut off or refused, and hands over no half tool call', async () => {
    for (const [reason, words] of [['length', 'terpotong'], ['content_filter', 'tidak bisa membantu']]) {
      const out = await readStream(await run({ body: streamed }, google(() => sse([
        { choices: [{ index: 0, delta: { tool_calls: [call] }, finish_reason: reason }], usage },
      ])).fetchImpl));
      expect(out.content).toContain(words);
      expect(out.calls).toEqual([]);
    }
  });

  it('says when the stream broke, and keeps the money held', async () => {
    const g = google(() => sse([{ choices: [{ index: 0, delta: { content: 'Se' } }] }], false));
    const out = await readStream(await run({ body: streamed }, g.fetchImpl));
    expect(out.content).toContain('terputus');
    expect(g.spent()).toBeGreaterThan(10_000);
  });

  it('never passes the provider\'s own error text on, and pauses after a refused sign-in', async () => {
    const g = google(() => new Response('{"error":{"message":"secret detail"}}', { status: 403 }));
    const result = await run({}, g.fetchImpl);
    expect(result.status).toBe(503);
    expect(String(result.body)).not.toContain('secret detail');
    expect(gatewayStatus(NOW)).toEqual({ available: false, reason: 'paused' });
    expect(gatewayStatus(NOW + 11 * 60_000)).toEqual({ available: true });
  });

  it('reads billed output as total minus prompt', () => {
    expect(usageFrom(usage)).toEqual({ input: 1000, output: 200 });
    expect(usageFrom(undefined)).toBeNull();
  });
});
