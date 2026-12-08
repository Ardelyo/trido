import { describe, it, expect } from 'vitest';
import { matchesWakeWord, parseAmbientCommand, stripWakeWord, levenshtein } from '../hooks/ambientCommands';

const kind = (t: string) => parseAmbientCommand(t, null, 1_000_000).command.kind;

describe('fuzzy wake word (offline ASR variants)', () => {
  it('accepts the usual ASR spellings', () => {
    for (const t of [
      'trido', 'Trido, buka kalkulator', 'tri do buka kalkulator', 'tri-do buka', 'Trydo, buka', 'trido, buka',
      'hey trido buka', 'Halo Trido, buka', 'halo tri do buka', 'hai trydo', 'Tridu buka timer', 'tridho', 'okay pak trido buka'
    ]) {
      expect(matchesWakeWord(t), t).toBe(true);
    }
  });

  it('rejects look-alikes and ordinary classroom speech', () => {
    for (const t of [
      '', 'buka kalkulator', 'tridorama buka kalkulator', 'trio buka kalkulator', 'tri', 'tiga puluh', 'ayo kita mulai',
      'video buka', 'tri dharma perguruan tinggi', 'hari ini kita belajar trido'
    ]) {
      expect(matchesWakeWord(t), t).toBe(false);
    }
  });

  it('only looks at the start of the utterance (after greetings), not anywhere in the sentence', () => {
    expect(matchesWakeWord('tolong tadi bilang trydo apa')).toBe(false);
  });

  it('computes bounded Levenshtein distance', () => {
    expect(levenshtein('trido', 'trido')).toBe(0);
    expect(levenshtein('trydo', 'trido', 1)).toBe(1);
    expect(levenshtein('tridorama', 'trido', 1)).toBeGreaterThan(1);
  });

  it('stripWakeWord returns what follows a fuzzy wake word', () => {
    expect(stripWakeWord('Trydo, buka kalkulator')).toBe('buka kalkulator');
    expect(stripWakeWord('halo tri do. pasang timer')).toBe('pasang timer');
    expect(stripWakeWord('buka kalkulator')).toBeNull();
  });

  it('commands are parsed after a fuzzy wake word, and still ignored without one', () => {
    expect(kind('Trydo, buka kalkulator')).toBe('calculator');
    expect(kind('tri do pasang timer 5 menit')).toBe('timer');
    expect(kind('halo trido buka kuis')).toBe('quiz');
    expect(kind('Tridu, bersihkan papan')).toBe('confirm_request');
    expect(kind('buka kalkulator')).toBe('none');
    expect(kind('trio buka kalkulator')).toBe('none');
  });

  it('a spoken confirmation still works with a fuzzy wake word and expires without it', () => {
    const first = parseAmbientCommand('trido bersihkan papan', null, 0);
    expect(first.command.kind).toBe('confirm_request');
    expect(parseAmbientCommand('trydo, ya', first.pending, 1000).command.kind).toBe('confirmed');
    expect(parseAmbientCommand('ya', first.pending, 1000).command.kind).toBe('confirmed');
    expect(parseAmbientCommand('ya', first.pending, 9000).command.kind).toBe('none');
  });
});
