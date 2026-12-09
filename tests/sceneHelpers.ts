import type { CanvasLike } from '../utils/scene/types';

/** Tiny structural fake of a fabric canvas: objects array, add/remove events, sync JSON load. */
export interface FakeObject {
  id?: string;
  type?: string;
  isDomPlaceholder?: boolean;
  left: number; top: number; width: number; height: number; scaleX: number; scaleY: number; angle: number;
  [k: string]: any;
}

export class FakeCanvas implements CanvasLike {
  objects: FakeObject[] = [];
  handlers: Record<string, Array<(e: any) => void>> = {};
  active: any = null;
  backgroundColor = '';
  renders = 0;
  loadAsync = false;
  pendingLoads: Array<() => void> = [];

  on(ev: string, fn: (e: any) => void) { (this.handlers[ev] ||= []).push(fn); }
  fire(ev: string, target: any) { (this.handlers[ev] || []).forEach(h => h({ target })); }
  getObjects() { return this.objects; }
  add(...os: FakeObject[]) { os.forEach(o => { this.objects.push(o); this.fire('object:added', o); }); }
  remove(...os: FakeObject[]) { os.forEach(o => { const i = this.objects.indexOf(o); if (i >= 0) { this.objects.splice(i, 1); this.fire('object:removed', o); } }); }
  clear() { [...this.objects].forEach(o => this.remove(o)); }
  requestRenderAll() { this.renders++; }
  renderAll() { this.renders++; }
  getActiveObject() { return this.active; }
  getActiveObjects() { return this.active ? [this.active] : []; }
  discardActiveObject() { this.active = null; }
  toJSON(props: string[] = []) {
    return {
      version: '5.3.1',
      objects: this.objects.map(o => {
        const out: any = { type: o.type ?? 'rect', left: o.left, top: o.top, width: o.width, height: o.height, scaleX: o.scaleX, scaleY: o.scaleY, angle: o.angle };
        props.forEach(p => { if (o[p] !== undefined) out[p] = o[p]; });
        return out;
      }),
    };
  }
  loadFromJSON(json: any, cb?: () => void) {
    const run = () => {
      this.clear();
      (json.objects || []).forEach((o: any) => this.add({ scaleX: 1, scaleY: 1, angle: 0, ...o, set(this: any, p: any) { Object.assign(this, p); } }));
      cb?.();
    };
    if (this.loadAsync) this.pendingLoads.push(run); else run();
  }
  flushLoads() { const l = this.pendingLoads.splice(0); l.forEach(f => f()); }
}

export const fakePlaceholderFactory = (w: any): FakeObject => ({
  id: w.id, isDomPlaceholder: true, type: 'rect',
  left: w.x, top: w.y, width: w.width, height: w.height, scaleX: 1, scaleY: 1, angle: w.rotation || 0,
  set(this: any, p: any) { Object.assign(this, p); },
  setCoords() {},
} as any);

export const widget = (id: string, over: Record<string, any> = {}) => ({
  id, html: `<div>${id}</div>`, x: 100, y: 100, width: 300, height: 200, scaleX: 1, scaleY: 1, rotation: 0, zIndex: 10, ...over,
});

export const shape = (id: string, over: Record<string, any> = {}): FakeObject => ({
  id, type: 'rect', left: 10, top: 10, width: 50, height: 50, scaleX: 1, scaleY: 1, angle: 0,
  set(this: any, p: any) { Object.assign(this, p); }, ...over,
} as any);
