import type { QuizAnswerValue, QuizControlAction } from '../types';
import { readStoredNickname, readStoredStudentId, useStudentQuizStore } from './studentQuizStore';

/**
 * Module-level bridge between `useSocketSync` (which owns the socket) and quiz UI that lives deep in the tree
 * (host widgets inside DomOverlay portals, the student panel). The hook registers a transport while its socket exists.
 */
export interface QuizTransport {
  roomId: string;
  isConnected: () => boolean;
  studentJoin: (nickname: string, studentId?: string) => boolean;
  answer: (widgetId: string, questionId: string, answer: QuizAnswerValue) => boolean;
  control: (
    widgetId: string,
    action: QuizControlAction,
    extra?: { correct?: Record<string, QuizAnswerValue>; explanations?: Record<string, string> }
  ) => boolean;
  requestResults: (widgetId?: string) => boolean;
}

let transport: QuizTransport | null = null;

/** Returns an unregister function (a no-op if another transport replaced this one meanwhile). */
export const registerQuizTransport = (t: QuizTransport): (() => void) => {
  transport = t;
  return () => { if (transport === t) transport = null; };
};

export const hasQuizTransport = (): boolean => transport !== null && transport.isConnected();

export const emitStudentJoin = (nickname: string, studentId?: string): boolean =>
  !!transport && transport.isConnected() && transport.studentJoin(nickname, studentId);

export const emitQuizAnswer = (widgetId: string, questionId: string, answer: QuizAnswerValue): boolean =>
  !!transport && transport.isConnected() && transport.answer(widgetId, questionId, answer);

export const emitQuizControl: QuizTransport['control'] = (widgetId, action, extra) =>
  !!transport && transport.isConnected() && transport.control(widgetId, action, extra);

export const requestQuizResults = (widgetId?: string): boolean =>
  !!transport && transport.isConnected() && transport.requestResults(widgetId);

/** Student flow: record the answer locally as "sending", emit it, and flag it as offline when there is no connection. */
export const submitStudentAnswer = (widgetId: string, questionId: string, answer: QuizAnswerValue): boolean => {
  const store = useStudentQuizStore.getState();
  store.setLocalAnswer(widgetId, questionId, answer);
  const sent = emitQuizAnswer(widgetId, questionId, answer);
  if (!sent) store.markAnswer(widgetId, questionId, 'rejected', 'offline');
  return sent;
};

/** Student flow: validate/emit the join. Returns false when there is no connection. */
export const joinAsStudent = (nickname: string): boolean => {
  const store = useStudentQuizStore.getState();
  store.beginJoin(nickname);
  // Resume the previous identity only when the student keeps the nickname they joined with in this tab session.
  const resumeId = transport && nickname === readStoredNickname() ? readStoredStudentId(transport.roomId) : undefined;
  const sent = emitStudentJoin(nickname, resumeId);
  if (!sent) store.onJoinError('offline');
  return sent;
};
