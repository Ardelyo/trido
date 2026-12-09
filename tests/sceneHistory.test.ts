import { describe, expect, it } from 'vitest';
import { createSceneController } from '../utils/scene/controller';
import { FakeCanvas, fakePlaceholderFactory, shape, widget } from './sceneHelpers';
import type { WidgetMap } from '../utils/scene/types';

const setup = () => {
  const canvas = new FakeCanvas();
  const store = { widgets: {} as WidgetMap };
  const ctl = createSceneController({
    canvas,
    getWidgets: () => store.widgets,
    setWidgets: (w) => { store.widgets = w; },
    getReconcileOptions: () => ({ createPlaceholder: fakePlaceholderFactory } as any),
  });
  const ids = () => canvas.objects.filter(o => !o.isDomPlaceholder).map(o => o.id);
  const phs = () => canvas.objects.filter(o => o.isDomPlaceholder).map(o => o.id).sort();
  return { canvas, store, ctl, ids, phs };
};

describe('scene history (atomic objects + widgets)', () => {
  it('undo/redo restores both halves atomically', () => {
    const { canvas, store, ctl, ids, phs } = setup();
    ctl.resetHistory(true);
    store.widgets = { w1: widget('w1') } as any;
    ctl.reconcile();
    ctl.commit();
    canvas.add(shape('s1'));
    ctl.commit();
    expect(ctl.undo()).toBe(true);
    expect(ids()).toEqual([]);
    expect(Object.keys(store.widgets)).toEqual(['w1']);
    expect(phs()).toEqual(['w1']);
    expect(ctl.redo()).toBe(true);
    expect(ids()).toEqual(['s1']);
    expect(phs()).toEqual(['w1']);
  });

  it('undo of a widget drag restores its geometry', () => {
    const { store, ctl, phs, canvas } = setup();
    store.widgets = { w1: widget('w1', { x: 100 }) } as any;
    ctl.reconcile();
    ctl.resetHistory(true);
    store.widgets = { w1: { ...store.widgets.w1, x: 400 } } as any; // drag
    ctl.reconcile();
    expect(ctl.commit()).toBe(true);
    ctl.undo();
    expect(store.widgets.w1.x).toBe(100);
    expect(canvas.objects.find(o => o.id === 'w1')!.left).toBe(100);
    expect(phs()).toEqual(['w1']);
    ctl.redo();
    expect(store.widgets.w1.x).toBe(400);
  });

  it('undo after widget deletion brings the widget back with its state', () => {
    const { store, ctl, phs } = setup();
    store.widgets = { w1: widget('w1', { config: { title: 'Kuis', marks: [1, 2] }, html: '<b>keep</b>' }) } as any;
    ctl.reconcile();
    ctl.resetHistory(true);
    store.widgets = {};
    ctl.reconcile();
    ctl.commit();
    expect(phs()).toEqual([]);
    ctl.undo();
    expect(store.widgets.w1).toMatchObject({ html: '<b>keep</b>', config: { title: 'Kuis', marks: [1, 2] } });
    expect(phs()).toEqual(['w1']);
  });

  it('widget content edits are live: undoing a shape does not roll content back', () => {
    const { store, canvas, ctl } = setup();
    store.widgets = { w1: widget('w1', { config: { n: 1 } }) } as any;
    ctl.reconcile();
    ctl.resetHistory(true);
    canvas.add(shape('s1'));
    ctl.commit();
    store.widgets = { w1: { ...store.widgets.w1, config: { n: 2 } } } as any;
    ctl.history.noteLive(store.widgets);
    expect(ctl.commit()).toBe(false); // content-only change is not an undo step
    ctl.undo();
    expect(store.widgets.w1.config).toEqual({ n: 2 });
  });

  it('commits are no-ops while the event guard is held (programmatic changes)', () => {
    const { canvas, ctl } = setup();
    ctl.resetHistory(true);
    const before = ctl.history.size;
    canvas.on('object:added', () => ctl.commit());
    ctl.reconcile();
    canvas.add(shape('s1')); // user-ish add => commit
    expect(ctl.history.size).toBe(before + 1);
    ctl.loadCanvasJson({ objects: [] }, undefined);
    expect(ctl.history.size).toBe(before + 1);
  });

  it('applyScene (AI undo) restores objects and widgets, content included', () => {
    const { canvas, store, ctl, ids, phs } = setup();
    store.widgets = { w1: widget('w1', { config: { v: 'old' } }) } as any;
    canvas.add(shape('keep'));
    ctl.reconcile();
    const snap = ctl.capture();
    canvas.add(shape('ai'));
    store.widgets = { w1: { ...store.widgets.w1, config: { v: 'new' } }, w2: widget('w2') } as any;
    ctl.reconcile();
    ctl.applyScene(snap);
    expect(ids()).toEqual(['keep']);
    expect(store.widgets.w1.config).toEqual({ v: 'old' });
    expect(Object.keys(store.widgets)).toEqual(['w1']);
    expect(phs()).toEqual(['w1']);
  });

  it('serialises overlapping loads: the latest wins and the canvas is never half-loaded', () => {
    const { canvas, store, ctl, ids } = setup();
    canvas.loadAsync = true;
    ctl.loadCanvasJson({ objects: [{ id: 'A', type: 'rect', left: 0, top: 0, width: 1, height: 1 }] }, { a: widget('a') } as any);
    expect(ctl.isLoading()).toBe(true);
    ctl.loadCanvasJson({ objects: [{ id: 'B', type: 'rect', left: 0, top: 0, width: 1, height: 1 }] }, { b: widget('b') } as any);
    canvas.flushLoads(); // A done -> B starts
    canvas.flushLoads(); // B done
    expect(ctl.isLoading()).toBe(false);
    expect(ids()).toEqual(['B']);
    expect(Object.keys(store.widgets)).toEqual(['b']);
    expect(canvas.objects.filter(o => o.isDomPlaceholder).map(o => o.id)).toEqual(['b']);
  });

  it('clearAll is one undoable step', () => {
    const { canvas, store, ctl, ids, phs } = setup();
    store.widgets = { w1: widget('w1') } as any;
    canvas.add(shape('s1'));
    ctl.reconcile();
    ctl.resetHistory(true);
    ctl.clearAll();
    expect(ids()).toEqual([]);
    expect(Object.keys(store.widgets)).toEqual([]);
    ctl.undo();
    expect(ids()).toEqual(['s1']);
    expect(phs()).toEqual(['w1']);
  });
});
