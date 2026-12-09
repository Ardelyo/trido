import type { StateCreator } from 'zustand';
import type { AppStore, WidgetsSlice } from './types';
import type { DomElementState } from '../../types';

export const createWidgetsSlice: StateCreator<AppStore, [], [], WidgetsSlice> = (set, get) => ({
  domElements: {},
  toggleSpinWheel: () => {
    const id = `wheel_${Date.now()}`;
    get().updateDomElement(id, {
      id,
      html: '<div>Roda</div>',
      componentType: 'SPIN_WHEEL',
      config: { title: 'Roda Acak Siswa' },
      x: 960,
      y: 540,
      width: 440,
      height: 480,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      zIndex: 10
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('addCanvasPlaceholder', {
        detail: { id, x: 960, y: 540, width: 440, height: 480 }
      }));
    }
  },

  toggleScoreboard: () => {
    const id = `score_${Date.now()}`;
    get().updateDomElement(id, {
      id,
      html: '<div>Skor</div>',
      componentType: 'SCOREBOARD',
      config: { title: 'Papan Skor Kelompok' },
      x: 960,
      y: 540,
      width: 420,
      height: 380,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      zIndex: 10
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('addCanvasPlaceholder', {
        detail: { id, x: 960, y: 540, width: 420, height: 380 }
      }));
    }
  },

  toggleMathGraph: () => {
    const id = `math_${Date.now()}`;
    get().updateDomElement(id, {
      id,
      html: '<div>Grafik</div>',
      componentType: 'MATH_GRAPH',
      config: { title: 'Grafik Matematika Interaktif', type: 'QUADRATIC', a: 1, b: -2, c: -3 },
      x: 960,
      y: 540,
      width: 460,
      height: 440,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      zIndex: 10
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('addCanvasPlaceholder', {
        detail: { id, x: 960, y: 540, width: 460, height: 440 }
      }));
    }
  },
  updateDomElement: (id, newState) => set((state) => {
    const existing = state.domElements[id] || {};
    const newDomElements = {
      ...state.domElements,
      [id]: { ...existing, ...newState } as DomElementState
    };
    const newPages = [...state.pages];
    if (newPages[state.currentPageIndex]) {
       newPages[state.currentPageIndex] = {
         ...newPages[state.currentPageIndex],
         dom: newDomElements
       };
    }
    return {
      domElements: newDomElements,
      pages: newPages
    };
  }),

  deleteWidget: (id) => set((state) => {
    if (!state.domElements[id]) return {};
    const newElements = { ...state.domElements };
    delete newElements[id];
    const newPages = [...state.pages];
    if (newPages[state.currentPageIndex]) {
       newPages[state.currentPageIndex] = {
         ...newPages[state.currentPageIndex],
         dom: newElements
       };
    }
    return { domElements: newElements, pages: newPages };
  }),

  removeDomElement: (id) => get().deleteWidget(id),

  moveWidget: (id, geometry) => set((state) => {
    const existing = state.domElements[id];
    if (!existing) return {};
    let changed = false;
    for (const k of Object.keys(geometry) as (keyof typeof geometry)[]) {
      if (geometry[k] !== undefined && existing[k] !== geometry[k]) { changed = true; break; }
    }
    if (!changed) return {};
    const defined = Object.fromEntries(Object.entries(geometry).filter(([, v]) => v !== undefined));
    const newDom = { ...state.domElements, [id]: { ...existing, ...defined } as DomElementState };
    const newPages = [...state.pages];
    if (newPages[state.currentPageIndex]) {
      newPages[state.currentPageIndex] = { ...newPages[state.currentPageIndex], dom: newDom };
    }
    return { domElements: newDom, pages: newPages };
  }),

  setDomElements: (elements) => set((state) => {
    if (state.domElements === elements) return {};
    const newPages = [...state.pages];
    if (newPages[state.currentPageIndex]) {
      newPages[state.currentPageIndex] = { ...newPages[state.currentPageIndex], dom: elements };
    }
    return { domElements: elements, pages: newPages };
  }),
});
