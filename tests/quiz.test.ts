import { describe, expect, it } from 'vitest';
import { itemKey, readQuiz, shuffled, type QuizItem } from '../services/quiz';

const choice = (items: QuizItem[], i = 0) => items[i] as Extract<QuizItem, { kind: 'choice' }>;

describe('readQuiz: the five shapes already saved on boards', () => {
  it('multi-question quiz, with and without types', () => {
    const items = readQuiz('QUIZ_APP', {
      title: 'Siklus air',
      questions: [
        { question: 'Q1', options: ['a', 'b', 'c'], correctIndex: 2, explanation: 'karena', hint: 'ingat', why: ['bukan a', 'bukan b', ''] },
        { type: 'essay', question: 'Q2', expectedAnswer: 'jawaban' },
        null,
      ],
    });
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({ kind: 'choice', question: 'Q1', options: ['a', 'b', 'c'], correct: 2, why: ['bukan a', 'bukan b', ''], hint: 'ingat', explanation: 'karena' });
    expect(items[1]).toEqual({ kind: 'open', question: 'Q2', placeholder: '', sample: 'jawaban', hint: '' });
  });

  it('single multiple choice', () => {
    const q = choice(readQuiz('QUIZ_MULTIPLE_CHOICE', { question: 'Q', options: ['a', 'b'], correctIndex: 1 }));
    expect(q.correct).toBe(1);
    expect(q.why).toEqual(['', '']);
    expect(q.explanation).toBe('');
  });

  it('true or false becomes a choice between Benar and Salah', () => {
    expect(choice(readQuiz('QUIZ_TRUE_FALSE', { statement: 'S', isTrue: false }))).toMatchObject({ question: 'S', options: ['Benar', 'Salah'], correct: 1 });
    expect(choice(readQuiz('QUIZ_TRUE_FALSE', { statement: 'S', isTrue: true })).correct).toBe(0);
    expect(choice(readQuiz('QUIZ_TRUE_FALSE', { question: 'S', correct: true })).correct).toBe(0);
  });

  it('essay', () => {
    expect(readQuiz('QUIZ_ESSAY', { question: 'Mengapa?', placeholder: 'Tulis' })).toEqual([{ kind: 'open', question: 'Mengapa?', placeholder: 'Tulis', sample: '', hint: '' }]);
  });

  it('matching', () => {
    const [item] = readQuiz('QUIZ_DRAG_MATCH', { title: 'Pasangkan', pairs: [{ left: 'A', right: '1' }, { left: 'B', right: '2' }, { left: 'C' }] });
    expect(item).toMatchObject({ kind: 'match', question: 'Cocokkan pasangan', pairs: [{ left: 'A', right: '1' }, { left: 'B', right: '2' }] });
  });
});

describe('readQuiz: loose input', () => {
  it.each(['correct', 'rightAnswerIndex', 'answerIndex'])('reads the key from %s', (name) => {
    expect(choice(readQuiz('QUIZ_MULTIPLE_CHOICE', { question: 'Q', options: ['a', 'b'], [name]: 1 })).correct).toBe(1);
  });

  it('reads a question nested under questions[0]', () => {
    expect(choice(readQuiz('QUIZ_MULTIPLE_CHOICE', { questions: [{ question: 'Q', options: ['a', 'b'], correctIndex: 0 }] })).question).toBe('Q');
  });

  it('never makes up a key', () => {
    expect(choice(readQuiz('QUIZ_MULTIPLE_CHOICE', { question: 'Q', options: ['a', 'b'] })).correct).toBeNull();
    expect(choice(readQuiz('QUIZ_MULTIPLE_CHOICE', { question: 'Q', options: ['a', 'b'], correctIndex: 5 })).correct).toBeNull();
    expect(choice(readQuiz('QUIZ_TRUE_FALSE', { statement: 'S' })).correct).toBeNull();
  });

  it('reads a config saved as a JSON string', () => {
    expect(readQuiz('QUIZ_ESSAY', JSON.stringify({ question: 'Q' }))).toHaveLength(1);
  });

  it('returns nothing for garbage', () => {
    for (const config of [undefined, null, 7, 'bukan json', [], {}, { questions: 'x' }, { questions: [null, 3] }]) {
      expect(readQuiz('QUIZ_APP', config)).toEqual([]);
    }
  });
});

describe('itemKey and shuffled', () => {
  const base = { question: 'Q', options: ['a', 'b'], correctIndex: 0 };
  const key = (over: object) => itemKey(readQuiz('QUIZ_MULTIPLE_CHOICE', { ...base, ...over })[0]);

  it('changes when the question, an option or the key changes', () => {
    const keys = [key({}), key({ question: 'Q2' }), key({ options: ['a', 'c'] }), key({ correctIndex: 1 })];
    expect(new Set(keys).size).toBe(4);
  });

  it('stays when only the explanation changes', () => {
    expect(key({ explanation: 'baru' })).toBe(key({}));
  });

  it('mixes the same way for the same seed and never leaves the order as it was', () => {
    const list = [0, 1, 2, 3];
    for (const seed of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
      expect(shuffled(list, seed)).toEqual(shuffled(list, seed));
      expect(shuffled(list, seed)).not.toEqual(list);
      expect([...shuffled(list, seed)].sort()).toEqual(list);
    }
    expect(shuffled([1], 'a')).toEqual([1]);
  });
});
