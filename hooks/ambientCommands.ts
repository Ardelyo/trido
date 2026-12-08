/**
 * Pure parsing of hands-free (ambient classroom) voice commands.
 *
 * Safety model (audit B4): the microphone hears the whole classroom, so NOTHING is executed or sent to the
 * paid AI unless the utterance starts with the wake word ("Trido", "Tri do", "Hey Trido"...). After the wake
 * word is stripped, commands must match the WHOLE remaining phrase (anchored regexes, never substring
 * matches), and destructive commands (clear board) need a spoken confirmation within 8 seconds.
 */
import { normalizeSpokenNumbers } from './useGeminiBrain';

export const CONFIRM_WINDOW_MS = 8000;

export type PendingConfirm = { action: 'CLEAR_CANVAS'; expiresAt: number } | null;

export type AmbientCommand =
  | { kind: 'none' }
  | { kind: 'timer'; seconds: number; label: string }
  | { kind: 'attendance' }
  | { kind: 'spin_wheel' }
  | { kind: 'calculator' }
  | { kind: 'quiz' }
  | { kind: 'reset_viewport' }
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'add_page' }
  /** A destructive command was heard: ask for a spoken "ya" (pending is set on the result). */
  | { kind: 'confirm_request'; action: 'CLEAR_CANVAS' }
  /** The pending destructive command was confirmed in time. */
  | { kind: 'confirmed'; action: 'CLEAR_CANVAS' }
  /** The pending destructive command was explicitly cancelled. */
  | { kind: 'cancelled' }
  | { kind: 'ai'; prompt: string; chatText: string };

export interface ParseResult {
  command: AmbientCommand;
  /** The pending-confirmation state AFTER this utterance (store it back into your ref). */
  pending: PendingConfirm;
  hadWakeWord: boolean;
}

// Wake word within the first three words: "Trido, ...", "Hai Trido ...", "tri do ...", "ok pak trido ...".
const WAKE_WORD =
  /^\s*(?:[\p{L}]+[,.!?\s]+){0,2}?(?:trido|tri[\s-]?do|tridho)(?![\p{L}\p{N}])[,.!?:;\s]*/iu;

const POLITE_PREFIX = /^(?:(?:tolong|coba|bisa|mohon|please|bantu(?:\s+saya)?|kamu|anda|dong)\s+)+/i;
const POLITE_SUFFIX = /\s+(?:dong|donk|sekarang|please|saja|aja|ya)$/i;

const CONFIRM_YES = /^(?:ya|iya|yes|yap|yup|oke|ok|konfirmasi|ya\s+konfirmasi|ya\s+hapus|ya\s+bersihkan|iya\s+hapus|iya\s+bersihkan)\s*[.!?]?$/i;
const CONFIRM_NO = /^(?:tidak|nggak|enggak|gak|jangan|batal|batalkan|no|cancel|stop)\s*[.!?]?$/i;

const END = '\\s*[.!?]?$';
const re = (body: string) => new RegExp(`^\\s*(?:${body})${END}`, 'i');

const TIMER = re(
  String.raw`(?:(?:buka|pasang|nyalakan|mulai|set|start|show|open)\s+)?(?:timer|penghitung\s+waktu|hitung\s+mundur)(?:\s+(?:selama\s+)?(\d+)\s*(menit|mnt|min|minutes?|detik|sec|seconds?))?`
);
const ATTENDANCE = re(
  String.raw`(?:(?:buka|tampilkan|nyalakan|mulai|open|show)\s+)?(?:daftar\s+)?(?:absen|absensi|presensi|kehadiran)(?:\s+(?:siswa|murid|kelas))?`
);
const SPIN_WHEEL = re(
  String.raw`(?:(?:buka|putar|mulai|spin|open)\s+)?(?:roda(?:\s+acak|\s+keberuntungan)?|acak\s+giliran|giliran(?:\s+acak)?)(?:\s+(?:siswa|murid))?|siapa\s+(?:yang\s+)?giliran(?:nya)?`
);
const CALCULATOR = re(
  String.raw`(?:(?:buka|tampilkan|nyalakan|open|show)\s+)?(?:kalkulator|calculator)(?:\s+(?:sains|ilmiah|scientific))?`
);
const QUIZ = re(String.raw`(?:(?:buka|mulai|tampilkan|open|start)\s+)?(?:kuis|quiz|ulangan)(?:\s+(?:interaktif|hub))?`);
const RESET_VIEWPORT = re(
  String.raw`pusatkan(?:\s+(?:layar|kanvas|tampilan))?|reset\s+(?:kamera|kanvas|zoom|tampilan|view)|center\s+view|fit\s+view`
);
const CLEAR_CANVAS = re(
  String.raw`(?:bersihkan|hapus|kosongkan)\s+(?:semua\s+)?(?:papan(?:\s+tulis)?|kanvas|coretan)`
);
const UNDO = re(String.raw`(?:undo|batalkan)(?:\s+aksi(?:\s+terakhir|\s+tadi)?)?`);
const REDO = re(String.raw`(?:redo|ulangi)(?:\s+aksi(?:\s+terakhir|\s+tadi)?)?`);
const ADD_PAGE = re(String.raw`halaman\s+baru|tambah(?:kan)?\s+halaman(?:\s+baru)?|buat\s+halaman\s+baru|new\s+page|add\s+page`);

const AI_KEYWORDS = /(?:peta\s+konsep|mindmap|diagram|kuis|quiz)/i;
const AI_VERBS = /^(?:buat|buatkan|gambar|gambarkan|jelaskan|terangkan|ubah|edit|perbarui|tambahkan|rangkum|ringkas|apa|mengapa|kenapa|bagaimana|siapa|create|draw|explain|modify|update|what|how|why)(?![\p{L}\p{N}])/iu;

const cleanPhrase = (phrase: string): string => {
  let out = phrase.trim();
  let prev = '';
  while (prev !== out) {
    prev = out;
    out = out.replace(POLITE_PREFIX, '').replace(POLITE_SUFFIX, '').trim();
  }
  return out;
};

/** Strips the wake word (and greeting fillers before it). Returns null if the utterance has no wake word. */
export function stripWakeWord(text: string): string | null {
  const m = WAKE_WORD.exec(text);
  if (!m) return null;
  return text.slice(m[0].length).trim();
}

export function hasWakeWord(text: string): boolean {
  return WAKE_WORD.test(text);
}

function matchCommand(phrase: string): AmbientCommand {
  if (!phrase) return { kind: 'none' };

  const timer = TIMER.exec(phrase);
  if (timer) {
    const amount = timer[1] ? parseInt(timer[1], 10) : 5;
    const unit = (timer[2] || 'menit').toLowerCase();
    const isSeconds = unit.startsWith('det') || unit.startsWith('sec');
    const clamped = Math.max(1, Math.min(amount, isSeconds ? 3600 : 600));
    return { kind: 'timer', seconds: isSeconds ? clamped : clamped * 60, label: `${clamped} ${isSeconds ? 'detik' : 'menit'}` };
  }
  if (ATTENDANCE.test(phrase)) return { kind: 'attendance' };
  if (SPIN_WHEEL.test(phrase)) return { kind: 'spin_wheel' };
  if (CALCULATOR.test(phrase)) return { kind: 'calculator' };
  if (QUIZ.test(phrase)) return { kind: 'quiz' };
  if (RESET_VIEWPORT.test(phrase)) return { kind: 'reset_viewport' };
  if (CLEAR_CANVAS.test(phrase)) return { kind: 'confirm_request', action: 'CLEAR_CANVAS' };
  if (UNDO.test(phrase)) return { kind: 'undo' };
  if (REDO.test(phrase)) return { kind: 'redo' };
  if (ADD_PAGE.test(phrase)) return { kind: 'add_page' };
  return { kind: 'none' };
}

/**
 * Parses one final transcript.
 *
 * @param text    raw transcript
 * @param pending the destructive command awaiting spoken confirmation (or null)
 * @param now     current time in ms (injectable for tests)
 */
export function parseAmbientCommand(text: string, pending: PendingConfirm = null, now: number = Date.now()): ParseResult {
  const original = (text || '').trim();
  const normalized = normalizeSpokenNumbers(original.toLowerCase());

  // An expired confirmation is simply gone.
  const live: PendingConfirm = pending && now <= pending.expiresAt ? pending : null;

  const restNormalized = stripWakeWord(normalized);
  const restOriginal = stripWakeWord(original);
  const hadWake = restNormalized !== null;

  // 1. Awaiting a spoken confirmation: "ya" confirms (wake word optional), "tidak/batal" cancels.
  if (live) {
    const candidate = cleanPhraseForConfirm(hadWake ? restNormalized! : normalized);
    if (CONFIRM_YES.test(candidate)) {
      return { command: { kind: 'confirmed', action: live.action }, pending: null, hadWakeWord: hadWake };
    }
    if (CONFIRM_NO.test(candidate)) {
      return { command: { kind: 'cancelled' }, pending: null, hadWakeWord: hadWake };
    }
    if (!hadWake) {
      // Background chatter neither confirms nor cancels; the confirmation just expires after 8 seconds.
      return { command: { kind: 'none' }, pending: live, hadWakeWord: false };
    }
    // A new wake-word command replaces (and thereby cancels) the pending confirmation: fall through.
  }

  // 2. No wake word -> never act (this is the core B4 protection).
  if (!hadWake) return { command: { kind: 'none' }, pending: live, hadWakeWord: false };

  const phrase = cleanPhrase(restNormalized!);
  const command = matchCommand(phrase);

  if (command.kind === 'confirm_request') {
    return {
      command,
      pending: { action: command.action, expiresAt: now + CONFIRM_WINDOW_MS },
      hadWakeWord: true
    };
  }
  if (command.kind !== 'none') return { command, pending: null, hadWakeWord: true };

  // 3. Free-form request for the AI assistant, only after the wake word.
  if (phrase.length > 2 && (AI_VERBS.test(phrase) || AI_KEYWORDS.test(phrase))) {
    return {
      command: { kind: 'ai', prompt: phrase, chatText: cleanPhrase(restOriginal || phrase) },
      pending: null,
      hadWakeWord: true
    };
  }

  return { command: { kind: 'none' }, pending: null, hadWakeWord: true };
}

function cleanPhraseForConfirm(phrase: string): string {
  return phrase.trim().replace(/[,;:]+\s*$/, '').trim();
}
