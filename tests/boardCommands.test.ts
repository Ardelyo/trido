import { beforeEach, describe, expect, it } from 'vitest';
import { useStore } from '../store';
import { arrangeBoard, lessonStep, markBoard, moveCard, otherTarget, removeMarks, resetBoardCommands, upcomingStep } from '../services/boardCommands';
import { touchCard } from '../services/boardTargets';
import type { DomElementState } from '../types';

const card = (id: string, config: Record<string, unknown>, x = 0, y = 0, componentType = 'MARKDOWN_NOTE'): DomElementState => ({
  id, html: '', componentType, config, x, y, width: 400, height: 300, scaleX: 1, scaleY: 1, rotation: 0, zIndex: 1,
});
const board = (...cards: DomElementState[]) => useStore.getState().setDomElements(Object.fromEntries(cards.map((c) => [c.id, c])));
const els = () => useStore.getState().domElements;
const before = () => useStore.getState().aiTransaction!.snapshot.dom;

beforeEach(() => {
  resetBoardCommands();
  touchCard('', 0);
  board();
  useStore.getState().setAiTransaction(null);
});

describe('marks', () => {
  it('marks the words and keeps what the board was for one undo', () => {
    board(card('a', { title: 'Daun', markdown: 'Ada klorofil di daun' }));
    const result = markBoard('highlight', 'klorofil');
    expect(result.ok).toBe(true);
    expect(els().a.marks).toMatchObject([{ style: 'highlight', text: 'klorofil' }]);
    expect(before().a.marks).toBeUndefined();
  });

  it('changes nothing and says so when there is no such thing', () => {
    board(card('a', { title: 'Daun' }));
    const result = markBoard('circle', 'gunung');
    expect(result).toEqual({ ok: false, say: 'Tidak menemukan "gunung" di papan.' });
    expect(useStore.getState().aiTransaction).toBeNull();
  });

  it('asks the teacher to touch a card when "this" is unclear', () => {
    board(card('a', { title: 'A' }), card('b', { title: 'B' }, 500));
    expect(markBoard('circle', null).ok).toBe(false);
    touchCard('b');
    expect(markBoard('circle', null).ok).toBe(true);
    expect(els().b.marks).toHaveLength(1);
  });

  it('moves the mark to the next match on "yang lain"', () => {
    board(card('a', { markdown: 'klorofil' }), card('b', { markdown: 'klorofil lagi' }, 500));
    expect(markBoard('underline', 'klorofil').say).toContain('yang lain');
    expect(otherTarget().ok).toBe(true);
    expect(els().a.marks).toEqual([]);
    expect(els().b.marks).toHaveLength(1);
  });

  it('removes only marks', () => {
    board(card('a', { markdown: 'klorofil' }));
    markBoard('highlight', 'klorofil');
    expect(removeMarks().ok).toBe(true);
    expect(els().a.marks).toEqual([]);
    expect(removeMarks().ok).toBe(false);
  });
});

describe('moving and arranging', () => {
  it('moves a card one card-width over', () => {
    board(card('a', { title: 'Kuis' }, 100, 100));
    expect(moveCard('kuis', 'right').ok).toBe(true);
    expect(els().a.x).toBe(100 + 400 + 32);
    expect(before().a.x).toBe(100);
  });

  it('arranges cards so none overlap', () => {
    board(card('a', {}, 0, 0), card('b', {}, 10, 10), card('c', {}, 20, 20), card('d', {}, 30, 30));
    expect(arrangeBoard().ok).toBe(true);
    const list = Object.values(els());
    for (const one of list) for (const two of list) {
      if (one.id === two.id) continue;
      expect(Math.abs(one.x - two.x) >= 400 || Math.abs(one.y - two.y) >= 300).toBe(true);
    }
  });
});

describe('lesson steps', () => {
  const lesson = () => board(
    card('q', { title: 'Kuis daun' }, 0, 0, 'QUIZ_APP'),
    card('m', { title: 'Amati daun', phase: 'memahami', phaseLabel: 'Memahami' }),
    card('r', { title: 'Renungkan', phase: 'merefleksi', phaseLabel: 'Merefleksi' }),
    card('p', { title: 'Coba', phase: 'mengaplikasi', phaseLabel: 'Mengaplikasi' }),
  );

  it('goes Memahami, Mengaplikasi, Merefleksi, then the quiz, one "lanjut" at a time', () => {
    lesson();
    expect(upcomingStep()).toBe('Memahami · Amati daun');
    for (const title of ['Amati daun', 'Coba', 'Renungkan', 'Kuis daun']) expect(lessonStep('next').say).toContain(title);
    expect(lessonStep('prev').say).toContain('Renungkan');
  });

  it('only suggests at the end, and asks for the follow-up on a second "lanjut"', () => {
    lesson();
    for (let i = 0; i < 4; i++) lessonStep('next');
    const end = lessonStep('next');
    expect(end.ask).toBeUndefined();
    expect(end.say).toContain('lanjut');
    expect(Object.keys(els())).toHaveLength(4);
    expect(lessonStep('next').ask).toContain('latihan');
  });

  it('says so when the page has no lesson', () => {
    board(card('a', { title: 'Bebas' }));
    expect(lessonStep('next').ok).toBe(false);
    expect(upcomingStep()).toBeNull();
  });
});
