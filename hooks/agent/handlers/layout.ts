import type { ActionHandler } from '../context';
import { useStore } from '../../../store';
import { isPlaceholder, removeObjects } from '../../../utils/scene';
import { isMindmapConnector, newConnectorId } from '../connectors';

export const handleDragObject: ActionHandler = async (action, ctx) => {
  const {
    canvas,
    fab,
    animateCursorTo,
    wait,
    findTargetObject,
    setCurrentAction,
    setClicking,
    setCursorPosition,
    moveWidget,
  } = ctx;
  const { objectId, elementText, toX, toY } = action.payload;
  const target = findTargetObject(objectId, elementText);
  if (target) {
    // 1. Go to Object
    await animateCursorTo(target.left, target.top);
    setCurrentAction(`Menggeser ${elementText || 'objek'}...`);
    setClicking(true);
    await wait(30);

    // 2. Drag to Dest (Snappy 14 steps ~140ms)
    const startX = target.left;
    const startY = target.top;
    const steps = 14;

    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const ease = 1 - Math.pow(1 - t, 3);
      const curX = startX + (toX - startX) * ease;
      const curY = startY + (toY - startY) * ease;

      if (isPlaceholder(target)) {
        moveWidget(target.id, { x: curX, y: curY });
      } else {
        target.set({ left: curX, top: curY });
        target.setCoords();
      }

      setCursorPosition({ x: curX, y: curY });
      canvas.requestRenderAll();
      await wait(10);
    }

    setClicking(false);
    await wait(30);

    // Synchronize mindmap node position in store if target is a mindmap node
    const store = useStore.getState();
    const matchedMindmap = store.activeMindmapNodes.find(
      (n) => n.canvasObjectId === target.id || (elementText && n.text.toLowerCase() === elementText.toLowerCase()),
    );
    if (matchedMindmap) {
      store.registerMindmapNode({
        ...matchedMindmap,
        x: toX,
        y: toY,
        canvasObjectId: target.id,
      });

      // Redraw connected mindmap paths so connector lines follow smoothly
      if (store.activeMindmapNodes.length > 1) {
        const updatedNodes = useStore.getState().activeMindmapNodes;
        // Only mindmap connectors (tagged) are redrawn; user/AI `path_`/`arrow_` objects stay untouched.
        canvas
          .getObjects()
          .filter(isMindmapConnector)
          .forEach((p: any) => canvas.remove(p));

        updatedNodes.forEach((node) => {
          if (node.parentNodeText) {
            const parent = updatedNodes.find((p) => p.text.toLowerCase() === node.parentNodeText?.toLowerCase());
            if (parent) {
              const pathStr = `M ${parent.x} ${parent.y} L ${node.x} ${node.y}`;
              const path = new fab.Path(pathStr, {
                fill: 'transparent',
                stroke: '#1550aa',
                strokeWidth: 2.5,
                strokeLineCap: 'round',
                id: newConnectorId(),
                mindmapConnector: true,
              });
              canvas.add(path);
              canvas.sendToBack(path);
            }
          }
        });
        canvas.requestRenderAll();
      }
    }
  }
};

export const handleDragAllElements: ActionHandler = async (action, ctx) => {
  const { canvas, animateCursorTo, wait, setCurrentAction, setClicking, setCursorPosition, moveWidget } = ctx;
  const { deltaX, deltaY } = action.payload;
  const objs = canvas.getObjects();
  if (objs.length > 0) {
    const center = canvas.getCenter();
    await animateCursorTo(center.left, center.top);
    setCurrentAction('Menggeser semua elemen kanvas...');
    setClicking(true);
    await wait(30);

    const steps = 14;
    let lastProgress = 0;

    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const ease = 1 - Math.pow(1 - t, 3);
      const stepDelta = ease - lastProgress;
      lastProgress = ease;

      const dx = deltaX * stepDelta;
      const dy = deltaY * stepDelta;

      objs.forEach((o: any) => {
        if (isPlaceholder(o)) {
          // widgets live in the store; the reconciler moves the placeholder
          const w = useStore.getState().domElements[o.id];
          if (w) moveWidget(o.id, { x: w.x + dx, y: w.y + dy });
        } else {
          o.set({ left: o.left + dx, top: o.top + dy });
          o.setCoords();
        }
      });

      setCursorPosition({
        x: center.left + deltaX * ease,
        y: center.top + deltaY * ease,
      });
      canvas.requestRenderAll();
      await wait(10);
    }

    setClicking(false);
    await wait(30);
  }
};

export const handleResizeObject: ActionHandler = async (action, ctx) => {
  const { canvas, execute, findTargetObject, moveWidget } = ctx;
  const { objectId, elementText, width, height } = action.payload;
  const target = findTargetObject(objectId, elementText);
  if (target) {
    await execute(target.left, target.top, 'Resizing...', () => {
      if (isPlaceholder(target)) {
        moveWidget(target.id, { width, height, scaleX: 1, scaleY: 1 });
      } else {
        target.set({
          scaleX: width / (target.width || width),
          scaleY: height / (target.height || height),
        });
      }
      target.setCoords();
      canvas.requestRenderAll();
    });
  }
};

export const handleDeleteObject: ActionHandler = async (action, ctx) => {
  const { canvas, execute, findTargetObject, deleteWidget } = ctx;
  const { objectId, elementText } = action.payload;
  const target = findTargetObject(objectId, elementText);
  if (target) {
    await execute(target.left, target.top, 'Deleting...', () => {
      removeObjects(canvas, [target], deleteWidget);
    });
  }
};

export const handleRelayoutMindmap: ActionHandler = async (action, ctx) => {
  const { canvas, fab, execute, findTargetObject } = ctx;
  const { layoutType = 'RADIAL', centerX = canvas.width / 2, centerY = canvas.height / 2 } = action.payload;
  const storeState = useStore.getState();
  const activeNodes = storeState.activeMindmapNodes;
  if (activeNodes.length > 0) {
    await execute(centerX, centerY, 'Reorganizing Mindmap...', async () => {
      const { layoutMindmap, layoutMindmapTreeHorizontal } = await import('../../../utils/mindmapLayout');
      const inputNodes = activeNodes.map((n) => ({
        text: n.text,
        style: n.style as any,
        parentNodeText: n.parentNodeText,
      }));

      const laid =
        layoutType === 'TREE_HORIZONTAL'
          ? layoutMindmapTreeHorizontal(inputNodes, centerX - 300, centerY)
          : layoutMindmap(inputNodes, centerX, centerY);

      laid.forEach((node) => {
        const origRecord = activeNodes.find((a) => a.text.toLowerCase() === node.text.toLowerCase());
        const target = findTargetObject(origRecord?.canvasObjectId, node.text);
        if (target) {
          target.set({ left: node.x, top: node.y });
          target.setCoords();
          storeState.registerMindmapNode({
            text: node.text,
            style: node.style as any,
            parentNodeText: node.parentNodeText,
            canvasObjectId: target.id,
            x: node.x,
            y: node.y,
          });
        }
      });

      // Redraw connections cleanly
      // Only mindmap connectors (tagged) are redrawn; user/AI `path_`/`arrow_` objects stay untouched.
      canvas
        .getObjects()
        .filter(isMindmapConnector)
        .forEach((p: any) => canvas.remove(p));

      laid.forEach((node) => {
        if (node.parentNodeText) {
          const parent = laid.find((p) => p.text.toLowerCase() === node.parentNodeText?.toLowerCase());
          if (parent) {
            const pathStr = `M ${parent.x} ${parent.y} L ${node.x} ${node.y}`;
            const path = new fab.Path(pathStr, {
              fill: 'transparent',
              stroke: '#1550aa',
              strokeWidth: 2.5,
              strokeLineCap: 'round',
              id: newConnectorId(),
              mindmapConnector: true,
            });
            canvas.add(path);
            canvas.sendToBack(path);
          }
        }
      });

      canvas.requestRenderAll();
    });
  }
};

export const handleReorganizeCanvas: ActionHandler = async (action, ctx) => {
  const { canvas, execute, moveWidget } = ctx;
  await execute(canvas.width / 2, canvas.height / 2, 'Untangling Canvas Elements...', () => {
    const objs = canvas
      .getObjects()
      .filter((o: any) => !o.id?.startsWith('path_') && !o.id?.startsWith('arrow_') && !isMindmapConnector(o));
    for (let pass = 0; pass < 8; pass++) {
      for (let i = 0; i < objs.length; i++) {
        for (let j = i + 1; j < objs.length; j++) {
          const o1 = objs[i];
          const o2 = objs[j];
          const w1 = (o1.width || 100) * (o1.scaleX || 1);
          const h1 = (o1.height || 60) * (o1.scaleY || 1);
          const w2 = (o2.width || 100) * (o2.scaleX || 1);
          const h2 = (o2.height || 60) * (o2.scaleY || 1);

          const minDx = (w1 + w2) / 2 + 35;
          const minDy = (h1 + h2) / 2 + 25;

          const dx = o2.left - o1.left;
          const dy = o2.top - o1.top;

          if (Math.abs(dx) < minDx && Math.abs(dy) < minDy) {
            const shiftX = ((minDx - Math.abs(dx)) / 2) * (dx >= 0 ? 1 : -1);
            const shiftY = ((minDy - Math.abs(dy)) / 2) * (dy >= 0 ? 1 : -1);
            const nudge = (o: any, nx: number, ny: number) => {
              if (isPlaceholder(o))
                moveWidget(o.id, { x: nx, y: ny }); // reconciler moves the placeholder
              else {
                o.set({ left: nx, top: ny });
                o.setCoords();
              }
            };
            nudge(o1, o1.left - shiftX, o1.top - shiftY);
            nudge(o2, o2.left + shiftX, o2.top + shiftY);
          }
        }
      }
    }
    canvas.requestRenderAll();
  });
};
