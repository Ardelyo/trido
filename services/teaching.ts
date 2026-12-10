/**
 * The four moments of a lesson: planning it (its own page), preparing it, teaching it (the board takes the
 * whole screen with one dock) and looking back at it. Teaching moves the view from card to card on
 * the same board, so what was prepared is exactly what the class sees.
 */
import { create } from 'zustand';
import { useStore } from '../store';
import { useDensity, useDensityForNow as sizeFor, type Density } from './density';
import { boardCanvas } from './boardCanvas';
import { accrue, inkShows, outlineOf, type Section } from './lesson';
import { computeFitTransform } from '../utils/canvasView';
import { getBoardContentBoundingBox } from '../utils/smartExport';

export const PEN_COLORS = [
  { value: '#0a1a3a', name: 'Hitam' },
  { value: '#1550aa', name: 'Biru' },
  { value: '#d4314b', name: 'Merah' },
  { value: '#138a5a', name: 'Hijau' },
];
export const PEN_WIDTHS = [
  { value: 3, name: 'Tipis' },
  { value: 6, name: 'Sedang' },
  { value: 12, name: 'Tebal' },
];
const HIGHLIGHT = { color: 'rgba(255, 204, 0, 0.45)', width: 24 };

export type DockTool = 'pen' | 'highlight' | 'erase' | 'select';
export type TeachPhase = 'rencanakan' | 'siapkan' | 'mengajar' | 'ringkasan';

const SWAP_KEY = 'trido_dock_swapped';
const readSwapped = (): boolean => {
  try { return localStorage.getItem(SWAP_KEY) === '1'; } catch { return false; }
};

interface Before { density: Density; color: string; width: number }

interface TeachingState {
  phase: TeachPhase;
  /** A lesson has started and not been finished (it can be resumed). */
  running: boolean;
  at: string | null;
  startedAt: number;
  endedAt: number;
  enteredAt: number | null;
  spent: Record<string, number>;
  visited: Record<string, true>;
  swapped: boolean;
  pen: { color: string; width: number };
  before: Before | null;

  openHome: () => void;
  openEditor: () => void;
  /** Let go of the section in focus and show the whole page. */
  showAll: () => void;
  start: () => void;
  pause: () => void;
  finish: () => void;
  closeSummary: () => void;
  goTo: (key: string) => void;
  step: (dir: 'next' | 'prev') => { ok: boolean; say: string };
  setDockTool: (tool: DockTool) => void;
  setPen: (pen: Partial<{ color: string; width: number }>) => void;
  swap: () => void;
}

export function currentSections(): Section[] {
  const s = useStore.getState();
  return outlineOf(s.pages, s.currentPageIndex, s.domElements);
}

let inkFocus: string | null = null;

/** Whether something on the canvas belongs to the section in focus (or to none, when all shows). */
function onShow(object: any): boolean {
  if (!inkFocus) return true;
  if (object.isDomPlaceholder) return object.id === inkFocus;
  return inkShows(object.getCenterPoint(), useStore.getState().domElements, inkFocus);
}

/**
 * Hide the ink of other cards while one is in focus, and keep the hidden things from being picked
 * up. Only painting and hit testing change: the strokes themselves are untouched, so nothing hidden
 * can end up saved that way.
 */
function focusInk(canvas: any, cardId: string | null): void {
  inkFocus = cardId;
  if (!canvas.__tridoInk && canvas._chooseObjectsToRender) {
    const all = canvas._chooseObjectsToRender;
    canvas._chooseObjectsToRender = function chooseInFocus() {
      return all.call(this).filter(onShow);
    };
    const hit = canvas._checkTarget;
    if (hit) {
      canvas._checkTarget = function checkInFocus(pointer: any, object: any, global: any) {
        return onShow(object) && hit.call(this, pointer, object, global);
      };
    }
    canvas.__tridoInk = true;
  }
  const active = canvas.getActiveObject?.();
  if (active && !onShow(active)) canvas.discardActiveObject();
  canvas.requestRenderAll?.();
}

/** Bring one section to the middle of the screen, as large as it can be read. */
export function showSection(section: Section): void {
  const canvas = boardCanvas();
  if (!canvas) return;
  const store = useStore.getState();
  const width = canvas.getWidth();
  const height = canvas.getHeight();
  const card = section.cardId ? store.domElements[section.cardId] : null;
  focusInk(canvas, card?.id ?? null);

  if (!card) {
    const drawn = canvas.getObjects().length > 0;
    const fit = drawn
      ? computeFitTransform(getBoardContentBoundingBox(canvas, store.domElements), width, height, 120)
      : { zoom: 1, transform: [1, 0, 0, 1, 0, 0] };
    canvas.setViewportTransform(fit.transform);
    store.setViewport(fit.zoom, [...fit.transform]);
    return;
  }

  // Teaching: room for the title chips, the dock, the edge tabs and the drawer lying over the board.
  // Preparing: the Asisten sits beside the board, so only the toolbar below needs room.
  const teaching = useTeaching.getState().phase === 'mengajar';
  const side = teaching ? Math.min(64, width * 0.05) : 20;
  const drawer = teaching && store.isAiDrawerOpen && width > 900 ? 400 : 0;
  const ins = teaching
    ? { left: side, right: side + drawer, top: 84, bottom: 128 }
    : { left: side, right: side, top: 20, bottom: 84 };
  const availW = Math.max(1, width - ins.left - ins.right);
  const availH = Math.max(1, height - ins.top - ins.bottom);
  const w = card.width * (card.scaleX || 1);
  const h = card.height * (card.scaleY || 1);
  const zoom = Math.max(0.4, Math.min(2.2, availW / w, availH / h));
  const transform = [zoom, 0, 0, zoom, ins.left + availW / 2 - card.x * zoom, ins.top + availH / 2 - card.y * zoom];
  canvas.setViewportTransform(transform);
  store.setViewport(zoom, [...transform]);
}

/** On a free board, something just added off screen is brought into view without hiding the rest. */
export function bringIntoView(cardId: string): void {
  const canvas = boardCanvas();
  const card = useStore.getState().domElements[cardId];
  if (!canvas || !card) return;
  const [zoom, , , , x, y] = canvas.viewportTransform ?? [1, 0, 0, 1, 0, 0];
  const halfW = (card.width * (card.scaleX || 1)) / 2;
  const halfH = (card.height * (card.scaleY || 1)) / 2;
  const seen = (card.x - halfW) * zoom + x >= 0 && (card.x + halfW) * zoom + x <= canvas.getWidth()
    && (card.y - halfH) * zoom + y >= 0 && (card.y + halfH) * zoom + y <= canvas.getHeight();
  if (!seen) useTeaching.getState().showAll();
}

/** Show a section, switching page first when it lives on another one. */
function reveal(section: Section, delay = 0): void {
  const store = useStore.getState();
  const switching = section.page !== store.currentPageIndex;
  if (switching) store.switchPage(section.page);
  setTimeout(() => showSection(section), switching ? Math.max(delay, 160) : delay);
}

export const useTeaching = create<TeachingState>((set, get) => {
  /** Leave the board as it was before teaching started. */
  const restore = () => {
    const before = get().before;
    const store = useStore.getState();
    store.setActiveTool('SELECT');
    const canvas = boardCanvas();
    if (canvas) focusInk(canvas, null);
    if (before) {
      sizeFor(before.density);
      store.setBrushColor(before.color);
      store.setBrushWidth(before.width);
    }
  };
  const clocked = () => {
    const s = get();
    return accrue(s.spent, s.at, s.enteredAt, Date.now());
  };

  return {
    phase: 'rencanakan',
    running: false,
    at: null,
    startedAt: 0,
    endedAt: 0,
    enteredAt: null,
    spent: {},
    visited: {},
    swapped: readSwapped(),
    pen: { color: PEN_COLORS[0].value, width: PEN_WIDTHS[1].value },
    before: null,

    openHome: () => set({ phase: 'rencanakan' }),
    openEditor: () => set({ phase: 'siapkan' }),

    showAll: () => {
      set({ at: null });
      const canvas = boardCanvas();
      if (!canvas) return;
      focusInk(canvas, null);
      const store = useStore.getState();
      if (!Object.keys(store.domElements).length) return;
      const fit = computeFitTransform(getBoardContentBoundingBox(canvas, store.domElements), canvas.getWidth(), canvas.getHeight(), 72);
      canvas.setViewportTransform(fit.transform);
      store.setViewport(fit.zoom, [...fit.transform]);
    },

    start: () => {
      const store = useStore.getState();
      const sections = currentSections();
      const s = get();
      const resume = s.running ? sections.find((x) => x.key === s.at) : undefined;
      const first = resume ?? sections[0];
      if (!first) return;
      set({
        phase: 'mengajar',
        running: true,
        before: { density: useDensity.getState().density, color: store.brushColor, width: store.brushWidth },
        at: first.key,
        enteredAt: Date.now(),
        visited: { ...(resume ? s.visited : {}), [first.key]: true },
        ...(resume ? {} : { startedAt: Date.now(), spent: {} }),
      });
      sizeFor('kelas');
      if (store.isAiDrawerOpen) store.toggleAiDrawer();
      get().setDockTool(first.phase === 'kuis' ? 'select' : 'pen');
      // The header and sidebar leave first, so the canvas has its new size when we fit.
      reveal(first, 450);
    },

    pause: () => {
      set({ phase: 'siapkan', spent: clocked(), enteredAt: null });
      restore();
    },

    finish: () => {
      set({ phase: 'ringkasan', running: false, spent: clocked(), enteredAt: null, endedAt: Date.now() });
      restore();
    },

    closeSummary: () => set({ phase: 'siapkan' }),

    goTo: (key) => {
      const section = currentSections().find((x) => x.key === key);
      if (!section) return;
      const s = get();
      if (s.phase === 'mengajar') {
        set({ at: key, spent: clocked(), enteredAt: Date.now(), visited: { ...s.visited, [key]: true } });
        // A quiz is answered by tapping, not by writing on it.
        if (section.phase === 'kuis') get().setDockTool('select');
      } else {
        set({ at: key });
      }
      reveal(section);
    },

    step: (dir) => {
      const sections = currentSections();
      const at = sections.findIndex((x) => x.key === get().at);
      const next = sections[(at < 0 ? 0 : at) + (dir === 'next' ? 1 : -1)];
      if (!next) return { ok: false, say: dir === 'next' ? 'Ini bagian terakhir.' : 'Ini bagian pertama.' };
      get().goTo(next.key);
      return { ok: true, say: `${next.label} · ${next.title}` };
    },

    setDockTool: (tool) => {
      const store = useStore.getState();
      const { pen } = get();
      if (tool === 'select') return store.setActiveTool('SELECT');
      if (tool === 'erase') { store.setBrushWidth(8); return store.setActiveTool('ERASER'); }
      const brush = tool === 'highlight' ? HIGHLIGHT : pen;
      store.setBrushColor(brush.color);
      store.setBrushWidth(brush.width);
      store.setActiveTool('PENCIL');
    },

    setPen: (patch) => {
      set({ pen: { ...get().pen, ...patch } });
      get().setDockTool('pen');
    },

    swap: () => {
      const swapped = !get().swapped;
      try { localStorage.setItem(SWAP_KEY, swapped ? '1' : '0'); } catch { /* private mode: this visit only */ }
      set({ swapped });
    },
  };
});

export const dockToolOf = (activeTool: string, brushColor: string): DockTool | null => {
  if (activeTool === 'SELECT') return 'select';
  if (activeTool === 'ERASER') return 'erase';
  if (activeTool === 'PENCIL') return brushColor === HIGHLIGHT.color ? 'highlight' : 'pen';
  return null;
};

/** Keep a card's teacher-only fields up to date (current page). */
export function patchCard(cardId: string, patch: Record<string, unknown>): void {
  const store = useStore.getState();
  const card = store.domElements[cardId];
  if (!card) return;
  store.updateDomElement(cardId, { config: { ...card.config, ...patch } });
  useStore.getState().touchBoard();
}
