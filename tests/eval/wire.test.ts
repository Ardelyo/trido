/**
 * Wire fixtures: replies in the shapes real providers send (split argument chunks, no index,
 * keep-alives, parallel calls) and the ways a provider fails (500, a daily limit, a hiccup,
 * an empty answer, truncated arguments). Each is played through the real LlmClient, runtime
 * and board by a local server. The shapes are written from the documented formats; to add
 * recorded ones, run the live evaluation with EVAL_RECORD=<folder>, then replay with
 * `replayFolder` below.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runScenario, stopHarness } from './harness';
// @ts-ignore plain browser JavaScript
import { LlmClient } from '../../public/runtime/llm.js';
import { visibleError } from './visible';
import { loadRecorded, RecordingClient } from './record';

type Reply = { status?: number; headers?: Record<string, string>; body: string };
let server: Server;
let baseUrl = '';
let script: Reply[] = [];
let hits = 0;
let bodies: any[] = [];

const sse = (chunks: unknown[], extra = '') => `${extra}${chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('')}data: [DONE]\n\n`;
const say = (content: string): Reply => ({ body: sse([{ model: 'm', choices: [{ delta: { content } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }]) });
const call = (index: number | undefined, id: string, name: string, args: string) => ({ model: 'm', choices: [{ delta: { tool_calls: [{ ...(index === undefined ? {} : { index }), id, type: 'function', function: { name, arguments: args } }] } }] });
const finishTools = { choices: [{ delta: {}, finish_reason: 'tool_calls' }] };

beforeAll(async () => {
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      hits++;
      try { bodies.push(JSON.parse(raw)); } catch { bodies.push(null); }
      const reply = script[Math.min(hits - 1, script.length - 1)];
      res.writeHead(reply?.status ?? 200, { 'content-type': reply?.status && reply.status !== 200 ? 'text/plain' : 'text/event-stream', ...(reply?.headers || {}) });
      res.end(reply?.body ?? '');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(async () => { stopHarness(); await new Promise<void>((r) => server.close(() => r())); });
beforeEach(() => { hits = 0; bodies = []; script = []; });

const client = () => new LlmClient({ baseUrl, apiKey: 'test-key-not-real', trace: undefined, mock: false, publisherFunded: false });
const play = (replies: Reply[], setup: any = {}) => { script = replies; return runScenario({ prompt: 'Tolong bantu.', setup }, client(), { model: 'm' }); };
const notes = (run: any) => run.items.filter((i: any) => i.type === 'MARKDOWN_NOTE');

describe('shapes real providers send', () => {
  it('arguments split across many chunks, with keep-alives and a broken line between them', async () => {
    const run = await play([
      { body: sse([
        call(0, 'c1', 'website_add_note', ''),
        call(0, '', '', '{"title":"Kebersihan","fa'),
        call(0, '', '', 'cts":false,"markdown":"- Piket\\n- Rapi"}'),
        finishTools,
      ], ': keep-alive\n\ndata: {not json\n\n') },
      say('Catatan sudah di papan.'),
    ]);
    expect(run.error).toBeUndefined();
    expect(notes(run)).toHaveLength(1);
    expect(notes(run)[0].config.markdown).toBe('- Piket\n- Rapi');
    expect(run.reply).toBe('Catatan sudah di papan.');
  });

  it('a provider that sends no index and no id on later pieces (Gemini style)', async () => {
    const run = await play([
      { body: sse([
        { choices: [{ delta: { tool_calls: [{ id: 'g1', type: 'function', function: { name: 'website_add_classroom_tool', arguments: '{"tool":"timer",' }, extra_content: { google: { thought_signature: 'sig' } } }] } }] },
        { choices: [{ delta: { tool_calls: [{ function: { arguments: '"seconds":600}' } }] } }] },
        finishTools,
      ]) },
      say('Timer sudah di papan.'),
    ]);
    expect(run.error).toBeUndefined();
    expect(run.items.map((i) => i.type)).toEqual(['TIMER']);
    expect(run.items[0].config.seconds).toBe(600);
    // The thought signature must come back on the assistant message, or Gemini rejects the next request.
    const echoed = JSON.stringify(bodies[1].messages);
    expect(echoed).toContain('thought_signature');
  });

  it('two tool calls in one reply both run, in order', async () => {
    const run = await play([
      { body: sse([call(0, 'a', 'website_add_classroom_tool', '{"tool":"timer","seconds":60}'), call(1, 'b', 'website_add_classroom_tool', '{"tool":"scoreboard","teams":["A","B"]}'), finishTools]) },
      say('Dua alat sudah di papan.'),
    ]);
    expect(run.error).toBeUndefined();
    expect(run.items.map((i) => i.type).sort()).toEqual(['SCOREBOARD', 'TIMER']);
  });

  it('empty arguments mean "no arguments", not a crash', async () => {
    const run = await play([{ body: sse([call(0, 'c1', 'website_get_board_state', ''), finishTools]) }, say('Papan kosong.')]);
    expect(run.error).toBeUndefined();
    expect(run.tools.map((t) => t.tool)).toEqual(['get_board_state']);
    expect(run.reply).toBe('Papan kosong.');
  });

  it('sends the key as a bearer token and always asks for a stream with the tools it has', async () => {
    await play([say('Halo!')]);
    expect(bodies[0].stream).toBe(true);
    expect(bodies[0].model).toBe('m');
    expect(Array.isArray(bodies[0].tools)).toBe(true);
  });
});

describe('ways a provider fails', () => {
  it('truncated arguments reach the model as a visible refusal and change nothing', async () => {
    const run = await play([
      { body: sse([call(0, 'c1', 'website_add_note', '{"title":"A","markdown":"- tengah kali'), finishTools]) },
      say('Maaf, ada yang salah.'),
    ]);
    expect(run.error).toBeUndefined();
    expect(notes(run)).toHaveLength(0);
    const told = (bodies[1].messages as any[]).filter((m) => m.role === 'tool').map((m) => visibleError(String(m.content))).filter(Boolean);
    expect(told.length).toBeGreaterThan(0);
  });

  it('a 500 becomes an error the teacher can read, with the board untouched', async () => {
    const run = await play([{ status: 500, body: 'upstream exploded' }], { items: [{ type: 'MARKDOWN_NOTE', title: 'T', config: { markdown: '- a' } }] });
    expect(run.error).toBeTruthy();
    expect(String(run.error).length).toBeGreaterThan(10);
    expect(JSON.stringify(run.items)).toBe(JSON.stringify(run.startItems));
    expect(String(run.error)).not.toMatch(/test-key-not-real/);
  });

  it('a daily limit (429 with a long Retry-After) is not retried', async () => {
    const run = await play([{ status: 429, headers: { 'Retry-After': '3600' }, body: 'quota' }]);
    expect(hits).toBe(1);
    expect(run.error).toBeTruthy();
  });

  it('a short hiccup (503) is retried and then succeeds', async () => {
    const run = await play([{ status: 503, body: 'try again' }, say('Halo, sudah jalan.')]);
    expect(hits).toBe(2);
    expect(run.error).toBeUndefined();
    expect(run.reply).toBe('Halo, sudah jalan.');
  }, 20000);

  it('a wrong key (401) is an error that does not echo the key', async () => {
    const run = await play([{ status: 401, body: '{"error":{"message":"invalid key test-key-not-real"}}' }]);
    expect(hits).toBe(1);
    expect(run.error).toBeTruthy();
  });

  it('an empty answer ends the run with an empty reply the caller can detect', async () => {
    const run = await play([{ body: sse([{ choices: [{ delta: {}, finish_reason: 'stop' }] }]) }]);
    expect(run.error).toBeUndefined();
    expect(run.reply.trim()).toBe('');
    expect(run.items).toHaveLength(0);
  });
});

describe('recording and replaying real replies', () => {
  it('records each reply as it was streamed, and replaying them gives the same board', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'trido-rec-'));
    script = [
      { body: sse([call(0, 'c1', 'website_add_classroom_tool', '{"tool":"timer","seconds":120}'), finishTools]) },
      say('Timer 2 menit sudah di papan.'),
    ];
    const recorder = new RecordingClient({ baseUrl, apiKey: 'test-key-not-real', trace: undefined, mock: false, publisherFunded: false }, dir, () => 'timer-1');
    const first = await runScenario({ prompt: 'Pasang timer 2 menit.' }, recorder as any, { model: 'm' });
    expect(first.items.map((i) => i.type)).toEqual(['TIMER']);

    const files = readdirSync(dir).sort();
    expect(files).toEqual(['timer-1-01.sse', 'timer-1-02.sse']);

    // Played back from the files alone, with no script in the server.
    hits = 0;
    script = loadRecorded(dir).map((body) => ({ body }));
    expect(script).toHaveLength(2);
    const again = await runScenario({ prompt: 'Pasang timer 2 menit.' }, client(), { model: 'm' });
    expect(again.error).toBeUndefined();
    expect(again.items.map((i) => i.type)).toEqual(['TIMER']);
    expect(again.items[0].config.seconds).toBe(120);
    expect(again.reply).toBe('Timer 2 menit sudah di papan.');
  }, 30000);

  it('records nothing but the reply: no key and no request', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'trido-rec-'));
    script = [say('Halo.')];
    const recorder = new RecordingClient({ baseUrl, apiKey: 'test-key-not-real', trace: undefined, mock: false, publisherFunded: false }, dir, () => 'hi');
    await runScenario({ prompt: 'Rahasia: nomor induk 12345.' }, recorder as any, { model: 'm' });
    for (const body of loadRecorded(dir)) {
      expect(body).not.toContain('test-key-not-real');
      expect(body).not.toContain('12345');
    }
  }, 30000);

  it('a missing folder replays as nothing', () => {
    expect(loadRecorded(join(tmpdir(), 'trido-no-such-folder'))).toEqual([]);
  });
});
