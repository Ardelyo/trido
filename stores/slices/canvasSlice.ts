import type { StateCreator } from 'zustand';
import type { AppStore, CanvasSlice } from './types';

export const createCanvasSlice: StateCreator<AppStore, [], [], CanvasSlice> = (set) => ({
  zoom: 1,
  viewportTransform: [1, 0, 0, 1, 0, 0],
  // Creator Defaults
  isCreatorMode: false,
  activeTool: 'SELECT',
  isShapeFilled: false,
  brushColor: '#3b82f6',
  brushWidth: 3,
  fontFamily: 'Inter',
  fontSize: 24,
  toggleCreatorMode: () => set((state) => ({ isCreatorMode: !state.isCreatorMode })),
  setActiveTool: (tool) => set({ activeTool: tool }),
  setShapeFilled: (filled) => set({ isShapeFilled: filled }),
  setFontFamily: (font) => set({ fontFamily: font }),
  setFontSize: (size) => set({ fontSize: size }),
  setBrushColor: (color) => set({ brushColor: color }),
  setBrushWidth: (width) => set({ brushWidth: width }),
  setViewport: (zoom, transform) => set({ zoom, viewportTransform: transform }),
  undoCanvas: () => {},
  redoCanvas: () => {},
  setUndoRedoFunctions: (undo, redo) => set({ undoCanvas: undo, redoCanvas: redo }),
  commitHistory: () => {},
  setCommitHistory: (fn) => set({ commitHistory: fn }),
});
