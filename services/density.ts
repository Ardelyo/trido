/**
 * Density: "siapkan" (preparing a lesson at a desk) or "kelas" (using the board standing up,
 * read from the back of the room). Kelas scales the whole interface up and raises the touch
 * target from 44 px to 56 px (see index.css). The choice is remembered on this device.
 */
import { create } from 'zustand';

export type Density = 'siapkan' | 'kelas';
const KEY = 'trido_density';

function readSaved(): Density {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === 'kelas' ? 'kelas' : 'siapkan';
  } catch {
    return 'siapkan';
  }
}

export function applyDensity(density: Density): void {
  if (typeof document === 'undefined') return;
  if (density === 'kelas') document.documentElement.dataset.density = 'kelas';
  else delete document.documentElement.dataset.density;
}

interface DensityState {
  density: Density;
  setDensity: (d: Density) => void;
  toggleDensity: () => void;
}

export const useDensity = create<DensityState>((set, get) => ({
  density: readSaved(),
  setDensity: (density) => {
    try { localStorage.setItem(KEY, density); } catch { /* private mode: keep it for this visit only */ }
    applyDensity(density);
    set({ density });
  },
  toggleDensity: () => get().setDensity(get().density === 'kelas' ? 'siapkan' : 'kelas'),
}));

/** Change the size for now only (teaching): a reload comes back to the teacher's own choice. */
export function useDensityForNow(density: Density): void {
  applyDensity(density);
  useDensity.setState({ density });
}

// Apply the saved choice as soon as the module loads, before the first paint of the board.
applyDensity(useDensity.getState().density);
