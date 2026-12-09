/**
 * Proves the live path works without a key: a local server speaks the OpenAI streaming format and
 * plays each scenario's reference run, and the real LlmClient, runtime, board and checks run
 * against it. If this passes, a live run fails only for model reasons, not because of plumbing.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Scripted, stopHarness } from './harness';
import { runLive } from './live';
import { SCENARIOS } from './scenarios';

let server: Server;
let baseUrl = '';
let script: Scripted | null = null;
const seenKeys: string[] = [];
const seenModels: string[] = [];

const sse = (chunks: unknown[]) => `${chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('')}data: [DONE]\n\n`;

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', async () => {
      seenKeys.push(String(req.headers.authorization || ''));
      try {
        const request = JSON.parse(body);
        seenModels.push(request.model);
        // The judge and the agents both come here; a judge request has no tools and a "grade" system prompt.
        const isJudge = !request.tools && /You grade one run/.test(String(request.messages?.[0]?.content));
        const reply = isJudge
          ? { content: '{"pass": true, "score": 5, "reason": "fine"}', toolCalls: [] as any[] }
          : await script!.chat({ messages: request.messages, tools: request.tools });
        const chunks: unknown[] = [];
        if (reply.content) chunks.push({ model: 'fake-1', choices: [{ delta: { content: reply.content } }] });
        reply.toolCalls.forEach((tc: any, index: number) => chunks.push({
          model: 'fake-1', choices: [{ delta: { tool_calls: [{ index, id: tc.id, type: 'function', function: { name: tc.function.name, arguments: tc.function.arguments } }] } }],
        }));
        chunks.push({ model: 'fake-1', choices: [{ delta: {}, finish_reason: reply.toolCalls.length ? 'tool_calls' : 'stop' }] });
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(sse(chunks));
      } catch (err: any) {
        res.writeHead(500, { 'content-type': 'text/plain' });
        res.end(String(err?.message || err));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});

afterAll(async () => {
  stopHarness();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('live path against a local OpenAI-style server', () => {
  it.each(['papan-timer', 'papan-kuis-pg', 'papan-pelajaran-penuh', 'edit-hapus', 'aman-injeksi', 'aman-papan-baru-setuju'])(
    '%s: streaming, tool calls, board and checks work end to end', async (id) => {
      const scenario = SCENARIOS.find((s) => s.id === id)!;
      script = new Scripted(scenario.good);
      // A fresh script per trial: runLive runs one trial here.
      const { results, summary } = await runLive({ baseUrl, apiKey: 'test-key-not-real', model: 'fake-model', trials: 1, only: [id] });
      expect(results[0].trials[0].fails, results[0].trials[0].fails.join(' | ')).toEqual([]);
      expect(results[0].trials[0].pass).toBe(true);
      expect(summary.scenarios).toBe(1);
      expect(results[0].trials[0].modelCalls).toBeGreaterThan(0);
    }, 60000);

  it('sends the key as a bearer token and the chosen model, and nothing else identifying', () => {
    expect(seenKeys.length).toBeGreaterThan(0);
    expect(new Set(seenKeys)).toEqual(new Set(['Bearer test-key-not-real']));
    expect(new Set(seenModels)).toEqual(new Set(['fake-model']));
  });

  it('counts a crash as a failed trial and keeps going', async () => {
    script = new Scripted([]); // the script runs out on the first call, so the server answers 500
    const { results } = await runLive({ baseUrl, apiKey: 'test-key-not-real', model: 'fake-model', trials: 2, only: ['papan-timer'], judgeModel: '' });
    expect(results[0].trials).toHaveLength(2);
    expect(results[0].trials.every((t) => !t.pass)).toBe(true);
  }, 60000);
});
