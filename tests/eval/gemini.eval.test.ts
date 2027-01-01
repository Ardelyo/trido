/**
 * The real agent runtime talking to the real gateway, with a pretend Google behind it. It proves the
 * round trip: tools and results arrive as Vertex expects them, thought signatures come back on the
 * tool calls they belong to, and the board ends up right. No model is called.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleAgentChat, resetGatewayLimits } from '../../server/agentGateway';
import { Scripted, stopHarness } from './harness';
import { runLive } from './live';
import { SCENARIOS } from './scenarios';

let server: Server;
let baseUrl = '';
let script: Scripted;
const sent: any[] = [];
const savedEnv = { ...process.env };

/** A pretend Vertex: the scripted step, streamed, with a signature on the first tool call. */
const pretendGoogle = (async (url: any, init: any) => {
  const u = String(url);
  if (u.startsWith('https://sts.googleapis.com')) return Response.json({ access_token: 'federated' });
  if (u.startsWith('https://iamcredentials.googleapis.com')) return Response.json({ accessToken: 'lent', expireTime: '2099-01-01T00:00:00Z' });
  const request = JSON.parse(String(init.body));
  sent.push(request);
  const step = await script.chat({ messages: [], tools: [] });
  const n = sent.length;
  const chunks: any[] = [];
  if (step.content) chunks.push({ choices: [{ index: 0, delta: { content: step.content } }] });
  step.toolCalls.forEach((call, index) => chunks.push({ choices: [{ index: 0, delta: { tool_calls: [{
    index, id: `call_${n}_${index}`, type: 'function', function: call.function,
    ...(index === 0 ? { extra_content: { google: { thought_signature: `sig-${n}` } } } : {}),
  }] } }] }));
  chunks.push({ choices: [{ index: 0, delta: {}, finish_reason: step.toolCalls.length ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 } });
  return new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
}) as typeof fetch;

beforeAll(async () => {
  process.env.VERTEX_PROJECT_ID = 'demo-project';
  process.env.GCP_WORKLOAD_PROVIDER = '//iam.googleapis.com/projects/1/locations/global/workloadIdentityPools/p/providers/v';
  process.env.GCP_SERVICE_ACCOUNT = 'web@demo-project.iam.gserviceaccount.com';
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', async () => {
      resetGatewayLimits();
      const result = await handleAgentChat({ ip: '1.1.1.1', oidcToken: 'jwt', body: JSON.parse(body) }, pretendGoogle);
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

/** The rules Vertex applies to a conversation that a wrong rebuild could break. */
function checkRequest(request: any): void {
  const turns = request.messages.filter((m: any) => m.role !== 'system');
  expect(turns[0].role).toBe('user');
  turns.forEach((message: any, i: number) => {
    if (!message.tool_calls) return;
    // The signature the model gave comes back on the first call, and every call is answered.
    expect(message.tool_calls[0].extra_content.google.thought_signature).toMatch(/^sig-/);
    const answered = turns.slice(i + 1, i + 1 + message.tool_calls.length).map((m: any) => m.tool_call_id);
    expect(answered).toEqual(message.tool_calls.map((c: any) => c.id));
  });
}

describe('real runtime, real gateway, pretend Gemini', () => {
  it.each(['papan-timer', 'papan-kuis-pg', 'papan-pelajaran-penuh'])('%s works end to end', async (id) => {
    sent.length = 0;
    script = new Scripted(SCENARIOS.find((s) => s.id === id)!.good);
    const { results } = await runLive({ baseUrl, apiKey: 'unused', model: 'unused', trials: 1, only: [id], judgeModel: '' });
    expect(results[0].trials[0].fails, results[0].trials[0].fails.join(' | ')).toEqual([]);
    expect(sent.length).toBeGreaterThan(1);
    sent.forEach(checkRequest);
  }, 30_000);
});
