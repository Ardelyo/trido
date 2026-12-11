import { create } from 'zustand';

/** The full-screen pages of the app. Only one is open; `null` means the board. */
export type ScreenName = 'settings' | 'export' | 'guide' | 'share' | 'history';

interface ScreenState {
  screen: ScreenName | null;
  openScreen: (screen: ScreenName) => void;
  closeScreen: () => void;
}

export const useScreens = create<ScreenState>((set) => ({
  screen: null,
  openScreen: (screen) => set({ screen }),
  closeScreen: () => set({ screen: null }),
}));
