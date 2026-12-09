import type { DomElementState } from '../../types';
import { withoutEvents } from './guard';
import { createPlaceholderObject, isPlaceholder, widgetGeometry } from './placeholder';
import type { CanvasLike, WidgetMap } from './types';

export interface ReconcileOptions {
  /** Placeholders that must not be touched right now (e.g. being dragged by the user). */
  skipIds?: Iterable<string>;
  /** Factory for new placeholders. Defaults to a fabric `Rect` (see `placeholder.ts`). */
  createPlaceholder?: (widget: DomElementState) => any;
  /** Viewers / drawing tools: new placeholders are created non-interactive. */
  interactive?: boolean;
  /** Geometry tolerance in px. Default 0.5. */
  epsilon?: number;
}

export interface ReconcileResult {
  created: string[];
  updated: string[];
  removed: string[];
}

const near = (a: number, b: number, eps: number) => Math.abs(a - b) <= eps;

/**
 * Make the canvas' placeholder rects mirror `widgets` (store -> fabric, never the other way round):
 *   - a widget without placeholder gets one,
 *   - a placeholder whose geometry differs from its widget is updated,
 *   - a placeholder whose widget is gone (and duplicate placeholders of one id) is removed.
 * Runs inside `withoutEvents`, so the resulting `object:added/removed` events never write back to the store or
 * history. Idempotent: a second call with the same input changes nothing.
 */
export function reconcilePlaceholders(canvas: CanvasLike, widgets: WidgetMap, options: ReconcileOptions = {}): ReconcileResult {
  const result: ReconcileResult = { created: [], updated: [], removed: [] };
  const eps = options.epsilon ?? 0.5;
  const skip = new Set(options.skipIds ?? []);
  const make = options.createPlaceholder ?? ((w: DomElementState) => createPlaceholderObject(w, { interactive: options.interactive }));

  withoutEvents(canvas, () => {
    const existing = new Map<string, any>();
    const toRemove: any[] = [];
    for (const o of canvas.getObjects()) {
      if (!isPlaceholder(o)) continue;
      if (!widgets[o.id] || existing.has(o.id)) toRemove.push(o); // orphan or duplicate
      else existing.set(o.id, o);
    }

    if (toRemove.length) {
      const active = new Set<any>([...(canvas.getActiveObject?.() ? [canvas.getActiveObject!()] : []), ...(canvas.getActiveObjects?.() ?? [])]);
      if (toRemove.some((o) => active.has(o))) canvas.discardActiveObject?.();
      for (const o of toRemove) {
        if (skip.has(o.id) && widgets[o.id]) continue;
        canvas.remove(o);
        if (!widgets[o.id]) result.removed.push(o.id);
      }
    }

    for (const [id, widget] of Object.entries(widgets)) {
      if (!widget) continue;
      const ph = existing.get(id);
      if (!ph) {
        if (skip.has(id)) continue;
        canvas.add(make({ ...widget, id }));
        result.created.push(id);
        continue;
      }
      if (skip.has(id) || ph.group) continue; // mid-gesture, or part of an ActiveSelection (relative coordinates)
      const g = widgetGeometry(widget);
      const w = (ph.width ?? 0) * (ph.scaleX ?? 1);
      const h = (ph.height ?? 0) * (ph.scaleY ?? 1);
      const same =
        near(ph.left, g.left, eps) && near(ph.top, g.top, eps) &&
        near(w, g.width, eps) && near(h, g.height, eps) &&
        near(ph.angle ?? 0, g.angle, eps);
      if (!same) {
        ph.set({ left: g.left, top: g.top, width: g.width, height: g.height, scaleX: 1, scaleY: 1, angle: g.angle });
        ph.setCoords?.();
        result.updated.push(id);
      }
    }
  });

  if (result.created.length || result.updated.length || result.removed.length) canvas.requestRenderAll?.();
  return result;
}
