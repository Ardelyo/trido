import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useStore } from '../store';
import { installAgenticBoard } from '../services/agenticBoard';

const board = () => (window as any).TridoBoard;

/** Stands in for the board processor: turns queued RENDER_HTML actions into board items. */
let stop = () => {};
function fakeProcessor() {
  let n = 0;
  return useStore.subscribe((state) => {
    if (!state.actionQueue.length) return;
    const added: Record<string, any> = {};
    for (const a of state.actionQueue) {
      if (a.type === 'RENDER_HTML') {
        const id = `el_${++n}`;
        const p: any = a.payload;
        added[id] = { id, x: p.x, y: p.y, width: p.width, height: p.height, componentType: p.componentType, config: p.config || {}, scaleX: 1, scaleY: 1 };
      }
    }
    useStore.setState({ actionQueue: [], isActing: false, domElements: { ...state.domElements, ...added } });
  });
}


beforeEach(() => {
  installAgenticBoard({ current: { getWidth: () => 1920, getHeight: () => 1080 } });
  useStore.setState({ domElements: {}, pages: [{ canvas: {}, dom: {} }], currentPageIndex: 0, actionQueue: [], isActing: false, isThinking: false, agentTurnId: null } as any);
  board().beginTurnSources();
  stop = fakeProcessor();
});
afterEach(() => stop());

const configs = () => Object.values(useStore.getState().domElements).map((el: any) => ({ type: el.componentType, config: el.config }));
const question = { question: 'Air menjadi uap disebut?', options: ['Penguapan', 'Pengembunan', 'Hujan'], correctIndex: 0, explanation: 'Panas membuat air menguap.', hint: 'Air direbus.' };

describe('add_quiz on the board', () => {
  it('keeps the explanation and hint of a single question', async () => {
    expect((await board().addQuiz({ kind: 'multiple_choice', title: 'Kuis', questions: [question] })).ok).toBe(true);
    expect(configs()[0].config).toMatchObject({ explanation: 'Panas membuat air menguap.', hint: 'Air direbus.', correctIndex: 0 });
  });

  it('asks for the reason behind a true/false statement', async () => {
    const without = await board().addQuiz({ kind: 'true_false', statement: 'Es lebih ringan dari air.', isTrue: true });
    expect(without).toMatchObject({ ok: false, field: 'explanation' });
    expect(configs()).toHaveLength(0);
    expect((await board().addQuiz({ kind: 'true_false', statement: 'Es lebih ringan dari air.', isTrue: true, explanation: 'Es mengapung.', hint: 'Lihat es teh.' })).ok).toBe(true);
    expect(configs()[0]).toEqual({ type: 'QUIZ_TRUE_FALSE', config: expect.objectContaining({ isTrue: true, explanation: 'Es mengapung.', hint: 'Lihat es teh.' }) });
  });
});
