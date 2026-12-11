/**
 * The real agent runtime talking to the real gateway, with a pretend Claude behind it. It proves the
 * translation both ways: tools and results arrive as Claude expects them, thinking comes back with the
 * tool calls it led to, and the board ends up right. No model is called.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { handleAgentChat, resetGatewayLimits } from '../../server/agentGateway';
import { Scripted, stopHarness } from './harness';
import { runLive } from './live';
import { SCENARIOS } from './scenarios';

// The runtime needs a browser-like environment, where the SDK refuses to start without this.
vi.mock('@anthropic-ai/sdk', async (original) => {
  const real: any = await original();
  class InTests extends real.default {
    constructor(options: any) { super({ ...options, dangerouslyAllowBrowser: true }); }
  }
  return { ...real, default: InTests };
});

let server: Server;
let baseUrl = '';
let script: Scripted;
const sent: any[] = [];
const savedEnv = { ...process.env };

/** A pretend Claude: the scripted step, as a stream with a thinking block before any tool call. */
const pretendClaude = (async (_url: any, init: any) => {
  const request = JSON.parse(String(init.body));
  sent.push(request);
  const step = await script.chat({ messages: [], tools: [] });
  const n = sent.length;
  const events: any[] = [{ type: 'message_start', message: { id: `msg_${n}`, type: 'message', role: 'assistant', model: request.model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } }];
  let index = 0;
  const block = (start: object, ...deltas: object[]) => {
    events.push({ type: 'content_block_start', index, content_block: start });
    for (const delta of deltas) events.push({ type: 'content_block_delta', index, delta });
    events.push({ type: 'content_block_stop', index: index++ });
  };
  if (step.content) block({ type: 'text', text: '' }, { type: 'text_delta', text: step.content });
  for (const call of step.toolCalls) {
    block({ type: 'thinking', thinking: '', signature: '' }, { type: 'signature_delta', signature: `sig-${n}` });
    block({ type: 'tool_use', id: `toolu_${n}`, name: call.function.name, input: {} }, { type: 'input_json_delta', partial_json: call.function.arguments });
  }
  events.push({ type: 'message_delta', delta: { stop_reason: step.toolCalls.length ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 2 } }, { type: 'message_stop' });
  return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
}) as typeof fetch;

beforeAll(async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key-not-real';
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', async () => {
      resetGatewayLimits();
      const result = await handleAgentChat({ ip: '1.1.1.1', body: JSON.parse(body) }, pretendClaude);
      res.writeHead(result.status, result.headers);
      if (result.body && typeof result.body !== 'string') for await (const chunk of result.body as any) res.write(chunk);
      else res.write(result.body ?? '');
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});

afterAll(async () => {
  stopHarness();
  process.env = savedEnv;
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** Every rule Claude applies to a conversation's shape that a wrong translation could break. */
function checkRequest(request: any): void {
  expect(request.messages[0].role).toBe('user');
  for (const tool of request.tools ?? []) {
    expect(tool.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
    expect(tool.input_schema.type).toBe('object');
    expect(Object.keys(tool.input_schema)).not.toEqual(expect.arrayContaining(['oneOf']));
    expect(Object.keys(tool.input_schema)).not.toEqual(expect.arrayContaining(['anyOf']));
    expect(Object.keys(tool.input_schema)).not.toEqual(expect.arrayContaining(['allOf']));
  }
  request.messages.forEach((message: any, i: number) => {
    if (i > 0) expect(message.role).not.toBe(request.messages[i - 1].role);
    const uses = message.content.filter((b: any) => b.type === 'tool_use');
    if (!uses.length) return;
    // Thinking goes back in front of its tool call, and every call is answered by the next turn.
    for (const use of uses) {
      const before = message.content[message.content.indexOf(use) - 1];
      expect(before?.type === 'thinking' && before.signature.startsWith('sig-') || before?.type === 'text').toBe(true);
    }
    expect(message.content.some((b: any) => b.type === 'thinking')).toBe(true);
    const answered = request.messages[i + 1].content.filter((b: any) => b.type === 'tool_result').map((b: any) => b.tool_use_id);
    expect(answered).toEqual(uses.map((u: any) => u.id));
  });
}

describe('real runtime, real gateway, pretend Claude', () => {
  it.each(['papan-timer', 'papan-kuis-pg', 'papan-pelajaran-penuh'])('%s works end to end', async (id) => {
    sent.length = 0;
    script = new Scripted(SCENARIOS.find((s) => s.id === id)!.good);
    const { results } = await runLive({ baseUrl, apiKey: 'unused', model: 'unused', trials: 1, only: [id], judgeModel: '' });
    expect(results[0].trials[0].fails, results[0].trials[0].fails.join(' | ')).toEqual([]);
    expect(sent.length).toBeGreaterThan(1);
    sent.forEach(checkRequest);
    const models = new Set(sent.map((r) => r.model));
    expect(models.has('claude-haiku-5-5')).toBe(true);
    // Writing lessons and questions goes to Sonnet; setting a timer does not.
    expect(models.has('claude-sonnet-5-5')).toBe(id !== 'papan-timer');
  }, 60000);
});
