/**
 * One shape for every quiz.
 *
 * Boards already hold five kinds of quiz card, with fields that grew apart (and answer keys under
 * four different names). Everything that shows, grades or exports a quiz reads it through
 * `readQuiz`, so an old board opens and a missing key stays missing.
 */
import { normalizeWidgetConfig } from '../utils/widgetConfig';

export type QuizItem =
  | { kind: 'choice'; question: string; options: string[]; correct: number | null; why: string[]; hint: string; explanation: string }
  | { kind: 'match'; question: string; pairs: { left: string; right: string }[]; hint: string; explanation: string }
  | { kind: 'open'; question: string; placeholder: string; sample: string; hint: string };

const text = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');

/** The first key field that points at one of the options, or null. */
export function keyOf(raw: Record<string, any>, count: number): number | null {
  for (const value of [raw.correctIndex, raw.correct, raw.rightAnswerIndex, raw.answerIndex]) {
    const n = typeof value === 'number' ? value : /^\d+$/.test(text(value)) ? Number(value) : NaN;
    if (Number.isInteger(n) && n >= 0 && n < count) return n;
  }
  return null;
}

function readItem(componentType: string, raw: Record<string, any>, fallback: string): QuizItem | null {
  const question = text(raw.question) || text(raw.statement) || fallback;
  const hint = text(raw.hint);
  const explanation = text(raw.explanation);

  if (componentType === 'QUIZ_DRAG_MATCH' || Array.isArray(raw.pairs)) {
    const pairs = (Array.isArray(raw.pairs) ? raw.pairs : [])
      .map((p: any) => ({ left: text(p?.left), right: text(p?.right) }))
      .filter((p) => p.left && p.right);
    // The card's title names the exercise; it is not an instruction to read out again.
    return pairs.length ? { kind: 'match', question: text(raw.question) || 'Cocokkan pasangan', pairs, hint, explanation } : null;
  }
  if (componentType === 'QUIZ_ESSAY' || raw.type === 'essay') {
    return question ? { kind: 'open', question, placeholder: text(raw.placeholder), sample: text(raw.expectedAnswer) || text(raw.sampleAnswer) || text(raw.sample), hint } : null;
  }
  if (componentType === 'QUIZ_TRUE_FALSE' || raw.type === 'true_false' || typeof raw.isTrue === 'boolean') {
    if (!question) return null;
    const truth = typeof raw.isTrue === 'boolean' ? raw.isTrue : typeof raw.correct === 'boolean' ? raw.correct : null;
    const why = Array.isArray(raw.why) ? raw.why.map(text) : [];
    return { kind: 'choice', question, options: ['Benar', 'Salah'], correct: truth === null ? null : truth ? 0 : 1, why: [why[0] || '', why[1] || ''], hint, explanation };
  }
  const options: string[] = (Array.isArray(raw.options) ? raw.options : []).map((o: any) => text(o?.text ?? o));
  if (!question) return null;
  const why = Array.isArray(raw.why) ? raw.why : [];
  return { kind: 'choice', question, options, correct: keyOf(raw, options.length), why: options.map((_, i) => text(why[i])), hint, explanation };
}

/**
 * Read the questions of a quiz card.
 *
 * :param componentType: The card's QUIZ_* type.
 * :param config: Its saved config, in any of the shapes boards hold.
 * :return: The questions in order; empty when there is nothing to ask.
 */
export function readQuiz(componentType: string, config: unknown): QuizItem[] {
  const c = normalizeWidgetConfig(config);
  const many = !Array.isArray(c.options) && Array.isArray(c.questions) ? c.questions : null;
  const raws: unknown[] = many?.length ? many : [c];
  // A single card may carry its question as the title; one question of many may not borrow it.
  const fallback = raws.length === 1 && (Array.isArray(c.options) || componentType !== 'QUIZ_APP') ? text(c.title) : '';
  return raws.flatMap((raw) => {
    if (!raw || typeof raw !== 'object') return [];
    const item = readItem(componentType, raw as Record<string, any>, fallback);
    return item ? [item] : [];
  });
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Names a question by what is asked and what is right, so saved answers never move to a changed one. */
export function itemKey(item: QuizItem): string {
  const parts =
    item.kind === 'choice' ? [item.options, item.correct] : item.kind === 'match' ? [item.pairs] : [];
  return `${item.kind}-${hash(JSON.stringify([item.question, ...parts])).toString(36)}`;
}

/** Mix a list the same way every time for one seed, and never leave it as it was. */
export function shuffled<T>(list: T[], seed: string): T[] {
  const out = [...list];
  let state = hash(seed);
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  if (out.length > 1 && out.every((v, i) => v === list[i])) out.push(out.shift() as T);
  return out;
}
