import { describe, expect, it } from 'vitest';
import { reconcilePlaceholders } from '../utils/scene/reconcile';
import { isSilenced, withoutEvents } from '../utils/scene/guard';
import { FakeCanvas, fakePlaceholderFactory, shape, widget } from './sceneHelpers';

const opts = { createPlaceholder: fakePlaceholderFactory };
const placeholders = (c: FakeCanvas) => c.objects.filter(o => o.isDomPlaceholder);

describe('reconcilePlaceholders', () => {
  it('creates a placeholder per widget with the widget geometry', () => {
    const c = new FakeCanvas();
    const r = reconcilePlaceholders(c, { a: widget('a', { x: 5, y: 6, width: 400, height: 300, rotation: 15 }) } as any, opts);
    expect(r.created).toEqual(['a']);
    const [p] = placeholders(c);
    expect(p).toMatchObject({ id: 'a', left: 5, top: 6, width: 400, height: 300, angle: 15 });
  });

  it('updates geometry when the store differs (and ignores sub-epsilon differences)', () => {
    const c = new FakeCanvas();
    const w = { a: widget('a') } as any;
    reconcilePlaceholders(c, w, opts);
    expect(reconcilePlaceholders(c, { a: widget('a', { x: 100.2 }) } as any, opts).updated).toEqual([]);
    const r = reconcilePlaceholders(c, { a: widget('a', { x: 250, width: 500 }) } as any, opts);
    expect(r.updated).toEqual(['a']);
    expect(placeholders(c)[0]).toMatchObject({ left: 250, width: 500, scaleX: 1 });
  });

  it('removes placeholders whose widget is gone and leaves drawn objects alone', () => {
    const c = new FakeCanvas();
    c.add(shape('s1'));
    reconcilePlaceholders(c, { a: widget('a'), b: widget('b') } as any, opts);
    const r = reconcilePlaceholders(c, { b: widget('b') } as any, opts);
    expect(r.removed).toEqual(['a']);
    expect(c.objects.map(o => o.id).sort()).toEqual(['b', 's1']);
  });

  it('discards a selection that contains a removed placeholder', () => {
    const c = new FakeCanvas();
    reconcilePlaceholders(c, { a: widget('a') } as any, opts);
    c.active = placeholders(c)[0];
    reconcilePlaceholders(c, {}, opts);
    expect(c.active).toBeNull();
  });

  it('removes duplicate placeholders of the same id', () => {
    const c = new FakeCanvas();
    c.objects.push(fakePlaceholderFactory(widget('a')), fakePlaceholderFactory(widget('a')));
    reconcilePlaceholders(c, { a: widget('a') } as any, opts);
    expect(placeholders(c)).toHaveLength(1);
  });

  it('is idempotent', () => {
    const c = new FakeCanvas();
    const w = { a: widget('a'), b: widget('b') } as any;
    reconcilePlaceholders(c, w, opts);
    const before = [...c.objects];
    const r = reconcilePlaceholders(c, w, opts);
    expect(r).toEqual({ created: [], updated: [], removed: [] });
    expect(c.objects).toEqual(before);
  });

  it('skipIds leaves a placeholder untouched (mid-gesture)', () => {
    const c = new FakeCanvas();
    reconcilePlaceholders(c, { a: widget('a') } as any, opts);
    const r = reconcilePlaceholders(c, { a: widget('a', { x: 999 }) } as any, { ...opts, skipIds: ['a'] });
    expect(r.updated).toEqual([]);
    expect(placeholders(c)[0].left).toBe(100);
  });

  it('runs inside the event guard: events it causes are silenced and never write back', () => {
    const c = new FakeCanvas();
    const storeWrites: string[] = [];
    const seen: boolean[] = [];
    // a typical handler: write back to the store unless silenced
    const handler = (e: any) => { seen.push(isSilenced(c)); if (!isSilenced(c)) storeWrites.push(e.target.id); };
    c.on('object:added', handler);
    c.on('object:removed', handler);
    reconcilePlaceholders(c, { a: widget('a') } as any, opts);
    reconcilePlaceholders(c, {}, opts);
    expect(seen).toEqual([true, true]);
    expect(storeWrites).toEqual([]);
    expect(isSilenced(c)).toBe(false); // released
  });

  it('guard is a re-entrancy counter', () => {
    const c = new FakeCanvas();
    withoutEvents(c, () => {
      withoutEvents(c, () => expect(isSilenced(c)).toBe(true));
      expect(isSilenced(c)).toBe(true);
    });
    expect(isSilenced(c)).toBe(false);
    expect(() => withoutEvents(c, () => { throw new Error('x'); })).toThrow();
    expect(isSilenced(c)).toBe(false);
  });
});
