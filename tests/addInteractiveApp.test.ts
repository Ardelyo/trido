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

const app = (over: Record<string, unknown> = {}) => ({
  title: 'Ayunan bandul',
  html: '<input id="len" type="range"><canvas id="c" width="400" height="300"></canvas>',
  css: 'canvas { background: #fff; }',
  js: 'document.getElementById("len").addEventListener("input", () => {});',
  ...over,
});

beforeEach(() => {
  installAgenticBoard({ current: { getWidth: () => 1920, getHeight: () => 1080 } });
  useStore.setState({ domElements: {}, pages: [{ canvas: {}, dom: {} }], currentPageIndex: 0, actionQueue: [], isActing: false, isThinking: false, agentTurnId: null } as any);
  board().beginTurnSources();
  stop = fakeProcessor();
});
afterEach(() => stop());

describe('add_interactive_app on the board', () => {
  it('places one interactive app card with the code the agent wrote', async () => {
    const r = await board().addInteractiveApp(app());
    expect(r.ok).toBe(true);
    expect(r.added).toMatchObject({ type: 'interactive app', title: 'Ayunan bandul' });
    const items = Object.values(useStore.getState().domElements) as any[];
    expect(items).toHaveLength(1);
    expect(items[0].componentType).toBe('INTERACTIVE_APP');
    expect(items[0].width).toBe(800);
    expect(items[0].height).toBe(600);
    expect(items[0].config).toEqual({ title: 'Ayunan bandul', html: app().html, css: app().css, js: app().js });
  });

  it('accepts a simulation that is only js', async () => {
    const r = await board().addInteractiveApp({ title: 'Gerak', js: 'document.body.append("x")' });
    expect(r.ok).toBe(true);
    expect(Object.keys(useStore.getState().domElements)).toHaveLength(1);
  });

  it('refuses an app with no code and adds nothing', async () => {
    const r = await board().addInteractiveApp({ title: 'Kosong', html: '', js: '' });
    expect(r).toMatchObject({ ok: false, field: 'html' });
    expect(Object.keys(useStore.getState().domElements)).toHaveLength(0);
  });

  it('refuses code that calls the network and adds nothing', async () => {
    const r = await board().addInteractiveApp(app({ js: "fetch('https://x.example/data')" }));
    expect(r).toMatchObject({ ok: false, field: 'js' });
    expect(r.reason).toMatch(/self-contained/);
    expect(Object.keys(useStore.getState().domElements)).toHaveLength(0);
  });

  it('adds one card when the same call arrives twice in a turn', async () => {
    const first = await board().addInteractiveApp(app());
    const second = await board().addInteractiveApp(app());
    expect(first.ok).toBe(true);
    expect(second.duplicate).toBe(true);
    expect(Object.keys(useStore.getState().domElements)).toHaveLength(1);
  });

  it('refuses while the teacher has pressed Hentikan', async () => {
    board().setStopped(true);
    try {
      const r = await board().addInteractiveApp(app());
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/pressed Stop/);
      expect(Object.keys(useStore.getState().domElements)).toHaveLength(0);
    } finally {
      board().setStopped(false);
    }
  });
});
