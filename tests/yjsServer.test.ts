// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import * as Y from 'yjs';
import { applySceneToDoc, sceneEquals, sceneFromDoc, type YScene } from '../services/yjsScene';
import { sleep, startHarness, waitUntil, type YHarness } from './yjsHarness';

const obj = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: 'rect', left: 1, top: 2, width: 30, height: 30, ...extra });
const widget = (id: string, extra: Record<string, unknown> = {}) => ({ id, html: '<div/>', componentType: 'TIMER', x: 0, y: 0, width: 10, height: 10, scaleX: 1, scaleY: 1, rotation: 0, zIndex: 1, ...extra });

let h: YHarness | null = null;
afterEach(async () => { await h?.stop(); h = null; delete process.env.TRIDO_CRDT; });

const scene = (objects: any[], widgets: Record<string, any> = {}, meta: any = {}): YScene => ({ objects, widgets, meta });

describe('yjs server transport', () => {
  it('announces crdt in room-role and converges two host sockets and a viewer', async () => {
    h = await startHarness();
    const a = await h.board('r1');
    expect(a.role).toBe('host');
    expect(a.crdt).toBe(true);
    const b = await h.board('r1', { token: a.token });
    expect(b.role).toBe('host');
    const v = await h.board('r1');
    expect(v.role).toBe('viewer');

    a.sync.pushScene(scene([obj('a1'), obj('a2')]));
    await waitUntil(() => b.sync.getScene().objects.length === 2, 3000, 'b sees a');
    b.sync.pushScene(scene([obj('a1'), obj('a2'), obj('b1')], { w: widget('w') }));
    await waitUntil(() => a.sync.getScene().objects.length === 3, 3000, 'a sees b');
    await waitUntil(() => v.sync.getScene().objects.length === 3, 3000, 'viewer sees');
    expect(sceneEquals(a.sync.getScene(), b.sync.getScene())).toBe(true);
    expect(v.sync.getScene().widgets.w).toBeTruthy();

    // concurrent edits from both devices merge
    a.sync.pushScene(scene([obj('a1', { left: 100 }), obj('a2'), obj('b1')], { w: widget('w') }));
    b.sync.pushScene(scene([obj('a1'), obj('a2'), obj('b1', { top: 77 })], { w: widget('w') }));
    await waitUntil(() => {
      const sa = a.sync.getScene().objects, sb = b.sync.getScene().objects;
      return sa.find(o => o.id === 'a1')?.left === 100 && sa.find(o => o.id === 'b1')?.top === 77 && sceneEquals(a.sync.getScene(), b.sync.getScene()) && sb.length === 3;
    }, 3000, 'merge');
    await waitUntil(() => sceneEquals(v.sync.getScene(), a.sync.getScene()), 3000, 'viewer converged');
  });

  it('viewers are read-only: writes are dropped and counted', async () => {
    h = await startHarness();
    const a = await h.board('r2');
    a.sync.pushScene(scene([obj('keep')]));
    const v = await h.board('r2');
    await waitUntil(() => v.sync.getScene().objects.length === 1, 3000, 'viewer initial');
    expect(v.sync.pushScene(scene([obj('evil')]))).toBe(false);

    const evil = new Y.Doc();
    applySceneToDoc(evil, scene([obj('evil')]), 'x');
    v.c.emit('y-update', { roomId: 'r2', update: Y.encodeStateAsUpdate(evil) });
    // a socket that never joined can't write either
    const stranger = await h.client();
    stranger.emit('y-update', { roomId: 'r2', update: Y.encodeStateAsUpdate(evil) });
    await waitUntil(() => h!.handlers.crdt!.stats().droppedNotHost >= 2, 3000, 'drops');
    expect(a.sync.getScene().objects.map(o => o.id)).toEqual(['keep']);
    expect(v.sync.getScene().objects.map(o => o.id)).toEqual(['keep']);
    expect(h.handlers.crdt!.stats().applied).toBe(1);
  });

  it('reconnect catch-up flows only the diff (state vectors) and offline edits merge', async () => {
    h = await startHarness();
    const a = await h.board('r3');
    const b = await h.board('r3', { token: a.token });
    const base = Array.from({ length: 60 }, (_, i) => obj(`o${i}`));
    a.sync.pushScene(scene(base));
    await waitUntil(() => b.sync.getScene().objects.length === 60, 3000, 'base');
    await sleep(30);

    b.sync.handleDisconnect();
    b.sync.pushScene(scene([...base, obj('offline-b')]));
    a.sync.pushScene(scene([...base, obj('online-a')]));
    await waitUntil(() => h!.handlers.crdt!.stats().applied >= 2, 3000, 'a applied');
    const before = b.c.all('y-update').length;
    b.sync.start();
    await waitUntil(() => {
      const ids = a.sync.getScene().objects.map(o => o.id);
      return ids.includes('offline-b') && ids.includes('online-a') && sceneEquals(a.sync.getScene(), b.sync.getScene());
    }, 3000, 'merged');
    const catchUp = b.c.all('y-update').slice(before);
    const fullSize = Y.encodeStateAsUpdate(b.sync.doc).length;
    const received = catchUp.reduce((n, p) => n + (p.update as Uint8Array).length, 0);
    expect(received).toBeLessThan(fullSize / 3); // only what b lacked, not the 60-object board
  });

  it('persists the merged document and reloads it lazily', async () => {
    h = await startHarness();
    const dir = h.dir;
    const a = await h.board('persist');
    a.sync.pushScene(scene([obj('p1'), obj('p2')], { w: widget('w') }, { pageIndex: 4 }));
    await waitUntil(() => h!.handlers.crdt!.stats().applied >= 1, 3000, 'applied');
    await h.handlers.crdt!.idle();
    const crdtDir = path.join(dir, 'crdt');
    const files = fs.readdirSync(crdtDir).filter(f => f.endsWith('.bin'));
    expect(files).toHaveLength(1);
    expect(files[0]).not.toContain('persist');
    expect(fs.statSync(path.join(crdtDir, files[0])).mode & 0o777).toBe(0o600);
    const token = a.token;
    h.store.flushSync();
    await h.stop({ keepDir: true });
    h = null;

    const h2 = await startHarness({ dir });
    h = h2;
    const a2 = await h2.board('persist', { token });
    expect(a2.role).toBe('host');
    expect(a2.sync.getScene().objects.map(o => o.id)).toEqual(['p1', 'p2']);
    expect(a2.sync.getScene().meta?.pageIndex).toBe(4);
    const v = await h2.board('persist');
    expect(v.sync.getScene().widgets.w).toBeTruthy();
    // quiz validation sees the mirrored legacy view
    expect(h2.store.rooms.get('persist')!.domElements).toHaveProperty('w');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('survives invalid updates and keeps serving', async () => {
    h = await startHarness();
    const a = await h.board('bad');
    a.sync.pushScene(scene([obj('good')]));
    await waitUntil(() => h!.handlers.crdt!.stats().applied >= 1, 3000, 'applied');
    for (const garbage of [[1, 2, 3, 4, 5], [255, 255, 255, 255, 255, 255, 255, 255], [1, 1, 1, 0, 0, 0]]) {
      a.c.emit('y-update', { roomId: 'bad', update: garbage });
    }
    a.c.emit('y-update', { roomId: 'bad', update: 'not bytes' });
    await waitUntil(() => h!.handlers.crdt!.stats().invalid + h!.handlers.crdt!.stats().droppedTooLarge >= 1, 3000, 'rejection');
    expect(a.c.all('sync-error').some(e => e.code === 'crdt_invalid_update' || e.code === 'crdt_update_too_large')).toBe(true);
    a.sync.pushScene(scene([obj('good'), obj('after')]));
    const b = await h.board('bad', { token: a.token });
    await waitUntil(() => b.sync.getScene().objects.length === 2, 3000, 'still works');
  });

  it('restores the last good snapshot when applyUpdate throws mid-way', async () => {
    let boom = false;
    h = await startHarness({
      applyUpdate: (doc, update, origin) => {
        Y.applyUpdate(doc, update, origin);
        if (boom) throw new Error('corrupt');
      }
    });
    const a = await h.board('restore');
    a.sync.pushScene(scene([obj('safe')]));
    await waitUntil(() => h!.handlers.crdt!.stats().applied >= 1, 3000, 'applied');
    await sleep(120); // let the snapshot timer refresh lastGood
    boom = true;
    a.sync.pushScene(scene([obj('safe'), obj('poison')]));
    await waitUntil(() => a.c.all('sync-error').some(e => e.code === 'crdt_invalid_update'), 3000, 'sync-error');
    boom = false;
    const yroom = h.handlers.crdt!.registry.get('restore')!;
    expect(sceneFromDoc(yroom.full).objects.map(o => o.id)).toEqual(['safe']);
    const b = await h.board('restore', { token: a.token });
    expect(b.sync.getScene().objects.map(o => o.id)).toEqual(['safe']);
    expect(h.handlers.crdt!.stats().restored).toBe(1);
  });

  it('enforces update size, rate and document size limits', async () => {
    h = await startHarness({ limits: { maxUpdateBytes: 2000, updatesPerSecond: 5, burst: 5, maxDocBytes: 5000 } });
    const a = await h.board('lim', { coalesceMs: 1 });
    const big = new Y.Doc();
    applySceneToDoc(big, scene([obj('big', { blob: 'x'.repeat(5000) })]), 'x');
    a.c.emit('y-update', { roomId: 'lim', update: Y.encodeStateAsUpdate(big) });
    await a.c.waitFor('sync-error', e => e.code === 'crdt_update_too_large');

    // doc cap: several 1.5 KB updates until the 5000 byte cap trips
    await sleep(1100); // refill tokens
    const codes: string[] = [];
    a.c.socket.on('sync-error', e => codes.push(e.code));
    for (let i = 0; i < 4; i++) {
      const d = new Y.Doc();
      applySceneToDoc(d, scene([obj(`k${i}`, { blob: 'y'.repeat(1500) })]), 'x');
      a.c.emit('y-update', { roomId: 'lim', update: Y.encodeStateAsUpdate(d) });
      await sleep(30);
    }
    await waitUntil(() => codes.includes('crdt_doc_too_large'), 3000, 'doc too large');

    // rate: 40 rapid updates, bucket of 5
    const before = h.handlers.crdt!.stats().droppedRate;
    for (let i = 0; i < 40; i++) {
      const d = new Y.Doc();
      applySceneToDoc(d, scene([obj(`r${i}`)]), 'x');
      a.c.emit('y-update', { roomId: 'lim', update: Y.encodeStateAsUpdate(d) });
    }
    await waitUntil(() => h!.handlers.crdt!.stats().droppedRate > before + 20, 3000, 'rate drops');
  });

  it('flag off: nothing changes for legacy clients', async () => {
    h = await startHarness({ crdt: false });
    expect(h.handlers.crdt).toBeUndefined();
    const host = await h.client();
    host.emit('join-room', { roomId: 'legacy' });
    const role = await host.waitFor('room-role');
    expect(role).not.toHaveProperty('crdt');
    host.emit('y-sync', { roomId: 'legacy', stateVector: [0] });
    host.emit('canvas-update', { roomId: 'legacy', data: [{ id: 'x' }] });
    const viewer = await h.client();
    viewer.emit('join-room', 'legacy');
    await viewer.waitFor('canvas-init', d => Array.isArray(d) && d.length === 1);
    await sleep(50);
    expect(host.count('y-update') + host.count('y-sync-reply')).toBe(0);
    expect(fs.existsSync(path.join(h.dir, 'crdt'))).toBe(false);
  });

  it('TRIDO_CRDT=1 env enables the transport by default', async () => {
    process.env.TRIDO_CRDT = '1';
    h = await startHarness({ crdt: undefined });
    expect(h.handlers.crdt).toBeDefined();
  });
});
