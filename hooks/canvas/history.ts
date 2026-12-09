import type React from 'react';
import { useStore } from '../../store';
import { migrateLegacyPage, FabricCanvasJson, SceneController } from '../../utils/scene';

/**
 * HISTORY (atomic { objects, widgets } entries; see utils/scene). Any user-visible canvas change records an entry;
 * programmatic changes (reconcile, loads) are guarded. Seeds the history with the board already on screen.
 */
export const installHistory = (
  canvas: any,
  ctl: SceneController,
  loadedGeneration: React.MutableRefObject<number>,
): void => {
  // --- HISTORY (atomic { objects, widgets } entries; see utils/scene) ---
  // Any user-visible canvas change records an entry; programmatic changes (reconcile, loads) are guarded.
  const saveHistory = () => {
    ctl.commit();
  };
  canvas.on('object:added', saveHistory);
  canvas.on('object:modified', saveHistory);
  canvas.on('object:removed', saveHistory);

  // Seed history with the board that is already on screen (page effect re-seeds on every board change).
  const initialPage = migrateLegacyPage(
    useStore.getState().pages[useStore.getState().currentPageIndex] || { canvas: {}, dom: {} },
  );
  loadedGeneration.current = useStore.getState().boardGeneration;
  if (initialPage.canvas && Object.keys(initialPage.canvas).length > 0) {
    ctl.loadCanvasJson(initialPage.canvas as FabricCanvasJson, initialPage.dom || {}, () => ctl.resetHistory(true));
  } else {
    ctl.reconcile();
    setTimeout(() => ctl.resetHistory(true), 100);
  }

  useStore.getState().setUndoRedoFunctions(
    () => {
      ctl.undo();
    },
    () => {
      ctl.redo();
    },
  );
};
