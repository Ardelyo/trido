import { describe, expect, it } from 'vitest';
import {
  buildObservationPayload,
  collectWidgetProbes,
  issueSignature,
  objectBox,
  observeBoard,
  widgetBox
} from '../utils/boardObserver';
import type { BoardIssue } from '../utils/boardObserver';

const VP = { left: 0, top: 0, width: 1920, height: 1080 };
const rect = (id: string, left: number, top: number, width: number, height: number, extra: Record<string, unknown> = {}) =>
  ({ id, type: 'rect', left, top, width, height, ...extra });
const text = (id: string, left: number, top: number, width = 120, height = 30) =>
  ({ id, type: 'i-text', left, top, width, height, text: id });
const widget = (x: number, y: number, width = 400, height = 300, componentType = 'DOCUMENT_PAGE') =>
  ({ x, y, width, height, scaleX: 1, scaleY: 1, componentType });
const kinds = (r: ReturnType<typeof observeBoard>) => r.issues.map(i => i.kind);

describe('geometry helpers', () => {
  it('widgetBox is centred on x/y and honours scale', () => {
    expect(widgetBox({ x: 500, y: 300, width: 200, height: 100 })).toEqual({ left: 400, top: 250, width: 200, height: 100 });
    expect(widgetBox({ x: 0, y: 0, width: 100, height: 100, scaleX: 2, scaleY: 0.5 })).toEqual({ left: -100, top: -25, width: 200, height: 50 });
    expect(widgetBox({} as any)).toBeNull();
  });

  it('objectBox handles origin, scale, radius and rotation', () => {
    expect(objectBox({ left: 100, top: 100, width: 50, height: 20 })).toEqual({ left: 100, top: 100, width: 50, height: 20 });
    expect(objectBox({ left: 100, top: 100, width: 50, height: 20, originX: 'center', originY: 'center' })).toEqual({ left: 75, top: 90, width: 50, height: 20 });
    expect(objectBox({ left: 0, top: 0, width: 10, height: 10, scaleX: 3, scaleY: 2 })).toEqual({ left: 0, top: 0, width: 30, height: 20 });
    expect(objectBox({ left: 10, top: 10, radius: 20 })).toEqual({ left: 10, top: 10, width: 40, height: 40 });
    const rotated = objectBox({ left: 0, top: 0, width: 100, height: 100, originX: 'center', originY: 'center', angle: 45 })!;
    expect(rotated.width).toBeCloseTo(141.42, 1);
    expect(rotated.left).toBeCloseTo(-70.71, 1);
    expect(objectBox({ left: 'x' } as any)).toBeNull();
  });
});

describe('overlap detection', () => {
  it('flags two widgets stacked at the same spot (the default for several AI widgets)', () => {
    const r = observeBoard([], { a: widget(960, 540), b: widget(960, 540, 440, 480) }, VP);
    expect(kinds(r)).toEqual(['overlap']);
    expect(r.issues[0].ids.sort()).toEqual(['a', 'b']);
    expect(r.issues[0].severity).toBe('high');
  });

  it('does not flag separated widgets or neighbours that merely touch', () => {
    const r = observeBoard([], { a: widget(400, 300), b: widget(1000, 300), c: widget(1400, 300, 400, 300) }, VP);
    expect(r.issues).toEqual([]);
  });

  it('ignores text fully inside a shape (intentional label)', () => {
    const r = observeBoard([rect('box', 100, 100, 300, 120), text('label', 150, 140)], {}, VP);
    expect(r.issues).toEqual([]);
  });

  it('flags text that sticks out of the shape it is on', () => {
    const r = observeBoard([rect('box', 100, 100, 100, 60), text('label', 150, 110, 200, 30)], {}, VP);
    expect(kinds(r)).toEqual(['overlap']);
  });

  it('flags text drawn on top of other text, even if one contains the other', () => {
    const r = observeBoard([text('t1', 100, 100, 200, 40), text('t2', 110, 105, 100, 20)], {}, VP);
    expect(kinds(r)).toEqual(['overlap']);
  });

  it('ignores connectors / paths / lines for overlap', () => {
    const r = observeBoard([
      rect('s1', 100, 100, 200, 100), rect('s2', 500, 100, 200, 100),
      { id: 'path_1', type: 'path', left: 150, top: 120, width: 600, height: 40 },
      { id: 'ln', type: 'line', left: 120, top: 130, width: 500, height: 2 }
    ], {}, VP);
    expect(r.issues).toEqual([]);
    expect(r.summary.objectCount).toBe(4);
  });

  it('a widget covering a shape is an overlap (widgets paint above the canvas)', () => {
    const r = observeBoard([rect('s', 800, 400, 200, 200)], { w: widget(900, 500, 400, 300) }, VP);
    expect(kinds(r)).toEqual(['overlap']);
  });

  it('skips fabric placeholders: the widget entry represents them (no self-overlap)', () => {
    const r = observeBoard([{ id: 'w', type: 'rect', left: 960, top: 540, width: 400, height: 300, originX: 'center', originY: 'center', isDomPlaceholder: true }], { w: widget(960, 540) }, VP);
    expect(r.issues).toEqual([]);
    expect(r.summary).toMatchObject({ objectCount: 0, widgetCount: 1 });
  });

  it('ignores trivially small overlaps', () => {
    const r = observeBoard([rect('a', 0, 0, 100, 100), rect('b', 95, 95, 100, 100)], {}, VP);
    expect(r.issues).toEqual([]);
  });

  it('only reports issues involving focus ids (pre-existing user clutter is left alone)', () => {
    const objs = [rect('old1', 100, 100, 200, 200), rect('old2', 150, 150, 200, 200), rect('new1', 160, 160, 200, 200)];
    const unfiltered = observeBoard(objs, {}, VP);
    expect(unfiltered.issues.length).toBe(3);
    const focused = observeBoard(objs, {}, VP, { focusIds: ['new1'] });
    expect(focused.issues.map(i => i.ids.sort().join('+'))).toEqual(expect.arrayContaining(['new1+old1', 'new1+old2']));
    expect(focused.issues.some(i => i.ids.sort().join('+') === 'old1+old2')).toBe(false);
    expect(observeBoard(objs, {}, VP, { focusIds: [] }).issues).toEqual([]);
  });
});

describe('viewport checks', () => {
  it('off_viewport: item entirely outside the visible rectangle', () => {
    const r = observeBoard([rect('far', 5000, 4000, 200, 100)], { w: widget(-900, 540) }, VP);
    expect(r.issues.map(i => `${i.kind}:${i.ids[0]}`).sort()).toEqual(['off_viewport:far', 'off_viewport:w']);
    expect(r.issues.find(i => i.ids[0] === 'w')!.severity).toBe('high');
  });

  it('clipped: partly visible item that would fit on screen (e.g. a big widget at TOP_LEFT)', () => {
    const r = observeBoard([], { w: widget(288, 162, 720, 560, 'MERMAID_DIAGRAM') }, VP);
    const clipped = r.issues.find(i => i.kind === 'clipped');
    expect(clipped).toBeTruthy();
    expect(clipped!.detail).toMatch(/% visible/);
  });

  it('does not nag about items bigger than the whole screen (moving cannot help)', () => {
    const r = observeBoard([], { huge: widget(960, 540, 3000, 2000) }, VP);
    expect(r.issues.filter(i => i.kind === 'clipped')).toEqual([]);
  });

  it('respects a panned / zoomed viewport given as x/y aliases', () => {
    const r = observeBoard([rect('a', 3000, 3000, 100, 100)], {}, { x: 2900, y: 2900, width: 500, height: 400 });
    expect(r.issues).toEqual([]);
    const off = observeBoard([rect('a', 100, 100, 100, 100)], {}, { x: 2900, y: 2900, width: 500, height: 400 });
    expect(kinds(off)).toEqual(['off_viewport']);
  });
});

describe('too_small / empty_render', () => {
  it('too_small widget and barely visible shapes (low severity)', () => {
    const r = observeBoard([rect('dot', 300, 300, 4, 4)], { w: widget(600, 400, 90, 60) }, VP);
    expect(r.issues.find(i => i.ids[0] === 'w')).toMatchObject({ kind: 'too_small', severity: 'medium' });
    expect(r.issues.find(i => i.ids[0] === 'dot')).toMatchObject({ kind: 'too_small', severity: 'low' });
  });

  it('empty_render comes only from DOM probes: error panel and blank diagram', () => {
    const doms = { m1: widget(500, 400, 500, 400, 'MERMAID_DIAGRAM'), m2: widget(1300, 400, 500, 400, 'MARKMAP_MINDMAP'), n: widget(500, 800, 300, 200, 'TIMER') };
    const probes = {
      m1: { mounted: true, rendered: true, hasError: true },
      m2: { mounted: true, rendered: false, hasError: false },
      n: { mounted: true, rendered: false, hasError: false }
    };
    const r = observeBoard([], doms, VP, { probes });
    expect(r.issues.filter(i => i.kind === 'empty_render').map(i => i.ids[0]).sort()).toEqual(['m1', 'm2']);
    // no probes -> no signal (nothing guessed)
    expect(observeBoard([], doms, VP).issues.filter(i => i.kind === 'empty_render')).toEqual([]);
    // a widget that is not mounted yet is not "empty"
    const unmounted = observeBoard([], { m1: doms.m1 }, VP, { probes: { m1: { mounted: false, rendered: false, hasError: false } } });
    expect(unmounted.issues).toEqual([]);
  });
});

describe('summary', () => {
  it('counts objects/widgets and returns union bounds + per-id boxes', () => {
    const r = observeBoard([rect('a', 100, 100, 50, 50), rect('b', 400, 300, 100, 100)], { w: widget(1000, 700, 200, 100) }, VP);
    expect(r.summary.objectCount).toBe(2);
    expect(r.summary.widgetCount).toBe(1);
    expect(r.summary.bounds).toEqual({ left: 100, top: 100, right: 1100, bottom: 750, width: 1000, height: 650 });
    expect(r.boxes.a).toEqual([100, 100, 50, 50, 100, 100]);
    expect(r.boxes.w).toEqual([900, 650, 200, 100, 1000, 700]); // [box..., anchorX, anchorY] -> centre anchor for widgets
  });

  it('empty board', () => {
    expect(observeBoard(null, null, VP)).toEqual({ issues: [], summary: { objectCount: 0, widgetCount: 0, bounds: null }, boxes: {} });
    expect(observeBoard({ getObjects: () => { throw new Error('x'); } }, {}, VP).issues).toEqual([]);
  });

  it('accepts a fabric-like canvas object', () => {
    const canvas = { getObjects: () => [rect('a', 0, 0, 100, 100), rect('b', 10, 10, 100, 100)] };
    expect(kinds(observeBoard(canvas, {}, VP))).toEqual(['overlap']);
  });
});

describe('collectWidgetProbes (DOM, existing markers only)', () => {
  const mount = (html: string) => {
    const root = document.createElement('div');
    root.innerHTML = html;
    return root;
  };

  it('reads rendered content, the Mermaid failure panel and an explicit data-render-error marker', () => {
    const root = mount(`
      <div data-widget-host="ok"><svg></svg></div>
      <div data-widget-host="textual">Isi catatan</div>
      <div data-widget-host="blank"></div>
      <div data-widget-host="mermaidFail"><div><b>Gagal merender diagram Mermaid:</b> Parse error</div></div>
      <div data-widget-host="marked"><div data-render-error="1"></div></div>`);
    const p = collectWidgetProbes(['ok', 'textual', 'blank', 'mermaidFail', 'marked', 'missing'], root);
    expect(p.ok).toEqual({ mounted: true, rendered: true, hasError: false });
    expect(p.textual.rendered).toBe(true);
    expect(p.blank).toEqual({ mounted: true, rendered: false, hasError: false });
    expect(p.mermaidFail.hasError).toBe(true);
    expect(p.marked.hasError).toBe(true);
    expect(p.missing).toEqual({ mounted: false, rendered: false, hasError: false });
  });

  it('survives ids that need escaping', () => {
    const root = mount('<div data-widget-host="a&quot;b"></div>');
    expect(() => collectWidgetProbes(['a"b', 'x]y'], root)).not.toThrow();
  });
});

describe('observation payload (<2KB, no images)', () => {
  const manyIssues = (n: number): BoardIssue[] =>
    Array.from({ length: n }, (_, i) => ({
      kind: 'overlap' as const,
      ids: [`web_17000000${i}`, `web_17100000${i}`],
      detail: `${30 + (i % 60)}% of the smaller item is covered`,
      severity: i % 3 === 0 ? 'high' as const : 'medium' as const
    }));

  it('stays under 2000 bytes however many issues exist, highest severity first, and records what was left out', () => {
    const issues = manyIssues(60);
    const boxes: Record<string, [number, number, number, number, number, number]> = {};
    for (const i of issues) for (const id of i.ids) boxes[id] = [100, 200, 300, 400, 250, 350];
    const result = { issues, summary: { objectCount: 10, widgetCount: 50, bounds: null }, boxes };
    const payload = buildObservationPayload(result, VP);
    expect(new TextEncoder().encode(payload).length).toBeLessThanOrEqual(2000);
    const parsed = JSON.parse(payload);
    expect(parsed.v).toBe(1);
    expect(parsed.vp).toEqual([0, 0, 1920, 1080]);
    expect(parsed.n).toEqual([10, 50]);
    expect(parsed.issues[0].s).toBe('H');
    expect(parsed.more).toBe(60 - parsed.issues.length);
    for (const iss of parsed.issues) for (const id of iss.ids) expect(parsed.boxes[id]).toBeTruthy();
    expect(payload).not.toMatch(/data:image|base64/);
  });

  it('small boards keep every issue and include the geometry the model needs', () => {
    const r = observeBoard([], { a: widget(960, 540), b: widget(960, 540) }, VP);
    const parsed = JSON.parse(buildObservationPayload(r, VP));
    expect(parsed.issues).toHaveLength(1);
    expect(parsed.issues[0]).toMatchObject({ k: 'overlap', s: 'H' });
    expect(parsed.boxes.a).toEqual([760, 390, 400, 300, 960, 540]);
    expect(parsed.more).toBeUndefined();
  });

  it('issueSignature ignores order of ids and issues', () => {
    const a: BoardIssue[] = [
      { kind: 'overlap', ids: ['x', 'y'], detail: '', severity: 'high' },
      { kind: 'clipped', ids: ['z'], detail: '', severity: 'medium' }
    ];
    const b: BoardIssue[] = [
      { kind: 'clipped', ids: ['z'], detail: 'other', severity: 'high' },
      { kind: 'overlap', ids: ['y', 'x'], detail: '', severity: 'low' }
    ];
    expect(issueSignature(a)).toBe(issueSignature(b));
  });
});
