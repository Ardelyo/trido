import type { Point, CanvasObjectData } from '../../types';
import { getFabric } from '../../utils/fabricRuntime';
import { describeComponentForAI } from '../../utils/boardEdit';

// ============================================================================
// BOARD CONTEXT / TURN HELPERS
// ============================================================================
export interface BoardContext {
  tl: Point;
  br: Point;
  dataUrl: string;
  objectsJson: CanvasObjectData[];
}

/** Visible world rectangle + a compact description of the objects near it (and, optionally, a small PNG). */
export const captureBoardContext = (
  canvas: any,
  domElements: Record<string, any>,
  withImage: boolean,
): BoardContext => {
  const vpt = [...canvas.viewportTransform];
  const width = canvas.width;
  const height = canvas.height;

  const fab = getFabric();
  const invVpt = fab.util.invertTransform(vpt);
  const tl = fab.util.transformPoint(new fab.Point(0, 0), invVpt);
  const br = fab.util.transformPoint(new fab.Point(width, height), invVpt);

  // 0.3x resolution — 40% fewer image tokens vs 0.5x, still sufficient for shape/text
  const dataUrl = withImage
    ? canvas.toDataURL({
        format: 'png',
        multiplier: 0.3,
        left: tl.x,
        top: tl.y,
        width: br.x - tl.x,
        height: br.y - tl.y,
      })
    : '';

  const rawObjects = canvas.getObjects();
  const objectsJson: CanvasObjectData[] = rawObjects
    .map((obj: any) => {
      const inView = obj.left > tl.x - 500 && obj.left < br.x + 500 && obj.top > tl.y - 500 && obj.top < br.y + 500;
      if (!inView && rawObjects.length > 20) return null;

      const baseData: CanvasObjectData = {
        id: obj.id || `obj_${Math.random().toString(36).substr(2, 9)}`,
        type: obj.type,
        left: Math.round(obj.left || 0),
        top: Math.round(obj.top || 0),
        fill: typeof obj.fill === 'string' ? obj.fill : 'mixed',
        angle: Math.round(obj.angle || 0),
        width: Math.round(obj.width * (obj.scaleX || 1)),
        height: Math.round(obj.height * (obj.scaleY || 1)),
      };

      if (obj.isDomPlaceholder) {
        baseData.htmlContent = domElements[obj.id]?.html;
      } else if (obj.svgSource) {
        baseData.svgContent = obj.svgSource;
      } else if (obj.type === 'i-text' || obj.type === 'text' || obj.type === 'textbox') {
        baseData.textContent = obj.text;
      } else if (obj.type === 'group' && typeof obj.getObjects === 'function') {
        for (const inner of obj.getObjects()) {
          if ((inner.type === 'i-text' || inner.type === 'text' || inner.type === 'textbox') && inner.text) {
            baseData.textContent = inner.text;
            break;
          }
        }
      }
      return baseData;
    })
    .filter(Boolean);

  return { tl, br, dataUrl, objectsJson };
};

/** Attach an addressable outline (block ids / node names / item numbers) so the model can target edits precisely. */
export const withComponentOutlines = (doms: Record<string, any>): Record<string, any> =>
  Object.fromEntries(
    Object.entries(doms || {}).map(([id, el]) => [id, { ...el, outline: describeComponentForAI(el) }]),
  );
