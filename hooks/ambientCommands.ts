/**
 * Pure parsing of hands-free (ambient classroom) voice commands.
 *
 * Safety model (audit B4): the microphone hears the whole classroom, so NOTHING is executed or sent to the
 * paid AI unless the utterance starts with the wake word ("Trido", "Hey Trido", or how speech recognition
 * tends to mishear it), or the teacher is holding the talk key, or has just said the wake word alone. After the wake
 * word is stripped, commands must match the WHOLE remaining phrase (anchored regexes, never substring
 * matches), and destructive commands (clear board) need a spoken confirmation within 8 seconds.
 */
import { normalizeSpokenNumbers } from './useGeminiBrain';
import type { ScreenName } from '../services/screens';
import type { MarkStyle } from '../types';

export type MoveDirection = 'left' | 'right' | 'up' | 'down' | 'center';

export const CONFIRM_WINDOW_MS = 8000;
/** How long "Hey Trido" said alone waits for the command. */
export const LISTEN_WINDOW_MS = 6000;

export type PendingConfirm = { action: 'CLEAR_CANVAS' | 'LISTEN'; expiresAt: number } | null;

export type AmbientCommand =
  | { kind: 'none' }
  /** The wake word alone: the next sentence is the command. */
  | { kind: 'wake' }
  | { kind: 'timer'; seconds: number; label: string }
  | { kind: 'attendance' }
  | { kind: 'spin_wheel' }
  | { kind: 'calculator' }
  | { kind: 'quiz' }
  | { kind: 'reset_viewport' }
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'add_page' }
  // The app.
  | { kind: 'open_screen'; screen: ScreenName }
  | { kind: 'close_screen' }
  | { kind: 'assistant'; open: boolean }
  | { kind: 'density'; on: boolean }
  | { kind: 'page'; dir: 'next' | 'prev' }
  | { kind: 'zoom'; dir: 'in' | 'out' }
  /** `mic`: switch the microphone off; otherwise stop what Trido is doing first. */
  | { kind: 'stop'; mic: boolean }
  | { kind: 'abort' }
  // The board. A `null` target means "this one": what the teacher last touched.
  | { kind: 'mark'; style: MarkStyle; target: string | null }
  | { kind: 'other' }
  | { kind: 'remove_marks' }
  | { kind: 'move'; target: string | null; direction: MoveDirection }
  | { kind: 'arrange' }
  | { kind: 'focus'; target: string | null }
  | { kind: 'lesson'; dir: 'next' | 'prev' }
  /** A destructive command was heard: ask for a spoken "ya" (pending is set on the result). */
  | { kind: 'confirm_request'; action: 'CLEAR_CANVAS' }
  /** The pending destructive command was confirmed in time. */
  | { kind: 'confirmed'; action: 'CLEAR_CANVAS' }
  /** The pending destructive command was explicitly cancelled. */
  | { kind: 'cancelled' }
  | { kind: 'ai'; prompt: string; chatText: string }
  /** Said to Trido but not a known phrase: the interpreter decides what it means. */
  | { kind: 'unknown'; prompt: string; chatText: string };

export interface ParseResult {
  command: AmbientCommand;
  /** The pending-confirmation state AFTER this utterance (store it back into your ref). */
  pending: PendingConfirm;
  hadWakeWord: boolean;
}

// Speech recognition does not know the name, so it writes what sounds close. Levels of trust:
/** Spellings of the name: anywhere in the first three words ("ok pak trido ..."). */
const NAME_ITSELF = 'trido|tri[\\s-]?do|tridho|tridoh|tridu|trydo|treedo|tredo';
/** Mishearings that are not words: at the start. */
const GARBLED = 'ndro|hadro|nedro|drido|tidro|adro|edro';
/** Real words: after "hai"/"ok", otherwise only for an exact command. */
const REAL_WORDS = 'hidro|hydro|idro|trio|tiro';
/**
 * What the owner's own browser writes for "Trido", and also a pupil's name: after "hai", or when
 * something is clearly asked for.
 */
const SOUNDS_LIKE_IT = 'ridho|rido';
/** Names a student may have: only ever for an exact command. */
const PEOPLE = 'hendro|indro|andro';

const GREETING = String.raw`(?:hey|hei|hai|hay|halo|hallo|okay|oke|ok)[,.!?\s]+`;
const wake = (start: string, words: string) =>
  new RegExp(String.raw`^\s*${start}(?:${words})(?![\p{L}\p{N}])[,.!?:;\s]*`, 'iu');

const SAYS_TRIDO = wake(String.raw`(?:[\p{L}]+[,.!?\s]+){0,2}?`, NAME_ITSELF);
const SURE = [SAYS_TRIDO, wake(`(?:${GREETING})?`, GARBLED), wake(GREETING, `${REAL_WORDS}|${SOUNDS_LIKE_IT}`)];
const ALMOST = wake('', SOUNDS_LIKE_IT);
// No "coba" or "tolong" in front: that is how a pupil is asked to do something.
const ASKS_FOR_SOMETHING = /^(?:buat|buatkan|gambar|gambarkan|jelaskan|terangkan|rangkum|ringkas|tambahkan|ubah|tampilkan|buka|cari|carikan|beri|berikan|kasih)(?![\p{L}\p{N}])/iu;
const MAYBE = wake(`(?:${GREETING})?`, `${REAL_WORDS}|${PEOPLE}`);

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

const OPEN = String.raw`(?:(?:buka|tampilkan|lihat|open|show)\s+)?`;
const SCREENS: [ScreenName, RegExp][] = [
  ['settings', re(`${OPEN}(?:pengaturan|setelan|settings)`)],
  ['export', re(`${OPEN}(?:ekspor(?:\\s+(?:dan|&)\\s+impor)?|export)`)],
  ['guide', re(`${OPEN}(?:panduan(?:\\s+guru)?|cara\\s+pakai|bantuan|guide|help)`)],
  ['history', re(`${OPEN}(?:riwayat(?:\\s+sesi)?|history)`)],
  ['share', re(`${OPEN}(?:bagikan(?:\\s+papan)?|share(?:\\s+(?:the\\s+)?board)?)`)],
];
const OPEN_ASSISTANT = re(String.raw`(?:buka|tampilkan|open|show)\s+(?:asisten|assistant|chat)`);
const CLOSE_ASSISTANT = re(String.raw`(?:tutup|close)\s+(?:asisten|assistant|chat)`);
const CLOSE_SCREEN = re(
  String.raw`(?:tutup|close)(?:\s+(?:ini|layar(?:\s+ini)?|pengaturan|ekspor|panduan|riwayat|settings|this))?|kembali\s+ke\s+papan|back\s+to\s+(?:the\s+)?board`
);
const DENSITY_OFF = re(String.raw`(?:matikan|nonaktifkan|turn\s+off)\s+(?:mode\s+kelas|class(?:room)?\s+mode)`);
const DENSITY_ON = re(String.raw`(?:(?:nyalakan|aktifkan|hidupkan|turn\s+on)\s+)?(?:mode\s+kelas|class(?:room)?\s+mode)`);
const PAGE_NEXT = re(String.raw`(?:ke\s+)?halaman\s+(?:berikutnya|selanjutnya)|next\s+page`);
const PAGE_PREV = re(String.raw`(?:ke\s+)?halaman\s+sebelumnya|previous\s+page`);
const ZOOM_IN = re(String.raw`(?:perbesar|zoom\s+in)(?:\s+(?:papan|layar|tampilan|kanvas))?`);
const ZOOM_OUT = re(String.raw`(?:perkecil|zoom\s+out)(?:\s+(?:papan|layar|tampilan|kanvas))?`);
const STOP_MIC = re(String.raw`(?:berhenti|stop)\s+(?:mendengar(?:kan|in)?|dengar(?:in)?|listening)`);
const STOP = re(String.raw`berhenti(?:kan)?|diam|stop`);
const ABORT = re(String.raw`batal|(?:gak|nggak|tidak)\s+jadi|cancel`);
const OTHER = re(String.raw`(?:bukan(?:\s+yang\s+itu|\s+itu)?[,\s]*)?yang\s+lain(?:nya)?|bukan\s+yang\s+itu|not\s+that\s+one|the\s+other\s+one`);
const REMOVE_MARKS = re(
  String.raw`(?:hapus|hilangkan|bersihkan|remove|clear)\s+(?:semua\s+|all\s+|the\s+)?(?:tanda(?:nya)?|lingkaran(?:nya)?|stabilo(?:nya)?|sorotan(?:nya)?|garis\s+bawah(?:nya)?|marks?|highlights?)`
);
const MARKS: [MarkStyle, RegExp][] = [
  ['underline', /^(?:garis\s*bawah(?:i|in)?|garisin|garisi|underline)(?![\p{L}\p{N}])(.*)$/iu],
  ['circle', /^(?:lingkari|lingkarin|lingkarkan|circle)(?![\p{L}\p{N}])(.*)$/iu],
  ['highlight', /^(?:stabilo(?:in)?|sorot(?:i|in)?|tandai|highlight)(?![\p{L}\p{N}])(.*)$/iu],
];
const MOVE = /^(?:geser(?:kan|in)?|pindah(?:kan|in)?|move)(?![\p{L}\p{N}])(.*?)\s*(?:(?:ke|to(?:\s+the)?)\s+)?(kiri|kanan|atas|bawah|tengah|left|right|up|down|center)$/iu;
const DIRECTIONS: Record<string, MoveDirection> = {
  kiri: 'left', left: 'left', kanan: 'right', right: 'right', atas: 'up', up: 'up',
  bawah: 'down', down: 'down', tengah: 'center', center: 'center',
};
const ARRANGE = re(
  String.raw`(?:rapikan|rapihkan|rapiin)(?:\s+(?:papan(?:nya)?|kartu(?:nya)?|semua(?:nya)?|semua\s+kartu))?|(?:atur|susun|tata|organisir)(?:\s+ulang)?\s+(?:papan(?:nya)?|kartu(?:nya)?|semua(?:nya)?|semua\s+kartu)|(?:tidy(?:\s+up)?|arrange|organi[sz]e)(?:\s+(?:the\s+)?(?:board|cards))?`
);
const FOCUS = /^(?:fokus(?:kan)?(?:\s+(?:ke|pada))?|perbesar|focus(?:\s+on)?)\s+(.+)$/iu;
const LESSON_NEXT = re(String.raw`lanjut(?:kan|in)?|selanjutnya|berikutnya|next(?:\s+step)?|continue`);
const LESSON_PREV = re(String.raw`kembali|sebelumnya|mundur|back|previous`);

/** Words that point at "the thing I mean" instead of naming it. */
const THIS_ONE = /^(?:ini|itu|this(?:\s+one)?|that(?:\s+one)?|it|nya|yang\s+ini|kartu(?:nya|\s+ini|\s+itu)?|this\s+card|yang\s+(?:aku|saya|ku)\s*tunjuk(?:kan)?|yang\s+ditunjuk)$/i;

function asTarget(raw: string): string | null {
  const words = raw.replace(/^[\s,:]+|[\s,.!?]+$/g, '')
    .replace(/^(?:(?:bagian|tulisan|kata|kalimat|di|pada|the)\s+)+/i, '');
  return !words || THIS_ONE.test(words) ? null : words;
}

const AI_KEYWORDS = /(?:peta\s+konsep|mindmap|diagram|kuis|quiz)/i;
const AI_VERBS = /^(?:siapkan|buat|buatkan|gambar|gambarkan|jelaskan|terangkan|ubah|edit|perbarui|tambahkan|rangkum|ringkas|apa|mengapa|kenapa|bagaimana|siapa|create|draw|explain|modify|update|what|how|why)(?![\p{L}\p{N}])/iu;

const cleanPhrase = (phrase: string): string => {
  let out = phrase.trim();
  let prev = '';
  while (prev !== out) {
    prev = out;
    out = out.replace(POLITE_PREFIX, '').replace(POLITE_SUFFIX, '').trim();
  }
  return out;
};

const commandIn = (words: string): AmbientCommand =>
  matchCommand(cleanPhrase(normalizeSpokenNumbers(words.toLowerCase())));

/**
 * A fixed command said as at least two words. Single words ("lanjut", "berhenti") and clearing the
 * board are everyday things to say to a pupil, so they are not enough on their own.
 */
function isClearCommand(words: string): boolean {
  const { kind } = commandIn(words);
  return words.trim().split(/\s+/).length > 1 && kind !== 'none' && kind !== 'confirm_request';
}

/** Strips the wake word (and greeting fillers before it). Returns null if the utterance has no wake word. */
export function stripWakeWord(text: string): string | null {
  const sure = SURE.map((pattern) => pattern.exec(text)).find(Boolean);
  if (sure) return text.slice(sure[0].length).trim();
  const almost = ALMOST.exec(text);
  if (almost) {
    const rest = text.slice(almost[0].length).trim();
    const asks = rest.split(/\s+/).length > 1 && ASKS_FOR_SOMETHING.test(rest);
    return asks || isClearCommand(rest) ? rest : null;
  }
  const maybe = MAYBE.exec(text);
  if (!maybe) return null;
  const rest = text.slice(maybe[0].length).trim();
  return isClearCommand(rest) ? rest : null;
}

export function hasWakeWord(text: string): boolean {
  return stripWakeWord(text) !== null;
}

/** The name itself was recognised: used to pick among the browser's guesses. */
export function saysTrido(text: string): boolean {
  return SAYS_TRIDO.test(text);
}


function matchBoardAndApp(phrase: string): AmbientCommand {
  if (CLOSE_ASSISTANT.test(phrase)) return { kind: 'assistant', open: false };
  if (OPEN_ASSISTANT.test(phrase)) return { kind: 'assistant', open: true };
  if (CLOSE_SCREEN.test(phrase)) return { kind: 'close_screen' };
  const screen = SCREENS.find(([, pattern]) => pattern.test(phrase));
  if (screen) return { kind: 'open_screen', screen: screen[0] };
  if (DENSITY_OFF.test(phrase)) return { kind: 'density', on: false };
  if (DENSITY_ON.test(phrase)) return { kind: 'density', on: true };
  if (PAGE_NEXT.test(phrase)) return { kind: 'page', dir: 'next' };
  if (PAGE_PREV.test(phrase)) return { kind: 'page', dir: 'prev' };
  if (ZOOM_IN.test(phrase)) return { kind: 'zoom', dir: 'in' };
  if (ZOOM_OUT.test(phrase)) return { kind: 'zoom', dir: 'out' };
  if (STOP_MIC.test(phrase)) return { kind: 'stop', mic: true };
  if (STOP.test(phrase)) return { kind: 'stop', mic: false };
  if (ABORT.test(phrase)) return { kind: 'abort' };
  if (OTHER.test(phrase)) return { kind: 'other' };
  if (REMOVE_MARKS.test(phrase)) return { kind: 'remove_marks' };
  const bare = phrase.replace(/[.!?]+$/, '').trim();
  for (const [style, pattern] of MARKS) {
    const mark = pattern.exec(bare);
    if (mark) return { kind: 'mark', style, target: asTarget(mark[1]) };
  }
  const move = MOVE.exec(bare);
  if (move) return { kind: 'move', target: asTarget(move[1]), direction: DIRECTIONS[move[2].toLowerCase()] };
  if (ARRANGE.test(phrase)) return { kind: 'arrange' };
  const focus = FOCUS.exec(bare);
  if (focus) return { kind: 'focus', target: asTarget(focus[1]) };
  if (LESSON_NEXT.test(phrase)) return { kind: 'lesson', dir: 'next' };
  if (LESSON_PREV.test(phrase)) return { kind: 'lesson', dir: 'prev' };
  return { kind: 'none' };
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
  return matchBoardAndApp(phrase);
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

  // An expired confirmation or wait is simply gone.
  const live: PendingConfirm = pending && now <= pending.expiresAt ? pending : null;
  const waiting = live?.action === 'LISTEN';
  const confirm = live && !waiting ? live : null;

  const restNormalized = stripWakeWord(normalized);
  const restOriginal = stripWakeWord(original);
  const hadWake = restNormalized !== null;

  // 1. Awaiting a spoken confirmation: "ya" confirms (wake word optional), "tidak/batal" cancels.
  if (confirm) {
    const candidate = cleanPhraseForConfirm(hadWake ? restNormalized! : normalized);
    if (CONFIRM_YES.test(candidate)) {
      return { command: { kind: 'confirmed', action: 'CLEAR_CANVAS' }, pending: null, hadWakeWord: hadWake };
    }
    if (CONFIRM_NO.test(candidate)) {
      return { command: { kind: 'cancelled' }, pending: null, hadWakeWord: hadWake };
    }
    if (!hadWake) {
      // Background chatter neither confirms nor cancels; the confirmation just expires after 8 seconds.
      return { command: { kind: 'none' }, pending: confirm, hadWakeWord: false };
    }
    // A new wake-word command replaces (and thereby cancels) the pending confirmation: fall through.
  }

  // 2. No wake word -> never act (this is the core B4 protection), unless it was just said alone.
  if (!hadWake && !waiting) return { command: { kind: 'none' }, pending: live, hadWakeWord: false };

  const phrase = cleanPhrase(hadWake ? restNormalized! : normalized);
  const said = hadWake ? restOriginal || '' : original;
  if (hadWake && !phrase) {
    return { command: { kind: 'wake' }, pending: { action: 'LISTEN', expiresAt: now + LISTEN_WINDOW_MS }, hadWakeWord: true };
  }
  const command = matchCommand(phrase);

  if (command.kind === 'confirm_request') {
    return {
      command,
      pending: { action: command.action, expiresAt: now + CONFIRM_WINDOW_MS },
      hadWakeWord: hadWake
    };
  }
  if (command.kind !== 'none') {
    // Targets are looked up in the board's own words, so keep "dua" as "dua", not "2".
    if (command.kind === 'mark' || command.kind === 'move' || command.kind === 'focus') {
      const spoken = matchCommand(cleanPhrase(said.toLowerCase()));
      if (spoken.kind === command.kind) return { command: spoken, pending: null, hadWakeWord: hadWake };
    }
    return { command, pending: null, hadWakeWord: hadWake };
  }

  // 3. Free-form, only after the wake word: a clear request for content goes to the assistant,
  //    anything else to the interpreter.
  if (phrase.length > 2) {
    const chatText = cleanPhrase(said || phrase);
    const kind = AI_VERBS.test(phrase) || AI_KEYWORDS.test(phrase) ? 'ai' : 'unknown';
    return { command: { kind, prompt: phrase, chatText }, pending: null, hadWakeWord: hadWake };
  }

  return { command: { kind: 'none' }, pending: hadWake ? null : live, hadWakeWord: hadWake };
}

function cleanPhraseForConfirm(phrase: string): string {
  return phrase.trim().replace(/[,;:]+\s*$/, '').trim();
}
