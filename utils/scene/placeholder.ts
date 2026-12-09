import type { DomElementState } from '../../types';
import { getFabric } from '../fabricRuntime';
import type { CanvasLike } from './types';

/** Visual spec of a widget placeholder: an invisible, selectable rect that mirrors the widget's geometry. */
export const PLACEHOLDER_FILL = 'rgba(255,255,255,0.01)';
export const PLACEHOLDER_STROKE = '#1550aa';
export const DEFAULT_WIDGET_SIZE = { width: 400, height: 350 } as const;
export const DEFAULT_WIDGET_CENTER = { x: 960, y: 540 } as const;

export interface PlaceholderGeometry {
  left: number;
  top: number;
  width: number;
  height: number;
  angle: number;
  scaleX: 1;
  scaleY: 1;
}

const finite = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Fabric geometry a placeholder must have to mirror `w` (origin is the centre, scale is always 1). */
export const widgetGeometry = (w: Pick<DomElementState, 'x' | 'y' | 'width' | 'height' | 'rotation'>): PlaceholderGeometry => ({
  left: finite(w.x, DEFAULT_WIDGET_CENTER.x),
  top: finite(w.y, DEFAULT_WIDGET_CENTER.y),
  width: finite(w.width, DEFAULT_WIDGET_SIZE.width),
  height: finite(w.height, DEFAULT_WIDGET_SIZE.height),
  angle: finite(w.rotation, 0),
  scaleX: 1,
  scaleY: 1,
});

/** Creates the fabric rect for a widget. Only used with a real fabric (tests inject their own factory). */
export const createPlaceholderObject = (w: DomElementState, opts: { interactive?: boolean } = {}): any => {
  const fabric = getFabric();
  const interactive = opts.interactive !== false;
  return new fabric.Rect({
    ...widgetGeometry(w),
    fill: PLACEHOLDER_FILL,
    stroke: PLACEHOLDER_STROKE,
    strokeWidth: 1,
    originX: 'center',
    originY: 'center',
    id: w.id,
    isDomPlaceholder: true,
    selectable: interactive,
    evented: interactive,
    hasControls: true,
    hasBorders: true,
  } as any);
};

export const isPlaceholder = (o: any): boolean => !!o && o.isDomPlaceholder === true;

export const findPlaceholder = (canvas: CanvasLike, id: string): any | undefined =>
  canvas.getObjects().find((o: any) => isPlaceholder(o) && o.id === id);

/** Select the placeholder of a widget (e.g. right after the AI created it). No-op if there is none. */
export const selectPlaceholder = (canvas: CanvasLike & { setActiveObject?: (o: any) => unknown }, id: string): void => {
  const ph = findPlaceholder(canvas, id);
  if (ph && canvas.setActiveObject) {
    canvas.setActiveObject(ph);
    canvas.requestRenderAll?.();
  }
};

/**
 * Absolute (world) geometry of a placeholder, also while it is a member of an ActiveSelection (where
 * `left/top/scale` are relative to the selection group).
 */
export const readPlaceholderGeometry = (o: any): { x: number; y: number; width: number; height: number; rotation: number } => {
  if (o.group) {
    const fabric = getFabric();
    const d = fabric.util.qrDecompose(o.calcTransformMatrix());
    return {
      x: d.translateX,
      y: d.translateY,
      width: o.width * Math.abs(d.scaleX),
      height: o.height * Math.abs(d.scaleY),
      rotation: d.angle,
    };
  }
  return { x: o.left, y: o.top, width: o.width * (o.scaleX || 1), height: o.height * (o.scaleY || 1), rotation: o.angle || 0 };
};

/**
 * Remove the given objects the way a user delete does: widget placeholders go through `deleteWidget` (the reconciler
 * removes the placeholder), everything else is removed from the canvas. Widgets first, so one history entry covers both.
 */
export const removeObjects = (
  canvas: CanvasLike,
  objects: any[],
  deleteWidget: (id: string) => void,
): void => {
  const list = [...objects];
  // Members of an ActiveSelection must be released before they can be removed.
  canvas.discardActiveObject?.();
  for (const o of list) if (isPlaceholder(o)) deleteWidget(o.id);
  for (const o of list) if (!isPlaceholder(o)) canvas.remove(o);
  canvas.requestRenderAll?.();
};
