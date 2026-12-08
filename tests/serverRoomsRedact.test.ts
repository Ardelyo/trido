// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { QUIZ_SECRET_KEYS, redactQuizConfig, redactQuizConfigForViewers } from '../server/quizRedact';
import {
  answerFitsQuestion,
  canonicalAnswerKey,
  deterministicShuffle,
  extractCorrectAnswers,
  extractExplanations,
  extractQuestions,
  isAnswerCorrect,
  sanitizeAnswer
} from '../server/quizModel';
import { MAX_NICKNAME_LENGTH, QuizRoomState, sanitizeNickname } from '../server/quizState';

const el = (id: string, componentType: string | undefined, config: unknown, extra: Record<string, unknown> = {}): any => ({
  id, componentType, config, html: '<div>raw</div>', x: 1, y: 2, width: 300, height: 200, scaleX: 1, scaleY: 1, rotation: 0, zIndex: 3, ...extra
});

const mcConfig = () => ({
  title: 'Biologi', question: 'Apa fungsi klorofil?', options: ['A1', 'B1', 'C1'],
  correctIndex: 2, correct: 2, rightAnswerIndex: 2, explanation: 'Karena C',
  questions: [{ question: 'Apa?', options: ['x', 'y'], correctIndex: 1, correct: 1, rightAnswerIndex: 1, explanation: 'Y' }]
});

describe('redactQuizConfigForViewers', () => {
  it('strips every answer field from multiple choice (top level and nested questions[])', () => {
    const out = redactQuizConfigForViewers({ a: el('a', 'QUIZ_MULTIPLE_CHOICE', mcConfig()) });
    const cfg = out.a.config as any;
    expect(cfg.question).toBe('Apa fungsi klorofil?');
    expect(cfg.options).toEqual(['A1', 'B1', 'C1']);
    for (const k of ['correctIndex', 'correct', 'rightAnswerIndex', 'explanation']) {
      expect(cfg).not.toHaveProperty(k);
      expect(cfg.questions[0]).not.toHaveProperty(k);
    }
    expect(cfg.questions[0].question).toBe('Apa?');
    expect(out.a.html).toBe('<div>Quiz</div>');
    expect(out.a.x).toBe(1);
  });

  it('strips true/false, essay and QUIZ_APP keys', () => {
    const out = redactQuizConfigForViewers({
      tf: el('tf', 'QUIZ_TRUE_FALSE', { statement: 'S', isTrue: false, correct: false, explanation: 'E' }),
      es: el('es', 'QUIZ_ESSAY', { question: 'Q', placeholder: 'p', expectedAnswer: 'secret', rubric: 'r', sampleAnswer: 's' }),
      app: el('app', 'QUIZ_APP', { title: 'T', questions: [
        { type: 'multiple_choice', question: 'Q1', options: ['a', 'b'], correctIndex: 0, explanation: 'x' },
        { type: 'essay', question: 'Q2', expectedAnswer: 'secret' }
      ] })
    });
    expect(out.tf.config).toEqual({ statement: 'S' });
    expect(out.es.config).toEqual({ question: 'Q', placeholder: 'p' });
    expect(out.app.config).toEqual({ title: 'T', questions: [
      { type: 'multiple_choice', question: 'Q1', options: ['a', 'b'] },
      { type: 'essay', question: 'Q2' }
    ] });
    expect(JSON.stringify(out)).not.toMatch(/secret|correctIndex|isTrue|explanation/);
  });

  it('removes answer flags nested inside option objects and handles key spelling variants', () => {
    const out = redactQuizConfigForViewers({
      q: el('q', 'QUIZ_MULTIPLE_CHOICE', {
        question: 'Q',
        options: [{ text: 'a', isCorrect: true }, { text: 'b', is_correct: false }],
        correct_index: 0, CorrectAnswer: 'a', 'right-answer': 'a', answerKey: ['a'], Answers: ['a'], solution: 'a', rationale: 'r', feedback: 'f'
      })
    });
    expect(out.q.config).toEqual({ question: 'Q', options: [{ text: 'a' }, { text: 'b' }] });
  });

  it('drag-match: no pairing leaks - lefts kept, rights shuffled and never in the original order', () => {
    const pairs = [{ left: 'L1', right: 'R1' }, { left: 'L2', right: 'R2' }, { left: 'L3', right: 'R3' }, { left: 'L4', right: 'R4' }];
    for (let i = 0; i < 60; i++) {
      const id = `match_${i}`;
      const out = redactQuizConfigForViewers({ [id]: el(id, 'QUIZ_DRAG_MATCH', { title: 'T', pairs }) });
      const cfg = out[id].config as any;
      expect(cfg.matchLefts).toEqual(['L1', 'L2', 'L3', 'L4']);
      expect(cfg.matchRights.slice().sort()).toEqual(['R1', 'R2', 'R3', 'R4']);
      expect(cfg.matchRights).not.toEqual(['R1', 'R2', 'R3', 'R4']);
      expect(cfg.pairs).toEqual(pairs.map(p => ({ left: p.left, right: '' })));
      expect(JSON.stringify(cfg.pairs)).not.toMatch(/R\d/);
    }
  });

  it('shuffle is stable for the same widget (no reordering between syncs) and differs between widgets', () => {
    const rights = ['a', 'b', 'c', 'd', 'e', 'f'];
    expect(deterministicShuffle(rights, 'w1')).toEqual(deterministicShuffle(rights, 'w1'));
    const seen = new Set(Array.from({ length: 20 }, (_, i) => deterministicShuffle(rights, `w${i}`).join('')));
    expect(seen.size).toBeGreaterThan(5);
    expect(deterministicShuffle(['x', 'y'], 'any')).toEqual(['y', 'x']);
    expect(deterministicShuffle(['x'], 'any')).toEqual(['x']);
    expect(deterministicShuffle([], 'any')).toEqual([]);
  });

  it('is pure: the input (host) data is never mutated and non-quiz elements are returned by reference', () => {
    const quiz = el('a', 'QUIZ_MULTIPLE_CHOICE', mcConfig());
    const drag = el('b', 'QUIZ_DRAG_MATCH', { pairs: [{ left: 'l', right: 'r' }, { left: 'l2', right: 'r2' }] });
    const doc = el('d', 'DOCUMENT_PAGE', { markdown: '# hi' });
    const flash = el('f', 'FLASHCARD', { front: 'Q', back: 'A' });
    const input = { a: quiz, b: drag, d: doc, f: flash };
    const before = JSON.stringify(input);
    const out = redactQuizConfigForViewers(input);
    expect(JSON.stringify(input)).toBe(before);
    expect(out).not.toBe(input);
    expect(out.d).toBe(doc);
    expect(out.f).toBe(flash);
    expect(out.a).not.toBe(quiz);
    expect((quiz.config as any).correctIndex).toBe(2);
  });

  it('handles JSON-string configs (AI output), malformed configs and odd input', () => {
    const out = redactQuizConfigForViewers({
      s: el('s', 'QUIZ_MULTIPLE_CHOICE', JSON.stringify({ question: 'Q', options: ['a', 'b'], correctIndex: 1, explanation: 'E' })),
      bad: el('bad', 'QUIZ_MULTIPLE_CHOICE', '{not json: correctIndex 1'),
      nul: el('nul', 'QUIZ_ESSAY', null),
      lower: el('lower', 'quiz_true_false', { statement: 'S', isTrue: true })
    });
    expect(typeof out.s.config).toBe('string');
    expect(JSON.parse(out.s.config as string)).toEqual({ question: 'Q', options: ['a', 'b'] });
    expect(out.bad.config).toBe('{}');
    expect(out.nul.config).toEqual({});
    expect(out.lower.config).toEqual({ statement: 'S' });
    expect(redactQuizConfigForViewers(null as any)).toBeNull();
    expect(redactQuizConfigForViewers({} as any)).toEqual({});
    expect(redactQuizConfigForViewers({ x: null } as any)).toEqual({ x: null });
  });

  it('also redacts untyped elements that look like quizzes, without touching their html', () => {
    const out = redactQuizConfigForViewers({
      u: el('u', undefined, { question: 'Q', options: ['a', 'b'], correctIndex: 0 }, { html: '<p>keep</p>' }),
      wheel: el('wheel', 'SPIN_WHEEL', { title: 'Roda', items: ['a', 'b'] })
    });
    expect(out.u.config).toEqual({ question: 'Q', options: ['a', 'b'] });
    expect(out.u.html).toBe('<p>keep</p>');
    expect((out.wheel.config as any).items).toEqual(['a', 'b']);
  });

  it('redactQuizConfig survives circular / very deep configs without throwing', () => {
    const deep: any = { question: 'Q' };
    let cur = deep;
    for (let i = 0; i < 50; i++) { cur.next = { level: i, correct: true }; cur = cur.next; }
    expect(() => redactQuizConfig(deep, 'w')).not.toThrow();
    expect(JSON.stringify(redactQuizConfig(deep, 'w'))).not.toContain('correct');
  });

  it('documents the stripped field list', () => {
    for (const k of ['correct', 'correctIndex', 'answer', 'isCorrect', 'rightAnswerIndex', 'isTrue', 'expectedAnswer', 'explanation']) {
      expect(QUIZ_SECRET_KEYS).toContain(k);
    }
  });
});

describe('quizModel', () => {
  it('extracts question ids, kinds and options like the widgets do', () => {
    expect(extractQuestions('QUIZ_MULTIPLE_CHOICE', mcConfig())).toEqual([
      { id: 'q0', kind: 'mc', prompt: 'Apa fungsi klorofil?', options: ['A1', 'B1', 'C1'] }
    ]);
    expect(extractQuestions('QUIZ_MULTIPLE_CHOICE', {})[0].options).toHaveLength(4);
    expect(extractQuestions('QUIZ_TRUE_FALSE', { statement: 'S' })).toEqual([{ id: 'q0', kind: 'tf', prompt: 'S' }]);
    expect(extractQuestions('QUIZ_ESSAY', { question: 'Q', placeholder: 'p' })[0]).toMatchObject({ kind: 'essay', placeholder: 'p' });
    const app = extractQuestions('QUIZ_APP', { questions: [null, { type: 'multiple_choice', question: 'A', options: ['1', '2'] }, 'x', { type: 'essay', question: 'B' }] });
    expect(app.map(q => [q.id, q.kind])).toEqual([['q0', 'mc'], ['q1', 'essay']]);
    expect(extractQuestions('PIE_CHART', {})).toEqual([]);
  });

  it('derives the same questions from a full and a redacted drag-match config', () => {
    const full = { pairs: [{ left: 'a', right: 'x' }, { left: 'b', right: 'y' }] };
    const redacted = redactQuizConfig(full, 'w');
    const q = extractQuestions('QUIZ_DRAG_MATCH', redacted)[0];
    expect(q.lefts).toEqual(['a', 'b']);
    expect(q.rights?.slice().sort()).toEqual(['x', 'y']);
    expect(extractCorrectAnswers('QUIZ_DRAG_MATCH', full)).toEqual({ q0: { a: 'x', b: 'y' } });
    expect(extractCorrectAnswers('QUIZ_DRAG_MATCH', redacted)).toEqual({ q0: { a: '', b: '' } });
  });

  it('extracts correct answers and explanations', () => {
    expect(extractCorrectAnswers('QUIZ_MULTIPLE_CHOICE', mcConfig())).toEqual({ q0: '2' });
    expect(extractCorrectAnswers('QUIZ_MULTIPLE_CHOICE', { questions: [{ rightAnswerIndex: 3 }] })).toEqual({ q0: '3' });
    expect(extractCorrectAnswers('QUIZ_TRUE_FALSE', { isTrue: false })).toEqual({ q0: 'false' });
    expect(extractCorrectAnswers('QUIZ_TRUE_FALSE', { correct: 0 })).toEqual({ q0: 'false' });
    expect(extractCorrectAnswers('QUIZ_TRUE_FALSE', {})).toEqual({ q0: 'true' });
    expect(extractCorrectAnswers('QUIZ_ESSAY', { question: 'q' })).toEqual({});
    expect(extractCorrectAnswers('QUIZ_APP', { questions: [{ type: 'multiple_choice', options: ['a', 'b'], correctIndex: 1 }, { type: 'essay', expectedAnswer: 'k' }] }))
      .toEqual({ q0: '1', q1: 'k' });
    expect(extractExplanations('QUIZ_MULTIPLE_CHOICE', mcConfig())).toEqual({ q0: 'Karena C' });
    expect(extractExplanations('QUIZ_APP', { questions: [{ question: 'a', explanation: 'e1' }, { question: 'b' }] })).toEqual({ q0: 'e1' });
  });

  it('sanitises answers: strings <=500, string[] and Record<string,string> within 50 items / 2KB', () => {
    expect(sanitizeAnswer('ok')).toBe('ok');
    expect(sanitizeAnswer('x'.repeat(500))).toHaveLength(500);
    expect(sanitizeAnswer('x'.repeat(501))).toBeNull();
    expect(sanitizeAnswer(['a', 'b'])).toEqual(['a', 'b']);
    expect(sanitizeAnswer([])).toBeNull();
    expect(sanitizeAnswer([1, 2] as any)).toBeNull();
    expect(sanitizeAnswer(Array.from({ length: 51 }, () => 'a'))).toBeNull();
    expect(sanitizeAnswer(Array.from({ length: 10 }, () => 'x'.repeat(300)))).toBeNull(); // > 2KB serialised
    expect(sanitizeAnswer({ a: 'b' })).toEqual({ a: 'b' });
    expect(sanitizeAnswer({ a: 1 } as any)).toBeNull();
    expect(sanitizeAnswer({})).toBeNull();
    expect(sanitizeAnswer(null)).toBeNull();
    expect(sanitizeAnswer(5)).toBeNull();
    expect(sanitizeAnswer(undefined)).toBeNull();
    const evil = sanitizeAnswer(JSON.parse('{"__proto__":"x","constructor":"y"}')) as Record<string, string>;
    expect(Object.getPrototypeOf(evil)).toBeNull();
    expect(({} as any).x).toBeUndefined();
  });

  it('checks that an answer fits its question and grades fairly', () => {
    const [mc] = extractQuestions('QUIZ_MULTIPLE_CHOICE', mcConfig());
    expect(answerFitsQuestion(mc, '2')).toBe(true);
    expect(answerFitsQuestion(mc, '3')).toBe(false);
    expect(answerFitsQuestion(mc, 'A1')).toBe(false);
    expect(answerFitsQuestion(mc, ['0', '1'])).toBe(true);
    const [tf] = extractQuestions('QUIZ_TRUE_FALSE', {});
    expect(answerFitsQuestion(tf, 'true')).toBe(true);
    expect(answerFitsQuestion(tf, 'TRUE')).toBe(false);
    expect(isAnswerCorrect('mc', '2', '2')).toBe(true);
    expect(isAnswerCorrect('mc', '1', '2')).toBe(false);
    expect(isAnswerCorrect('mc', ['1', '2'], ['2', '1'])).toBe(true);
    expect(isAnswerCorrect('essay', 'x', 'x')).toBeNull();
    expect(isAnswerCorrect('mc', '1', undefined)).toBeNull();
    expect(isAnswerCorrect('match', { a: 'x', b: 'y' }, { b: 'y', a: 'x' })).toBe(true);
    expect(isAnswerCorrect('match', { a: 'x' }, { a: 'x', b: 'y' })).toBe(false);
    expect(isAnswerCorrect('match', { a: 'y', b: 'x' }, { a: 'x', b: 'y' })).toBe(false);
    expect(canonicalAnswerKey({ b: '2', a: '1' })).toBe(canonicalAnswerKey({ a: '1', b: '2' }));
    expect(canonicalAnswerKey(['b', 'a'])).toBe(canonicalAnswerKey(['a', 'b']));
  });
});

describe('sanitizeNickname', () => {
  it('trims, strips HTML/control characters and caps at 24', () => {
    expect(sanitizeNickname('  Budi  ')).toBe('Budi');
    expect(sanitizeNickname('<script>alert(1)</script>Ani')).toBe('alert(1)Ani');
    expect(sanitizeNickname('<img src=x onerror=alert(1)')).toBe('img src=x onerror=alert(');
    expect(sanitizeNickname('a\u0000b\u0007c\td')).toBe('a b c d');
    expect(sanitizeNickname(`x${String.fromCodePoint(0x202e)}y${String.fromCodePoint(0x200b)}z`)).toBe('x y z');
    expect(sanitizeNickname('A'.repeat(100))).toHaveLength(MAX_NICKNAME_LENGTH);
    expect(sanitizeNickname('😀'.repeat(30))).toBe('😀'.repeat(24));
    expect(sanitizeNickname("O'Brien")).toBe("O'Brien");
    for (const bad of ['', '   ', '<b></b>', '\u0000\u0001', 5, null, undefined, {}, 'x'.repeat(201)]) {
      expect(sanitizeNickname(bad)).toBeNull();
    }
  });
});

describe('QuizRoomState', () => {
  it('numbers duplicate nicknames case-insensitively and keeps them within 24 chars', () => {
    const q = new QuizRoomState();
    const names = [q.join('s1', 'Budi')!, q.join('s2', 'budi')!, q.join('s3', 'BUDI')!, q.join('s4', 'A'.repeat(24))!, q.join('s5', 'A'.repeat(24))!];
    expect(names.map(n => n.nickname)).toEqual(['Budi', 'budi#2', 'BUDI#3', 'A'.repeat(24), `${'A'.repeat(22)}#2`]);
    expect(names.every(n => n.nickname.length <= MAX_NICKNAME_LENGTH)).toBe(true);
  });

  it('caps the room, but frees idle offline students (no answers) when full', () => {
    const q = new QuizRoomState(3);
    const a = q.join('s1', 'A')!;
    q.join('s2', 'B');
    q.join('s3', 'C');
    expect(q.join('s4', 'D')).toBeNull();
    q.disconnect('s2'); // offline without answers -> evictable
    const d = q.join('s4', 'D');
    expect(d?.nickname).toBe('D');
    expect(q.students.size).toBe(3);
    expect(q.participants().map(p => p.nickname)).toEqual(['A', 'C', 'D']);
    // an offline student WITH answers is kept
    q.submit('w', 'q0', a.id, '1');
    q.disconnect('s1');
    expect(q.join('s5', 'E')).toBeNull();
  });

  it('has a default cap of 200 students', () => {
    const q = new QuizRoomState();
    for (let i = 0; i < 200; i++) expect(q.join(`s${i}`, `n${i}`)).not.toBeNull();
    expect(q.join('extra', 'overflow')).toBeNull();
  });

  it('answers overwrite until locked; reveal locks; reset reopens and bumps the epoch', () => {
    const q = new QuizRoomState();
    const s = q.join('s1', 'A')!;
    expect(q.submit('w', 'q0', s.id, '1')).toEqual({ ok: true });
    expect(q.submit('w', 'q0', s.id, '2')).toEqual({ ok: true });
    expect(q.getAnswer('w', 'q0', s.id)).toBe('2');
    q.lock('w');
    expect(q.submit('w', 'q0', s.id, '0')).toEqual({ ok: false, reason: 'locked' });
    expect(q.unlock('w')).toBe(true);
    q.reveal('w', { correct: { q0: '2' } });
    expect(q.unlock('w')).toBe(false);
    expect(q.isLocked('w')).toBe(true);
    q.reset('w');
    expect(q.isLocked('w')).toBe(false);
    expect(q.isRevealed('w')).toBe(false);
    expect(q.epoch('w')).toBe(1);
    expect(q.getAnswer('w', 'q0', s.id)).toBeUndefined();
  });

  it('builds results with counts, per-student answers and (after reveal) scores', () => {
    const q = new QuizRoomState();
    const a = q.join('s1', 'A')!;
    const b = q.join('s2', 'B')!;
    const specs = extractQuestions('QUIZ_APP', { questions: [
      { type: 'multiple_choice', question: 'Q', options: ['x', 'y'], correctIndex: 1 },
      { type: 'essay', question: 'E' }
    ] });
    q.submit('w', 'q0', a.id, '1'); q.submit('w', 'q0', b.id, '0');
    q.submit('w', 'q1', a.id, 'jawab'); q.submit('w', 'q1', b.id, 'jawab');
    let r = q.buildResults('w', specs);
    expect(r.perQuestion.q0).toEqual({ counts: { '0': 1, '1': 1 }, total: 2 });
    expect(r.perQuestion.q1.counts).toEqual({ jawab: 2 });
    expect(r.revealed).toBe(false);
    expect(r.perStudent![a.id].score).toBeUndefined();
    q.reveal('w', { correct: { q0: '1' } });
    r = q.buildResults('w', specs);
    expect(r.perQuestion.q0.correct).toBe(1);
    expect(r.perQuestion.q1.correct).toBeUndefined();
    expect(r.perStudent![a.id]).toMatchObject({ score: 1, graded: 1 });
    expect(r.perStudent![b.id]).toMatchObject({ score: 0, graded: 1 });
    expect(r.locked && r.revealed).toBe(true);
  });

  it('survives hostile answer text such as "__proto__" as a counts key', () => {
    const q = new QuizRoomState();
    const a = q.join('s1', 'A')!;
    q.submit('w', 'q0', a.id, '__proto__');
    const r = q.buildResults('w', extractQuestions('QUIZ_ESSAY', { question: 'q' }));
    expect(Object.keys(r.perQuestion.q0.counts)).toEqual(['__proto__']);
    expect(({} as any).polluted).toBeUndefined();
  });
});
