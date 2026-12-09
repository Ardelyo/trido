import { useStore } from '../store';
import { boardCanvas } from './boardCanvas';
import { LESSON_PHASES } from './boardValidation';
import { findRange, findTargets, touchedCard, type Target } from './boardTargets';
import { layoutRows } from './lessonLayout';
import { computeFitTransform } from '../utils/canvasView';
import type { CardMark, DomElementState, MarkStyle } from '../types';
import type { MoveDirection } from '../hooks/ambientCommands';

/**
 * What Trido can do to the board without asking a model: point, move, arrange, step through the
 * lesson. Every change is one entry in the same undo the AI uses ("Batalkan").
 */
export interface Result {
  ok: boolean;
  /** What to show (and, in Mode Asistif, say) to the teacher. */
  say: string;
  /** A content request to hand to the Asisten. */
  ask?: string;
}

const cards = () => Object.values(useStore.getState().domElements);
const named = (id: string) => String(useStore.getState().domElements[id]?.config?.title || 'kartu');

/** Runs a board change so that one "Batalkan" brings back the board as it was. */
function change(note: string, apply: () => void): void {
  const state = useStore.getState();
  const canvas = boardCanvas();
  const snapshot = {
    canvas: canvas ? JSON.parse(JSON.stringify(canvas.toJSON(['id', 'zIndex', 'isDomPlaceholder']))) : null,
    dom: JSON.parse(JSON.stringify(state.domElements)),
  };
  apply();
  useStore.getState().touchBoard();
  // Inside an agent turn, this joins the turn's undo instead of replacing it.
  const prev = state.aiTransaction;
  const turnId = state.agentTurnId || undefined;
  if (turnId && prev && prev.turnId === turnId && prev.pageIndex === state.currentPageIndex && prev.generation === state.boardGeneration) {
    useStore.getState().setAiTransaction({ ...prev, at: Date.now(), actionCount: prev.actionCount + 1, notes: [...prev.notes, note] });
    return;
  }
  useStore.getState().setAiTransaction({
    id: `tx_${Date.now()}`, at: Date.now(), actionCount: 1, notes: [note], failures: [], snapshot,
    sessionId: state.currentSessionId, pageIndex: state.currentPageIndex, generation: state.boardGeneration, turnId,
  });
}

const setMarks = (id: string, marks: CardMark[]) => {
  // A card that is gone must not come back as an empty entry.
  if (useStore.getState().domElements[id]) useStore.getState().updateDomElement(id, { marks });
};

/** Words that are not on screen (a later quiz question, inside an app) get the whole card marked. */
function visible(target: Target): Target {
  const host = document.querySelector<HTMLElement>(`[data-widget-host="${CSS_ID(target.id)}"]`);
  return target.text && host && !findRange(host, target.text) ? { id: target.id, text: null } : target;
}
const CSS_ID = (id: string) => id.replace(/["\\]/g, '\\$&');

function place(id: string, x: number, y: number): void {
  const at = { x: Math.round(x), y: Math.round(y) };
  useStore.getState().updateDomElement(id, at);
  window.dispatchEvent(new CustomEvent('moveCanvasPlaceholder', { detail: { id, ...at } }));
}

// ── Pointing ────────────────────────────────────────────────────────────────

let lastMark: { page: string; style: MarkStyle; targets: Target[]; index: number; markId: string } | null = null;
let markCount = 0;

const VERB: Record<MarkStyle, string> = { highlight: 'Menyorot', underline: 'Menggarisbawahi', circle: 'Melingkari' };

function addMark(style: MarkStyle, target: Target): string {
  const id = `mark_${Date.now()}_${++markCount}`;
  const marks = useStore.getState().domElements[target.id]?.marks ?? [];
  setMarks(target.id, [...marks, { id, style, text: target.text }]);
  return id;
}

export function markBoard(style: MarkStyle, target: string | null): Result {
  const targets = findTargets(cards(), target, touchedCard()).map(visible);
  if (!targets.length) {
    return { ok: false, say: target ? `Tidak menemukan "${target}" di papan.` : 'Sentuh dulu kartunya, lalu ucapkan lagi.' };
  }
  const note = `${VERB[style]} ${targets[0].text ? `"${targets[0].text}"` : named(targets[0].id)}`;
  let markId = '';
  change(note, () => { markId = addMark(style, targets[0]); });
  lastMark = { page: pageKey(), style, targets, index: 0, markId };
  focusIfOffScreen(targets[0].id);
  const more = targets.length - 1;
  return { ok: true, say: more ? `${note}. Ada ${more} lagi: ucapkan "yang lain".` : note };
}

/** "Bukan, yang lain": move the last mark to the next match. */
export function otherTarget(): Result {
  const none = { ok: false, say: 'Tidak ada pilihan lain.' };
  if (!lastMark || lastMark.page !== pageKey()) return none;
  const { page, style, targets, index, markId } = lastMark;
  const live = useStore.getState().domElements;
  const next = targets.map((_, i) => (index + 1 + i) % targets.length).find((i) => i !== index && live[targets[i].id]);
  if (next === undefined) return none;
  let newId = '';
  change(`${VERB[style]} di ${named(targets[next].id)}`, () => {
    const old = useStore.getState().domElements[targets[index].id]?.marks ?? [];
    setMarks(targets[index].id, old.filter((m) => m.id !== markId));
    newId = addMark(style, targets[next]);
  });
  lastMark = { page, style, targets, index: next, markId: newId };
  focusIfOffScreen(targets[next].id);
  return { ok: true, say: `Pindah ke ${named(targets[next].id)}.` };
}

export function removeMarks(): Result {
  const marked = cards().filter((c) => c.marks?.length);
  if (!marked.length) return { ok: false, say: 'Tidak ada tanda di halaman ini.' };
  change('Tanda dihapus', () => marked.forEach((c) => setMarks(c.id, [])));
  lastMark = null;
  return { ok: true, say: 'Tanda dihapus.' };
}

// ── Looking ─────────────────────────────────────────────────────────────────

const box = (c: DomElementState) => ({ left: c.x - c.width / 2, top: c.y - c.height / 2, width: c.width, height: c.height });

function show(c: DomElementState): void {
  const canvas = boardCanvas();
  if (!canvas) return;
  const fit = computeFitTransform(box(c), canvas.getWidth(), canvas.getHeight(), 96);
  canvas.setViewportTransform(fit.transform);
  useStore.getState().setViewport(fit.zoom, [...fit.transform]);
}

/** A mark nobody can see is no help: bring the card into view if it is outside it. */
function focusIfOffScreen(id: string): void {
  const canvas = boardCanvas();
  const c = useStore.getState().domElements[id];
  if (!canvas || !c) return;
  const [zoom, , , , dx, dy] = canvas.viewportTransform;
  const x = c.x * zoom + dx;
  const y = c.y * zoom + dy;
  if (x < 0 || y < 0 || x > canvas.getWidth() || y > canvas.getHeight()) show(c);
}

export function focusCard(target: string | null): Result {
  const found = findTargets(cards(), target, touchedCard(), 'card')[0] ?? findTargets(cards(), target, touchedCard())[0];
  if (!found) return { ok: false, say: target ? `Tidak menemukan "${target}" di papan.` : 'Sentuh dulu kartunya, lalu ucapkan lagi.' };
  show(useStore.getState().domElements[found.id]);
  return { ok: true, say: `Fokus ke ${named(found.id)}.` };
}

// ── Moving ──────────────────────────────────────────────────────────────────

const GAP = 32;

export function moveCard(target: string | null, direction: MoveDirection): Result {
  const found = findTargets(cards(), target, touchedCard(), 'card')[0];
  if (!found) return { ok: false, say: target ? `Tidak menemukan kartu "${target}".` : 'Sentuh dulu kartunya, lalu ucapkan lagi.' };
  const c = useStore.getState().domElements[found.id];
  let { x, y } = c;
  if (direction === 'left') x -= c.width + GAP;
  if (direction === 'right') x += c.width + GAP;
  if (direction === 'up') y -= c.height + GAP;
  if (direction === 'down') y += c.height + GAP;
  if (direction === 'center') {
    const canvas = boardCanvas();
    const [zoom, , , , dx, dy] = canvas?.viewportTransform ?? [1, 0, 0, 1, 0, 0];
    x = ((canvas?.getWidth() ?? 0) / 2 - dx) / zoom;
    y = ((canvas?.getHeight() ?? 0) / 2 - dy) / zoom;
  }
  change(`${named(c.id)} dipindahkan`, () => place(c.id, x, y));
  return { ok: true, say: `${named(c.id)} dipindahkan.` };
}

const lessonRank = (c: DomElementState) => {
  const phase = LESSON_PHASES.findIndex((p) => p.id === c.config?.phase);
  return phase >= 0 ? phase : LESSON_PHASES.length;
};

export function arrangeBoard(): Result {
  const list = cards();
  if (list.length < 2) return { ok: false, say: 'Belum ada kartu yang perlu dirapikan.' };
  // Lesson cards in teaching order, then the rest as they are read: top to bottom, left to right.
  const ordered = [...list].sort((a, b) => lessonRank(a) - lessonRank(b) || a.y - b.y || a.x - b.x);
  const layout = layoutRows(ordered.map((c) => ({ w: c.width, h: c.height })), 3);
  const left = Math.min(...list.map((c) => c.x - c.width / 2));
  const top = Math.min(...list.map((c) => c.y - c.height / 2));
  change('Papan dirapikan', () => ordered.forEach((c, i) => {
    place(c.id, left + layout.corners[i].x + c.width / 2, top + layout.corners[i].y + c.height / 2);
  }));
  return { ok: true, say: 'Papan dirapikan.' };
}

// ── The lesson ──────────────────────────────────────────────────────────────

let cursor: { page: string; index: number; offered: boolean } = { page: '', index: -1, offered: false };

/** Lesson cards of this page in teaching order, the quiz last. Empty without a lesson. */
function lessonCards(): DomElementState[] {
  const list = cards();
  if (!list.some((c) => lessonRank(c) < LESSON_PHASES.length)) return [];
  return list
    .filter((c) => lessonRank(c) < LESSON_PHASES.length || c.componentType?.startsWith('QUIZ'))
    .sort((a, b) => lessonRank(a) - lessonRank(b) || a.x - b.x);
}

const pageKey = () => `${useStore.getState().boardGeneration}:${useStore.getState().currentPageIndex}`;
const stepName = (c: DomElementState) => `${c.config?.phaseLabel || 'Kuis'} · ${c.config?.title || 'kartu'}`;

function position(): number {
  if (cursor.page !== pageKey()) cursor = { page: pageKey(), index: -1, offered: false };
  return cursor.index;
}

/** The step "lanjut" would go to, for the quiet hint. Changes nothing. */
export function upcomingStep(): string | null {
  const steps = lessonCards();
  const next = steps[(cursor.page === pageKey() ? cursor.index : -1) + 1];
  return next ? stepName(next) : null;
}

export function lessonStep(dir: 'next' | 'prev'): Result {
  const steps = lessonCards();
  if (!steps.length) return { ok: false, say: 'Belum ada rencana pelajaran di halaman ini.' };
  const at = position();
  const to = dir === 'next' ? at + 1 : Math.max(0, at - 1);

  if (to >= steps.length) {
    const topic = steps.find((c) => c.config?.phase === 'memahami')?.config?.title ?? steps[0].config?.title;
    if (cursor.offered) {
      cursor.offered = false;
      return { ok: true, say: 'Meminta latihan lanjutan…', ask: `Buat satu kartu latihan lanjutan tentang "${topic}" sesuai tingkat pelajaran di papan.` };
    }
    cursor.offered = true;
    return { ok: true, say: 'Pelajaran selesai. Ucapkan "Trido, lanjut" sekali lagi untuk latihan lanjutan.' };
  }

  cursor = { page: pageKey(), index: to, offered: false };
  show(steps[to]);
  const after = steps[to + 1];
  return { ok: true, say: `${stepName(steps[to])}${after ? `. Berikutnya: ${stepName(after)}` : ''}` };
}

/** For tests and new boards: forget what was marked and where the lesson was. */
export function resetBoardCommands(): void {
  lastMark = null;
  cursor = { page: '', index: -1, offered: false };
}
