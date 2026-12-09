import type React from 'react';
import { useStore } from '../../store';
import { serializeCanvas, isSilenced, isPlaceholder, selectPlaceholder, SceneController } from '../../utils/scene';

/**
 * Canvas -> store persistence: exposes `window.__snapshotCanvas` for saves, debounced auto-snapshot on object events
 * and the dev/test `window.__sceneState` introspection. Returns the debounced trigger and the disposer.
 */
export const installSnapshot = (
  canvas: any,
  ctl: SceneController,
  loadedGeneration: React.MutableRefObject<number>,
) => {
  // Expose snapshot function on window for clean persistence
  const snapshotCurrentCanvas = () => {
    if (!canvas) return;
    // While a board/page load is in flight the canvas does not hold the current page: the store's data is intact, keep it.
    if (ctl.isLoading() || useStore.getState().boardGeneration !== loadedGeneration.current) return;
    const prevState = serializeCanvas(canvas);
    const prevDom = useStore.getState().domElements;
    const prevMindmap = useStore.getState().activeMindmapNodes;
    try {
      const previewUrl = canvas.toDataURL({ format: 'png', multiplier: 0.2 });
      useStore
        .getState()
        .updatePageData(useStore.getState().currentPageIndex, prevState, prevDom, previewUrl, prevMindmap);
    } catch (e) {
      useStore
        .getState()
        .updatePageData(useStore.getState().currentPageIndex, prevState, prevDom, undefined, prevMindmap);
    }
  };

  (window as any).__snapshotCanvas = snapshotCurrentCanvas;

  // Debounced continuous auto-save whenever canvas content changes
  let autoSaveTimer: any = null;
  const triggerDebouncedSnapshot = () => {
    if (isSilenced(canvas)) return;
    clearTimeout(autoSaveTimer);
    autoSaveTimer = setTimeout(() => {
      snapshotCurrentCanvas();
    }, 1200);
  };

  canvas.on('object:modified', triggerDebouncedSnapshot);
  canvas.on('object:added', triggerDebouncedSnapshot);
  canvas.on('object:removed', triggerDebouncedSnapshot);

  // Dev/test introspection of the LIVE canvas (placeholders are not persisted any more).
  (window as any).__sceneState = () => ({
    objects: canvas.getObjects().map((o: any) => o.id),
    placeholders: canvas
      .getObjects()
      .filter(isPlaceholder)
      .map((o: any) => ({
        id: o.id,
        left: o.left,
        top: o.top,
        width: o.width * o.scaleX,
        height: o.height * o.scaleY,
        angle: o.angle,
      })),
    select: (id: string) => selectPlaceholder(canvas, id),
  });
  const dispose = () => {
    delete (window as any).__sceneState;
    clearTimeout(autoSaveTimer);
    delete (window as any).__snapshotCanvas;
    canvas.off('object:modified', triggerDebouncedSnapshot);
    canvas.off('object:added', triggerDebouncedSnapshot);
    canvas.off('object:removed', triggerDebouncedSnapshot);
  };
  return { trigger: triggerDebouncedSnapshot, dispose };
};
