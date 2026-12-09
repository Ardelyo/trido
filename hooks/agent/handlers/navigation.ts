import type { ActionHandler } from '../context';
import { useStore } from '../../../store';
import { sounds } from '../../../utils/sounds';
import { CLICKABLE_SELECTOR } from '../connectors';

export const handleMoveCursor: ActionHandler = async (action, ctx) => {
  const { execute } = ctx;
  await execute(action.payload.x, action.payload.y, 'Observing...', () => {});
};

export const handleClickElement: ActionHandler = async (action, ctx) => {
  const { canvas, animateCursorTo, wait, findTargetObject, setCurrentAction, setClicking } = ctx;
  const { objectId, elementText, x, y } = action.payload;
  const target = findTargetObject(objectId, elementText);
  // Agent coordinates are world (canvas) coordinates.
  const targetX = target ? target.left : typeof x === 'number' ? x : canvas.width / 2;
  const targetY = target ? target.top : typeof y === 'number' ? y : canvas.height / 2;

  await animateCursorTo(targetX, targetY);
  setCurrentAction(`Klik ${elementText || 'elemen'}...`);
  setClicking(true);
  sounds.play('click');
  await wait(60);

  if (target) {
    canvas.setActiveObject(target);
    canvas.requestRenderAll();
  }

  try {
    // world -> client: viewport transform, then the canvas element's position on the page.
    const vpt: number[] = canvas.viewportTransform || [1, 0, 0, 1, 0, 0];
    const canvasEl: HTMLElement | undefined = canvas.upperCanvasEl || canvas.getElement?.();
    const rect = canvasEl?.getBoundingClientRect?.();
    if (rect && rect.width > 0 && rect.height > 0) {
      const scaleX = rect.width / (canvas.getWidth?.() || rect.width);
      const scaleY = rect.height / (canvas.getHeight?.() || rect.height);
      const clientX = rect.left + (vpt[0] * targetX + vpt[2] * targetY + vpt[4]) * scaleX;
      const clientY = rect.top + (vpt[1] * targetX + vpt[3] * targetY + vpt[5]) * scaleY;
      const inBoard = clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
      const el = inBoard ? document.elementFromPoint(clientX, clientY) : null;
      // Only ever click inside the board itself - never app chrome (menus, dialogs, settings, ...).
      const insideBoard = el?.closest('[data-board-root], #smartboard-stage-container');
      const clickable = el?.closest(CLICKABLE_SELECTOR) as HTMLElement | null;
      if (insideBoard && clickable && insideBoard.contains(clickable) && !clickable.closest('[data-destructive]')) {
        clickable.click();
      }
    }
  } catch {}

  setClicking(false);
  await wait(30);
};

export const handlePanCamera: ActionHandler = async (action, ctx) => {
  const { canvas, fab, execute, wait } = ctx;
  const { objectId, direction } = action.payload;

  let targetX = 0;
  let targetY = 0;
  let shouldPan = false;

  // Find object location if specified
  if (objectId) {
    const target = canvas.getObjects().find((o: any) => o.id === objectId);
    if (target) {
      targetX = target.left;
      targetY = target.top;
      shouldPan = true;
    }
  } else if (direction) {
    // Pan relative to current view
    const vpt = canvas.viewportTransform;
    const invVpt = fab.util.invertTransform(vpt);
    const center = fab.util.transformPoint(new fab.Point(canvas.width / 2, canvas.height / 2), invVpt);
    const panAmount = Math.max(canvas.width, canvas.height) * 0.5;

    targetX = center.x;
    targetY = center.y;
    if (direction === 'UP') targetY -= panAmount;
    if (direction === 'DOWN') targetY += panAmount;
    if (direction === 'LEFT') targetX -= panAmount;
    if (direction === 'RIGHT') targetX += panAmount;
    shouldPan = true;
  }

  if (shouldPan) {
    await execute(canvas.width / 2, canvas.height / 2, 'Panning...', async () => {
      const currentVpt = [...canvas.viewportTransform];
      const zoom = canvas.getZoom();
      // We want the target location to be at the center of the canvas
      const destX = canvas.width / 2 - targetX * zoom;
      const destY = canvas.height / 2 - targetY * zoom;

      const startX = currentVpt[4];
      const startY = currentVpt[5];

      const steps = 30;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        // EaseInOutQuad
        const ease = t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
        const curX = startX + (destX - startX) * ease;
        const curY = startY + (destY - startY) * ease;

        currentVpt[4] = curX;
        currentVpt[5] = curY;

        canvas.setViewportTransform([...currentVpt]);
        useStore.getState().setViewport(zoom, [...currentVpt]);

        await wait(16); // ~60fps
      }
    });
  }
};
