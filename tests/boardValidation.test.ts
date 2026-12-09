import { describe, expect, it } from 'vitest';
import { checkNoteText, checkQuestions } from '../services/boardValidation';

const q = (over: Record<string, unknown> = {}) => ({ question: 'Apa ibu kota Indonesia?', options: ['Jakarta', 'Bandung', 'Medan', 'Surabaya'], correctIndex: 0, ...over });

describe('quiz question contract', () => {
  it('accepts a well-formed question', () => {
    const r = checkQuestions([q()]);
    expect(r.ok).toBe(true);
  });

  it.each([
    ['no questions', [], /at least one/],
    ['empty text', [q({ question: ' ' })], /Question 1 has no text/],
    ['too few options', [q({ options: ['A', 'B'] })], /3 to 6/],
    ['empty option', [q({ options: ['A', '', 'C'] })], /non-empty/],
    ['too many options', [q({ options: ['1', '2', '3', '4', '5', '6', '7'] })], /3 to 6/],
    ['identical options', [q({ options: ['Jakarta', ' jakarta ', 'Medan'] })], /identical/],
    ['index out of range', [q({ correctIndex: 4 })], /correctIndex 4 does not point/],
    ['negative index', [q({ correctIndex: -1 })], /correctIndex -1/],
    ['fractional index', [q({ correctIndex: 1.5 })], /correctIndex 1.5/],
    ['text index', [q({ correctIndex: 'A' })], /correctIndex A/],
    ['repeated question', [q(), q({ question: 'apa ibu kota  indonesia?' })], /Question 2 repeats/],
  ])('refuses %s and names the problem', (_name, input, message) => {
    const r = checkQuestions(input);
    expect(r.ok).toBe(false);
    if (r.ok === false) {
      expect(r.reason).toMatch(message as RegExp);
      expect(r.field).toBe('questions');
    }
  });

  it('names the question number of the first bad one', () => {
    const r = checkQuestions([q(), q({ question: 'Kedua', correctIndex: 9 })]);
    expect(r.ok === false && r.reason).toMatch(/Question 2/);
  });

  it('is safe with junk input', () => {
    expect(checkQuestions(null).ok).toBe(false);
    expect(checkQuestions('x').ok).toBe(false);
    expect(checkQuestions([null]).ok).toBe(false);
  });
});

describe('note text contract', () => {
  it('accepts plain Markdown with citations that have sources', () => {
    expect(checkNoteText('## Gunung api\n\nMagma keluar [1] lewat kawah [2].', 2).ok).toBe(true);
    expect(checkNoteText('Tanpa sitasi.', 0).ok).toBe(true);
    expect(checkNoteText('Tautan [teks](https://x.id) bukan sitasi.', 0).ok).toBe(true);
  });

  it('refuses [n] with no sources, or beyond the sources given', () => {
    const none = checkNoteText('Fakta [1].', 0);
    expect(none.ok === false && none.reason).toMatch(/passes no sources/);
    const beyond = checkNoteText('Fakta [3].', 2);
    expect(beyond.ok === false && beyond.reason).toMatch(/only 2 sources were passed/);
    expect(checkNoteText('Fakta [0].', 2).ok).toBe(false);
  });

  it.each([
    '<script>alert(1)</script>',
    'a <iframe src="x"></iframe>',
    '[klik](javascript:alert(1))',
    '<img src=x onerror=alert(1)>',
  ])('refuses active content: %s', (md) => {
    const r = checkNoteText(md, 0);
    expect(r.ok).toBe(false);
    if (r.ok === false) expect(r.field).toBe('markdown');
  });
});
