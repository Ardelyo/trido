import { create } from 'zustand';
import { useStore } from '../store';
import { sounds } from '../utils/sounds';
import { useScreens } from './screens';
import { useDensity } from './density';
import { boardCanvas } from './boardCanvas';
import { arrangeBoard, focusCard, lessonStep, markBoard, moveCard, otherTarget, removeMarks, type Result } from './boardCommands';
import { interpretCommand } from './voiceInterpret';
import { clampZoom, ZOOM_STEP } from '../utils/canvasView';
import type { AmbientCommand } from '../hooks/ambientCommands';

/** What the voice listener shows, and the switch every "Dengar" button shares. */
interface VoiceState {
  active: boolean;
  /** Words being heard right now. */
  heard: string;
  /** What Trido did or needs; cleared after a few seconds. */
  say: string;
  toggle: () => void;
}

export const useVoice = create<VoiceState>(() => ({ active: false, heard: '', say: '', toggle: () => {} }));

const SAY_MS = 7000;
let sayTimer: ReturnType<typeof setTimeout> | undefined;

export function announce(text: string): void {
  clearTimeout(sayTimer);
  useVoice.setState({ say: text });
  sayTimer = setTimeout(() => useVoice.setState({ say: '' }), SAY_MS);
}

// ── Layer 3: the Asisten ────────────────────────────────────────────────────

const SEND_DELAY_MS = 2000;
let sending: ReturnType<typeof setTimeout> | null = null;

export function sendToAssistant(prompt: string, chatText: string): void {
  const store = useStore.getState();
  store.setChatInputText(chatText);
  if (!store.isAiDrawerOpen) store.toggleAiDrawer();
  if (sending) clearTimeout(sending);
  announce('Mengirim ke Asisten… ucapkan "batal" untuk membatalkan.');
  sending = setTimeout(() => {
    sending = null;
    window.dispatchEvent(new CustomEvent('execute-voice-prompt', { detail: { prompt } }));
  }, SEND_DELAY_MS);
}

export function cancelSend(): boolean {
  if (!sending) return false;
  clearTimeout(sending);
  sending = null;
  useStore.getState().setChatInputText('');
  announce('Dibatalkan.');
  return true;
}

// ── Lesson follow-up ────────────────────────────────────────────────────────

let offerUntil = 0;
const OFFER_MS = 8000;

export function nextLessonStep(dir: 'next' | 'prev' = 'next'): Result {
  const result = lessonStep(dir);
  offerUntil = result.say.includes('sekali lagi') ? Date.now() + OFFER_MS : 0;
  if (result.ask) sendToAssistant(result.ask, result.ask);
  else announce(result.say);
  return result;
}

/** Answers that need no wake word because Trido is waiting for them. */
export function answerWaiting(text: string): boolean {
  const words = text.trim().toLowerCase().replace(/[.!?]+$/, '');
  if (/^(?:batal|batalkan|cancel)$/.test(words)) return cancelSend();
  if (offerUntil > Date.now() && /^(?:ya|iya|yes|boleh)$/.test(words)) {
    nextLessonStep('next');
    return true;
  }
  return false;
}

// ── Commands ────────────────────────────────────────────────────────────────

function zoom(factor: number): void {
  const canvas = boardCanvas();
  if (!canvas) return;
  canvas.zoomToPoint({ x: canvas.getWidth() / 2, y: canvas.getHeight() / 2 }, clampZoom(canvas.getZoom() * factor));
  useStore.getState().setViewport(canvas.getZoom(), [...canvas.viewportTransform]);
}

const report = (result: Result) => {
  sounds.play(result.ok ? 'success' : 'pop');
  announce(result.say);
};

/** Runs a board or app command. Returns the action name, or null if it is not one of these. */
export function runAppCommand(command: AmbientCommand): string | null {
  const store = useStore.getState();
  switch (command.kind) {
    case 'open_screen':
      useScreens.getState().openScreen(command.screen);
      announce('Dibuka. Ucapkan "Trido, tutup" untuk kembali.');
      break;
    case 'close_screen':
      useScreens.getState().closeScreen();
      announce('Kembali ke papan.');
      break;
    case 'assistant':
      if (store.isAiDrawerOpen !== command.open) store.toggleAiDrawer();
      announce(command.open ? 'Asisten dibuka.' : 'Asisten ditutup.');
      break;
    case 'density':
      useDensity.getState().setDensity(command.on ? 'kelas' : 'siapkan');
      announce(command.on ? 'Mode Kelas aktif.' : 'Mode Kelas mati.');
      break;
    case 'page': {
      const to = store.currentPageIndex + (command.dir === 'next' ? 1 : -1);
      if (to < 0 || to >= store.pages.length) announce('Tidak ada halaman lagi ke arah itu.');
      else { store.switchPage(to); announce(`Halaman ${to + 1}.`); }
      break;
    }
    case 'zoom':
      zoom(command.dir === 'in' ? ZOOM_STEP : 1 / ZOOM_STEP);
      break;
    case 'stop':
      store.setHandsFreeListening(false);
      announce('Berhenti mendengarkan.');
      break;
    case 'abort':
      if (!cancelSend()) announce('Tidak ada yang perlu dibatalkan.');
      break;
    case 'mark': report(markBoard(command.style, command.target)); break;
    case 'other': report(otherTarget()); break;
    case 'remove_marks': report(removeMarks()); break;
    case 'move': report(moveCard(command.target, command.direction)); break;
    case 'arrange': report(arrangeBoard()); break;
    case 'focus': report(focusCard(command.target)); break;
    case 'lesson': nextLessonStep(command.dir); break;
    default:
      return null;
  }
  return command.kind.toUpperCase();
}

/** Layer 2: ask the model what was meant, then run it. */
export async function interpretAndRun(prompt: string, chatText: string, run: (c: AmbientCommand) => void): Promise<void> {
  announce('Sebentar…');
  const cards = Object.values(useStore.getState().domElements).map((el) => String(el.config?.title || el.componentType || ''));
  const meant = await interpretCommand(chatText, cards).catch(() => null);
  if (!meant) announce(`Saya belum mengerti "${chatText}".`);
  else if (meant.kind === 'content') sendToAssistant(prompt, chatText);
  else if (meant.kind === 'ignore') useVoice.setState({ say: '' });
  else run(meant);
}
