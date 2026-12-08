import type { SupportedLanguage } from '../../types';

/**
 * UI strings for Student mode (id/en). `utils/translations.ts` is intentionally untouched:
 * every language other than Indonesian falls back to English here.
 */
export interface StudentStrings {
  joinTitle: string;
  joinDesc: string;
  nicknameLabel: string;
  nicknamePlaceholder: string;
  joinButton: string;
  joining: string;
  watchOnly: string;
  joinPill: string;
  joinErrors: Record<string, string>;
  panelTitle: string;
  panelOpen: string;
  panelClose: string;
  joinedAs: string;
  noQuizzes: string;
  question: string;
  trueLabel: string;
  falseLabel: string;
  essayPlaceholder: string;
  charsLeft: string;
  submit: string;
  resubmit: string;
  matchChoose: string;
  matchHint: string;
  sending: string;
  sent: string;
  failed: string;
  rejectReasons: Record<string, string>;
  lockedNote: string;
  verdictCorrect: string;
  verdictWrong: string;
  verdictUngraded: string;
  verdictNoAnswer: string;
  correctAnswerIs: string;
  yourChoice: string;
  explanation: string;
  eventLocked: string;
  eventUnlocked: string;
  eventRevealed: string;
  eventReset: string;
  generalQuiz: string;
  statusOnline: string;
}

const id: StudentStrings = {
  joinTitle: 'Gabung Kuis',
  joinDesc: 'Masukkan nama panggilanmu agar jawabanmu tercatat oleh guru.',
  nicknameLabel: 'Nama panggilan',
  nicknamePlaceholder: 'mis. Budi',
  joinButton: 'Gabung',
  joining: 'Menyambung…',
  watchOnly: 'Hanya menonton',
  joinPill: 'Gabung kuis',
  joinErrors: {
    invalid_nickname: 'Nama panggilan harus 1–24 karakter.',
    room_full: 'Kelas sudah penuh. Hubungi gurumu.',
    not_in_room: 'Belum tersambung ke kelas. Coba lagi sebentar.',
    rate_limited: 'Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.',
    host_cannot_join: 'Perangkat ini adalah perangkat guru.',
    offline: 'Belum tersambung ke papan. Periksa jaringanmu lalu coba lagi.',
    generic: 'Gagal bergabung. Coba lagi.',
  },
  panelTitle: 'Kuis',
  panelOpen: 'Buka panel kuis',
  panelClose: 'Tutup panel kuis',
  joinedAs: 'Masuk sebagai {name}',
  noQuizzes: 'Belum ada kuis di papan. Panel ini akan terisi saat guru menampilkan kuis.',
  question: 'Soal {n}',
  trueLabel: 'Benar',
  falseLabel: 'Salah',
  essayPlaceholder: 'Tulis jawabanmu di sini…',
  charsLeft: 'Sisa {n} karakter',
  submit: 'Kirim jawaban',
  resubmit: 'Perbarui jawaban',
  matchChoose: '— Pilih pasangan —',
  matchHint: 'Pilih pasangan yang tepat untuk setiap istilah.',
  sending: 'Mengirim…',
  sent: 'Jawaban terkirim',
  failed: 'Gagal mengirim',
  rejectReasons: {
    locked: 'Soal dikunci oleh guru.',
    rate_limited: 'Terlalu cepat. Coba lagi sebentar.',
    offline: 'Tidak tersambung. Jawabanmu akan dikirim ulang saat tersambung.',
    not_joined: 'Kamu belum bergabung.',
    unknown_widget: 'Kuis ini sudah tidak tersedia.',
    unknown_question: 'Soal ini sudah tidak tersedia.',
    invalid_answer: 'Jawaban tidak valid.',
    limit: 'Server sedang penuh.',
  },
  lockedNote: 'Dikunci oleh guru — jawaban tidak dapat diubah.',
  verdictCorrect: 'Benar',
  verdictWrong: 'Kurang tepat',
  verdictUngraded: 'Menunggu penilaian guru',
  verdictNoAnswer: 'Kamu belum menjawab',
  correctAnswerIs: 'Jawaban benar:',
  yourChoice: 'Pilihanmu',
  explanation: 'Pembahasan:',
  eventLocked: 'Guru mengunci kuis',
  eventUnlocked: 'Guru membuka kuis kembali',
  eventRevealed: 'Guru menampilkan jawaban',
  eventReset: 'Guru mengatur ulang kuis',
  generalQuiz: 'Kuis',
  statusOnline: 'Tersambung',
};

const en: StudentStrings = {
  joinTitle: 'Join the quiz',
  joinDesc: 'Enter a nickname so your teacher can record your answers.',
  nicknameLabel: 'Nickname',
  nicknamePlaceholder: 'e.g. Sam',
  joinButton: 'Join',
  joining: 'Connecting…',
  watchOnly: 'Just watch',
  joinPill: 'Join the quiz',
  joinErrors: {
    invalid_nickname: 'Nickname must be 1–24 characters.',
    room_full: 'The class is full. Ask your teacher.',
    not_in_room: 'Not connected to the class yet. Try again in a moment.',
    rate_limited: 'Too many attempts. Wait a moment and try again.',
    host_cannot_join: 'This device is the teacher device.',
    offline: 'Not connected to the board. Check your network and try again.',
    generic: 'Could not join. Please try again.',
  },
  panelTitle: 'Quiz',
  panelOpen: 'Open quiz panel',
  panelClose: 'Close quiz panel',
  joinedAs: 'Joined as {name}',
  noQuizzes: 'No quiz on the board yet. This panel fills in when your teacher shows one.',
  question: 'Question {n}',
  trueLabel: 'True',
  falseLabel: 'False',
  essayPlaceholder: 'Write your answer here…',
  charsLeft: '{n} characters left',
  submit: 'Submit answer',
  resubmit: 'Update answer',
  matchChoose: '— Choose a match —',
  matchHint: 'Pick the right match for every term.',
  sending: 'Sending…',
  sent: 'Answer sent',
  failed: 'Could not send',
  rejectReasons: {
    locked: 'The teacher locked this question.',
    rate_limited: 'Too fast. Try again in a moment.',
    offline: 'Not connected. Your answer will be re-sent when you reconnect.',
    not_joined: 'You have not joined yet.',
    unknown_widget: 'This quiz is no longer available.',
    unknown_question: 'This question is no longer available.',
    invalid_answer: 'Invalid answer.',
    limit: 'The server is full.',
  },
  lockedNote: 'Locked by the teacher — answers can no longer change.',
  verdictCorrect: 'Correct',
  verdictWrong: 'Not quite',
  verdictUngraded: 'Waiting for the teacher to grade',
  verdictNoAnswer: 'You did not answer',
  correctAnswerIs: 'Correct answer:',
  yourChoice: 'Your choice',
  explanation: 'Explanation:',
  eventLocked: 'The teacher locked the quiz',
  eventUnlocked: 'The teacher reopened the quiz',
  eventRevealed: 'The teacher revealed the answers',
  eventReset: 'The teacher reset the quiz',
  generalQuiz: 'Quiz',
  statusOnline: 'Connected',
};

export const STUDENT_STRINGS: Record<'id' | 'en', StudentStrings> = { id, en };

/** Indonesian for `id`, English for every other language. */
export const getStudentStrings = (language?: SupportedLanguage | string): StudentStrings => {
  const code = typeof language === 'string' ? language.toLowerCase().slice(0, 2) : 'id';
  return code === 'id' || !language ? id : en;
};

export const fmt = (template: string, vars: Record<string, string | number>): string =>
  template.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
