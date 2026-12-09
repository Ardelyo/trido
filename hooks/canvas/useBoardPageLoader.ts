import React, { useEffect, useRef } from 'react';
import { useStore } from '../../store';
import { serializeCanvas, migrateLegacyPage, SceneController, FabricCanvasJson } from '../../utils/scene';

export interface BoardPageLoaderDeps {
  fabricRef: React.MutableRefObject<any>;
  sceneRef: React.MutableRefObject<SceneController | null>;
  /** boardGeneration of the board the canvas currently shows (set when a page load completes). */
  loadedGeneration: React.MutableRefObject<number>;
  fabricReady: boolean;
}

/**
 * Handle Page and Session Switching.
 * The store owns widgets: switching = save the leaving page's objects, then load the target page's objects +
 * widgets and reconcile placeholders, all inside the event guard (no store write-backs, no history pushes).
 */
export const useBoardPageLoader = ({ fabricRef, sceneRef, loadedGeneration, fabricReady }: BoardPageLoaderDeps) => {
  const currentPageIndex = useStore((state) => state.currentPageIndex);
  const currentSessionId = useStore((state) => state.currentSessionId);
  const sessionLoadTimestamp = useStore((state) => state.sessionLoadTimestamp);
  const boardGeneration = useStore((state) => state.boardGeneration);
  const prevPageIndex = useRef(currentPageIndex);
  const prevSessionId = useRef(currentSessionId);
  const prevLoadTimestamp = useRef(sessionLoadTimestamp);
  const prevGeneration = useRef(boardGeneration);

  useEffect(() => {
    const ctl = sceneRef.current;
    const canvas = fabricRef.current;
    if (!ctl || !canvas) return;

    if (
      prevPageIndex.current !== currentPageIndex ||
      prevSessionId.current !== currentSessionId ||
      prevLoadTimestamp.current !== sessionLoadTimestamp ||
      prevGeneration.current !== boardGeneration
    ) {
      const st = useStore.getState();
      // Same session, other page: save the leaving page. Only if the canvas really shows it (no load in flight):
      // otherwise the stored data of that page is still intact and must not be overwritten by a half-loaded canvas.
      if (
        prevSessionId.current === currentSessionId &&
        prevPageIndex.current !== currentPageIndex &&
        prevLoadTimestamp.current === sessionLoadTimestamp &&
        !ctl.isLoading() &&
        loadedGeneration.current === prevGeneration.current
      ) {
        const prevState = serializeCanvas(canvas);
        // The store already moved the leaving page's live widgets/mindmap into pages[prev] in the same update.
        const prevPageObj = st.pages[prevPageIndex.current];
        const prevDom = prevPageObj?.dom || {};
        const prevMindmap = prevPageObj?.mindmapNodes || [];
        try {
          const previewUrl = canvas.toDataURL({ format: 'png', multiplier: 0.2 });
          st.updatePageData(prevPageIndex.current, prevState, prevDom, previewUrl, prevMindmap);
        } catch (e) {
          st.updatePageData(prevPageIndex.current, prevState, prevDom, undefined, prevMindmap);
        }
      }

      const generation = st.boardGeneration;
      const page = migrateLegacyPage(st.pages[currentPageIndex] || { canvas: {}, dom: {} });
      const json: FabricCanvasJson =
        page.canvas && Object.keys(page.canvas).length > 0
          ? (page.canvas as FabricCanvasJson)
          : { version: '5.3.1', objects: [] };
      ctl.loadCanvasJson(json, page.dom || {}, () => {
        loadedGeneration.current = generation;
        canvas.backgroundColor = json.background || 'transparent';
        // Undo history restarts on every board/page change; seeded once the new page is in place.
        ctl.resetHistory(true);
      });

      prevPageIndex.current = currentPageIndex;
      prevSessionId.current = currentSessionId;
      prevLoadTimestamp.current = sessionLoadTimestamp;
      prevGeneration.current = boardGeneration;
    }
  }, [currentPageIndex, currentSessionId, sessionLoadTimestamp, boardGeneration, fabricReady]);
};
