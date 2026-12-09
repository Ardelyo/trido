import type { DomElementState } from '../../types';

export type { DomElementState };

/** A serialised fabric object (`canvas.toJSON().objects[i]`). Placeholders are never part of a scene. */
export type FabricObjectJson = Record<string, any> & { id?: string; type?: string; isDomPlaceholder?: boolean };

/** Serialised fabric canvas (`canvas.toJSON(...)`): `objects` plus fabric's own metadata (version, background, ...). */
export type FabricCanvasJson = Record<string, any> & { objects: FabricObjectJson[] };

/** Widgets keyed by id: the store's `domElements`. The single source of truth for DOM widgets. */
export type WidgetMap = Record<string, DomElementState>;

/**
 * Everything that makes up one board page. `objects` are drawn fabric objects only: widget placeholders are
 * DERIVED from `widgets` by the reconciler and never stored.
 */
export interface Scene {
  objects: FabricObjectJson[];
  widgets: WidgetMap;
}

/** Extra props passed to `canvas.toJSON` so ids / z-order survive a round trip (and legacy placeholders can be detected). */
export const SERIALIZE_PROPS = ['id', 'zIndex', 'isDomPlaceholder'] as const;

/** Geometry fields of a widget: restored by undo/redo. Everything else (config, html, ...) is "content" and stays live. */
export const GEOMETRY_KEYS = ['x', 'y', 'width', 'height', 'scaleX', 'scaleY', 'rotation'] as const;

/**
 * The structural subset of a fabric canvas the scene layer needs. The real `fabric.Canvas` satisfies it; unit
 * tests use a tiny fake so no fabric (and no DOM canvas) is required.
 */
export interface CanvasLike {
  getObjects(): any[];
  add(...objects: any[]): unknown;
  remove(...objects: any[]): unknown;
  requestRenderAll?(): void;
  renderAll?(): void;
  getActiveObject?(): any;
  getActiveObjects?(): any[];
  discardActiveObject?(): unknown;
  toJSON?(propertiesToInclude?: string[]): any;
  loadFromJSON?(json: any, callback?: (...args: any[]) => void, reviver?: any): unknown;
  clear?(): unknown;
}

/** Deep copy of plain JSON-ish data (scenes are small and JSON-safe). */
export const cloneJson = <T>(value: T): T => {
  if (typeof structuredClone === 'function') {
    try { return structuredClone(value); } catch { /* fall through (functions / exotic values) */ }
  }
  return JSON.parse(JSON.stringify(value)) as T;
};

export const isPlaceholderJson = (o: unknown): boolean => !!o && typeof o === 'object' && (o as any).isDomPlaceholder === true;
