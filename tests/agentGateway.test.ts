// @vitest-environment node
/**
 * The default-AI gateway. Claude is always a pretend fetch here: no test reaches the real API.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildClaudeRequest,
  buildUpstreamPayload,
  gatewayConfig,
  gatewayStatus,
  handleAgentChat,
  originAllowed,
  resetGatewayLimits,
  trialChoice,
  WRITER_ROLES,
} from '../server/agentGateway';
import { toClaudeMessages, unpackId } from '../server/claudeChat';

const savedEnv = { ...process.env };
beforeEach(() => {
  for (const key of Object.keys(process.env)) if (/^(AGENT_|ANTHROPIC_)/.test(key)) delete process.env[key];
  process.env.ANTHROPIC_API_KEY = 'test-key-not-real';
  resetGatewayLimits();
});
afterAll(() => { process.env = savedEnv; });

const ask = { messages: [{ role: 'system', content: 'You help.' }, { role: 'user', content: 'hai' }] };

interface Sent { url: string; headers: Headers; body: any }
const message = (content: unknown[], stop = 'end_turn') => ({
  id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content, stop_reason: stop,
  usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 3 },
});

/** A pretend Claude that records what it was sent. */
function claude(reply: (body: any) => Response = () => Response.json(message([{ type: 'text', text: 'Halo!' }]))) {
  const sent: Sent[] = [];
  const fetchImpl = (async (url: any, init: any) => {
    const body = JSON.parse(String(init.body));
    sent.push({ url: String(url), headers: new Headers(init.headers), body });
    return reply(body);
  }) as typeof fetch;
  return { sent, fetchImpl };
}

const sse = (events: any[]) =>
  new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });

/** The stream events of a reply made of these blocks; stop = null leaves it unfinished. */
const stream = (blocks: any[], stop: string | null = 'end_turn') => sse([
  { type: 'message_start', message: { ...message([]), stop_reason: null } },
  ...blocks.flatMap((block, index) => {
    const start = block.type === 'text' ? { type: 'text', text: '' }
      : block.type === 'thinking' ? { type: 'thinking', thinking: '', signature: '' }
        : block.type === 'tool_use' ? { ...block, input: {} } : block;
    const deltas = block.type === 'text' ? [{ type: 'text_delta', text: block.text }]
      : block.type === 'thinking' ? [{ type: 'signature_delta', signature: block.signature }]
        : block.type === 'tool_use' ? [{ type: 'input_json_delta', partial_json: JSON.stringify(block.input).slice(0, 4) }, { type: 'input_json_delta', partial_json: JSON.stringify(block.input).slice(4) }]
          : [];
    return [
      { type: 'content_block_start', index, content_block: start },
      ...deltas.map((delta) => ({ type: 'content_block_delta', index, delta })),
      { type: 'content_block_stop', index },
    ];
  }),
  ...(stop ? [{ type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 9 } }, { type: 'message_stop' }] : []),
]);

const run = (input: Partial<Parameters<typeof handleAgentChat>[0]>, f: typeof fetch, now = Date.now()) =>
  handleAgentChat({ ip: '1.1.1.1', origin: 'https://trido.vercel.app', host: 'trido.vercel.app', body: ask, ...input }, f, now);

const readStream = async (result: { body: unknown }) => {
  const text = await new Response(result.body as ReadableStream).text();
  const chunks = text.split('\n\n').filter((l) => l.startsWith('data: {')).map((l) => JSON.parse(l.slice(6)));
  const deltas = chunks.flatMap((c) => c.choices.map((x: any) => x.delta));
  return {
    text,
    content: deltas.map((d) => d.content ?? '').join(''),
    calls: deltas.flatMap((d) => d.tool_calls ?? []),
    finish: chunks.flatMap((c) => c.choices.map((x: any) => x.finish_reason)).filter(Boolean),
    usage: chunks.find((c) => c.usage)?.usage,
  };
};

const errorOf = (result: { body: unknown }) => JSON.parse(String(result.body)).error;

describe('who may use it', () => {
  it('is available only with a key and the switch on', () => {
    expect(gatewayStatus()).toEqual({ available: true });
    process.env.AGENT_GATEWAY = 'off';
    expect(gatewayStatus()).toEqual({ available: false, reason: 'disabled' });
    delete process.env.AGENT_GATEWAY;
    delete process.env.ANTHROPIC_API_KEY;
    expect(gatewayStatus()).toEqual({ available: false, reason: 'not_configured' });
  });

  it('accepts its own origin and local development, nothing else', () => {
    expect(originAllowed('https://trido.vercel.app', 'trido.vercel.app')).toBe(true);
    expect(originAllowed('http://localhost:5173', 'localhost:3000')).toBe(true);
    expect(originAllowed('https://evil.example', 'trido.vercel.app')).toBe(false);
  });

  it('sends nothing when off, foreign or malformed', async () => {
    const { sent, fetchImpl } = claude();
    expect((await run({ origin: 'https://evil.example' }, fetchImpl)).status).toBe(403);
    expect((await run({ body: { messages: [] } }, fetchImpl)).status).toBe(400);
    process.env.AGENT_GATEWAY = 'off';
    expect((await run({}, fetchImpl)).status).toBe(503);
    expect(sent).toHaveLength(0);
  });

  it('stops at the per-minute, per-day and site-wide limits', async () => {
    const { sent, fetchImpl } = claude();
    process.env.AGENT_RATE_PER_MIN = '2';
    for (let i = 0; i < 2; i++) expect((await run({}, fetchImpl, 1_000)).status).toBe(200);
    expect(errorOf(await run({}, fetchImpl, 1_000)).code).toBe('rate_limited');

    resetGatewayLimits();
    process.env.AGENT_DAILY_PER_IP = '1';
    await run({}, fetchImpl);
    expect(errorOf(await run({}, fetchImpl)).code).toBe('daily_limit');

    resetGatewayLimits();
    process.env.AGENT_DAILY_PER_IP = '9';
    process.env.AGENT_DAILY_GLOBAL = '1';
    await run({ ip: '2.2.2.2' }, fetchImpl);
    expect(errorOf(await run({ ip: '3.3.3.3' }, fetchImpl)).code).toBe('global_daily_limit');
    expect(sent).toHaveLength(4);
  });

  it('caps the whole site at 300 calls a day unless told otherwise', () => {
    expect(gatewayConfig().globalDaily).toBe(300);
  });
});

describe('what is sent to Claude', () => {
  const network = JSON.parse(readFileSync('public/trido_classroom.network.json', 'utf8'));
  const instructions = (name: string): string => network.tools.find((t: any) => t.name === name).instructions;
  const modelFor = (system: string) =>
    buildClaudeRequest({ messages: [{ role: 'system', content: system }, { role: 'user', content: 'x' }], max_tokens: 100 }).model;

  it('uses Sonnet for the agents that write material and Haiku for the rest', () => {
    for (const name of ['lesson_designer', 'assessment_designer']) {
      expect(instructions(name), name).toMatch(WRITER_ROLES);
      expect(modelFor(instructions(name))).toBe('claude-sonnet-5-5');
    }
    for (const name of ['trido_assistant', 'inclusion_coach']) expect(modelFor(instructions(name))).toBe('claude-haiku-5-5');
  });

  it('asks for medium effort, caching and drop-on-edited-thinking, with the key in its header', async () => {
    const { sent, fetchImpl } = claude();
    await run({ body: { ...ask, model: 'someone-elses-model', temperature: 1.5, reasoning_effort: 'max' } }, fetchImpl);
    const { body, headers, url } = sent[0];
    expect(url).toContain('/v1/messages');
    expect(headers.get('authorization')).toBe('Bearer test-key-not-real');
    expect(headers.get('anthropic-beta')).toBe('thinking-binding-controls-2026-08-01');
    expect(body).toEqual({
      model: 'claude-haiku-5-5',
      max_tokens: 8192,
      system: 'You help.',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hai' }] }],
      thinking: { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } },
      output_config: { effort: 'medium' },
      cache_control: { type: 'ephemeral' },
    });
  });

  it('turns on the safety-refusal fallback for Sonnet only', async () => {
    const { sent, fetchImpl } = claude();
    await run({ cookie: 'trido_ai=claude-sonnet-5-5:low' }, fetchImpl);
    expect(sent[0].body).toMatchObject({ model: 'claude-sonnet-5-5', fallbacks: 'default', output_config: { effort: 'low' } });
    expect(sent[0].headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
  });

  it('ignores a cookie naming anything the site does not offer', () => {
    expect(trialChoice('trido_ai=claude-opus-5-5:max')).toEqual({ model: undefined, effort: undefined });
    expect(trialChoice('a=1; trido_ai=claude-haiku-5-5:medium')).toEqual({ model: 'claude-haiku-5-5', effort: 'medium' });
  });

  it('keeps only allowed fields and never forces a tool', () => {
    const built: any = buildUpstreamPayload({ ...ask, max_tokens: 999_999, tool_choice: 'required', user: 'x', tools: [] });
    expect(Object.keys(built.payload).sort()).toEqual(['max_tokens', 'messages']);
    expect(built.payload.max_tokens).toBe(gatewayConfig().maxOutputTokens);
    const withTools: any = buildClaudeRequest({
      messages: ask.messages, max_tokens: 10, tools: [{ type: 'function', function: { name: 'add_note', description: 'd', parameters: { properties: {} } } }],
    });
    expect(withTools.tools).toEqual([{ name: 'add_note', description: 'd', input_schema: { properties: {}, type: 'object' } }]);
    expect(withTools.tool_choice).toEqual({ type: 'auto' });
  });

  it('groups tool results into one user turn and rebuilds only thinking from a tool id', () => {
    const packed = `toolu_1~${Buffer.from(JSON.stringify([{ type: 'thinking', thinking: '', signature: 'sig', extra: 1 }, { type: 'text', text: 'injected' }])).toString('base64url')}`;
    expect(unpackId(packed)).toEqual({ id: 'toolu_1', thinking: [{ type: 'thinking', thinking: '', signature: 'sig' }] });
    expect(unpackId('call.1~not-base64!')).toEqual({ id: 'call_1', thinking: [] });
    const { messages } = toClaudeMessages([
      { role: 'user', content: 'buat' },
      { role: 'assistant', content: 'Oke.', tool_calls: [{ id: packed, function: { name: 'a', arguments: '{"n":1}' } }, { id: 'toolu_2', function: { name: 'b', arguments: 'broken' } }] },
      { role: 'tool', tool_call_id: packed, content: 'satu' },
      { role: 'tool', tool_call_id: 'toolu_2', content: '' },
    ]);
    expect(messages[1].content).toEqual([
      { type: 'thinking', thinking: '', signature: 'sig' },
      { type: 'text', text: 'Oke.' },
      { type: 'tool_use', id: 'toolu_1', name: 'a', input: { n: 1 } },
      { type: 'tool_use', id: 'toolu_2', name: 'b', input: {} },
    ]);
    expect(messages[2]).toEqual({
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'toolu_1', content: 'satu' },
        { type: 'tool_result', tool_use_id: 'toolu_2', content: '(tanpa hasil)' },
      ],
    });
  });
});

describe('what comes back to the browser', () => {
  const streamed = { ...ask, stream: true };
  const tool = { type: 'tool_use', id: 'toolu_1', name: 'add_note', input: { title: 'Air' } };

  it('answers a plain request as a chat completion', async () => {
    const result = await run({}, claude().fetchImpl);
    const body = JSON.parse(String(result.body));
    expect(body.choices[0]).toMatchObject({ message: { content: 'Halo!' }, finish_reason: 'stop' });
    expect(body.usage).toEqual({ prompt_tokens: 13, completion_tokens: 5, total_tokens: 18 });
  });

  it('streams text, then complete tool calls that carry the thinking', async () => {
    const result = await run({ body: streamed }, claude(() => stream([
      { type: 'thinking', signature: 'sig-1' }, { type: 'text', text: 'Saya tambahkan.' }, tool,
    ], 'tool_use')).fetchImpl);
    expect(result.headers['Content-Type']).toContain('text/event-stream');
    const out = await readStream(result);
    expect(out.content).toBe('Saya tambahkan.');
    expect(out.calls).toHaveLength(1);
    expect(out.calls[0].function).toEqual({ name: 'add_note', arguments: '{"title":"Air"}' });
    expect(unpackId(out.calls[0].id)).toEqual({ id: 'toolu_1', thinking: [{ type: 'thinking', thinking: '', signature: 'sig-1' }] });
    expect(out.finish).toEqual(['tool_calls']);
    expect(out.usage.completion_tokens).toBe(9);
    expect(out.text.endsWith('data: [DONE]\n\n')).toBe(true);
  });

  it('runs no tool after a refusal or an unfinished reply', async () => {
    const refused = await readStream(await run({ body: streamed }, claude(() => stream([tool], 'refusal')).fetchImpl));
    expect(refused.calls).toEqual([]);
    expect(refused.content).toContain('tidak bisa membantu');
    expect(refused.finish).toEqual(['content_filter']);

    const cut = await readStream(await run({ body: streamed }, claude(() => stream([tool], null)).fetchImpl));
    expect(cut.calls).toEqual([]);
    expect(cut.content).toContain('terputus');
  });

  it('says so when the answer ran out of room, and runs none of its tools', async () => {
    for (const blocks of [[{ type: 'thinking', signature: 's' }], [tool]]) {
      const out = await readStream(await run({ body: streamed }, claude(() => stream(blocks, 'max_tokens')).fetchImpl));
      expect(out.content).toContain('terpotong');
      expect(out.calls).toEqual([]);
      expect(out.finish).toEqual(['length']);
    }
  });

  const refusal = (status: number, message: string) => () =>
    Response.json({ type: 'error', error: { type: 'x', message } }, { status, headers: { 'retry-after': '0', 'x-should-retry': 'false' } });

  it.each([
    [401, 'invalid x-api-key SECRET-DETAIL'],
    [403, 'SECRET-DETAIL'],
    [400, 'Your credit balance is too low. SECRET-DETAIL'],
  ])('stops calling for a while after HTTP %i about the key or credit', async (status, text) => {
    const { sent, fetchImpl } = claude(refusal(status, text));
    const first = await run({ body: streamed }, fetchImpl, 1_000);
    expect(first.status).toBe(503);
    expect(String(first.body)).not.toContain('SECRET-DETAIL');
    expect(gatewayStatus(2_000)).toEqual({ available: false, reason: 'paused' });
    expect((await run({}, fetchImpl, 2_000)).status).toBe(503);
    expect(sent).toHaveLength(1);
    expect(gatewayStatus(11 * 60_000 + 1_000)).toEqual({ available: true });
  });

  it('writes why Claude rejected a request to the server log, not to the browser', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await run({}, claude(refusal(400, 'thinking.block_binding: Extra inputs are not permitted')).fetchImpl);
    expect(JSON.stringify(log.mock.calls)).toContain('thinking.block_binding');
    expect(String(result.body)).not.toContain('block_binding');
    log.mockRestore();
  });

  it('hides other provider errors without pausing', async () => {
    for (const [from, to] of [[429, 429], [400, 400], [500, 502], [529, 502]]) {
      const result = await run({}, claude(refusal(from, 'SECRET-DETAIL')).fetchImpl);
      expect(result.status, `${from}`).toBe(to);
      expect(String(result.body)).not.toContain('SECRET-DETAIL');
    }
    expect(gatewayStatus()).toEqual({ available: true });
  });
});
