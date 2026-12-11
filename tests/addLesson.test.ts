import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useStore } from '../store';
import { useAgentConfig } from '../services/agentConfig';
import { useAgentConfirm } from '../services/agentConfirm';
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

const phase = (id: string, over: Record<string, unknown> = {}) => ({ phase: id, title: `Judul ${id}`, minutes: 20, markdown: `## ${id}\n- isi\n- isi lagi`, ...over });
const lesson = (over: Record<string, unknown> = {}) => ({
  title: 'Gunung api', grade: 'Kelas 5', minutes: 60,
  phases: [phase('memahami', { markdown: 'Magma keluar lewat kawah [1].' }), phase('mengaplikasi', { facts: false }), phase('merefleksi', { facts: false })],
  quiz: [{ question: 'Apa itu magma?', options: ['Batuan cair', 'Air', 'Udara'], correctIndex: 0, explanation: 'Magma adalah batuan cair di bawah tanah.' }],
  sources: [{ title: 'Gunung berapi', url: 'https://id.wikipedia.org/wiki/Gunung_berapi', site: 'id.wikipedia.org' }],
  ...over,
});
const dialog = () => useAgentConfirm.getState().queue[0];
const tick = () => new Promise((r) => setTimeout(r, 90));

beforeEach(() => {
  installAgenticBoard({ current: { getWidth: () => 1920, getHeight: () => 1080 } });
  useStore.setState({ domElements: {}, pages: [{ canvas: {}, dom: {} }], currentPageIndex: 0, actionQueue: [], isActing: false, isThinking: false, agentTurnId: null } as any);
  useAgentConfirm.setState({ queue: [] });
  useAgentConfig.setState({ lessonPreview: 'ask' } as any);
  board().beginTurnSources();
  stop = fakeProcessor();
});
afterEach(() => stop());

describe('add_lesson on the board', () => {
  it('shows a preview, then places four cards in reading order after the teacher agrees', async () => {
    const pending = board().addLesson(lesson());
    await tick();
    const d = dialog();
    expect(d.title).toMatch(/Pasang pelajaran/);
    expect(d.message).toMatch(/Gunung api · Kelas 5 · 60 menit/);
    expect(d.details).toEqual(expect.arrayContaining([
      ['Memahami · 20 mnt', 'Judul memahami'], ['Kuis', '1 soal'], ['Sumber', '1'],
    ]));
    expect(d.details?.some(([k]) => k === 'Belum diverifikasi')).toBe(false);
    useAgentConfirm.getState().answer('confirm');
    const r = await pending;
    expect(r.ok).toBe(true);
    expect(r.added).toHaveLength(4);
    const items = Object.values(useStore.getState().domElements);
    expect(items).toHaveLength(4);
    const [a, b, c, q] = items;
    const top = (e: any) => e.y - e.height / 2;
    expect(top(a)).toBe(top(b));
    expect(top(b)).toBe(top(c));
    expect(a.x).toBeLessThan(b.x);
    expect(b.x).toBeLessThan(c.x);
    expect(top(q)).toBeGreaterThan(top(a));
    expect(a.config.phaseLabel).toBe('Memahami');
    expect(a.config.sources).toHaveLength(1);
    expect(b.config.sources).toBeUndefined();
    expect(a.config.unverified).toBeUndefined();
  });

  it('places nothing when the teacher says no, and tells the agent not to retry', async () => {
    const pending = board().addLesson(lesson());
    await tick();
    useAgentConfirm.getState().answer('cancel');
    const r = await pending;
    expect(r.ok).toBe(false);
    expect(r.cancelled).toBe(true);
    expect(r.reason).toMatch(/Do not retry/);
    expect(Object.keys(useStore.getState().domElements)).toHaveLength(0);
  });

  it('remembers "always" and then places without asking', async () => {
    const first = board().addLesson(lesson());
    await tick();
    useAgentConfirm.getState().answer('always');
    expect((await first).ok).toBe(true);
    expect(useAgentConfig.getState().lessonPreview).toBe('always');
    board().beginTurnSources();
    const second = await board().addLesson(lesson({ title: 'Siklus air' }));
    expect(second.ok).toBe(true);
    expect(dialog()).toBeUndefined();
    // A second lesson gets its own page; the first one stays where it was.
    const s = useStore.getState();
    expect(s.currentPageIndex).toBe(1);
    expect(Object.keys(s.domElements)).toHaveLength(4);
    expect(Object.keys(s.pages[0].dom)).toHaveLength(4);
  });

  it('refuses a bad lesson before any preview and changes nothing', async () => {
    const r = await board().addLesson(lesson({ minutes: 99 }));
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/add up to 60/);
    expect(dialog()).toBeUndefined();
    expect(Object.keys(useStore.getState().domElements)).toHaveLength(0);
  });

  it('marks a factual card with no source, in the preview and on the card', async () => {
    const pending = board().addLesson(lesson({
      phases: [phase('memahami', { markdown: 'Fakta tanpa sumber.' }), phase('mengaplikasi', { facts: false }), phase('merefleksi', { facts: false })],
      sources: [],
    }));
    await tick();
    expect(dialog().details).toEqual(expect.arrayContaining([['Belum diverifikasi', '1 kartu'], ['Sumber', 'tidak ada']]));
    useAgentConfirm.getState().answer('confirm');
    const r = await pending;
    expect(r.unverified).toEqual(['Memahami']);
    const first = Object.values(useStore.getState().domElements)[0];
    expect(first.config.unverified).toBe(true);
  });

  it('goes to its own page when this one already holds work, leaving that work alone', async () => {
    useAgentConfig.setState({ lessonPreview: 'always' } as any);
    useStore.setState({ domElements: { old: { id: 'old', x: 400, y: 300, width: 800, height: 600, scaleX: 1, scaleY: 1, componentType: 'MARKDOWN_NOTE', config: {} } } } as any);
    const r = await board().addLesson(lesson());
    expect(r.ok).toBe(true);
    expect(r.page).toBe(2);
    const s = useStore.getState();
    expect(s.domElements.old).toBeUndefined();
    expect(s.pages[0].dom.old).toBeDefined();
  });

  it('a repeated identical call in one turn does not add the lesson twice', async () => {
    useAgentConfig.setState({ lessonPreview: 'always' } as any);
    const one = await board().addLesson(lesson());
    const two = await board().addLesson(lesson());
    expect(one.ok && two.duplicate).toBe(true);
    expect(Object.keys(useStore.getState().domElements)).toHaveLength(4);
  });

  it('marks a note with no source and no facts flag, but not one that cites', async () => {
    const plain = await board().addNote({ title: 'A', markdown: '- Bumi bulat' });
    expect(plain.unverified).toBe(true);
    const cited = await board().addNote({ title: 'B', markdown: '- Bumi bulat [1]', sources: [{ title: 'Bumi', site: 'id.wikipedia.org' }] });
    expect(cited.unverified).toBeUndefined();
    const activity = await board().addNote({ title: 'C', markdown: '- Gambar bumi', facts: false });
    expect(activity.unverified).toBeUndefined();
  });
});
