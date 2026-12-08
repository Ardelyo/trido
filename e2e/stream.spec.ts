import { expect, test, type Page } from '@playwright/test';
import {
  canvasObjectsJson,
  installStreamStub,
  mockAiEndpoints,
  openBoard,
  readStore,
  sendChatPrompt,
  sseBody,
  trackPageErrors,
} from './helpers';

/**
 * Streaming AI turn (`POST /api/ai/generate-stream`, SSE) in a real page. Every `/api/ai/**` request is mocked, so no
 * live provider is ever contacted. Self-correction is switched off here (see selfcorrect.spec.ts) so each prompt is
 * exactly one request.
 */

const PROMPT = "Tambahkan label teks 'Label Streaming' di tengah papan";

const textEvt = (delta: string) => ({ type: 'text', delta });
const callEvt = (name: string, args: Record<string, unknown>) => ({ type: 'functionCall', call: { name, args } });
const doneEvt = (textResponse: string, functionCallCount = 0, extra: Record<string, unknown> = {}) => ({
  type: 'done', textResponse, functionCallCount, validationErrors: [], streamed: true, provider: 'gemini', model: 'mock-model', ...extra,
});
const chunk = (evt: unknown) => sseBody([evt]);

const textboxes = async (page: Page): Promise<string[]> =>
  (await canvasObjectsJson(page)).filter((o) => o.type === 'textbox').map((o) => String(o.text));

const modelMessages = async (page: Page): Promise<string[]> =>
  (await readStore<Array<{ role: string; text: string }>>(page, 's => s.messages'))
    .filter((m) => m.role === 'model')
    .map((m) => m.text);

const isIdle = (page: Page) =>
  readStore<boolean>(page, 's => !s.isThinking && !s.isActing && s.actionQueue.length === 0');

const logs = (page: Page) => readStore<string[]>(page, 's => s.logs');

test.beforeEach(async ({ page }) => {
  // One request per prompt: the board self-correction loop has its own spec.
  await page.addInitScript(() => localStorage.setItem('trido_selfcorrect', '0'));
});

test.describe('AI streaming (SSE)', () => {
  test('text appears before done, the tool call runs as soon as it arrives, one final message', async ({ page }) => {
    const errors = trackPageErrors(page);
    const mock = await mockAiEndpoints(page); // status only; the stream itself is hand-driven below
    const stream = await installStreamStub(page, [[
      chunk(textEvt('Baik, saya ')),
      chunk(textEvt('tambahkan labelnya.')),
      chunk(callEvt('add_text_label', { text: 'Label Streaming', gridPosition: 'CENTER', size: 'TITLE' })),
      chunk(doneEvt('Baik, saya tambahkan labelnya.', 1)),
    ]]);
    await openBoard(page);

    await sendChatPrompt(page, PROMPT);

    // The request reached the stream endpoint with the user's prompt and the creation intent.
    await expect.poll(async () => (await stream.requests()).length).toBe(1);
    const [first] = await stream.requests();
    expect(first.body.prompt).toContain(PROMPT);
    expect(first.body.intent).toBe('creation');
    expect(await readStore<boolean>(page, 's => s.isThinking')).toBe(true);

    // First delta: visible in the chat while the model is still "talking" (done not sent yet).
    await stream.release(0, 1);
    await expect(page.getByText('Baik, saya', { exact: false }).first()).toBeVisible();
    expect(await readStore<boolean>(page, 's => s.isThinking')).toBe(true);
    expect(await textboxes(page)).toEqual([]);

    // Second delta extends the SAME message.
    await stream.release(0, 1);
    await expect(page.getByText('Baik, saya tambahkan labelnya.').first()).toBeVisible();
    expect(await textboxes(page)).toEqual([]);

    // The tool call is executed immediately, long before `done`.
    await stream.release(0, 1);
    await expect.poll(() => textboxes(page), { message: 'label should be drawn before the stream is done' }).toContain('Label Streaming');
    expect(await readStore<boolean>(page, 's => s.isThinking')).toBe(true);
    expect((await stream.requests())[0].released).toBe(3);

    // done: turn finishes, UI is idle again.
    await stream.release(0, 1);
    await stream.close(0);
    await expect.poll(() => isIdle(page)).toBe(true);

    // Exactly one model answer (no duplicate from the streamed text + the final text).
    const answers = (await modelMessages(page)).filter((t) => t.includes('Baik, saya tambahkan labelnya.'));
    expect(answers).toHaveLength(1);
    expect(await textboxes(page)).toEqual(['Label Streaming']); // not executed twice
    expect((await stream.requests()).length).toBe(1); // no retry / replay
    expect(mock.unmocked).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('Cancel mid-stream stops further actions and the next prompt works', async ({ page }) => {
    await mockAiEndpoints(page);
    const stream = await installStreamStub(page, [
      [
        chunk(textEvt('Mulai menggambar. ')),
        chunk(callEvt('add_text_label', { text: 'Label Satu', gridPosition: 'TOP_LEFT' })),
        chunk(callEvt('add_text_label', { text: 'Label Dua', gridPosition: 'BOTTOM_RIGHT' })),
        chunk(doneEvt('Mulai menggambar. ', 2)),
      ],
      [
        chunk(textEvt('Sudah pulih.')),
        chunk(callEvt('add_text_label', { text: 'Label Setelah Batal', gridPosition: 'CENTER' })),
        chunk(doneEvt('Sudah pulih.', 1)),
      ],
    ]);
    await openBoard(page);

    await sendChatPrompt(page, PROMPT);
    await expect.poll(async () => (await stream.requests()).length).toBe(1);

    await stream.release(0, 2); // text + first call
    await expect.poll(() => textboxes(page)).toContain('Label Satu');

    // Cancel (the HUD button, same as the user would press).
    await page.locator('button[title="Batalkan Tugas AI"], button[aria-label*="Batalkan Tugas AI"]').first().click();
    await expect.poll(async () => (await stream.requests())[0].aborted, { message: 'the in-flight request must be aborted' }).toBe(true);
    await expect.poll(() => isIdle(page)).toBe(true);

    // The server (here: the stub) may still "send" more; the page must not act on it any more.
    await stream.release(0, 2);
    expect(await readStore<number>(page, 's => s.actionQueue.length')).toBe(0);
    await expect.poll(() => isIdle(page)).toBe(true);
    expect(await textboxes(page)).toEqual(['Label Satu']);
    expect((await stream.requests()).length).toBe(1);

    // UI recovered: a new prompt goes through a fresh request and completes.
    await sendChatPrompt(page, "Tambahkan label teks 'Label Setelah Batal'");
    await expect.poll(async () => (await stream.requests()).length).toBe(2);
    await stream.release(1, 3);
    await stream.close(1);
    await expect.poll(() => textboxes(page)).toEqual(expect.arrayContaining(['Label Satu', 'Label Setelah Batal']));
    await expect.poll(() => isIdle(page)).toBe(true);
    expect(await textboxes(page)).not.toContain('Label Dua');
  });

  test('stream endpoint 404 falls back to /generate (JSON) exactly once', async ({ page }) => {
    const mock = await mockAiEndpoints(page, {
      stream: () => ({ status: 404, json: { error: 'Not Found' } }),
      generate: () => ({
        json: {
          textResponse: 'Jawaban dari jalur cadangan.',
          functionCalls: [{ name: 'add_text_label', args: { text: 'Label Cadangan', gridPosition: 'CENTER' } }],
          validationErrors: [],
          model: 'mock-model',
          provider: 'gemini',
        },
      }),
    });
    await openBoard(page);

    await sendChatPrompt(page, PROMPT);

    await expect.poll(() => textboxes(page)).toContain('Label Cadangan');
    await expect.poll(() => isIdle(page)).toBe(true);
    expect(mock.streamRequests).toHaveLength(1); // 404 is final: no retries against a missing endpoint
    expect(mock.generateRequests).toHaveLength(1);
    expect(mock.generateRequests[0].body.prompt).toContain(PROMPT);
    expect((await modelMessages(page)).filter((t) => t.includes('Jawaban dari jalur cadangan.'))).toHaveLength(1);
    expect(await textboxes(page)).toEqual(['Label Cadangan']);
  });

  test('stream breaks after output (error event): partial result kept, no duplicate, next prompt works', async ({ page }) => {
    const mock = await mockAiEndpoints(page, {
      stream: ({ n }) =>
        n === 1
          ? {
              events: [
                textEvt('Sebagian jawaban'),
                callEvt('add_text_label', { text: 'Label Parsial', gridPosition: 'CENTER' }),
                // No `done`: the provider died mid-way.
                { type: 'error', error: 'Upstream terputus', code: 'server_error', retryable: true },
              ],
            }
          : {
              events: [
                textEvt('Berhasil lagi.'),
                callEvt('add_text_label', { text: 'Label Pemulihan', gridPosition: 'TOP_RIGHT' }),
                doneEvt('Berhasil lagi.', 1),
              ],
            },
    });
    await openBoard(page);

    await sendChatPrompt(page, PROMPT);

    await expect.poll(() => textboxes(page)).toEqual(['Label Parsial']);
    await expect.poll(() => isIdle(page)).toBe(true);

    // The partial text stays as ONE message; the failure is logged, not turned into a second chat bubble.
    const partial = (await modelMessages(page)).filter((t) => t.includes('Sebagian jawaban'));
    expect(partial).toHaveLength(1);
    expect((await logs(page)).some((l) => l.includes('terputus sebagian'))).toBe(true);
    expect(mock.streamRequests).toHaveLength(1); // output already reached the board: never replayed
    expect(mock.generateRequests).toHaveLength(0);
    expect(await textboxes(page)).toEqual(['Label Parsial']); // no duplicate drawing

    // Recovery: the chat accepts the next prompt and finishes normally.
    await sendChatPrompt(page, "Tambahkan label teks 'Label Pemulihan'");
    await expect.poll(() => textboxes(page)).toEqual(expect.arrayContaining(['Label Parsial', 'Label Pemulihan']));
    await expect.poll(() => isIdle(page)).toBe(true);
    expect(mock.streamRequests).toHaveLength(2);
    expect((await modelMessages(page)).filter((t) => t.includes('Berhasil lagi.'))).toHaveLength(1);
    expect((await textboxes(page)).sort()).toEqual(['Label Parsial', 'Label Pemulihan']);
  });

  test('connection drop (stream ends without done) after output keeps the partial result', async ({ page }) => {
    await mockAiEndpoints(page);
    const stream = await installStreamStub(page, [
      [chunk(textEvt('Setengah jalan. ')), chunk(callEvt('add_text_label', { text: 'Label Terputus', gridPosition: 'CENTER' }))],
    ]);
    await openBoard(page);

    await sendChatPrompt(page, PROMPT);
    await expect.poll(async () => (await stream.requests()).length).toBe(1);
    await stream.release(0, 2);
    await expect.poll(() => textboxes(page)).toContain('Label Terputus');
    await stream.drop(0);

    await expect.poll(() => isIdle(page)).toBe(true);
    expect(await textboxes(page)).toEqual(['Label Terputus']);
    expect((await modelMessages(page)).filter((t) => t.includes('Setengah jalan.'))).toHaveLength(1);
    expect((await stream.requests()).length).toBe(1); // no silent retry that would duplicate the label
  });

  // CONFIRMED PRODUCT BUG (hooks/useGeminiBrain.ts, createCallConverter.push "Stage 2: Deduplication"): the signature is
  // [name, text, gridPosition, parentNodeText, objectId, fromNodeText, toNodeText] and ignores x/y, componentType, config,
  // fromText/toText ... so a 2nd call of the same tool in one turn that differs only in those fields is dropped as a
  // "duplicate". The assertions below describe the CORRECT behaviour; test.fail() flips when the converter is fixed.
  test('two text-less create_shape calls in one streamed turn both reach the board', async ({ page }) => {
    await mockAiEndpoints(page, {
      stream: () => ({
        events: [
          callEvt('create_shape', { shapeType: 'RECTANGLE', x: 300, y: 300, width: 100, height: 80, fill: '#ff0000' }),
          callEvt('create_shape', { shapeType: 'RECTANGLE', x: 600, y: 300, width: 100, height: 80, fill: '#00aa00' }),
          doneEvt('Dua kotak.', 2),
        ],
      }),
    });
    await openBoard(page);

    await sendChatPrompt(page, 'Gambar dua kotak berdampingan');
    const rects = async () => (await canvasObjectsJson(page)).filter((o) => o.type === 'rect').length;
    await expect.poll(rects).toBeGreaterThanOrEqual(1); // the turn did run ...
    await expect.poll(() => isIdle(page)).toBe(true);
    expect(await rects()).toBe(2); // ... and BOTH shapes must be on the board
  });

  test('two add_component widgets of one turn without gridPosition both reach the board', async ({ page }) => {
    await mockAiEndpoints(page, {
      stream: () => ({
        events: [
          callEvt('add_component', { componentType: 'QUIZ_TRUE_FALSE', configJson: JSON.stringify({ statement: 'Bumi itu bulat', isTrue: true }) }),
          callEvt('add_component', { componentType: 'QUIZ_TRUE_FALSE', configJson: JSON.stringify({ statement: 'Matahari mengelilingi Bumi', isTrue: false }) }),
          doneEvt('Dua soal.', 2),
        ],
      }),
    });
    await openBoard(page);

    await sendChatPrompt(page, 'Buat dua soal benar salah');
    const widgets = async () => Object.keys(await readStore<Record<string, unknown>>(page, 's => s.domElements')).length;
    await expect.poll(widgets).toBeGreaterThanOrEqual(1);
    await expect.poll(() => isIdle(page)).toBe(true);
    expect(await widgets()).toBe(2);
  });
});
