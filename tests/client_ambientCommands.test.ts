import { describe, it, expect } from 'vitest';
import { parseAmbientCommand, stripWakeWord, hasWakeWord, CONFIRM_WINDOW_MS, PendingConfirm } from '../hooks/ambientCommands';

const kind = (text: string, pending: PendingConfirm = null, now = 1_000_000) => parseAmbientCommand(text, pending, now).command.kind;

describe('ambient wake word (B4)', () => {
  it('recognises the wake word variants, case-insensitively', () => {
    for (const t of ['Trido, buka kalkulator', 'trido buka kalkulator', 'Hey Trido buka kalkulator', 'hai tri do, buka kalkulator', 'TRIDO. Buka kalkulator']) {
      expect(hasWakeWord(t), t).toBe(true);
      expect(kind(t), t).toBe('calculator');
    }
  });

  it('never acts without the wake word, even on exact command phrases', () => {
    for (const t of ['buka kalkulator', 'bersihkan papan', 'apa itu fotosintesis', 'pasang timer 5 menit', 'ayo kita lihat tengah-tengah']) {
      expect(kind(t), t).toBe('none');
    }
  });

  it('does not treat words that merely contain "trido" as the wake word', () => {
    expect(hasWakeWord('tridorama buka kalkulator')).toBe(false);
    expect(kind('tridorama buka kalkulator')).toBe('none');
  });

  it('stripWakeWord returns the remaining phrase or null', () => {
    expect(stripWakeWord('Trido, buka timer')).toBe('buka timer');
    expect(stripWakeWord('buka timer')).toBeNull();
  });
});

describe('ambient anchored command matching (B4)', () => {
  it('parses timers with minutes and spoken numbers', () => {
    const r = parseAmbientCommand('Trido, pasang timer 10 menit', null, 0).command;
    expect(r).toEqual({ kind: 'timer', seconds: 600, label: '10 menit' });
    const spoken = parseAmbientCommand('Trido, pasang timer dua puluh lima menit', null, 0).command;
    expect(spoken).toEqual({ kind: 'timer', seconds: 1500, label: '25 menit' });
    const dflt = parseAmbientCommand('Trido, buka timer', null, 0).command;
    expect(dflt).toEqual({ kind: 'timer', seconds: 300, label: '5 menit' });
  });

  it('matches the documented simple commands', () => {
    expect(kind('Hai Trido, buka presensi siswa')).toBe('attendance');
    expect(kind('Trido, acak giliran siswa')).toBe('spin_wheel');
    expect(kind('Trido, tolong buka kalkulator sains')).toBe('calculator');
    expect(kind('Trido, mulai kuis interaktif')).toBe('quiz');
    expect(kind('Trido, pusatkan layar')).toBe('reset_viewport');
    expect(kind('Trido, undo')).toBe('undo');
    expect(kind('Trido, ulangi')).toBe('redo');
    expect(kind('Trido, halaman baru')).toBe('add_page');
  });

  it('does not fire on substrings inside longer sentences', () => {
    // old behaviour: any sentence containing "tengah" reset the view, "absen" opened attendance, "giliran" spun the wheel
    expect(kind('Trido, kita bahas bagian tengah cerita')).toBe('none');
    expect(kind('Trido, siswa yang absen hari ini harus menyusul')).toBe('none');
    expect(kind('Trido, giliran siapa yang maju besok')).toBe('none');
    expect(kind('Trido, hitung angka pertama dari soal itu')).toBe('none');
  });

  it('sends only explicit requests to the AI, and only after the wake word', () => {
    const r = parseAmbientCommand('Trido, buat peta konsep tentang sistem tata surya', null, 0);
    expect(r.command.kind).toBe('ai');
    if (r.command.kind === 'ai') expect(r.command.chatText).toContain('sistem tata surya');
    expect(kind('Trido, buatkan lima soal kuis tentang fotosintesis')).toBe('ai');
    expect(kind('Trido, ngomong-ngomong tadi malam hujan')).toBe('none');
    expect(kind('apa kabar semuanya')).toBe('none');
  });
});

describe('ambient destructive confirmation (B4)', () => {
  const NOW = 5_000_000;

  it('clearing the board only asks for confirmation and sets a pending state', () => {
    const r = parseAmbientCommand('Trido, bersihkan papan', null, NOW);
    expect(r.command).toEqual({ kind: 'confirm_request', action: 'CLEAR_CANVAS' });
    expect(r.pending).toEqual({ action: 'CLEAR_CANVAS', expiresAt: NOW + CONFIRM_WINDOW_MS });
  });

  it('a spoken "ya" within the window confirms (wake word optional)', () => {
    const pending: PendingConfirm = { action: 'CLEAR_CANVAS', expiresAt: NOW + CONFIRM_WINDOW_MS };
    const a = parseAmbientCommand('ya', pending, NOW + 3000);
    expect(a.command).toEqual({ kind: 'confirmed', action: 'CLEAR_CANVAS' });
    expect(a.pending).toBeNull();
    expect(kind('Trido, konfirmasi', pending, NOW + 1000)).toBe('confirmed');
    expect(kind('yes', pending, NOW + 1000)).toBe('confirmed');
  });

  it('"ya" after the 8 second window does nothing', () => {
    const pending: PendingConfirm = { action: 'CLEAR_CANVAS', expiresAt: NOW + CONFIRM_WINDOW_MS };
    const late = parseAmbientCommand('ya', pending, NOW + CONFIRM_WINDOW_MS + 1);
    expect(late.command.kind).toBe('none');
    expect(late.pending).toBeNull();
  });

  it('"tidak"/"batal" cancels; other chatter does not confirm', () => {
    const pending: PendingConfirm = { action: 'CLEAR_CANVAS', expiresAt: NOW + CONFIRM_WINDOW_MS };
    expect(kind('tidak', pending, NOW + 500)).toBe('cancelled');
    expect(kind('Trido, batal', pending, NOW + 500)).toBe('cancelled');
    const chatter = parseAmbientCommand('anak-anak tolong duduk yang rapi', pending, NOW + 500);
    expect(chatter.command.kind).toBe('none');
    expect(chatter.pending).toEqual(pending);
  });

  it('a different wake-word command replaces the pending confirmation', () => {
    const pending: PendingConfirm = { action: 'CLEAR_CANVAS', expiresAt: NOW + CONFIRM_WINDOW_MS };
    const r = parseAmbientCommand('Trido, buka kalkulator', pending, NOW + 500);
    expect(r.command.kind).toBe('calculator');
    expect(r.pending).toBeNull();
  });

  it('"ya" with nothing pending never clears anything', () => {
    expect(kind('ya')).toBe('none');
    expect(kind('Trido, ya')).toBe('none');
  });
});
