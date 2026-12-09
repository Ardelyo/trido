// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  applySceneToDoc, docFromScene, objectKeys, observeScene, sceneEquals, sceneFromDoc, type SceneChange, type YScene
} from '../services/yjsScene';

const obj = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: 'rect', left: 10, top: 20, width: 100, height: 50, fill: '#f00', ...extra });
const widget = (id: string, extra: Record<string, unknown> = {}) => ({ id, html: '<div>x</div>', componentType: 'TIMER', x: 0, y: 0, width: 200, height: 100, scaleX: 1, scaleY: 1, rotation: 0, zIndex: 1, ...extra });

const mulberry32 = (seed: number) => () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

describe('yjsScene model', () => {
  it('round-trips a scene and keeps z-order', () => {
    const scene: YScene = {
      objects: [obj('b'), obj('a'), obj('c')],
      widgets: { w1: widget('w1') },
      meta: { pageIndex: 2, lastViewport: [1, 0, 0, 1, 5, 6], background: '#fff' }
    };
    const doc = docFromScene(scene);
    const back = sceneFromDoc(doc);
    expect(back.objects.map(o => o.id)).toEqual(['b', 'a', 'c']);
    expect(back.widgets).toEqual(scene.widgets);
    expect(back.meta).toMatchObject({ pageIndex: 2, background: '#fff', lastViewport: [1, 0, 0, 1, 5, 6], schemaVersion: 1 });
  });

  it('generates stable keys for id-less objects (duplicates disambiguated)', () => {
    const a = objectKeys([{ type: 'line', x: 1 }, { type: 'line', x: 1 }, { id: 7 }]);
    expect(a[0]).toMatch(/^~/);
    expect(a[1]).toBe(`${a[0]}#2`);
    expect(a[2]).toBe('7');
    expect(objectKeys([{ type: 'line', x: 1 }])[0]).toBe(a[0]);
    const doc = docFromScene({ objects: [{ type: 'line', x: 1 }, { type: 'line', x: 1 }], widgets: {} });
    expect(sceneFromDoc(doc).objects).toHaveLength(2);
  });

  it('unchanged scene produces no update at all', () => {
    const scene: YScene = { objects: [obj('a'), obj('b')], widgets: { w: widget('w') }, meta: { pageIndex: 0 } };
    const doc = docFromScene(scene);
    const updates: Uint8Array[] = [];
    doc.on('update', u => updates.push(u));
    expect(applySceneToDoc(doc, scene, 'me')).toBe(false);
    // key order / undefined noise must not matter either
    expect(applySceneToDoc(doc, { ...scene, objects: [{ ...obj('a'), junk: undefined }, obj('b')] }, 'me')).toBe(false);
    expect(updates).toHaveLength(0);
  });

  it('one changed object yields a small update; delete and add are minimal', () => {
    const objects = Array.from({ length: 100 }, (_, i) => obj(`o${i}`, { left: i }));
    const doc = docFromScene({ objects, widgets: {} });
    const full = Y.encodeStateAsUpdate(doc).length;
    const updates: Uint8Array[] = [];
    doc.on('update', u => updates.push(u));
    const next = objects.map(o => (o.id === 'o42' ? { ...o, left: 999 } : o));
    expect(applySceneToDoc(doc, { objects: next, widgets: {} }, 'me')).toBe(true);
    expect(updates).toHaveLength(1);
    expect(updates[0].length).toBeLessThan(full / 20);
    expect(sceneFromDoc(doc).objects[42].left).toBe(999);

    applySceneToDoc(doc, { objects: next.filter(o => o.id !== 'o1'), widgets: {} }, 'me');
    expect(sceneFromDoc(doc).objects.find(o => o.id === 'o1')).toBeUndefined();
  });

  it('batches many edits into one transaction / one update event', () => {
    const doc = docFromScene({ objects: [obj('a')], widgets: {} });
    let n = 0;
    doc.on('update', () => n++);
    applySceneToDoc(doc, { objects: [obj('a', { left: 1 }), obj('b'), obj('c')], widgets: { w: widget('w') }, meta: { pageIndex: 3 } }, 'me');
    expect(n).toBe(1);
  });

  it('observeScene batches per transaction and ignores the local origin', () => {
    const a = docFromScene({ objects: [obj('a')], widgets: {} });
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    const changes: SceneChange[] = [];
    const un = observeScene(b, c => changes.push(c), 'LOCAL');
    // local edit on b: ignored
    applySceneToDoc(b, { objects: [obj('a'), obj('local')], widgets: {} }, 'LOCAL');
    expect(changes).toHaveLength(0);
    // remote edit: one callback with all three maps
    const sv = Y.encodeStateVector(b);
    applySceneToDoc(a, { objects: [obj('a', { left: 5 }), obj('z')], widgets: { w: widget('w') }, meta: { pageIndex: 1 } }, 'x');
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a, sv), 'remote');
    expect(changes).toHaveLength(1);
    expect(changes[0].objects.updated).toContain('a');
    expect(changes[0].objects.added).toContain('z');
    expect(changes[0].widgets.added).toEqual(['w']);
    expect(changes[0].meta).toContain('pageIndex');
    un();
    applySceneToDoc(a, { objects: [], widgets: {} }, 'x');
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)), 'remote');
    expect(changes).toHaveLength(1);
  });

  it('fuzz: two replicas with random concurrent ops converge (seeded)', () => {
    for (const seed of [1, 7, 42, 1234, 99999]) {
      const rnd = mulberry32(seed);
      const docs = [new Y.Doc(), new Y.Doc()];
      const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
      const exchange = () => {
        const [a, b] = docs;
        const ua = Y.encodeStateAsUpdate(a, Y.encodeStateVector(b));
        const ub = Y.encodeStateAsUpdate(b, Y.encodeStateVector(a));
        Y.applyUpdate(b, ua, 'r');
        Y.applyUpdate(a, ub, 'r');
      };
      for (let round = 0; round < 25; round++) {
        for (const d of docs) {
          const ops = 1 + Math.floor(rnd() * 4);
          for (let i = 0; i < ops; i++) {
            const s = sceneFromDoc(d);
            const r = rnd();
            if (r < 0.35) s.objects.push(obj(`o${Math.floor(rnd() * 12)}`, { left: Math.floor(rnd() * 1000) }));
            else if (r < 0.55 && s.objects.length) s.objects.splice(Math.floor(rnd() * s.objects.length), 1);
            else if (r < 0.75 && s.objects.length) { const o = pick(s.objects); o.left = Math.floor(rnd() * 1000); }
            else if (r < 0.9) { const id = `w${Math.floor(rnd() * 5)}`; s.widgets[id] = widget(id, { x: Math.floor(rnd() * 500) }); }
            else s.meta = { ...s.meta, pageIndex: Math.floor(rnd() * 5) };
            // duplicates by id would collapse; dedupe like a real scene
            const seen = new Set<string>();
            s.objects = s.objects.filter(o => (seen.has(o.id) ? false : (seen.add(o.id), true)));
            applySceneToDoc(d, s, 'local');
          }
        }
        if (rnd() < 0.5) exchange();
      }
      exchange();
      expect(sceneEquals(sceneFromDoc(docs[0]), sceneFromDoc(docs[1]))).toBe(true);
      expect(Y.encodeStateVector(docs[0])).toEqual(Y.encodeStateVector(docs[1]));
    }
  });

  it('perf: update sizes for a 200-object board (numbers recorded in docs/CRDT.md)', () => {
    const rnd = mulberry32(5);
    const objects = Array.from({ length: 200 }, (_, i) => ({
      id: `obj-${i}`, type: i % 4 === 0 ? 'path' : 'rect', left: Math.round(rnd() * 1920), top: Math.round(rnd() * 1080),
      width: Math.round(rnd() * 300), height: Math.round(rnd() * 300), angle: 0, scaleX: 1, scaleY: 1,
      fill: '#1e88e5', stroke: '#000000', strokeWidth: 2, opacity: 1,
      ...(i % 4 === 0 ? { path: Array.from({ length: 12 }, (_, k) => ['L', Math.round(rnd() * 500), k * 7]) } : {})
    }));
    const widgets = { w1: widget('w1'), w2: widget('w2', { componentType: 'QUIZ_ESSAY', config: { question: 'q' } }) };
    const sceneJson = JSON.stringify({ objects, widgets }).length;
    const doc = docFromScene({ objects, widgets });
    const full = Y.encodeStateAsUpdate(doc).length;
    const sizes: Record<string, number> = {};
    const measure = (name: string, next: YScene) => {
      let size = 0;
      const h = (u: Uint8Array) => { size += u.length; };
      doc.on('update', h);
      applySceneToDoc(doc, next, 'me');
      doc.off('update', h);
      sizes[name] = size;
    };
    let cur: YScene = { objects: objects.map(o => ({ ...o })), widgets: { ...widgets } };
    cur = { ...cur, objects: cur.objects.map((o, i) => (i === 100 ? { ...o, left: o.left + 5, top: o.top + 5 } : o)) };
    measure('move one object', cur);
    cur = { ...cur, objects: [...cur.objects, { id: 'new-1', type: 'rect', left: 1, top: 2, width: 3, height: 4, fill: '#fff' }] };
    measure('add one object', cur);
    cur = { ...cur, objects: cur.objects.filter(o => o.id !== 'obj-7') };
    measure('delete one object', cur);
    cur = { ...cur, widgets: { ...cur.widgets, w1: widget('w1', { x: 40 }) } };
    measure('move one widget', cur);
    cur = { ...cur, objects: cur.objects.map((o, i) => (i < 20 ? { ...o, left: o.left + 1 } : o)) };
    measure('nudge 20 objects (one transaction)', cur);
    measure('unchanged scene', cur);
    console.log('[yjs perf]', JSON.stringify({ sceneJsonChars: sceneJson, fullDocBytes: full, ...sizes }));
    expect(sizes['unchanged scene']).toBe(0);
    expect(sizes['move one object']).toBeLessThan(400) // object 100 is a 12-segment path;
    expect(sizes['move one widget']).toBeLessThan(250);
    expect(full).toBeLessThan(sceneJson * 1.3);
  });
});
