import type { StateCreator } from 'zustand';
import type { AppStore, AgentSlice } from './types';

export const createAgentSlice: StateCreator<AppStore, [], [], AgentSlice> = (set, get) => ({
  cursorPosition: { x: 0, y: 0 },
  spatialTarget: null,
  accuracy: 100,
  isThinking: false,
  isActing: false,
  aiTransaction: null,
  setAiTransaction: (tx) => set({ aiTransaction: tx }),
  revertAiTransaction: () => {},
  setRevertAiTransaction: (fn) => set({ revertAiTransaction: fn }),
  isClicking: false,
  currentAction: null,
  agentMessage: null,
  actionQueue: [],
  logs: [],
  setCursorPosition: (pos) => set({ cursorPosition: pos }),
  setSpatialTarget: (pos) => set({ spatialTarget: pos }),
  setAccuracy: (val) => set({ accuracy: val }),
  setThinking: (thinking) => set({ isThinking: thinking }),
  setActing: (acting) => set({ isActing: acting }),
  setClicking: (clicking) => set({ isClicking: clicking }),
  setCurrentAction: (action) => set({ currentAction: action }),
  setAgentMessage: (msg) => set({ agentMessage: msg }),
  addAction: (action) => set((state) => ({ actionQueue: [...state.actionQueue, action] })),
  popAction: () => {
    const state = get();
    if (state.actionQueue.length === 0) return undefined;
    const [next, ...rest] = state.actionQueue;
    set({ actionQueue: rest });
    return next;
  },
  addLog: (log) => set((state) => {
    const newLogs = [log, ...state.logs].slice(0, 50);
    return { logs: newLogs };
  }),
  clearQueue: () => set({ actionQueue: [] }),
  currentTaskAbortController: null,
  setTaskAbortController: (controller) => set({ currentTaskAbortController: controller }),

  abortTask: () => {
    const state = get();
    if (state.currentTaskAbortController) {
      try {
        state.currentTaskAbortController.abort();
      } catch {}
    }
    try {
      if (typeof window !== 'undefined') window.speechSynthesis?.cancel();
    } catch {}
    set({ 
      currentTaskAbortController: null,
      actionQueue: [], 
      isThinking: false, 
      isActing: false, 
      currentAction: null,
      agentMessage: 'Tugas dibatalkan oleh pengguna.' 
    });
  },
});
