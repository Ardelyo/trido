/**
 * Pure, dependency-free quiz model shared by the Socket.IO server and the browser (student panel, host results).
 * It never imports node or DOM APIs, so it is safe on both sides.
 *
 * Question ids: every widget has one or more questions with stable ids `q0`, `q1`, ...
 *   - QUIZ_MULTIPLE_CHOICE / QUIZ_TRUE_FALSE / QUIZ_ESSAY / QUIZ_DRAG_MATCH: a single question `q0`.
 *   - QUIZ_APP: one question per `config.questions[i]` (after the same object filter QuizApp uses).
 * Answer encoding:
 *   - multiple choice: the option index as a string ("0".."n")
 *   - true/false: "true" | "false"
 *   - essay: the text
 *   - drag-match: { [leftText]: rightText }
 */

export type QuizKind = 'mc' | 'tf' | 'essay' | 'match';
export type QuizAnswerValue = string | string[] | Record<string, string>;

export interface QuizQuestionSpec {
  id: string;
  kind: QuizKind;
  prompt: string;
  options?: string[];
  placeholder?: string;
  lefts?: string[];
  rights?: string[];
}

export const MAX_ANSWER_TEXT = 500;
export const MAX_ANSWER_JSON = 2048;
const MAX_ANSWER_ITEMS = 50;

export const isQuizType = (componentType: unknown): boolean =>
  typeof componentType === 'string' && componentType.toUpperCase().startsWith('QUIZ');

type AnyRecord = Record<string, any>;

const isRecord = (v: unknown): v is AnyRecord => !!v && typeof v === 'object' && !Array.isArray(v);

/** Widget configs are objects or JSON strings (AI output). Anything else is an empty config. */
export const parseQuizConfig = (config: unknown): AnyRecord => {
  if (isRecord(config)) return config;
  if (typeof config === 'string') {
    try {
      const v = JSON.parse(config);
      return isRecord(v) ? v : {};
    } catch {
      return {};
    }
  }
  return {};
};

const text = (v: unknown, fallback = ''): string => {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return fallback;
};

const optionLabel = (o: unknown): string => {
  if (typeof o === 'string') return o;
  if (isRecord(o)) return text(o.text ?? o.label ?? o.value, '');
  return text(o, '');
};

const DEFAULT_OPTIONS = ['Pilihan A', 'Pilihan B', 'Pilihan C', 'Pilihan D'];

const firstDefined = (...vals: unknown[]): unknown => vals.find(v => v !== undefined && v !== null);

/** Index of the correct option exactly like QuizMultipleChoice resolves it. */
const mcCorrectIndex = (cfg: AnyRecord): number => {
  const q0 = Array.isArray(cfg.questions) && isRecord(cfg.questions[0]) ? cfg.questions[0] : {};
  const raw = firstDefined(cfg.correctIndex, cfg.correct, cfg.rightAnswerIndex, q0.correctIndex, q0.correct, q0.rightAnswerIndex, 0);
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : 0;
};

const tfCorrect = (cfg: AnyRecord): boolean => {
  if (cfg.isTrue !== undefined) return Boolean(cfg.isTrue);
  if (cfg.correct !== undefined) return Boolean(cfg.correct);
  return true;
};

/** Mulberry32 PRNG + FNV-1a seed: deterministic so every sync of the same widget shuffles identically. */
const seededRandom = (seed: string): (() => number) => {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * Deterministic Fisher-Yates shuffle. For n > 1 the result is guaranteed to differ from the input order
 * (otherwise the viewer would see the pairs lined up, which gives the answer away).
 */
export const deterministicShuffle = <T,>(items: readonly T[], seed: string): T[] => {
  const out = items.slice();
  const rand = seededRandom(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  if (out.length > 1 && out.every((v, i) => v === items[i])) out.push(out.shift() as T);
  return out;
};

const pairsOf = (cfg: AnyRecord): { left: string; right: string }[] =>
  (Array.isArray(cfg.pairs) ? cfg.pairs : [])
    .filter(isRecord)
    .map(p => ({ left: text(p.left), right: text(p.right) }));

/** The widget's questions. Works on full AND on viewer-redacted configs (drag-match uses matchLefts/matchRights). */
export const extractQuestions = (componentType: unknown, rawConfig: unknown): QuizQuestionSpec[] => {
  const cfg = parseQuizConfig(rawConfig);
  const type = typeof componentType === 'string' ? componentType.toUpperCase() : '';
  const q0 = Array.isArray(cfg.questions) && isRecord(cfg.questions[0]) ? cfg.questions[0] : {};

  switch (type) {
    case 'QUIZ_MULTIPLE_CHOICE': {
      const rawOptions = cfg.options ?? q0.options;
      const options = Array.isArray(rawOptions) && rawOptions.length > 0 ? rawOptions.map(optionLabel) : DEFAULT_OPTIONS;
      return [{
        id: 'q0', kind: 'mc',
        prompt: text(firstDefined(cfg.question, cfg.statement, q0.question, cfg.title), 'Pertanyaan Kuis') || 'Pertanyaan Kuis',
        options
      }];
    }
    case 'QUIZ_TRUE_FALSE':
      return [{
        id: 'q0', kind: 'tf',
        prompt: text(firstDefined(cfg.statement, cfg.question, cfg.title), 'Pernyataan Konsep Pembelajaran') || 'Pernyataan Konsep Pembelajaran'
      }];
    case 'QUIZ_ESSAY':
      return [{
        id: 'q0', kind: 'essay',
        prompt: text(cfg.question, 'Tuliskan jawaban Anda di bawah ini.') || 'Tuliskan jawaban Anda di bawah ini.',
        placeholder: typeof cfg.placeholder === 'string' ? cfg.placeholder : undefined
      }];
    case 'QUIZ_DRAG_MATCH': {
      let lefts: string[];
      let rights: string[];
      if (Array.isArray(cfg.matchLefts) && Array.isArray(cfg.matchRights)) {
        lefts = cfg.matchLefts.map((v: unknown) => text(v));
        rights = cfg.matchRights.map((v: unknown) => text(v));
      } else {
        const pairs = pairsOf(cfg);
        lefts = pairs.map(p => p.left);
        rights = pairs.map(p => p.right);
      }
      return [{ id: 'q0', kind: 'match', prompt: text(cfg.title, 'Cocokkan Pasangan') || 'Cocokkan Pasangan', lefts, rights }];
    }
    case 'QUIZ_APP': {
      const list = Array.isArray(cfg.questions) ? cfg.questions.filter(isRecord) : [];
      return list.map((q, i): QuizQuestionSpec => {
        const options = Array.isArray(q.options) ? q.options.map(optionLabel) : [];
        const isMc = q.type === 'multiple_choice' || (q.type !== 'essay' && options.length > 0);
        return isMc && options.length > 0
          ? { id: `q${i}`, kind: 'mc', prompt: text(q.question, `Soal ${i + 1}`), options }
          : { id: `q${i}`, kind: 'essay', prompt: text(q.question, `Soal ${i + 1}`) };
      });
    }
    default:
      return [];
  }
};

/** Correct answers from a FULL config (host side). Essay entries hold the expected answer text when one exists. */
export const extractCorrectAnswers = (componentType: unknown, rawConfig: unknown): Record<string, QuizAnswerValue> => {
  const cfg = parseQuizConfig(rawConfig);
  const type = typeof componentType === 'string' ? componentType.toUpperCase() : '';
  const out: Record<string, QuizAnswerValue> = Object.create(null);

  switch (type) {
    case 'QUIZ_MULTIPLE_CHOICE':
      out.q0 = String(mcCorrectIndex(cfg));
      break;
    case 'QUIZ_TRUE_FALSE':
      out.q0 = tfCorrect(cfg) ? 'true' : 'false';
      break;
    case 'QUIZ_ESSAY':
      if (typeof cfg.expectedAnswer === 'string' && cfg.expectedAnswer.trim()) out.q0 = cfg.expectedAnswer;
      break;
    case 'QUIZ_DRAG_MATCH': {
      const rec: Record<string, string> = Object.create(null);
      for (const p of pairsOf(cfg)) rec[p.left] = p.right;
      if (Object.keys(rec).length) out.q0 = rec;
      break;
    }
    case 'QUIZ_APP': {
      const specs = extractQuestions(type, cfg);
      const list = Array.isArray(cfg.questions) ? cfg.questions.filter(isRecord) : [];
      specs.forEach((spec, i) => {
        const q = list[i];
        if (spec.kind === 'mc') {
          const n = Number(q.correctIndex);
          if (Number.isInteger(n) && n >= 0) out[spec.id] = String(n);
        } else if (typeof q.expectedAnswer === 'string' && q.expectedAnswer.trim()) {
          out[spec.id] = q.expectedAnswer;
        }
      });
      break;
    }
  }
  return out;
};

/** Explanation texts from a FULL config, per question id. */
export const extractExplanations = (componentType: unknown, rawConfig: unknown): Record<string, string> => {
  const cfg = parseQuizConfig(rawConfig);
  const type = typeof componentType === 'string' ? componentType.toUpperCase() : '';
  const out: Record<string, string> = Object.create(null);
  if (type === 'QUIZ_APP') {
    const list = Array.isArray(cfg.questions) ? cfg.questions.filter(isRecord) : [];
    list.forEach((q, i) => { if (typeof q.explanation === 'string' && q.explanation.trim()) out[`q${i}`] = q.explanation; });
  } else if (type === 'QUIZ_MULTIPLE_CHOICE' || type === 'QUIZ_TRUE_FALSE') {
    const q0 = Array.isArray(cfg.questions) && isRecord(cfg.questions[0]) ? cfg.questions[0] : {};
    const e = firstDefined(cfg.explanation, q0.explanation);
    if (typeof e === 'string' && e.trim()) out.q0 = e;
  }
  return out;
};

/** Stable string key for an answer: used to bucket identical answers when aggregating. */
export const canonicalAnswerKey = (answer: QuizAnswerValue): string => {
  if (typeof answer === 'string') return answer;
  if (Array.isArray(answer)) return JSON.stringify(answer.slice().sort());
  return JSON.stringify(Object.keys(answer).sort().map(k => [k, answer[k]]));
};

/**
 * Validates + copies an untrusted answer. Returns null when it is not a string, string[] or Record<string,string>,
 * or when it exceeds the caps (<=500 chars per string, <=2KB serialised, <=50 items).
 */
export const sanitizeAnswer = (raw: unknown): QuizAnswerValue | null => {
  if (typeof raw === 'string') {
    return raw.length <= MAX_ANSWER_TEXT ? raw : null;
  }
  if (Array.isArray(raw)) {
    if (raw.length === 0 || raw.length > MAX_ANSWER_ITEMS) return null;
    if (!raw.every(v => typeof v === 'string' && v.length <= MAX_ANSWER_TEXT)) return null;
    const copy = raw.slice() as string[];
    return JSON.stringify(copy).length <= MAX_ANSWER_JSON ? copy : null;
  }
  if (isRecord(raw)) {
    const keys = Object.keys(raw);
    if (keys.length === 0 || keys.length > MAX_ANSWER_ITEMS) return null;
    const copy: Record<string, string> = Object.create(null);
    for (const k of keys) {
      const v = raw[k];
      if (k.length > MAX_ANSWER_TEXT || typeof v !== 'string' || v.length > MAX_ANSWER_TEXT) return null;
      copy[k] = v;
    }
    return JSON.stringify(copy).length <= MAX_ANSWER_JSON ? copy : null;
  }
  return null;
};

/** Does a (sanitised) answer fit the question's kind and option set? */
export const answerFitsQuestion = (spec: QuizQuestionSpec, answer: QuizAnswerValue): boolean => {
  switch (spec.kind) {
    case 'essay':
      return typeof answer === 'string' && answer.trim().length > 0;
    case 'tf':
      return answer === 'true' || answer === 'false';
    case 'mc': {
      const n = spec.options?.length ?? 0;
      const valid = (s: unknown) => typeof s === 'string' && /^\d{1,3}$/.test(s) && Number(s) < n;
      return typeof answer === 'string' ? valid(answer) : Array.isArray(answer) && answer.every(valid);
    }
    case 'match': {
      if (typeof answer === 'string' || Array.isArray(answer)) return false;
      const lefts = new Set(spec.lefts ?? []);
      const rights = new Set(spec.rights ?? []);
      const keys = Object.keys(answer);
      return keys.length > 0 && keys.every(k => lefts.has(k) && rights.has(answer[k]));
    }
    default:
      return false;
  }
};

/** true / false when the answer can be graded against `correct`, null when it cannot (essay, no key). */
export const isAnswerCorrect = (kind: QuizKind, answer: QuizAnswerValue | undefined, correct: QuizAnswerValue | undefined): boolean | null => {
  if (answer === undefined || correct === undefined || kind === 'essay') return null;
  if (kind === 'match') {
    if (typeof answer === 'string' || Array.isArray(answer) || typeof correct === 'string' || Array.isArray(correct)) return false;
    const keys = Object.keys(correct);
    if (keys.length === 0) return null;
    return Object.keys(answer).length === keys.length && keys.every(k => (answer[k] ?? '').trim() === (correct[k] ?? '').trim());
  }
  const norm = (v: QuizAnswerValue): string[] =>
    typeof v === 'string' ? [v] : Array.isArray(v) ? v.slice().sort() : [];
  const a = norm(answer);
  const c = norm(correct);
  return a.length === c.length && a.every((v, i) => v === c[i]);
};

/** Readable form of an answer for the host UI / CSV. */
export const describeAnswer = (spec: QuizQuestionSpec | undefined, answer: QuizAnswerValue | undefined, labels = { true: 'Benar', false: 'Salah' }): string => {
  if (answer === undefined) return '';
  if (!spec) return typeof answer === 'string' ? answer : JSON.stringify(answer);
  const one = (s: string): string => {
    if (spec.kind === 'tf') return s === 'true' ? labels.true : s === 'false' ? labels.false : s;
    if (spec.kind === 'mc') {
      const i = Number(s);
      const label = spec.options?.[i];
      return label !== undefined ? `${String.fromCharCode(65 + i)}. ${label}` : s;
    }
    return s;
  };
  if (typeof answer === 'string') return one(answer);
  if (Array.isArray(answer)) return answer.map(one).join('; ');
  return Object.keys(answer).map(k => `${k} -> ${answer[k]}`).join('; ');
};
