import { create } from 'zustand';
import type { QuizAnswerValue } from '../types';

/**
 * Student-side state (viewer role): nickname/join status, the student's own answers with their ack state, per-widget
 * lock/reveal state, and revealed answer keys. Nothing here ever contains another student's data.
 */

export type JoinStatus = 'idle' | 'joining' | 'joined' | 'error';
export type AnswerStatus = 'sending' | 'accepted' | 'rejected';

export interface LocalAnswer {
  answer: QuizAnswerValue;
  status: AnswerStatus;
  reason?: string;
}

export interface WidgetQuizState { locked: boolean; revealed: boolean; epoch: number }
export interface RevealData { correct: Record<string, QuizAnswerValue>; explanations?: Record<string, string> }

/** Last notable event: drives the aria-live status line ("Jawaban terkirim"). `seq` makes repeats re-announce. */
export interface QuizEvent {
  seq: number;
  type: 'accepted' | 'rejected' | 'locked' | 'unlocked' | 'revealed' | 'reset';
  widgetId: string;
  questionId?: string;
  reason?: string;
}

interface StudentQuizState {
  nickname: string;
  studentId: string | null;
  joinStatus: JoinStatus;
  joinError: string | null;
  /** The student chose "only watch" for this session. */
  dismissed: boolean;
  answers: Record<string, Record<string, LocalAnswer>>;
  widgets: Record<string, WidgetQuizState>;
  reveals: Record<string, RevealData>;
  lastEvent: QuizEvent | null;

  beginJoin: (nickname: string) => void;
  onJoinAck: (payload: { studentId: string; nickname: string }) => void;
  onJoinError: (code: string) => void;
  dismiss: () => void;
  reopen: () => void;
  setLocalAnswer: (widgetId: string, questionId: string, answer: QuizAnswerValue) => void;
  markAnswer: (widgetId: string, questionId: string, status: AnswerStatus, reason?: string) => void;
  onAnswerAck: (payload: { widgetId: string; questionId: string; accepted: boolean; reason?: string }) => void;
  onQuizState: (payload: { widgetId: string; locked: boolean; revealed: boolean; epoch: number }) => void;
  onReveal: (payload: { widgetId: string; correct: Record<string, QuizAnswerValue>; explanations?: Record<string, string> }) => void;
  /** Answers that were sent but never acknowledged (e.g. connection dropped): re-sent after a reconnect. */
  pendingAnswers: () => Array<{ widgetId: string; questionId: string; answer: QuizAnswerValue }>;
  reset: () => void;
}

// ── sessionStorage persistence (nickname once per tab session; student id per room for resuming) ──────────────
const NICK_KEY = 'trido_student_nickname';
const idKey = (roomId: string) => `trido_student_id_${roomId}`;

const safeGet = (key: string): string | null => {
  try { return sessionStorage.getItem(key); } catch { return null; }
};
const safeSet = (key: string, value: string) => {
  try { sessionStorage.setItem(key, value); } catch { /* storage unavailable: still works for this page */ }
};
const safeRemove = (key: string) => {
  try { sessionStorage.removeItem(key); } catch { /* ignore */ }
};

export const readStoredNickname = (): string => safeGet(NICK_KEY) ?? '';
export const storeNickname = (nickname: string) => safeSet(NICK_KEY, nickname);
export const readStoredStudentId = (roomId: string): string | undefined => safeGet(idKey(roomId)) ?? undefined;
export const storeStudentId = (roomId: string, studentId: string) => safeSet(idKey(roomId), studentId);
export const clearStoredStudent = (roomId: string) => { safeRemove(NICK_KEY); safeRemove(idKey(roomId)); };

// A student's own answers survive a reload (the server keeps and grades them, so the UI must show them too).
const answersKey = (studentId: string) => `trido_student_answers_${studentId}`;
const loadStoredAnswers = (studentId: string): Record<string, Record<string, LocalAnswer>> => {
  try {
    const parsed = JSON.parse(safeGet(answersKey(studentId)) ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
};
const persistAnswers = (studentId: string | null, answers: Record<string, Record<string, LocalAnswer>>) => {
  if (!studentId) return;
  const keep: Record<string, Record<string, LocalAnswer>> = {};
  for (const [w, byQ] of Object.entries(answers)) {
    for (const [q, a] of Object.entries(byQ)) if (a.status !== 'rejected') (keep[w] ??= {})[q] = a;
  }
  safeSet(answersKey(studentId), JSON.stringify(keep));
};

let eventSeq = 0;
const makeEvent = (e: Omit<QuizEvent, 'seq'>): QuizEvent => ({ ...e, seq: ++eventSeq });

const initial = () => ({
  nickname: '',
  studentId: null as string | null,
  joinStatus: 'idle' as JoinStatus,
  joinError: null as string | null,
  dismissed: false,
  answers: {} as Record<string, Record<string, LocalAnswer>>,
  widgets: {} as Record<string, WidgetQuizState>,
  reveals: {} as Record<string, RevealData>,
  lastEvent: null as QuizEvent | null,
});

export const useStudentQuizStore = create<StudentQuizState>((set, get) => ({
  ...initial(),

  beginJoin: (nickname) => set({ nickname, joinStatus: 'joining', joinError: null, dismissed: false }),

  onJoinAck: ({ studentId, nickname }) => {
    storeNickname(nickname);
    // Resume: bring back what this student already answered (unacknowledged ones are re-sent by pendingAnswers).
    const restored = loadStoredAnswers(studentId);
    set((s) => ({
      studentId, nickname, joinStatus: 'joined', joinError: null,
      answers: Object.keys(s.answers).length ? s.answers : restored,
    }));
  },

  onJoinError: (code) => set((s) => (s.joinStatus === 'joined' ? s : { joinStatus: 'error', joinError: code })),

  dismiss: () => set({ dismissed: true }),
  reopen: () => set((s) => ({ dismissed: false, joinStatus: s.joinStatus === 'joined' ? 'joined' : 'idle', joinError: null })),

  setLocalAnswer: (widgetId, questionId, answer) => set((s) => {
    const answers = {
      ...s.answers,
      [widgetId]: { ...s.answers[widgetId], [questionId]: { answer, status: 'sending' as const } },
    };
    persistAnswers(s.studentId, answers);
    return { answers };
  }),

  markAnswer: (widgetId, questionId, status, reason) => set((s) => {
    const current = s.answers[widgetId]?.[questionId];
    if (!current) return s;
    const answers = { ...s.answers, [widgetId]: { ...s.answers[widgetId], [questionId]: { ...current, status, reason } } };
    persistAnswers(s.studentId, answers);
    return {
      answers,
      lastEvent: status === 'sending' ? s.lastEvent : makeEvent({ type: status === 'accepted' ? 'accepted' : 'rejected', widgetId, questionId, reason }),
    };
  }),

  onAnswerAck: ({ widgetId, questionId, accepted, reason }) => {
    get().markAnswer(widgetId, questionId, accepted ? 'accepted' : 'rejected', accepted ? undefined : reason);
  },

  onQuizState: ({ widgetId, locked, revealed, epoch }) => set((s) => {
    // The server only sends quiz-state for widgets that already have state, so the FIRST state a student
    // sees may already be a lock or a reset. Compare against the implicit initial state, not "nothing".
    const prev: WidgetQuizState = s.widgets[widgetId] ?? { locked: false, revealed: false, epoch: 0 };
    const next: WidgetQuizState = { locked, revealed, epoch };
    const wasReset = epoch > prev.epoch;
    const answers = wasReset ? omit(s.answers, widgetId) : s.answers;
    if (wasReset) persistAnswers(s.studentId, answers);
    const reveals = wasReset || !revealed ? omit(s.reveals, widgetId) : s.reveals;
    const type: QuizEvent['type'] = wasReset ? 'reset' : revealed ? 'revealed' : locked ? 'locked' : 'unlocked';
    const changed = prev.locked !== locked || prev.revealed !== revealed || wasReset;
    return {
      widgets: { ...s.widgets, [widgetId]: next },
      answers,
      reveals,
      lastEvent: changed ? makeEvent({ type, widgetId }) : s.lastEvent,
    };
  }),

  // The server sends `quiz-reveal` right before the matching `quiz-state`, so announce the reveal here.
  onReveal: ({ widgetId, correct, explanations }) => set((s) => ({
    reveals: { ...s.reveals, [widgetId]: { correct, explanations } },
    widgets: { ...s.widgets, [widgetId]: { locked: true, revealed: true, epoch: s.widgets[widgetId]?.epoch ?? 0 } },
    lastEvent: s.widgets[widgetId]?.revealed ? s.lastEvent : makeEvent({ type: 'revealed', widgetId }),
  })),

  pendingAnswers: () => {
    const out: Array<{ widgetId: string; questionId: string; answer: QuizAnswerValue }> = [];
    const { answers, widgets } = get();
    for (const [widgetId, byQuestion] of Object.entries(answers)) {
      if (widgets[widgetId]?.locked) continue;
      for (const [questionId, a] of Object.entries(byQuestion)) {
        if (a.status === 'sending' || (a.status === 'rejected' && a.reason === 'offline')) out.push({ widgetId, questionId, answer: a.answer });
      }
    }
    return out;
  },

  reset: () => set(initial()),
}));

function omit<T>(obj: Record<string, T>, key: string): Record<string, T> {
  if (!(key in obj)) return obj;
  const { [key]: _removed, ...rest } = obj;
  return rest;
}
