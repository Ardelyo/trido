import type { StateCreator } from 'zustand';
import type { AppStore, PagesSlice } from './types';
import { clearPendingAutoSave, isSnapshotInProgress, scheduleAutoSave } from './persistence';

export const createPagesSlice: StateCreator<AppStore, [], [], PagesSlice> = (set, get) => ({
  pages: [{ canvas: {}, dom: {}, previewDataUrl: '', mindmapNodes: [] }],
  currentPageIndex: 0,
  
  addPage: (emptyState, previewDataUrl) => {
    clearPendingAutoSave();
    set((state) => {
      const updatedPages = [...state.pages];
      if (updatedPages[state.currentPageIndex]) {
        updatedPages[state.currentPageIndex] = {
          ...updatedPages[state.currentPageIndex],
          dom: state.domElements,
          mindmapNodes: state.activeMindmapNodes
        };
      }
      const newPages = [...updatedPages, { canvas: emptyState || {}, dom: {}, previewDataUrl: previewDataUrl || '', mindmapNodes: [] }];
      return {
        pages: newPages,
        currentPageIndex: newPages.length - 1,
        activeMindmapNodes: [],
        domElements: {},
        aiTransaction: null,
        boardGeneration: state.boardGeneration + 1
      };
    });
  },
  switchPage: (index) => {
    const before = get();
    if (!(index >= 0 && index < before.pages.length && index !== before.currentPageIndex)) return;
    // A save firing mid-switch would snapshot the old canvas under the new page index; the canvas manager
    // re-arms autosave (updatePageData) once the previous page has been captured.
    clearPendingAutoSave();
    set((state) => {
      const updatedPages = [...state.pages];
      if (updatedPages[state.currentPageIndex]) {
        updatedPages[state.currentPageIndex] = {
          ...updatedPages[state.currentPageIndex],
          dom: state.domElements,
          mindmapNodes: state.activeMindmapNodes
        };
      }
      const targetPage = updatedPages[index];
      return { 
        pages: updatedPages,
        currentPageIndex: index,
        activeMindmapNodes: targetPage?.mindmapNodes || [],
        domElements: targetPage?.dom || {},
        aiTransaction: null,
        boardGeneration: state.boardGeneration + 1
      };
    });
  },
  updatePageData: (index, canvasData, domData, previewDataUrl, mindmapNodes) => {
    set((state) => {
      const newPages = [...state.pages];
      const oldUrl = newPages[index]?.previewDataUrl;
      const currentNodes = mindmapNodes !== undefined ? mindmapNodes : (newPages[index]?.mindmapNodes || state.activeMindmapNodes);
      newPages[index] = { 
        canvas: canvasData, 
        dom: domData, 
        previewDataUrl: previewDataUrl !== undefined ? previewDataUrl : oldUrl,
        mindmapNodes: currentNodes
      };
      return { pages: newPages };
    });
    // Auto-save logic (a snapshot requested by the save itself must not re-arm the timer: endless save loop)
    if (get().currentSessionId && !isSnapshotInProgress()) {
      scheduleAutoSave();
    }
  },
  removePage: (index) => {
    const before = get();
    if (before.pages.length <= 1 || index < 0 || index >= before.pages.length) return;
    clearPendingAutoSave();
    set((state) => {
      const newPages = [...state.pages];
      newPages.splice(index, 1);
      let newIndex = state.currentPageIndex;
      // Removing a page before the current one shifts the current page down by one.
      if (index < newIndex) newIndex -= 1;
      newIndex = Math.max(0, Math.min(newIndex, newPages.length - 1));
      return { 
        pages: newPages, 
        currentPageIndex: newIndex,
        activeMindmapNodes: newPages[newIndex]?.mindmapNodes || [],
        domElements: newPages[newIndex]?.dom || {},
        aiTransaction: null,
        boardGeneration: state.boardGeneration + 1
      };
    });
  },
});
