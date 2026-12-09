import { GEOMETRY_KEYS, Scene, WidgetMap, cloneJson } from './types';
import type { DomElementState } from '../../types';

/**
 * Atomic undo/redo over `{ objects, widgets }`.
 *
 * Entries are compared by objects + widget ids + widget GEOMETRY only: editing a widget's content (config, html)
 * never creates an entry. Content is tracked live (`noteLive`) and re-applied when an entry is restored, so undoing
 * a shape never rolls back, e.g., attendance marks, while a deleted widget comes back with its last known content.
 */
const geometryOf = (w: DomElementState) => {
  const g: Record<string, unknown> = {};
  for (const k of GEOMETRY_KEYS) g[k] = (w as any)?.[k];
  return g;
};

const keyOf = (s: Scene): string => {
  const widgets: Record<string, unknown> = {};
  for (const id of Object.keys(s.widgets).sort()) widgets[id] = geometryOf(s.widgets[id]);
  return JSON.stringify({ o: s.objects, w: widgets });
};

export class SceneHistory {
  private entries: { scene: Scene; key: string }[] = [];
  private redoStack: { scene: Scene; key: string }[] = [];
  private lastKnown: WidgetMap = {};

  constructor(private readonly limit = 50) {}

  get size() { return this.entries.length; }
  get canUndo() { return this.entries.length > 1; }
  get canRedo() { return this.redoStack.length > 0; }

  /** Records the latest live widget state (content of widgets that are later deleted is kept). */
  noteLive(widgets: WidgetMap): void {
    for (const [id, w] of Object.entries(widgets)) if (w) this.lastKnown[id] = w;
  }

  /** Push the current state. Returns false when identical to the top entry. */
  push(scene: Scene): boolean {
    this.noteLive(scene.widgets);
    const key = keyOf(scene);
    const top = this.entries[this.entries.length - 1];
    if (top && top.key === key) return false;
    this.entries.push({ scene: cloneJson(scene), key });
    if (this.entries.length > this.limit) this.entries.shift();
    this.redoStack = [];
    return true;
  }

  private restore(e: { scene: Scene }): Scene {
    const widgets: WidgetMap = {};
    for (const [id, w] of Object.entries(e.scene.widgets)) {
      const live = this.lastKnown[id];
      widgets[id] = cloneJson(live ? { ...live, ...geometryOf(w) } : w) as DomElementState;
    }
    return { objects: cloneJson(e.scene.objects), widgets };
  }

  /** Step back; returns the scene to apply, or null when nothing to undo. */
  undo(): Scene | null {
    if (this.entries.length <= 1) return null;
    this.redoStack.push(this.entries.pop()!);
    return this.restore(this.entries[this.entries.length - 1]);
  }

  redo(): Scene | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    this.entries.push(next);
    return this.restore(next);
  }

  clear(): void {
    this.entries = [];
    this.redoStack = [];
    this.lastKnown = {};
  }
}
