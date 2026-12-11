/**
 * The lesson as a teacher walks through it: one section per card, page by page, in teaching order.
 * Nothing new is stored for this. It is read from the board, so old sessions, agent lessons, voice
 * commands, export and undo all keep working on the same cards.
 */
import { LESSON_PHASES } from './boardValidation';
import type { DomElementState, PageState } from '../types';

export interface Section {
  /** The card's id, or `page:<index>` for a page with no cards. */
  key: string;
  page: number;
  cardId: string | null;
  title: string;
  /** Lesson phase id (memahami…), 'kuis', or null for any other card. */
  phase: string | null;
  label: string;
  minutes: number | null;
  /** The name of the whole lesson, when an agent placed it. */
  lesson: string;
  /** Only for the teacher: never sent to students. */
  teacherNote: string;
  reviewed: boolean;
  unverified: boolean;
}

const rank = (c: DomElementState): number => {
  const phase = LESSON_PHASES.findIndex((p) => p.id === c.config?.phase);
  if (phase >= 0) return phase;
  return c.componentType?.startsWith('QUIZ') ? LESSON_PHASES.length : LESSON_PHASES.length + 1;
};

/** Top to bottom, then left to right. Cards whose centres are close count as one row. */
function reading(a: DomElementState, b: DomElementState): number {
  const sameRow = Math.abs(a.y - b.y) < Math.min(a.height, b.height) / 2;
  return sameRow ? a.x - b.x : a.y - b.y;
}

function ofCard(c: DomElementState, page: number): Section {
  const quiz = !!c.componentType?.startsWith('QUIZ');
  const phase = LESSON_PHASES.find((p) => p.id === c.config?.phase);
  const minutes = Number(c.config?.minutes);
  return {
    key: c.id,
    page,
    cardId: c.id,
    title: String(c.config?.title || (quiz ? 'Kuis' : 'Kartu')),
    phase: phase?.id ?? (quiz ? 'kuis' : null),
    label: phase?.label ?? (quiz ? 'Kuis' : 'Kartu'),
    minutes: Number.isFinite(minutes) && minutes > 0 ? minutes : null,
    lesson: String(c.config?.lessonTitle || ''),
    teacherNote: String(c.config?.teacherNote || ''),
    reviewed: !!c.config?.reviewed,
    unverified: !!c.config?.unverified,
  };
}

/** Whether the sections of a page are a prepared lesson, not just things put on the board. */
export const isLessonPage = (sections: Section[], page: number): boolean => sections.some((s) => s.page === page && s.phase);

const isLesson = (cards: Record<string, DomElementState>): boolean => Object.values(cards).some((c) => c.config?.phase);

/**
 * One page is one lesson. On a lesson page the sections are that page's cards only; on any other
 * page they run through all the pages that are not lessons, so a hand-made deck still works.
 *
 * :param pages: All pages. The current one's cards live in `current`, not in `pages`.
 */
export function outlineOf(pages: PageState[], currentPageIndex: number, current: Record<string, DomElementState>): Section[] {
  const onLesson = isLesson(current);
  return pages.flatMap((page, i) => {
    const dom = (i === currentPageIndex ? current : page.dom) || {};
    if (onLesson ? i !== currentPageIndex : isLesson(dom)) return [];
    const cards = Object.values(dom);
    if (!cards.length) {
      return [{
        key: `page:${i}`, page: i, cardId: null, title: `Halaman ${i + 1}`, phase: null, label: 'Halaman',
        minutes: null, lesson: '', teacherNote: '', reviewed: false, unverified: false,
      }];
    }
    return [...cards].sort((a, b) => rank(a) - rank(b) || reading(a, b)).map((c) => ofCard(c, i));
  });
}

/** Whether there is anything to prepare: at least one card, on any page. */
export const hasCards = (sections: Section[]): boolean => sections.some((s) => s.cardId);

/** Add the time since `since` to a section. */
export function accrue(spent: Record<string, number>, key: string | null, since: number | null, now: number): Record<string, number> {
  if (!key || since === null) return spent;
  return { ...spent, [key]: (spent[key] || 0) + Math.max(0, now - since) };
}

/** The eraser's brush colour. A wide stroke of it removes ink (see CanvasManager). */
export const ERASER_INK = '#ffffff';

/**
 * Whether a drawn stroke belongs on screen while one card is being taught: strokes on that card
 * and on empty board do, strokes written on other cards do not.
 */
export function inkShows(point: { x: number; y: number }, cards: Record<string, DomElementState>, teaching: string): boolean {
  const on = (c: DomElementState) => Math.abs(point.x - c.x) <= (c.width * (c.scaleX || 1)) / 2 + 16
    && Math.abs(point.y - c.y) <= (c.height * (c.scaleY || 1)) / 2 + 16;
  const current = cards[teaching];
  if (!current || on(current)) return true;
  return !Object.values(cards).some(on);
}

/** Teacher-only fields are removed before cards are shared with students. */
export function forStudents(cards: Record<string, DomElementState>): Record<string, DomElementState> {
  return Object.fromEntries(Object.entries(cards).map(([id, card]) => {
    if (!card.config || !('teacherNote' in card.config || 'reflection' in card.config)) return [id, card];
    const { teacherNote: _note, reflection: _reflection, ...config } = card.config;
    return [id, { ...card, config }];
  }));
}

/** The prompt behind "Siapkan dengan Trido". */
export function planPrompt(topic: string, grade: string, minutes: number): string {
  return `Rancang pelajaran ${minutes} menit tentang ${topic.trim()} untuk ${grade.toLowerCase()}, dengan fase Memahami, Mengaplikasi, dan Merefleksi serta kuis singkat dan sumbernya, lalu pasang di papan.`;
}
