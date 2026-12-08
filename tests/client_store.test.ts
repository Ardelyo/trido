import { describe, it, expect, beforeEach, vi } from 'vitest';

// In-memory stand-in for idb-keyval (same API surface used by services/db.ts)
const mem = new Map<string, any>();
let setDelayMs = 0;
vi.mock('idb-keyval', () => ({
  get: async (k: string) => mem.get(k),
  set: async (k: string, v: any) => {
    if (setDelayMs) await new Promise(r => setTimeout(r, setDelayMs));
    mem.set(k, structuredClone(v));
  },
  del: async (k: string) => { mem.delete(k); },
  keys: async () => Array.from(mem.keys()),
  update: async (k: string, fn: (v: any) => any) => { mem.set(k, fn(mem.get(k))); },
}));

import { useStore } from '../store';
import { getSessionIndex, saveSessionToDb, getSessionFromDb, SESSION_INDEX_KEY, metaToListItem } from '../services/db';
import { buildHistory, geminiKeyForPreference } from '../services/aiService';

const blankPage = () => ({ canvas: {}, dom: {}, previewDataUrl: '', mindmapNodes: [] });
const drawnPage = (n = 2) => ({ canvas: { objects: Array.from({ length: n }, (_, i) => ({ id: `o${i}` })) }, dom: {}, previewDataUrl: 'data:image/png;base64,AAAA', mindmapNodes: [] });

beforeEach(() => {
  mem.clear();
  setDelayMs = 0;
  useStore.setState({
    currentSessionId: null, sessions: [], pages: [blankPage()], currentPageIndex: 0, domElements: {},
    messages: [{ role: 'model', text: 'Halo' }], lessonPlan: null, activeMindmapNodes: [], aiTransaction: null, boardGeneration: 0,
  });
});

describe('session index (L3)', () => {
  it('builds the index once from legacy full sessions, then serves lists without loading full boards', async () => {
    mem.set('board_session_a', { id: 'a', title: 'A', createdAt: 1, updatedAt: 10, thumbnail: 't', sizeBytes: 5, pages: [blankPage(), blankPage()], messages: [] });
    mem.set('board_session_b', { id: 'b', title: 'B', createdAt: 2, updatedAt: 20, thumbnail: 'u', sizeBytes: 6, pages: [blankPage()], messages: [] });
    expect(mem.has(SESSION_INDEX_KEY)).toBe(false);

    const index = await getSessionIndex();
    expect(index.map(m => m.id)).toEqual(['b', 'a']);
    expect(index[1].pageCount).toBe(2);
    expect(mem.has(SESSION_INDEX_KEY)).toBe(true);
    expect((index[0] as any).pages).toBeUndefined();

    await useStore.getState().loadSessions();
    const list = useStore.getState().sessions;
    expect(list.map(s => s.id)).toEqual(['b', 'a']);
    expect(list[1].pages.length).toBe(2); // HistoryView reads pages.length
    expect(list[0].pages[0].previewDataUrl).toBe('u'); // ...and pages[0].previewDataUrl
    expect(list[0].isMeta).toBe(true);
  });

  it('save updates only that entry in sessions and in the index; delete removes both', async () => {
    useStore.setState({ pages: [drawnPage()] });
    await useStore.getState().saveCurrentSession('Papan 1');
    const id = useStore.getState().currentSessionId!;
    expect(id).toBeTruthy();
    expect(useStore.getState().sessions.map(s => s.title)).toEqual(['Papan 1']);
    expect((await getSessionIndex()).map(m => m.id)).toEqual([id]);
    expect((await getSessionFromDb(id))!.pages[0].canvas).toEqual(drawnPage().canvas);

    await useStore.getState().deleteSession(id);
    expect(useStore.getState().sessions).toEqual([]);
    expect(await getSessionIndex()).toEqual([]);
    expect(useStore.getState().currentSessionId).toBeNull();
  });

  it('saving a list item (rename/duplicate from the history list) merges onto the full stored session', async () => {
    await saveSessionToDb({ id: 'x', title: 'Asli', createdAt: 1, updatedAt: 1, thumbnail: 't', sizeBytes: 1, pages: [drawnPage(3)], messages: [{ role: 'user', text: 'hai' }] });
    const item = metaToListItem((await getSessionIndex())[0]);
    await saveSessionToDb({ ...item, title: 'Baru', updatedAt: 99 });
    const renamed = await getSessionFromDb('x');
    expect(renamed!.title).toBe('Baru');
    expect((renamed!.pages[0].canvas as any).objects).toHaveLength(3);
    expect(renamed!.messages).toHaveLength(1);

    await saveSessionToDb({ ...item, id: 'copy', title: 'Salinan', createdAt: 5, updatedAt: 100 });
    const copy = await getSessionFromDb('copy');
    expect((copy!.pages[0].canvas as any).objects).toHaveLength(3);
    expect((copy as any).isMeta).toBeUndefined();
    expect((await getSessionIndex()).map(m => m.id).sort()).toEqual(['copy', 'x']);
  });
});

describe('saveCurrentSession (B3, B18, L4)', () => {
  it('a slow save does not clobber the board the user switched to meanwhile', async () => {
    useStore.setState({ pages: [drawnPage(1)] });
    setDelayMs = 30;
    const saving = useStore.getState().saveCurrentSession('Papan A');
    const idA = useStore.getState().currentSessionId; // assigned synchronously
    // user opens a different board while the DB write is in flight
    useStore.setState({ currentSessionId: 'other', pages: [drawnPage(5)] });
    await saving;
    expect(useStore.getState().currentSessionId).toBe('other');
    expect(idA).toBeTruthy();
    expect(idA).not.toBe('other');
    const stored = await getSessionFromDb(idA!);
    expect((stored!.pages[0].canvas as any).objects).toHaveLength(1); // board A content, not board B
  });

  it('serializes concurrent saves into one record', async () => {
    useStore.setState({ pages: [drawnPage()] });
    setDelayMs = 10;
    await Promise.all([
      useStore.getState().saveCurrentSession('x'),
      useStore.getState().saveCurrentSession('x'),
      useStore.getState().saveCurrentSession('x'),
    ]);
    expect(useStore.getState().sessions).toHaveLength(1);
    expect((await getSessionIndex())).toHaveLength(1);
  });

  it('does not persist an untitled blank board as a new session', async () => {
    await useStore.getState().saveCurrentSession();
    expect(useStore.getState().currentSessionId).toBeNull();
    expect(await getSessionIndex()).toEqual([]);
  });

  it('persists at most the last 100 messages and caps live messages at 300 with stable ids', async () => {
    for (let i = 0; i < 350; i++) useStore.getState().addMessage({ role: i % 2 ? 'model' : 'user', text: `m${i}` });
    const msgs = useStore.getState().messages;
    expect(msgs.length).toBe(300);
    expect(msgs[0].text).toBe('Halo'); // greeting kept
    expect(msgs[msgs.length - 1].text).toBe('m349');
    expect(new Set(msgs.map(m => m.id)).size).toBe(300);

    useStore.setState({ pages: [drawnPage()] });
    await useStore.getState().saveCurrentSession('Panjang');
    const stored = await getSessionFromDb(useStore.getState().currentSessionId!);
    expect(stored!.messages!.length).toBe(100);
    expect(stored!.messages![99].text).toBe('m349');
  });
});

describe('pages and AI transaction (B12, B23)', () => {
  it('removePage decrements currentPageIndex when a page before the current one is removed, and clamps', () => {
    useStore.setState({ pages: [blankPage(), blankPage(), blankPage()], currentPageIndex: 2 });
    useStore.getState().removePage(0);
    expect(useStore.getState().currentPageIndex).toBe(1);
    expect(useStore.getState().pages).toHaveLength(2);
    useStore.getState().removePage(1);
    expect(useStore.getState().currentPageIndex).toBe(0);
    useStore.getState().removePage(0); // last page cannot be removed
    expect(useStore.getState().pages).toHaveLength(1);
  });

  it('page/session changes bump boardGeneration and clear the AI transaction', async () => {
    useStore.setState({ pages: [blankPage(), blankPage()], aiTransaction: { id: 't', at: 1, actionCount: 1, notes: [], failures: [], snapshot: { canvas: {}, dom: {} } } });
    const g0 = useStore.getState().boardGeneration;
    useStore.getState().switchPage(1);
    expect(useStore.getState().aiTransaction).toBeNull();
    expect(useStore.getState().boardGeneration).toBeGreaterThan(g0);
    const g1 = useStore.getState().boardGeneration;
    useStore.getState().createNewSession();
    expect(useStore.getState().boardGeneration).toBeGreaterThan(g1);
  });

  it('abortTask tolerates a missing speechSynthesis', () => {
    const original = (window as any).speechSynthesis;
    (window as any).speechSynthesis = undefined;
    expect(() => useStore.getState().abortTask()).not.toThrow();
    (window as any).speechSynthesis = original;
  });
});

describe('mindmap rename (B19)', () => {
  it('renames by old text, re-parents children, leaves no duplicate', () => {
    useStore.setState({ activeMindmapNodes: [
      { text: 'Tata Surya', style: 'MAIN_TOPIC', parentNodeText: null, canvasObjectId: 'n1', x: 0, y: 0 },
      { text: 'Planet', style: 'SUBTOPIC', parentNodeText: 'Tata Surya', canvasObjectId: 'n2', x: 1, y: 1 },
    ] });
    useStore.getState().renameMindmapNode('tata surya', 'Sistem Tata Surya');
    const nodes = useStore.getState().activeMindmapNodes;
    expect(nodes.map(n => n.text).sort()).toEqual(['Planet', 'Sistem Tata Surya']);
    expect(nodes.find(n => n.text === 'Planet')!.parentNodeText).toBe('Sistem Tata Surya');
  });
});

describe('AI request helpers (S9, B15)', () => {
  it('sends the Gemini key only for gemini/auto', () => {
    expect(geminiKeyForPreference('gemini', 'k')).toBe('k');
    expect(geminiKeyForPreference('auto', 'k')).toBe('k');
    expect(geminiKeyForPreference('vertex', 'k')).toBeUndefined();
    expect(geminiKeyForPreference('ollama', 'k')).toBeUndefined();
  });

  it('buildHistory drops the just-added user message and any leading model turns', () => {
    const msgs = [
      { role: 'model' as const, text: 'Halo!' },
      { role: 'user' as const, text: 'buat mindmap' },
      { role: 'model' as const, text: 'Selesai' },
      { role: 'user' as const, text: 'tambah cabang' },
    ];
    expect(buildHistory(msgs, { currentPrompt: 'tambah cabang' })).toEqual([
      { role: 'user', text: 'buat mindmap' },
      { role: 'model', text: 'Selesai' },
    ]);
    // current prompt not in the store yet -> nothing is dropped
    expect(buildHistory(msgs.slice(0, 3), { currentPrompt: 'tambah cabang' })).toHaveLength(2);
    // depth window never starts with a model turn
    expect(buildHistory(msgs, { currentPrompt: 'tambah cabang', depth: 1 })).toEqual([]);
  });
});
