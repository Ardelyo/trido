import type { StateCreator } from 'zustand';
import type { AppStore, UiSlice } from './types';

export const createUiSlice: StateCreator<AppStore, [], [], UiSlice> = (set) => ({
  theme: 'light',
  isAiDrawerOpen: false,
  toggleAiDrawer: () => set((state) => ({ isAiDrawerOpen: !state.isAiDrawerOpen })),
  
  isTimerOpen: false,
  toggleTimer: () => set((state) => ({ isTimerOpen: !state.isTimerOpen })),
  
  isCalculatorOpen: false,
  toggleCalculator: () => set((state) => ({ isCalculatorOpen: !state.isCalculatorOpen })),
  
  isNotesOpen: false,
  toggleNotes: () => set((state) => ({ isNotesOpen: !state.isNotesOpen })),
  
  isQuizOpen: false,
  toggleQuiz: () => set((state) => ({ isQuizOpen: !state.isQuizOpen })),
  
  isUnitConverterOpen: false,
  toggleUnitConverter: () => set((state) => ({ isUnitConverterOpen: !state.isUnitConverterOpen })),
  
  isPeriodicTableOpen: false,
  togglePeriodicTable: () => set((state) => ({ isPeriodicTableOpen: !state.isPeriodicTableOpen })),
  
  isAttendanceOpen: false,
  toggleAttendance: () => set((state) => ({ isAttendanceOpen: !state.isAttendanceOpen })),
  
  isTodoListOpen: false,
  toggleTodoList: () => set((state) => ({ isTodoListOpen: !state.isTodoListOpen })),
  isHandsFreeListening: false,
  setHandsFreeListening: (active) => set({ isHandsFreeListening: active }),
  lastVoiceCommand: null,
  setLastVoiceCommand: (cmd) => set({ lastVoiceCommand: cmd }),
  
  isBoardSettingsOpen: false,
  toggleBoardSettings: () => set((state) => ({ isBoardSettingsOpen: !state.isBoardSettingsOpen })),

  isHistoryOpen: false,
  toggleHistory: () => set((state) => ({ isHistoryOpen: !state.isHistoryOpen })),
  isViewerUrl: false,

  setIsViewerUrl: (v) => set({ isViewerUrl: v }),
  chatInputText: '',
  setChatInputText: (txt: string) => set({ chatInputText: txt }),
  interimInputText: '',
  setInterimInputText: (txt: string) => set({ interimInputText: txt }),
  isVoiceListening: false,
  setVoiceListening: (listening: boolean) => set({ isVoiceListening: listening }),
  toggleTheme: () => set((state) => {
    const newTheme = state.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.className = newTheme;
    return { theme: newTheme };
  }),
});
