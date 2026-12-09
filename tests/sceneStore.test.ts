import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/db', () => ({
  saveSessionToDb: vi.fn(async () => {}),
  getSessionFromDb: vi.fn(async () => undefined),
  deleteSessionFromDb: vi.fn(async () => {}),
}));
import { useStore } from '../store';

const w = (id: string, over: Record<string, any> = {}) => ({
  id, html: '<div/>', x: 10, y: 20, width: 300, height: 200, scaleX: 1, scaleY: 1, rotation: 0, zIndex: 10, ...over,
});

describe('widget store actions', () => {
  beforeEach(() => {
    useStore.setState({ pages: [{ canvas: {}, dom: {}, previewDataUrl: '', mindmapNodes: [] }], currentPageIndex: 0, domElements: {}, currentSessionId: null });
  });

  it('moveWidget updates geometry only, mirrors into the page, and keeps content', () => {
    useStore.getState().updateDomElement('a', w('a', { config: { t: 1 } }) as any);
    useStore.getState().moveWidget('a', { x: 99, rotation: 30 });
    const el = useStore.getState().domElements.a;
    expect(el).toMatchObject({ x: 99, y: 20, rotation: 30, config: { t: 1 } });
    expect(useStore.getState().pages[0].dom.a.x).toBe(99);
  });

  it('moveWidget never resurrects an unknown / deleted widget and is a no-op when unchanged', () => {
    useStore.getState().moveWidget('ghost', { x: 1 });
    expect(useStore.getState().domElements).toEqual({});
    useStore.getState().updateDomElement('a', w('a') as any);
    const before = useStore.getState().domElements;
    useStore.getState().moveWidget('a', { x: 10 });
    expect(useStore.getState().domElements).toBe(before);
    useStore.getState().deleteWidget('a');
    useStore.getState().moveWidget('a', { x: 5 });
    expect(useStore.getState().domElements.a).toBeUndefined();
  });

  it('deleteWidget removes from the store and the page; removeDomElement is an alias', () => {
    useStore.getState().updateDomElement('a', w('a') as any);
    useStore.getState().updateDomElement('b', w('b') as any);
    useStore.getState().deleteWidget('a');
    expect(Object.keys(useStore.getState().domElements)).toEqual(['b']);
    expect(Object.keys(useStore.getState().pages[0].dom)).toEqual(['b']);
    useStore.getState().removeDomElement('b');
    expect(useStore.getState().domElements).toEqual({});
    const same = useStore.getState().domElements;
    useStore.getState().deleteWidget('zzz');
    expect(useStore.getState().domElements).toBe(same);
  });

  it('importProjectSession strips legacy placeholders and keeps widgets', async () => {
    const fixture = (await import('./fixtures/legacy-board.trido.json')).default as any;
    const ok = await useStore.getState().importProjectSession(JSON.parse(JSON.stringify(fixture)));
    expect(ok).toBe(true);
    const s = useStore.getState();
    expect(s.pages[0].canvas as any).toBeDefined();
    expect(((s.pages[0].canvas as any).objects as any[]).some(o => o.isDomPlaceholder)).toBe(false);
    expect(Object.keys(s.domElements).sort()).toEqual(['no_placeholder_1', 'note_1', 'web_1']);
  });
});
