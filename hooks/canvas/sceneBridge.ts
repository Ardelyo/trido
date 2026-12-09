import type React from 'react';
import { useStore } from '../../store';
import {
  createSceneController,
  SceneController,
  serializeCanvas,
  isSilenced,
  registerScene,
  unregisterScene,
  removeObjects,
  isPlaceholder,
} from '../../utils/scene';

export interface SceneBridgeDeps {
  canvas: any;
  sceneRef: React.MutableRefObject<SceneController | null>;
  /** boardGeneration of the board the canvas currently shows. */
  loadedGeneration: React.MutableRefObject<number>;
  deleteWidget: (id: string) => void;
  /** Debounced snapshot trigger; resolved at call time because the snapshot module is installed later. */
  triggerSnapshot: () => void;
}

/**
 * Scene: the store owns widgets, placeholders are derived. Creates the scene controller, wires store -> fabric
 * reconciliation and the window events (remove / clear / legacy placeholder).
 */
export const installSceneBridge = ({
  canvas,
  sceneRef,
  loadedGeneration,
  deleteWidget,
  triggerSnapshot,
}: SceneBridgeDeps) => {
  const ctl = createSceneController({
    canvas,
    getWidgets: () => useStore.getState().domElements,
    setWidgets: (w) => useStore.getState().setDomElements(w),
    isBoardCurrent: () => useStore.getState().boardGeneration === loadedGeneration.current,
    getReconcileOptions: () => {
      const st = useStore.getState();
      const interactive = !st.isViewerUrl && st.activeTool !== 'PENCIL' && st.activeTool !== 'ERASER';
      // Never touch a placeholder the user is dragging / scaling right now.
      const skipIds: string[] = [];
      const t = (canvas as any)._currentTransform?.target;
      if (t)
        (t.type === 'activeSelection' ? t.getObjects() : [t]).forEach((o: any) => {
          if (isPlaceholder(o)) skipIds.push(o.id);
        });
      return { interactive, skipIds };
    },
    onCommit: ({ canvasJson, widgets }) => {
      const st = useStore.getState();
      st.updatePageData(st.currentPageIndex, canvasJson, widgets);
      schedulePreview();
    },
  });
  sceneRef.current = ctl;
  registerScene(canvas, ctl);

  let savePreviewTimeout: any;
  const schedulePreview = () => {
    clearTimeout(savePreviewTimeout);
    savePreviewTimeout = setTimeout(() => {
      if (ctl.isLoading() || useStore.getState().boardGeneration !== loadedGeneration.current) return;
      try {
        const previewUrl = canvas.toDataURL({ format: 'png', multiplier: 0.2 });
        const st = useStore.getState();
        st.updatePageData(st.currentPageIndex, serializeCanvas(canvas), st.domElements, previewUrl);
      } catch (e) {
        // Ignore
      }
    }, 1000);
  };

  // store -> fabric: whenever the widget map changes, reconcile placeholders (and note content for undo).
  const unsubscribeWidgets = useStore.subscribe((state, prev) => {
    if (state.domElements === prev.domElements) return;
    ctl.history.noteLive(state.domElements);
    if (isSilenced(canvas) || ctl.isLoading() || state.boardGeneration !== loadedGeneration.current) return;
    ctl.reconcile();
    // Structure changes (widget added / removed) are undoable entries; geometry drags commit at gesture end.
    const a = Object.keys(state.domElements),
      b = Object.keys(prev.domElements);
    if (a.length !== b.length || a.some((id) => !prev.domElements[id])) ctl.scheduleCommit();
    triggerSnapshot();
  });
  useStore.getState().setCommitHistory(() => ctl.commit());

  const handleRemoteRemove = (e: any) => {
    const id = e.detail?.id;
    if (!id) return;
    if (useStore.getState().domElements[id]) deleteWidget(id);
    else {
      const obj = canvas.getObjects().find((o: any) => o.id === id);
      if (obj) removeObjects(canvas, [obj], deleteWidget);
    }
  };
  window.addEventListener('removeCanvasObject', handleRemoteRemove);

  const handleClearCanvas = () => {
    // Explicit user action: remove the drawing AND every widget (one undoable step)
    ctl.clearAll();
    canvas.backgroundColor = 'transparent';
    canvas.requestRenderAll();
  };
  window.addEventListener('clearCanvas', handleClearCanvas);

  // Legacy events: widgets are created/moved/resized through the store and the reconciler follows.
  // These listeners only force a reconcile for callers that still dispatch them.
  const handleLegacyPlaceholderEvent = () => ctl.reconcile();
  window.addEventListener('addCanvasPlaceholder', handleLegacyPlaceholderEvent);
  const dispose = () => {
    unsubscribeWidgets();
    clearTimeout(savePreviewTimeout);
    ctl.dispose();
    unregisterScene(canvas);
    sceneRef.current = null;
    window.removeEventListener('removeCanvasObject', handleRemoteRemove);
    window.removeEventListener('clearCanvas', handleClearCanvas);
    window.removeEventListener('addCanvasPlaceholder', handleLegacyPlaceholderEvent);
  };
  return { ctl, dispose };
};
