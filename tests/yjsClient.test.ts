// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createYjsBoardSync, type YjsSyncTimers } from '../services/yjsSync';
import { applySceneToDoc, sceneFromDoc, type YScene } from '../services/yjsScene';

const obj = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: 'rect', left: 1, ...extra });
const scene = (objects: any[]): YScene => ({ objects, widgets: {} });

/** Manual clock: timers only fire when `advance` is called. */
const fakeTimers = () => {
  let now = 0, id = 0;
  const q = new Map<number, { at: number; fn: () => void }>();
  const timers: YjsSyncTimers = {
    setTimeout: (fn, ms) => { q.set(++id, { at: now + ms, fn }); return id; },
    clearTimeout: h => { q.delete(h as number); }
  };
  return {
    timers,
    pending: () => q.size,
    advance(ms: number) {
      now += ms;
      for (const [k, t] of Array.from(q)) if (t.at <= now) { q.delete(k); t.fn(); }
    }
  };
};

const setup = (role: string, extra: Record<string, unknown> = {}) => {
  const clock = fakeTimers();
  const sent: { ev: string; p: any }[] = [];
  const sync = createYjsBoardSync({ roomId: 'r', role, send: (ev, p) => sent.push({ ev, p }), timers: clock.timers, ...extra });
  return { clock, sent, sync, updates: () => sent.filter(s => s.ev === 'y-update') };
};

describe('createYjsBoardSync', () => {
  it('start() sends y-sync with the state vector', () => {
    const { sync, sent } = setup('host');
    sync.start();
    expect(sent).toHaveLength(1);
    expect(sent[0].ev).toBe('y-sync');
    expect(sent[0].p.roomId).toBe('r');
    expect(Array.from(sent[0].p.stateVector)).toEqual(Array.from(sync.getStateVector()));
  });

  it('coalesces rapid local edits into one update per 50 ms window', () => {
    const { sync, clock, updates } = setup('host');
    sync.start();
    sync.pushScene(scene([obj('a')]));
    sync.pushScene(scene([obj('a'), obj('b')]));
    sync.pushScene(scene([obj('a'), obj('b'), obj('c')]));
    expect(updates()).toHaveLength(0);
    clock.advance(49);
    expect(updates()).toHaveLength(0);
    clock.advance(1);
    expect(updates()).toHaveLength(1);
    // the merged update carries all three edits
    const probe = new Y.Doc();
    Y.applyUpdate(probe, updates()[0].p.update);
    expect(sceneFromDoc(probe).objects.map(o => o.id)).toEqual(['a', 'b', 'c']);
    sync.pushScene(scene([obj('a')]));
    clock.advance(50);
    expect(updates()).toHaveLength(2);
  });

  it('no-op pushScene sends nothing', () => {
    const { sync, clock, updates } = setup('host');
    sync.start();
    sync.pushScene(scene([obj('a')]));
    clock.advance(50);
    sync.pushScene(scene([obj('a')]));
    clock.advance(500);
    expect(updates()).toHaveLength(1);
  });

  it('remote updates reach onRemoteScene; local edits are never echoed back', () => {
    const { sync, clock, sent } = setup('host');
    const seen: YScene[] = [];
    sync.onRemoteScene(s => seen.push(s));
    sync.start();
    sync.pushScene(scene([obj('local')]));
    clock.advance(50);
    expect(seen).toHaveLength(0);
    const sentBefore = sent.length;

    const remote = new Y.Doc();
    applySceneToDoc(remote, scene([obj('remote')]), 'x');
    sync.handle('y-update', { roomId: 'r', update: Y.encodeStateAsUpdate(remote), reason: 'remote' });
    expect(seen).toHaveLength(1);
    expect(seen[0].objects.map(o => o.id).sort()).toEqual(['local', 'remote']);
    // a remote update is not re-broadcast either
    clock.advance(500);
    expect(sent.length).toBe(sentBefore);
  });

  it('ignores events for other rooms and garbage payloads', () => {
    const { sync } = setup('host');
    const seen: unknown[] = [];
    sync.onRemoteScene(s => seen.push(s));
    sync.handle('y-update', { roomId: 'other', update: [0, 0] });
    sync.handle('y-update', { roomId: 'r', update: 'zzz' });
    sync.handle('y-update', null);
    sync.handle('y-update', { roomId: 'r', update: [9, 9, 9, 9] });
    expect(seen).toHaveLength(0);
  });

  it('y-sync-reply makes a host push exactly what the server lacks, then isSynced', () => {
    const { sync, sent, clock } = setup('host');
    sync.start();
    expect(sync.isSynced).toBe(false);
    sync.pushScene(scene([obj('offline')])); // made before the reply (e.g. offline)
    sync.handle('y-sync-reply', { roomId: 'r', stateVector: Y.encodeStateVector(new Y.Doc()) });
    expect(sync.isSynced).toBe(true);
    const ups = sent.filter(s => s.ev === 'y-update');
    expect(ups).toHaveLength(1);
    clock.advance(500);
    expect(sent.filter(s => s.ev === 'y-update')).toHaveLength(1); // buffered copy dropped, no duplicate
    const probe = new Y.Doc();
    Y.applyUpdate(probe, ups[0].p.update);
    expect(sceneFromDoc(probe).objects.map(o => o.id)).toEqual(['offline']);
  });

  it('server already up to date: reply triggers no update', () => {
    const { sync, sent } = setup('host');
    sync.start();
    sync.handle('y-sync-reply', { roomId: 'r', stateVector: sync.getStateVector() });
    expect(sent.filter(s => s.ev === 'y-update')).toHaveLength(0);
  });

  it('offline buffering: edits while disconnected are not sent; reconnect resyncs state vector and sends only the diff', () => {
    const { sync, sent, clock } = setup('host');
    sync.start();
    sync.pushScene(scene([obj('a')]));
    clock.advance(50);
    const serverDoc = new Y.Doc();
    Y.applyUpdate(serverDoc, sent.find(s => s.ev === 'y-update')!.p.update);
    sent.length = 0;

    sync.handleDisconnect();
    sync.pushScene(scene([obj('a'), obj('b')]));
    sync.pushScene(scene([obj('a'), obj('b'), obj('c')]));
    clock.advance(1000);
    expect(sent).toHaveLength(0);
    expect(sync.getScene().objects).toHaveLength(3);

    sync.start();
    expect(sent[0].ev).toBe('y-sync');
    sync.handle('y-sync-reply', { roomId: 'r', stateVector: Y.encodeStateVector(serverDoc) });
    const up = sent.filter(s => s.ev === 'y-update');
    expect(up).toHaveLength(1);
    Y.applyUpdate(serverDoc, up[0].p.update);
    expect(sceneFromDoc(serverDoc).objects.map(o => o.id)).toEqual(['a', 'b', 'c']);
    // diff is smaller than the full doc
    expect(up[0].p.update.length).toBeLessThan(Y.encodeStateAsUpdate(sync.doc).length);
  });

  it('viewers never send updates (pushScene is a no-op, even for forged local edits)', () => {
    const { sync, sent, clock } = setup('viewer');
    sync.start();
    expect(sync.pushScene(scene([obj('x')]))).toBe(false);
    applySceneToDoc(sync.doc, scene([obj('y')]), 'trido-local'); // even if the doc is poked directly
    sync.flush();
    clock.advance(1000);
    sync.handle('y-sync-reply', { roomId: 'r', stateVector: new Uint8Array([0]) });
    expect(sent.map(s => s.ev)).toEqual(['y-sync']);
    expect(sync.isSynced).toBe(true);
  });

  it('viewer reset (epoch change) rebuilds the doc and reports the whole scene', () => {
    const { sync, sent } = setup('viewer');
    const seen: YScene[] = [];
    sync.onRemoteScene(s => seen.push(s));
    sync.start();
    const server1 = new Y.Doc();
    applySceneToDoc(server1, scene([obj('old')]), 'x');
    sync.handle('y-update', { roomId: 'r', update: Y.encodeStateAsUpdate(server1), reason: 'sync', epoch: 'E1' });
    expect(seen.at(-1)!.objects.map(o => o.id)).toEqual(['old']);
    sync.start();
    expect(sent.at(-1)!.p.epoch).toBe('E1');

    const server2 = new Y.Doc();
    applySceneToDoc(server2, scene([obj('new')]), 'x');
    sync.handle('y-update', { roomId: 'r', update: Y.encodeStateAsUpdate(server2), reason: 'sync', epoch: 'E2', reset: true });
    expect(sync.getScene().objects.map(o => o.id)).toEqual(['new']);
    expect(seen.at(-1)!.objects.map(o => o.id)).toEqual(['new']);
  });

  it('stop() flushes pending edits and detaches observers', () => {
    const { sync, sent } = setup('host');
    const seen: unknown[] = [];
    sync.onRemoteScene(s => seen.push(s));
    sync.start();
    sync.pushScene(scene([obj('a')]));
    sync.stop();
    expect(sent.filter(s => s.ev === 'y-update')).toHaveLength(1);
    const remote = new Y.Doc();
    applySceneToDoc(remote, scene([obj('z')]), 'x');
    sync.handle('y-update', { roomId: 'r', update: Y.encodeStateAsUpdate(remote) });
    expect(seen).toHaveLength(0);
  });
});
