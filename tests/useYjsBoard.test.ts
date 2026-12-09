// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createYjsBoardBinding, type YjsBoardStoreAdapter } from '../hooks/useYjsBoard';
import { beginSilent } from '../utils/scene';
import { sceneFromDoc } from '../services/yjsScene';

/** Tiny fabric stand-in: serialises its objects, loadFromJSON replaces them (synchronously). */
const fakeCanvas = (objects: any[] = []) => {
  const c: any = {
    objs: objects,
    loads: 0,
    getObjects: () => c.objs,
    toJSON: () => ({ version: '5.3.0', objects: JSON.parse(JSON.stringify(c.objs)) }),
    loadFromJSON: (json: any, cb?: () => void) => { c.loads++; c.objs = json.objects; cb?.(); },
    renderAll: () => {}, requestRenderAll: () => {}, setViewportTransform: (v: number[]) => { c.vp = v; }
  };
  return c;
};

const fakeStore = (widgets: Record<string, any> = {}) => {
  const s = { widgets, pageIndex: 0, viewport: [1, 0, 0, 1, 0, 0] as number[] | null, setWidgetsCalls: 0 };
  const adapter: YjsBoardStoreAdapter = {
    getWidgets: () => s.widgets,
    setWidgets: (w) => { s.setWidgetsCalls++; s.widgets = w; },
    getPageIndex: () => s.pageIndex,
    getViewport: () => s.viewport,
    setViewport: (v) => { s.viewport = v; }
  };
  return { s, adapter };
};

const tick = () => new Promise<void>(r => setTimeout(r, 70));

const make = (role: 'host' | 'viewer', canvas: any, store: YjsBoardStoreAdapter) => {
  const sent: { ev: string; p: any }[] = [];
  const b = createYjsBoardBinding({ roomId: 'r', role, send: (ev, p) => sent.push({ ev, p }), getCanvas: () => canvas, store, retryMs: 5 });
  return { b, sent, updates: () => sent.filter(x => x.ev === 'y-update') };
};

/** Pretend to be the server: replies to y-sync with an empty diff and the (empty) server state vector. */
const handshake = (b: ReturnType<typeof make>['b'], serverUpdate?: Uint8Array, serverSV?: Uint8Array) => {
  b.start();
  if (serverUpdate) b.handle('y-update', { roomId: 'r', update: serverUpdate, reason: 'sync' });
  b.handle('y-sync-reply', { roomId: 'r', stateVector: serverSV ?? new Uint8Array([0]) });
};

describe('createYjsBoardBinding', () => {
  it('host seeds an empty server doc from its CURRENT local state after the first sync, then pushes edits', async () => {
    const canvas = fakeCanvas([{ id: 'a', type: 'rect', left: 1 }, { id: 'agent_cursor', type: 'circle' }, { id: 'ph', isDomPlaceholder: true }]);
    const { s, adapter } = fakeStore({ w1: { id: 'w1', x: 1 } });
    const h = make('host', canvas, adapter);
    h.b.notifyLocalChange(); // before the first sync nothing is pushed
    await tick();
    expect(h.updates()).toHaveLength(0);

    handshake(h.b);
    await tick();
    const scene = h.b.sync.getScene();
    expect(scene.objects.map(o => o.id)).toEqual(['a']); // transient + placeholder excluded
    expect(Object.keys(scene.widgets)).toEqual(['w1']);
    expect(scene.meta?.pageIndex).toBe(0);
    expect(h.updates().length).toBeGreaterThan(0);

    const before = h.updates().length;
    canvas.objs[0].left = 99; s.widgets = { w1: { id: 'w1', x: 5 } };
    h.b.notifyLocalChange();
    await tick();
    expect(h.updates().length).toBe(before + 1);
    expect(sceneFromDoc(h.b.sync.doc).objects[0].left).toBe(99);
    h.b.dispose();
  });

  it('applies a remote scene without echoing it back (no y-update sent) and remote wins on first join', async () => {
    const src = make('host', fakeCanvas([{ id: 'r1', type: 'rect', left: 7 }]), fakeStore({ rw: { id: 'rw', x: 3 } }).adapter);
    handshake(src.b); await tick();
    const full = src.updates().map(u => u.p.update as Uint8Array);
    src.b.dispose();

    const canvas = fakeCanvas([{ id: 'mine', type: 'rect' }]);
    const { s, adapter } = fakeStore({});
    const h = make('host', canvas, adapter);
    handshake(h.b, full[full.length - 1], src.b.sync.getStateVector());
    await tick();
    expect(canvas.objs.map((o: any) => o.id)).toEqual(['r1']);
    expect(Object.keys(s.widgets)).toEqual(['rw']);
    // The applied remote state is not pushed back and local state did not overwrite the server's.
    expect(h.updates()).toHaveLength(0);
    h.b.notifyLocalChange(); await tick();
    expect(h.updates()).toHaveLength(0); // identical scene => no update at all
    h.b.dispose();
  });

  it('waits while the canvas is silenced (undo / page load) and then pushes once', async () => {
    const canvas = fakeCanvas([{ id: 'a', type: 'rect' }]);
    const h = make('host', canvas, fakeStore().adapter);
    handshake(h.b); await tick();
    const base = h.updates().length;
    const end = beginSilent(canvas);
    canvas.objs.push({ id: 'b', type: 'rect' });
    h.b.notifyLocalChange(); await tick();
    expect(h.updates().length).toBe(base);
    end(); await tick();
    expect(h.updates().length).toBe(base + 1);
    expect(sceneFromDoc(h.b.sync.doc).objects.map(o => o.id)).toEqual(['a', 'b']);
    h.b.dispose();
  });

  it('viewer is receive-only: notifyLocalChange never sends and remote viewport is applied', async () => {
    const host = make('host', fakeCanvas([{ id: 'x', type: 'rect' }]), (() => { const f = fakeStore(); f.s.viewport = [2, 0, 0, 2, 5, 6]; return f.adapter; })());
    handshake(host.b); await tick();
    const upd = host.updates().map(u => u.p.update as Uint8Array);
    const canvas = fakeCanvas();
    const { s, adapter } = fakeStore();
    const v = make('viewer', canvas, adapter);
    handshake(v.b, upd[upd.length - 1]);
    v.b.notifyLocalChange(); await tick();
    expect(v.updates()).toHaveLength(0);
    expect(canvas.objs.map((o: any) => o.id)).toEqual(['x']);
    expect(s.viewport).toEqual([2, 0, 0, 2, 5, 6]);
    expect(canvas.vp).toEqual([2, 0, 0, 2, 5, 6]);
    host.b.dispose(); v.b.dispose();
  });

  it('offline edits survive: disconnect, edit, re-start() sends the state vector and pushes the diff', async () => {
    const canvas = fakeCanvas([{ id: 'a', type: 'rect' }]);
    const h = make('host', canvas, fakeStore().adapter);
    handshake(h.b); await tick();
    h.b.handleDisconnect();
    const base = h.updates().length;
    canvas.objs.push({ id: 'off', type: 'rect' });
    h.b.notifyLocalChange(); await tick();
    expect(h.updates().length).toBe(base); // nothing sent while disconnected
    h.b.start();
    h.b.handle('y-sync-reply', { roomId: 'r', stateVector: new Uint8Array([0]) }); // server lacks everything
    expect(h.updates().length).toBe(base + 1);
    h.b.dispose();
  });
});
