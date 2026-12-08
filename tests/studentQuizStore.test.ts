import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearStoredStudent, readStoredNickname, readStoredStudentId, storeStudentId, useStudentQuizStore
} from '../stores/studentQuizStore';
import { useQuizResultsStore } from '../stores/quizResultsStore';
import {
  emitQuizAnswer, emitQuizControl, emitStudentJoin, hasQuizTransport, joinAsStudent, registerQuizTransport,
  requestQuizResults, submitStudentAnswer, type QuizTransport
} from '../stores/quizSocketBridge';
import { selectQuizWidgets } from '../components/student/quizWidgets';
import { fmt, getStudentStrings } from '../components/student/strings';
import { buildQuizResultsCsv, buildStudentRows, csvFilename, percent } from '../components/quiz/quizResultsUtils';
import { redactQuizConfigForViewers } from '../server/quizRedact';
import type { QuizResultsPayload } from '../types';

const fakeTransport = (overrides: Partial<QuizTransport> = {}) => {
  const calls: Array<[string, ...unknown[]]> = [];
  const t: QuizTransport = {
    roomId: 'room-1',
    isConnected: () => true,
    studentJoin: (...a) => { calls.push(['join', ...a]); return true; },
    answer: (...a) => { calls.push(['answer', ...a]); return true; },
    control: (...a) => { calls.push(['control', ...a]); return true; },
    requestResults: (...a) => { calls.push(['results', ...a]); return true; },
    ...overrides,
  };
  return { t, calls };
};

beforeEach(() => {
  sessionStorage.clear();
  useStudentQuizStore.getState().reset();
  useQuizResultsStore.getState().reset();
  useQuizResultsStore.getState().setHostReady(false, '');
});

describe('studentQuizStore', () => {
  it('walks idle -> joining -> joined and persists the nickname + id for the tab session', () => {
    const s = useStudentQuizStore.getState();
    s.beginJoin('Budi');
    expect(useStudentQuizStore.getState()).toMatchObject({ joinStatus: 'joining', nickname: 'Budi' });
    useStudentQuizStore.getState().onJoinAck({ studentId: 'abc', nickname: 'Budi#2' });
    expect(useStudentQuizStore.getState()).toMatchObject({ joinStatus: 'joined', nickname: 'Budi#2', studentId: 'abc' });
    expect(readStoredNickname()).toBe('Budi#2');
    storeStudentId('room-1', 'abc');
    expect(readStoredStudentId('room-1')).toBe('abc');
    expect(readStoredStudentId('room-2')).toBeUndefined();
    clearStoredStudent('room-1');
    expect(readStoredNickname()).toBe('');
  });

  it('join errors surface once, and never downgrade an already joined student', () => {
    useStudentQuizStore.getState().beginJoin('X');
    useStudentQuizStore.getState().onJoinError('room_full');
    expect(useStudentQuizStore.getState()).toMatchObject({ joinStatus: 'error', joinError: 'room_full' });
    useStudentQuizStore.getState().onJoinAck({ studentId: 'id1', nickname: 'X' });
    useStudentQuizStore.getState().onJoinError('rate_limited');
    expect(useStudentQuizStore.getState().joinStatus).toBe('joined');
  });

  it('dismiss / reopen toggles the "just watch" mode', () => {
    useStudentQuizStore.getState().dismiss();
    expect(useStudentQuizStore.getState().dismissed).toBe(true);
    useStudentQuizStore.getState().reopen();
    expect(useStudentQuizStore.getState()).toMatchObject({ dismissed: false, joinStatus: 'idle' });
  });

  it('tracks an answer from sending to accepted/rejected and records the last event', () => {
    const s = () => useStudentQuizStore.getState();
    s().setLocalAnswer('w', 'q0', '1');
    expect(s().answers.w.q0).toEqual({ answer: '1', status: 'sending' });
    s().onAnswerAck({ widgetId: 'w', questionId: 'q0', accepted: true });
    expect(s().answers.w.q0.status).toBe('accepted');
    expect(s().lastEvent).toMatchObject({ type: 'accepted', widgetId: 'w' });
    const seq = s().lastEvent!.seq;
    s().setLocalAnswer('w', 'q0', '2');
    s().onAnswerAck({ widgetId: 'w', questionId: 'q0', accepted: false, reason: 'locked' });
    expect(s().answers.w.q0).toMatchObject({ answer: '2', status: 'rejected', reason: 'locked' });
    expect(s().lastEvent!.seq).toBeGreaterThan(seq);
    // an ack for something we never answered is ignored
    s().onAnswerAck({ widgetId: 'zzz', questionId: 'q9', accepted: true });
    expect(s().answers.zzz).toBeUndefined();
  });

  it('applies lock/reveal state, keeps reveal data and drops local answers on a teacher reset (epoch bump)', () => {
    const s = () => useStudentQuizStore.getState();
    s().onQuizState({ widgetId: 'w', locked: false, revealed: false, epoch: 0 });
    s().setLocalAnswer('w', 'q0', 'true');
    s().onQuizState({ widgetId: 'w', locked: true, revealed: false, epoch: 0 });
    expect(s().widgets.w).toEqual({ locked: true, revealed: false, epoch: 0 });
    expect(s().lastEvent).toMatchObject({ type: 'locked' });
    s().onReveal({ widgetId: 'w', correct: { q0: 'true' }, explanations: { q0: 'karena' } });
    s().onQuizState({ widgetId: 'w', locked: true, revealed: true, epoch: 0 });
    expect(s().reveals.w).toEqual({ correct: { q0: 'true' }, explanations: { q0: 'karena' } });
    expect(s().answers.w.q0.answer).toBe('true');
    s().onQuizState({ widgetId: 'w', locked: false, revealed: false, epoch: 1 });
    expect(s().answers.w).toBeUndefined();
    expect(s().reveals.w).toBeUndefined();
    expect(s().lastEvent).toMatchObject({ type: 'reset' });
  });

  it('lists unacknowledged answers for re-sending after a reconnect (but not for locked widgets)', () => {
    const s = () => useStudentQuizStore.getState();
    s().setLocalAnswer('a', 'q0', '1');
    s().setLocalAnswer('b', 'q0', '2');
    s().setLocalAnswer('c', 'q0', '3');
    s().markAnswer('c', 'q0', 'accepted');
    s().onQuizState({ widgetId: 'b', locked: true, revealed: false, epoch: 0 });
    s().setLocalAnswer('d', 'q0', 'x');
    s().markAnswer('d', 'q0', 'rejected', 'offline');
    expect(s().pendingAnswers().map(p => p.widgetId).sort()).toEqual(['a', 'd']);
  });
});

describe('quizSocketBridge', () => {
  it('does nothing without a transport and reports failure', () => {
    expect(hasQuizTransport()).toBe(false);
    expect(emitStudentJoin('A')).toBe(false);
    expect(emitQuizAnswer('w', 'q0', '1')).toBe(false);
    expect(emitQuizControl('w', 'lock')).toBe(false);
    expect(requestQuizResults('w')).toBe(false);
  });

  it('forwards to the registered transport and unregisters cleanly (a newer transport is not unregistered by an old one)', () => {
    const a = fakeTransport();
    const offA = registerQuizTransport(a.t);
    expect(hasQuizTransport()).toBe(true);
    emitStudentJoin('Budi', 'sid');
    emitQuizAnswer('w', 'q0', '2');
    emitQuizControl('w', 'reveal', { correct: { q0: '2' } });
    requestQuizResults();
    expect(a.calls).toEqual([
      ['join', 'Budi', 'sid'], ['answer', 'w', 'q0', '2'], ['control', 'w', 'reveal', { correct: { q0: '2' } }], ['results', undefined],
    ]);
    const b = fakeTransport();
    const offB = registerQuizTransport(b.t);
    offA(); // stale unregister must not remove B
    expect(hasQuizTransport()).toBe(true);
    offB();
    expect(hasQuizTransport()).toBe(false);
  });

  it('a disconnected transport reports failure', () => {
    const t = fakeTransport({ isConnected: () => false });
    const off = registerQuizTransport(t.t);
    expect(emitQuizAnswer('w', 'q0', '1')).toBe(false);
    expect(t.calls).toEqual([]);
    off();
  });

  it('submitStudentAnswer stores the answer as "sending" and flags offline when it cannot be sent', () => {
    expect(submitStudentAnswer('w', 'q0', '1')).toBe(false);
    expect(useStudentQuizStore.getState().answers.w.q0).toMatchObject({ answer: '1', status: 'rejected', reason: 'offline' });
    const t = fakeTransport();
    const off = registerQuizTransport(t.t);
    expect(submitStudentAnswer('w', 'q0', '2')).toBe(true);
    expect(useStudentQuizStore.getState().answers.w.q0).toMatchObject({ answer: '2', status: 'sending' });
    expect(t.calls).toEqual([['answer', 'w', 'q0', '2']]);
    off();
  });

  it('joinAsStudent resumes the stored identity only for the same nickname', () => {
    const t = fakeTransport();
    const off = registerQuizTransport(t.t);
    sessionStorage.setItem('trido_student_nickname', 'Ani');
    storeStudentId('room-1', 'sid-1');
    expect(joinAsStudent('Ani')).toBe(true);
    expect(joinAsStudent('Budi')).toBe(true);
    expect(t.calls).toEqual([['join', 'Ani', 'sid-1'], ['join', 'Budi', undefined]]);
    expect(useStudentQuizStore.getState().joinStatus).toBe('joining');
    off();
    expect(joinAsStudent('Ani')).toBe(false);
    expect(useStudentQuizStore.getState()).toMatchObject({ joinStatus: 'error', joinError: 'offline' });
  });
});

describe('quizResultsStore (host)', () => {
  const payload = (widgetId: string, total = 1): QuizResultsPayload => ({
    widgetId, perQuestion: { q0: { counts: { '0': total }, total } }, participants: total, locked: false, revealed: false, epoch: 0,
  });

  it('keeps the latest results per widget and the roster; ignores malformed payloads', () => {
    const s = () => useQuizResultsStore.getState();
    s().setResults(payload('a', 1));
    s().setResults(payload('a', 3));
    s().setResults(payload('b', 2));
    s().setResults({} as any);
    s().setResults(null as any);
    expect(Object.keys(s().results).sort()).toEqual(['a', 'b']);
    expect(s().results.a.perQuestion.q0.total).toBe(3);
    s().setParticipants([{ id: '1', nickname: 'A', joinedAt: 1, online: true }]);
    expect(s().participants).toHaveLength(1);
    s().setParticipants('nope' as any);
    expect(s().participants).toEqual([]);
    s().clearWidget('a');
    expect(Object.keys(s().results)).toEqual(['b']);
    s().setHostReady(true, 'room-9');
    expect(s()).toMatchObject({ hostReady: true, roomId: 'room-9' });
    s().reset();
    expect(s().results).toEqual({});
  });
});

describe('student quiz widgets + strings', () => {
  const el = (id: string, componentType: string, config: unknown, y = 0, x = 0): any => ({
    id, componentType, config, html: '', x, y, width: 1, height: 1, scaleX: 1, scaleY: 1, rotation: 0, zIndex: 1,
  });

  it('lists only quiz widgets, in reading order, from the redacted (viewer) payload', () => {
    const full = {
      b: el('b', 'QUIZ_TRUE_FALSE', { statement: 'S', isTrue: true }, 300),
      a: el('a', 'QUIZ_MULTIPLE_CHOICE', { title: 'Judul', question: 'Q', options: ['x', 'y'], correctIndex: 1 }, 100),
      d: el('d', 'DOCUMENT_PAGE', { markdown: '#' }, 0),
      m: el('m', 'QUIZ_DRAG_MATCH', { pairs: [{ left: 'L1', right: 'R1' }, { left: 'L2', right: 'R2' }] }, 500),
    };
    const widgets = selectQuizWidgets(redactQuizConfigForViewers(full));
    expect(widgets.map(w => w.id)).toEqual(['a', 'b', 'm']);
    expect(widgets[0]).toMatchObject({ title: 'Judul', questions: [{ id: 'q0', kind: 'mc', options: ['x', 'y'] }] });
    const match = widgets[2].questions[0];
    expect(match.lefts).toEqual(['L1', 'L2']);
    expect(match.rights).toEqual(['R2', 'R1']);
    expect(selectQuizWidgets(null)).toEqual([]);
  });

  it('shuffles locally when an old server sent an un-redacted drag-match', () => {
    const [w] = selectQuizWidgets({ m: el('m', 'QUIZ_DRAG_MATCH', { pairs: [{ left: 'A', right: 'a' }, { left: 'B', right: 'b' }, { left: 'C', right: 'c' }] }) });
    expect(w.questions[0].rights).not.toEqual(['a', 'b', 'c']);
  });

  it('Indonesian by default, English for other languages; fmt fills placeholders', () => {
    expect(getStudentStrings('id').sent).toBe('Jawaban terkirim');
    expect(getStudentStrings(undefined).sent).toBe('Jawaban terkirim');
    expect(getStudentStrings('en').sent).toBe('Answer sent');
    expect(getStudentStrings('fr').sent).toBe('Answer sent');
    expect(fmt('Soal {n}', { n: 3 })).toBe('Soal 3');
    for (const lang of ['id', 'en'] as const) {
      expect(Object.keys(getStudentStrings(lang).joinErrors).sort()).toEqual(Object.keys(getStudentStrings('id').joinErrors).sort());
      expect(Object.keys(getStudentStrings(lang).rejectReasons).sort()).toEqual(Object.keys(getStudentStrings('id').rejectReasons).sort());
    }
  });
});

describe('host CSV export', () => {
  const config = {
    title: 'Kuis A', question: 'Ibukota Indonesia?', options: ['Bandung', 'Jakarta', 'Surabaya'], correctIndex: 1,
  };
  const results: QuizResultsPayload = {
    widgetId: 'w', participants: 3, locked: false, revealed: false, epoch: 0,
    perQuestion: { q0: { counts: { '1': 2, '0': 1 }, total: 3 } },
    perStudent: {
      s1: { nickname: 'Ani', answers: { q0: '1' } },
      s2: { nickname: '=HYPERLINK("http://evil","x")', answers: { q0: '0' } },
    },
  };
  const participants = [
    { id: 's1', nickname: 'Ani', joinedAt: 1, online: true },
    { id: 's2', nickname: '=HYPERLINK("http://evil","x")', joinedAt: 2, online: true },
    { id: 's3', nickname: 'Cici', joinedAt: 3, online: false },
  ];

  it('grades locally against the host config and lists students without answers', () => {
    const rows = buildStudentRows('QUIZ_MULTIPLE_CHOICE', config, results, participants);
    expect(rows.map(r => [r.nickname.slice(0, 4), r.score, r.graded])).toEqual([['Ani', 1, 1], ['=HYP', 0, 1], ['Cici', 0, 1]]);
  });

  it('produces a quoted CSV with human-readable answers, score columns and neutralised formulas', () => {
    const csv = buildQuizResultsCsv('QUIZ_MULTIPLE_CHOICE', config, results, participants);
    const lines = csv.trim().split('\n');
    expect(lines[0]).toBe('"Nama","Soal 1: Ibukota Indonesia?","Skor","Maks","Nilai (%)"');
    expect(lines[1]).toBe('"Ani","B. Jakarta","1","1","100"');
    expect(lines[2].startsWith(`"'=HYPERLINK(`)).toBe(true); // formula injection neutralised
    expect(lines[2]).toContain('"A. Bandung","0","1","0"');
    expect(lines[3]).toBe('"Cici","","0","1","0"');
  });

  it('true/false and essay labels, and no score columns when nothing is gradable', () => {
    const tf = buildQuizResultsCsv('QUIZ_TRUE_FALSE', { statement: 'Bumi bulat', isTrue: true }, { ...results, perStudent: { s1: { nickname: 'Ani', answers: { q0: 'false' } } } }, [participants[0]]);
    expect(tf.trim().split('\n')[1]).toBe('"Ani","Salah","0","1","0"');
    const essay = buildQuizResultsCsv('QUIZ_ESSAY', { question: 'Jelaskan' }, { ...results, perStudent: { s1: { nickname: 'Ani', answers: { q0: '-cmd' } } } }, [participants[0]]);
    expect(essay.trim().split('\n')[1]).toBe(`"Ani","'-cmd","","",""`);
  });

  it('helpers: percent and filename', () => {
    expect(percent(1, 3)).toBe(33);
    expect(percent(0, 0)).toBe(0);
    expect(csvFilename('Kuis IPA #1', new Date('2026-12-08T10:00:00Z'))).toBe('hasil-kuis-ipa-1-2026-12-08.csv');
    expect(csvFilename('', new Date('2026-12-08T10:00:00Z'))).toBe('hasil-kuis-2026-12-08.csv');
  });
});

afterEach(() => { vi.restoreAllMocks(); });
