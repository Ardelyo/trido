import { heardUiCommand } from './voiceUi';
import { useTeaching } from './teaching';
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
  /** A request is about to go to the Asisten and can still be cancelled. */
  pending: boolean;
  toggle: () => void;
}

export const useVoice = create<VoiceState>(() => ({ active: false, heard: '', say: '', pending: false, toggle: () => {} }));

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

const BUSY = 'Asisten masih bekerja. Ucapkan "Trido, berhenti" untuk menghentikannya.';

function assistantBusy(): boolean {
  const s = useStore.getState();
  return s.isThinking || s.isActing || !!s.agentTurnId;
}

export function sendToAssistant(prompt: string, chatText: string): void {
  const store = useStore.getState();
  // The teacher's own words; `prompt` is lower-cased for matching.
  const words = chatText || prompt;
  store.setChatInputText(words);
  if (!store.isAiDrawerOpen) store.toggleAiDrawer();
  if (assistantBusy()) {
    announce('Asisten masih bekerja. Kalimat Anda ada di kolom ketik; kirim setelah selesai.');
    return;
  }
  if (sending) clearTimeout(sending);
  announce(store.isHandsFreeListening
    ? 'Mengirim ke Asisten… ucapkan "batal" untuk membatalkan.'
    : 'Mengirim ke Asisten… tekan Batal bila salah.');
  useVoice.setState({ pending: true });
  sending = setTimeout(() => {
    sending = null;
    useVoice.setState({ pending: false });
    window.dispatchEvent(new CustomEvent('execute-voice-prompt', { detail: { prompt: words } }));
  }, SEND_DELAY_MS);
}

/** Counts model questions; raising it drops the answer of one still on its way. */
let turn = 0;
let asking = false;

/** Stops a request that is waiting to be sent, or still being worked out by the model. */
export function cancelSend(): boolean {
  if (!sending && !asking) return false;
  if (sending) clearTimeout(sending);
  sending = null;
  turn++;
  asking = false;
  useVoice.setState({ pending: false });
  useStore.getState().setChatInputText('');
  announce('Dibatalkan.');
  return true;
}

// Switching "Hey Trido" off (its button, or starting dictation) also drops what was waiting.
useStore.subscribe((state, prev) => {
  if (prev.isHandsFreeListening && !state.isHandsFreeListening) cancelSend();
});

// ── Lesson follow-up ────────────────────────────────────────────────────────

let offerUntil = 0;
const OFFER_MS = 8000;

export function nextLessonStep(dir: 'next' | 'prev' = 'next'): Result {
  // While teaching, "lanjut" turns the same sections as the arrows on the dock, across pages.
  if (useTeaching.getState().phase === 'mengajar') {
    const moved = useTeaching.getState().step(dir);
    announce(moved.say);
    return moved;
  }
  const result = lessonStep(dir);
  offerUntil = result.say.includes('sekali lagi') ? Date.now() + OFFER_MS : 0;
  if (result.ask) sendToAssistant(result.ask, result.ask);
  else announce(result.say);
  return result;
}

/**
 * Answers Trido is waiting for. "batal" needs no wake word (it only stops things); saying yes to
 * a follow-up does, because a whole class answers "iya".
 */
export function answerWaiting(text: string, held = false): boolean {
  const onScreen = heardUiCommand(text, held);
  if (onScreen) { announce(onScreen.say); return true; }
  const words = text.trim().toLowerCase().replace(/[.!?]+$/, '');
  if (/^(?:batal|batalkan|cancel)$/.test(words)) return cancelSend();
  if (offerUntil > Date.now() && /^(?:(?:hey|hai|ok)[,\s]+)?trido[,\s]+(?:ya|iya|yes|boleh)$/.test(words)) {
    nextLessonStep('next');
    return true;
  }
  return false;
}

// ── Undo ────────────────────────────────────────────────────────────────────

/** Everything a teacher can change on the board, without the hidden placeholders under cards. */
function boardPrint(): string {
  const cards = Object.values(useStore.getState().domElements)
    .map((c) => [c.id, Math.round(c.x), Math.round(c.y), c.width, c.height, c.scaleX, c.scaleY, c.rotation, c.config, c.marks ?? []]);
  const ink = (boardCanvas()?.getObjects() ?? [])
    .filter((o: any) => !o.isDomPlaceholder)
    .map((o: any) => [o.type, Math.round(o.left), Math.round(o.top), o.width, o.height, o.scaleX, o.scaleY, o.angle, o.fill, o.stroke, o.text]);
  return JSON.stringify([cards, ink]);
}

/** The board as Trido's last change left it. */
let afterTrido: { id: string; print: string } | null = null;
useStore.subscribe((state, prev) => {
  const tx = state.aiTransaction;
  if (tx && tx !== prev.aiTransaction) afterTrido = { id: tx.id, print: boardPrint() };
});

/**
 * "Batalkan": a request not yet sent, then Trido's change if nothing happened since, otherwise
 * only the last step. Restoring Trido's snapshot later would wipe the teacher's newer work.
 */
export function undoLast(): void {
  if (cancelSend()) return;
  if (assistantBusy()) { announce(BUSY); return; }
  const store = useStore.getState();
  const tx = store.aiTransaction;
  if (tx && afterTrido?.id === tx.id && afterTrido.print === boardPrint()) {
    store.revertAiTransaction();
    announce('Perubahan Trido dibatalkan.');
    return;
  }
  store.undoCanvas();
  announce('Langkah terakhir dibatalkan.');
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
  // While the assistant is changing the board, a second hand would spoil its undo.
  if (['mark', 'other', 'remove_marks', 'move', 'arrange'].includes(command.kind) && assistantBusy()) {
    announce(BUSY);
    return command.kind.toUpperCase();
  }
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
    case 'stop': {
      const cancelled = cancelSend();
      if (!command.mic && cancelled) break;
      if (!command.mic && assistantBusy()) {
        store.abortTask();
        announce('Asisten dihentikan.');
        break;
      }
      store.setHandsFreeListening(false);
      announce('Berhenti mendengarkan.');
      break;
    }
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
export async function interpretAndRun(prompt: string, chatText: string, run: (c: AmbientCommand) => void, held = false): Promise<void> {
  announce('Sebentar…');
  const cards = Object.values(useStore.getState().domElements).map((el) => String(el.config?.title || el.componentType || ''));
  const mine = ++turn;
  asking = true;
  const meant = await interpretCommand(chatText, cards).catch(() => null);
  if (mine !== turn) return;
  asking = false;
  // With the talk key held it was meant for Trido: the Asisten answers, or says what is wrong.
  if (held && (!meant || meant.kind === 'ignore')) sendToAssistant(prompt, chatText);
  else if (!meant) announce(`Saya belum mengerti "${chatText}".`);
  else if (meant.kind === 'content') sendToAssistant(prompt, chatText);
  else if (meant.kind === 'ignore') announce(`Belum ada yang saya jalankan dari "${chatText}".`);
  else run(meant);
}
