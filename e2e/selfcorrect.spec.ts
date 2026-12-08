import { expect, test, type Page } from '@playwright/test';
import {
  callStore,
  canvasObjectsJson,
  mockAiEndpoints,
  openBoard,
  overlapArea,
  readStore,
  sendChatPrompt,
  type MockAi,
  type MockAiRequest,
  type MockStreamReply,
} from './helpers';

/**
 * Board self-correction loop (hooks/useGeminiBrain.ts + utils/selfCorrectPolicy.ts): after an AI turn that created
 * overlapping content the app sends a SHORT layout-only follow-up (`intent: 'self_correct'`) with a compact
 * `boardObservation` and no screenshot. All `/api/ai/**` traffic is mocked; no live provider is contacted.
 */

const PROMPT = 'Gambar dua kotak berdampingan'; // creation intent, any wording works: the model is mocked

const doneEvt = (textResponse: string, functionCallCount = 0) => ({
  type: 'done', textResponse, functionCallCount, validationErrors: [], streamed: true, provider: 'gemini', model: 'mock-model',
});
const shapeCall = (label: string, x: number, y: number) => ({
  type: 'functionCall',
  // `text` also makes the calls distinct for the converter's de-duplication (see stream.spec.ts for that bug).
  call: { name: 'create_shape', args: { shapeType: 'RECTANGLE', x, y, width: 220, height: 120, fill: '#d62828', text: label } },
});

/** First turn: N heavily overlapping labelled rectangles (each 220x120, shifted by 40/30 px). */
const overlappingTurn = (labels: string[]): MockStreamReply => ({
  events: [
    { type: 'text', delta: 'Saya gambar kotak-kotaknya.' },
    ...labels.map((l, i) => shapeCall(l, 500 + i * 40, 350 + i * 30)),
    doneEvt('Saya gambar kotak-kotaknya.', labels.length),
  ],
});

interface Observation {
  v: number;
  vp: [number, number, number, number];
  n: [number, number];
  issues: Array<{ k: string; ids: string[]; d: string; s: string }>;
  boxes: Record<string, number[]>;
}
const observationOf = (req: MockAiRequest): Observation => JSON.parse(req.body.boardObservation);

/** `drag_element` that moves `objectId` to the lower right of the visible area. */
const moveAway = (req: MockAiRequest, objectId: string) => {
  const [l, t, w, h] = observationOf(req).vp;
  return { type: 'functionCall', call: { name: 'drag_element', args: { objectId, toX: Math.round(l + w * 0.8), toY: Math.round(t + h * 0.75) } } };
};

/**
 * The whole prompt is over: the first request was sent, nothing is thinking/acting, and no task controller is registered
 * any more (the self-correction run keeps its own controller registered until it ends).
 */
const waitForTurnAndSelfCorrectionEnd = async (page: Page, mock: MockAi) => {
  await expect.poll(() => mock.streamRequests.length, { message: 'the primary request should be sent' }).toBeGreaterThanOrEqual(1);
  await expect
    .poll(() => readStore<boolean>(page, 's => !s.isThinking && !s.isActing && s.actionQueue.length === 0 && s.currentTaskAbortController === null'), {
      message: 'primary turn and self-correction loop should have finished',
      timeout: 25_000,
    })
    .toBe(true);
};

const shapes = async (page: Page) => (await canvasObjectsJson(page)).filter((o) => String(o.id ?? '').startsWith('shape_'));

const logs = (page: Page) => readStore<string[]>(page, 's => s.logs');

test.describe('self-correction loop', () => {
  test('overlap -> one corrective request (self_correct, <=4KB observation, no image) -> moved apart -> one undo reverts both turns', async ({ page }) => {
    const mock = await mockAiEndpoints(page, {
      stream: (req) => {
        if (req.n === 1) return overlappingTurn(['Kotak A', 'Kotak B']);
        // Corrective turn: use ONLY what the observation says (ids come from the request, like a real model would).
        const obs = observationOf(req);
        const ids = obs.issues.find((i) => i.k === 'overlap')!.ids;
        return { events: [{ type: 'text', delta: 'Saya geser satu kotak.' }, moveAway(req, ids[1]), doneEvt('Saya geser satu kotak.', 1)] };
      },
    });
    await openBoard(page);
    const baselineIds = (await canvasObjectsJson(page)).map((o) => o.id);

    await sendChatPrompt(page, PROMPT);
    await waitForTurnAndSelfCorrectionEnd(page, mock);

    // --- the requests ----------------------------------------------------------------------------------------
    expect(mock.streamRequests).toHaveLength(2);
    const [first, second] = mock.streamRequests;

    expect(first.body.intent).toBe('creation');
    expect(first.body.boardObservation).toBeUndefined();
    expect(typeof first.body.canvasImageBase64).toBe('string');
    expect(first.body.canvasImageBase64.length).toBeGreaterThan(0); // the normal turn does send the screenshot

    expect(second.body.intent).toBe('self_correct');
    expect(second.body.forceTools).toBe(true);
    expect(typeof second.body.boardObservation).toBe('string');
    expect(Buffer.byteLength(second.body.boardObservation, 'utf8')).toBeLessThanOrEqual(4096);
    expect(second.body.canvasImageBase64 ?? '').toBe(''); // no screenshot on the corrective turn
    expect(second.body.highResInputImage ?? null).toBeNull();
    expect(second.body.history ?? []).toEqual([]);

    const obs = observationOf(second);
    expect(obs.v).toBe(1);
    const overlap = obs.issues.find((i) => i.k === 'overlap');
    expect(overlap, 'observation should report the overlap').toBeTruthy();
    expect(overlap!.ids).toHaveLength(2);
    for (const id of overlap!.ids) expect(obs.boxes[id], `observation should carry the box of ${id}`).toBeTruthy();

    // --- the board ---------------------------------------------------------------------------------------------
    const now = await shapes(page);
    expect(now).toHaveLength(2);
    const [a, b] = overlap!.ids.map((id) => now.find((o) => o.id === id)!);
    expect(a && b, 'both overlapping ids exist on the canvas').toBeTruthy();
    expect(overlapArea(a, b)).toBe(0); // fixed

    // --- one undo for the whole prompt (primary turn + corrective turn) ------------------------------------------
    const tx = await readStore<{ actionCount: number } | null>(page, 's => s.aiTransaction && { actionCount: s.aiTransaction.actionCount }');
    expect(tx?.actionCount).toBe(3); // 2 shapes + 1 drag, folded into ONE transaction
    await callStore(page, 'revertAiTransaction');
    await expect
      .poll(async () => (await canvasObjectsJson(page)).map((o) => o.id), { message: 'a single undo must remove both shapes AND the move' })
      .toEqual(baselineIds);
    expect(await readStore(page, 's => s.aiTransaction')).toBeNull();
    expect(mock.unmocked).toEqual([]);
  });

  test('opt-out: localStorage trido_selfcorrect=0 sends no corrective request (overlap stays)', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('trido_selfcorrect', '0'));
    const mock = await mockAiEndpoints(page, { stream: (req) => (req.n === 1 ? overlappingTurn(['Kotak A', 'Kotak B']) : { events: [doneEvt('')] }) });
    await openBoard(page);

    await sendChatPrompt(page, PROMPT);
    await expect.poll(async () => (await shapes(page)).length).toBe(2);
    await waitForTurnAndSelfCorrectionEnd(page, mock);

    expect(mock.streamRequests).toHaveLength(1);
    const [a, b] = await shapes(page);
    expect(overlapArea(a, b), 'positive control: the shapes really do overlap').toBeGreaterThan(0);
    expect((await logs(page)).some((l) => l.startsWith('Self-correct'))).toBe(false);
  });

  test('a corrective turn that changes nothing stops after one request (no_progress), never above the cap of 2', async ({ page }) => {
    const mock = await mockAiEndpoints(page, {
      stream: (req) => (req.n === 1 ? overlappingTurn(['Kotak A', 'Kotak B']) : { events: [{ type: 'text', delta: 'Sudah rapi.' }, doneEvt('Sudah rapi.')] }),
    });
    await openBoard(page);

    await sendChatPrompt(page, PROMPT);
    await waitForTurnAndSelfCorrectionEnd(page, mock);

    expect(mock.streamRequests.filter((r) => r.body.intent === 'self_correct').length).toBe(1);
    expect(mock.streamRequests.length).toBeLessThanOrEqual(1 + 2);
    expect((await logs(page)).some((l) => l.includes('Self-correct berhenti: no_progress'))).toBe(true);
    const [a, b] = await shapes(page);
    expect(overlapArea(a, b)).toBeGreaterThan(0); // nothing was fixed, and the app did not loop on it
  });

  test('partial progress keeps asking, but never more than 2 corrective requests per prompt', async ({ page }) => {
    const mock = await mockAiEndpoints(page, {
      stream: (req) => {
        if (req.n === 1) return overlappingTurn(['Kotak A', 'Kotak B', 'Kotak C']);
        if (req.n === 2) {
          // Move only the LAST shape away: the problem set shrinks (progress), A/B still overlap.
          const ids = [...new Set(observationOf(req).issues.flatMap((i) => i.ids))].sort();
          return { events: [moveAway(req, ids[ids.length - 1]), doneEvt('Satu digeser.', 1)] };
        }
        return { events: [doneEvt('Tidak ada perubahan.')] }; // every later turn is a no-op
      },
    });
    await openBoard(page);

    await sendChatPrompt(page, PROMPT);
    await waitForTurnAndSelfCorrectionEnd(page, mock);

    const corrective = mock.streamRequests.filter((r) => r.body.intent === 'self_correct');
    expect(corrective).toHaveLength(2); // cap reached; a 3rd request would be a bug
    expect(mock.streamRequests).toHaveLength(3);
    // The 2nd observation really is a smaller problem than the 1st (otherwise it would have stopped as no_progress).
    const sig = (r: MockAiRequest) => observationOf(r).issues.map((i) => `${i.k}:${[...i.ids].sort().join('+')}`).sort().join('|');
    expect(sig(corrective[1])).not.toBe(sig(corrective[0]));
    expect(observationOf(corrective[1]).issues.length).toBeLessThan(observationOf(corrective[0]).issues.length);
  });
});
