import { describe, expect, it } from 'vitest';
import { findTargets, normalizeText, touchCard, touchedCard } from '../services/boardTargets';
import type { DomElementState } from '../types';

const card = (id: string, title: string, componentType = 'MARKDOWN_NOTE', content = ''): DomElementState => ({
  id, html: '', componentType, config: { title, content },
  x: 0, y: 0, width: 400, height: 300, scaleX: 1, scaleY: 1, rotation: 0, zIndex: 1,
});

const cards = [
  card('a', 'Fotosintesis', 'MARKDOWN_NOTE', 'Daun memakai **klorofil** untuk menangkap cahaya.'),
  card('b', 'Kuis Fotosintesis', 'QUIZ_CHOICE', 'Apa fungsi klorofil?'),
  card('c', 'Siklus Air', 'MERMAID_DIAGRAM', 'Évaporasi lalu hujan'),
];

describe('finding what the teacher means', () => {
  it('ignores case, accents and punctuation', () => {
    expect(normalizeText('  Évaporasi, lalu **HUJAN**! ')).toBe('evaporasi lalu hujan');
    expect(findTargets(cards, 'evaporasi')[0]).toEqual({ id: 'c', text: 'evaporasi' });
  });

  it('points at the words themselves when a card contains them', () => {
    expect(findTargets(cards, 'klorofil')).toEqual([{ id: 'a', text: 'klorofil' }, { id: 'b', text: 'klorofil' }]);
  });

  it('points at a whole card by its title or kind', () => {
    expect(findTargets(cards, 'siklus')).toEqual([{ id: 'c', text: null }]);
    expect(findTargets(cards, 'kartu kuis', undefined, 'card')[0].id).toBe('b');
    expect(findTargets(cards, 'diagram', undefined, 'card')[0].id).toBe('c');
  });

  it('puts the card the teacher last touched first', () => {
    expect(findTargets(cards, 'klorofil', 'b')[0].id).toBe('b');
  });

  it('finds nothing rather than guessing', () => {
    expect(findTargets(cards, 'gunung berapi')).toEqual([]);
    expect(findTargets(cards, null)).toEqual([]);
  });

  it('understands "this" as the touched card, or the only card', () => {
    expect(findTargets(cards, null, 'c')).toEqual([{ id: 'c', text: null }]);
    expect(findTargets([cards[0]], null)).toEqual([{ id: 'a', text: null }]);
  });

  it('forgets a touch after 15 seconds', () => {
    touchCard('a', 1000);
    expect(touchedCard(15_000)).toBe('a');
    expect(touchedCard(17_000)).toBeUndefined();
  });
});
