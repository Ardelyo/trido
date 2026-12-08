import type { DomElementState } from '../types';
import { deterministicShuffle, isQuizType, parseQuizConfig } from './quizModel';

/**
 * Viewer-side redaction of quiz widgets (Student mode).
 *
 * The host's `dom-elements-update` carries full widget configs including the answer keys. Anything sent to a
 * non-host socket goes through `redactQuizConfigForViewers` first so a student cannot read the answers from the
 * socket traffic / devtools. Host sockets always receive the unredacted data.
 *
 * Key names are compared case-insensitively with `_`/`-` removed, so `correct_index`, `correctIndex` and
 * `CorrectIndex` are all stripped.
 */
export const QUIZ_SECRET_KEYS: readonly string[] = [
  'correct', 'correctIndex', 'correctIndexes', 'correctIndices', 'correctAnswer', 'correctAnswers', 'correctOption',
  'correctOptions', 'correctFeedback', 'rightAnswer', 'rightAnswers', 'rightAnswerIndex',
  'answer', 'answers', 'answerKey', 'isAnswer', 'isCorrect', 'isTrue',
  'expectedAnswer', 'sampleAnswer', 'modelAnswer', 'solution', 'solutions',
  'explanation', 'rationale', 'rubric', 'feedback'
];

const normalizeKey = (k: string): string => k.toLowerCase().replace(/[_\-\s]/g, '');
const SECRET_SET = new Set(QUIZ_SECRET_KEYS.map(normalizeKey));

const MAX_DEPTH = 10;

const isRecord = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

const stripSecrets = (value: unknown, depth = 0): unknown => {
  if (depth > MAX_DEPTH) return undefined;
  if (Array.isArray(value)) return value.map(v => stripSecrets(v, depth + 1));
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_SET.has(normalizeKey(k))) continue;
      out[k] = stripSecrets(v, depth + 1);
    }
    return out;
  }
  return value;
};

/**
 * Drag-match: the host config stores `pairs: [{left,right}]` (index i matches index i). A viewer needs the lefts and the
 * rights, but never the mapping. So `pairs` keeps only the lefts (`right: ''`) and the rights are sent as `matchRights`
 * in a deterministic (per widget) shuffled order that is guaranteed to differ from the original order.
 */
const redactPairs = (cfg: Record<string, any>, widgetId: string): void => {
  if (!Array.isArray(cfg.pairs)) return;
  const pairs = cfg.pairs.filter(isRecord);
  const lefts = pairs.map(p => (typeof p.left === 'string' ? p.left : String(p.left ?? '')));
  const rights = pairs.map(p => (typeof p.right === 'string' ? p.right : String(p.right ?? '')));
  cfg.pairs = lefts.map(left => ({ left, right: '' }));
  cfg.matchLefts = lefts;
  cfg.matchRights = deterministicShuffle(rights, `${widgetId}|match`);
};

const looksQuizLike = (cfg: Record<string, any>): boolean =>
  Array.isArray(cfg.options) || (Array.isArray(cfg.questions) && cfg.questions.some(isRecord)) || Array.isArray(cfg.pairs);

/** Returns a redacted copy of one quiz config (object in -> object out, JSON string in -> JSON string out). */
export const redactQuizConfig = (config: unknown, widgetId: string): unknown => {
  const wasString = typeof config === 'string';
  const parsed = parseQuizConfig(config);
  const redacted = stripSecrets(parsed) as Record<string, any>;
  // `pairs` must be processed from the ORIGINAL (stripSecrets keeps it, but be explicit about the source).
  if (Array.isArray(parsed.pairs)) {
    redacted.pairs = parsed.pairs;
    redactPairs(redacted, widgetId);
  }
  return wasString ? JSON.stringify(redacted) : redacted;
};

/**
 * Pure: never mutates the input. Non-quiz elements are returned by reference, quiz elements as shallow clones with a
 * redacted `config` and a neutral `html`. The synced payload for viewers must ALWAYS pass through this.
 */
export const redactQuizConfigForViewers = (
  domElements: Record<string, DomElementState>
): Record<string, DomElementState> => {
  if (!isRecord(domElements)) return domElements;
  const out: Record<string, DomElementState> = {};
  for (const [id, raw] of Object.entries(domElements)) {
    if (!isRecord(raw)) {
      out[id] = raw;
      continue;
    }
    const el = raw as unknown as DomElementState;
    const quizType = isQuizType(el.componentType);
    if (!quizType && !looksQuizLike(parseQuizConfig(el.config))) {
      out[id] = el;
      continue;
    }
    out[id] = {
      ...el,
      // Declared quiz widgets render from `config`; their `html` is a placeholder that could hold an answer key.
      ...(quizType ? { html: '<div>Quiz</div>' } : {}),
      config: redactQuizConfig(el.config, id)
    };
  }
  return out;
};
