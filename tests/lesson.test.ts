import { describe, expect, it } from 'vitest';
import { accrue, forStudents, hasCards, inkShows, outlineOf, planPrompt } from '../services/lesson';

const card = (id: string, x: number, config: Record<string, unknown>, componentType = 'MARKDOWN_NOTE') =>
  ({ id, x, y: 100, width: 300, height: 200, scaleX: 1, scaleY: 1, rotation: 0, zIndex: 1, html: '', componentType, config }) as any;

describe('lesson outline', () => {
  const dom = {
    q: card('q', 100, { title: 'Kuis: air' }, 'QUIZ_APP'),
    b: card('b', 700, { title: 'Percobaan', phase: 'mengaplikasi', minutes: 30 }),
    a: card('a', 900, { title: 'Perjalanan', phase: 'memahami', minutes: 20, teacherNote: 'rahasia', reviewed: true }),
  };

  it('lists cards in teaching order, the quiz last, wherever they sit', () => {
    const sections = outlineOf([{ canvas: {}, dom: {} }], 0, dom);
    expect(sections.map((s) => s.key)).toEqual(['a', 'b', 'q']);
    expect(sections[0]).toMatchObject({ label: 'Memahami', minutes: 20, reviewed: true, teacherNote: 'rahasia' });
    expect(sections[2].phase).toBe('kuis');
  });

  it('teaches one lesson per page, never the old one with the new one', () => {
    const pages = [{ canvas: {}, dom: { b: dom.b } }, { canvas: {}, dom: {} }];
    expect(outlineOf(pages, 1, { a: dom.a }).map((s) => s.key)).toEqual(['a']);
    expect(outlineOf(pages, 1, {}).map((s) => s.key)).toEqual(['page:1']);
  });

  it('walks through the pages of a hand-made deck', () => {
    const plain = card('p', 100, { title: 'Gambar' });
    const sections = outlineOf([{ canvas: {}, dom: {} }, { canvas: {}, dom: { p: plain } }], 0, {});
    expect(sections.map((s) => s.key)).toEqual(['page:0', 'p']);
    expect(hasCards(sections)).toBe(true);
    expect(hasCards(outlineOf([{ canvas: {}, dom: {} }], 0, {}))).toBe(false);
  });

  it('hides ink written on other cards while one is taught', () => {
    const cards = { a: card('a', 100, {}), b: card('b', 600, {}) };
    expect(inkShows({ x: 120, y: 100 }, cards, 'a')).toBe(true);
    expect(inkShows({ x: 600, y: 100 }, cards, 'a')).toBe(false);
    expect(inkShows({ x: 2000, y: 900 }, cards, 'a')).toBe(true);
  });

  it('never sends the teacher note or reflection to students', () => {
    const shared = forStudents({ a: dom.a, b: dom.b });
    expect(shared.a.config).not.toHaveProperty('teacherNote');
    expect(shared.a.config?.title).toBe('Perjalanan');
    expect(shared.b).toBe(dom.b);
    expect(dom.a.config.teacherNote).toBe('rahasia');
  });

  it('adds up the time spent on a section', () => {
    expect(accrue({ a: 1000 }, 'a', 5000, 8000)).toEqual({ a: 4000 });
    expect(accrue({}, null, 5000, 8000)).toEqual({});
  });

  it('writes the planning request in plain Indonesian', () => {
    expect(planPrompt(' siklus air ', 'Kelas 5', 70)).toContain('70 menit tentang siklus air untuk kelas 5');
  });
});

describe('teaching size', () => {
  it('is not remembered after a reload', async () => {
    const { useDensity, useDensityForNow } = await import('../services/density');
    localStorage.removeItem('trido_density');
    useDensityForNow('kelas');
    expect(useDensity.getState().density).toBe('kelas');
    expect(localStorage.getItem('trido_density')).toBeNull();
    useDensityForNow('siapkan');
  });
});
