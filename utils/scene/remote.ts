import { getScene } from './registry';
import { stripPlaceholders } from './migrate';

/**
 * Apply a canvas JSON received from the relay (viewer side). Placeholders in it (older hosts / server-side
 * state) are stripped: viewers derive their own from the synced widgets, so nothing is duplicated.
 */
export function applyRemoteCanvas(canvas: any, data: any, done?: () => void): void {
  const json = stripPlaceholders(data);
  const ctl = getScene(canvas);
  if (ctl) { ctl.loadCanvasJson(json, undefined, done); return; }
  canvas.loadFromJSON(json, () => { canvas.renderAll(); done?.(); });
}
