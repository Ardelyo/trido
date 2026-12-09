import { CanvasLike, FabricCanvasJson, FabricObjectJson, Scene, SERIALIZE_PROPS, WidgetMap, cloneJson, isPlaceholderJson } from './types';

/**
 * Serialise the drawn objects of a canvas. Widget placeholders (`isDomPlaceholder`) are derived state and are
 * NEVER written: the result keeps fabric's own shape (`{ version, objects, ... }`) so `pages[i].canvas` readers
 * and `loadFromJSON` keep working.
 */
export const serializeCanvas = (canvas: CanvasLike): FabricCanvasJson => {
  const json = canvas.toJSON ? canvas.toJSON([...SERIALIZE_PROPS]) : { objects: [] };
  const objects: FabricObjectJson[] = Array.isArray(json?.objects) ? json.objects.filter((o: unknown) => !isPlaceholderJson(o)) : [];
  return { ...json, objects };
};

/** Deep-cloned `{ objects, widgets }` of the live board (widgets come from the store, not from fabric). */
export const captureScene = (canvas: CanvasLike, widgets: WidgetMap): Scene => ({
  objects: cloneJson(serializeCanvas(canvas).objects),
  widgets: cloneJson(widgets),
});

/** Minimal fabric JSON for `loadFromJSON` from a scene. */
export const sceneToCanvasJson = (scene: Pick<Scene, 'objects'>, base?: Record<string, any>): FabricCanvasJson => ({
  version: '5.3.1',
  ...(base || {}),
  objects: cloneJson(scene.objects),
});
