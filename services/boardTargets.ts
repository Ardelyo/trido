import type { DomElementState } from '../types';

/** Which card (and which words on it) a spoken target means. */
export interface Target {
  id: string;
  /** The words to mark; null means the whole card. */
  text: string | null;
}

export const normalizeText = (value: string): string =>
  value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const KINDS: [RegExp, RegExp][] = [
  [/\b(?:kuis|quiz|soal)\b/, /^QUIZ/],
  [/\bdiagram\b/, /MERMAID|DIAGRAM/],
  [/\b(?:peta konsep|mindmap|mind map)\b/, /MARKMAP|MINDMAP/],
  [/\b(?:catatan|note|materi)\b/, /NOTE|DOCUMENT/],
  [/\btimer\b/, /TIMER/],
  [/\b(?:roda|wheel)\b/, /SPIN/],
];

/** Every piece of readable text in a card's settings (not its code). */
function words(value: unknown, key = ''): string {
  if (key === 'css' || key === 'js' || key === 'title') return '';
  if (typeof value === 'string') return key === 'html' ? value.replace(/<[^>]*>/g, ' ') : value;
  if (value && typeof value === 'object') {
    return Object.entries(value).map(([k, v]) => words(v, k)).join(' ');
  }
  return '';
}

const contains = (haystack: string, needle: string) => ` ${haystack} `.includes(` ${needle}`);

/**
 * Best matches first. `prefer: 'text'` (marking) ranks cards that contain the words;
 * `prefer: 'card'` (moving, focusing) ranks cards named that way.
 */
export function findTargets(
  cards: DomElementState[],
  phrase: string | null,
  preferredId?: string,
  prefer: 'text' | 'card' = 'text',
): Target[] {
  if (!phrase) {
    const one = cards.find((c) => c.id === preferredId) ?? (cards.length === 1 ? cards[0] : undefined);
    return one ? [{ id: one.id, text: null }] : [];
  }
  const wanted = normalizeText(phrase.replace(/^(?:kartu|card)\s+/i, ''));
  if (!wanted) return [];

  const inText: Target[] = [];
  const byName: Target[] = [];
  for (const card of cards) {
    const title = normalizeText(String(card.config?.title ?? ''));
    const named = (!!title && (contains(title, wanted) || contains(wanted, title)))
      || KINDS.some(([said, type]) => said.test(wanted) && type.test(card.componentType ?? ''));
    if (prefer === 'text' && contains(normalizeText(words(card.config)), wanted)) inText.push({ id: card.id, text: wanted });
    else if (named) byName.push({ id: card.id, text: null });
  }
  const all = [...inText, ...byName];
  return all.sort((a, b) => Number(b.id === preferredId) - Number(a.id === preferredId));
}

/** "Yang aku tunjukkan": the card touched in the last 15 seconds. */
const TOUCH_MS = 15_000;
let touched: { id: string; at: number } | null = null;

export function touchCard(id: string, now: number = Date.now()): void {
  touched = { id, at: now };
}

export function touchedCard(now: number = Date.now()): string | undefined {
  return touched && now - touched.at <= TOUCH_MS ? touched.id : undefined;
}
