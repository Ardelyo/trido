// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server as HttpServer } from 'http';
import type { AddressInfo } from 'net';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Server } from 'socket.io';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';

import { RoomStore } from '../server/roomStore';
import {
  registerSocketHandlers,
  type RoomServer,
  type RoomSocketData,
  type ServerClientToServer,
  type ServerServerToClient,
  type SocketHandlerLimits,
  type SocketHandlers
} from '../server/socketHandlers';
import type { SocketInterServerEvents } from '../types';

// ── in-process harness ────────────────────────────────────────────────────────

interface Logged { ev: string; args: any[] }

class TestClient {
  readonly log: Logged[] = [];
  constructor(readonly socket: ClientSocket) {
    socket.onAny((ev, ...args) => this.log.push({ ev, args }));
  }
  emit(ev: string, payload?: unknown) { this.socket.emit(ev, payload); }
  all(ev: string, pred: (p: any) => boolean = () => true): any[] {
    return this.log.filter(l => l.ev === ev && pred(l.args[0])).map(l => l.args[0]);
  }
  count(ev: string, pred?: (p: any) => boolean) { return this.all(ev, pred).length; }
  async waitFor(ev: string, pred: (p: any) => boolean = () => true, timeoutMs = 2000): Promise<any> {
    const start = Date.now();
    for (;;) {
      const hit = this.all(ev, pred);
      if (hit.length) return hit[hit.length - 1];
      if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for "${ev}" (got: ${this.log.map(l => l.ev).join(',')})`);
      await sleep(5);
    }
  }
  close() { this.socket.close(); }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

interface Harness {
  port: number;
  store: RoomStore;
  handlers: SocketHandlers;
  clients: TestClient[];
  client: (opts?: { auth?: unknown }) => Promise<TestClient>;
  /** Host joins `roomId` and syncs `domElements`; returns the host + its token. */
  openRoom: (roomId: string, domElements?: Record<string, any>) => Promise<{ host: TestClient; token: string }>;
  viewer: (roomId: string) => Promise<TestClient>;
  student: (roomId: string, nickname: string, extra?: Record<string, unknown>) => Promise<{ c: TestClient; studentId: string; nickname: string }>;
  /** Round-trips a no-op through the server so earlier events of this socket are guaranteed to be processed. */
  barrier: (host: TestClient, roomId: string) => Promise<void>;
  stop: () => Promise<void>;
}

const MC = {
  id: 'w-mc', componentType: 'QUIZ_MULTIPLE_CHOICE', html: '<div>Quiz</div>',
  x: 0, y: 0, width: 400, height: 300, scaleX: 1, scaleY: 1, rotation: 0, zIndex: 1,
  config: { title: 'Fotosintesis', question: 'Fungsi klorofil?', options: ['Menyerap cahaya', 'Mengangkut air', 'Menyimpan amilum'], correctIndex: 0, explanation: 'Klorofil menangkap foton.' }
};
const TF = {
  ...MC, id: 'w-tf', componentType: 'QUIZ_TRUE_FALSE',
  config: { statement: 'Siklus Calvin di stroma.', isTrue: true, explanation: 'Benar, di stroma.' }
};
const ESSAY = { ...MC, id: 'w-essay', componentType: 'QUIZ_ESSAY', config: { question: 'Jelaskan reaksi terang.', expectedAnswer: 'Di tilakoid' } };
const MATCH = {
  ...MC, id: 'w-match', componentType: 'QUIZ_DRAG_MATCH',
  config: { pairs: [{ left: 'Kloroplas', right: 'Fotosintesis' }, { left: 'Mitokondria', right: 'Respirasi' }, { left: 'Ribosom', right: 'Sintesis protein' }] }
};
const QAPP = {
  ...MC, id: 'w-app', componentType: 'QUIZ_APP',
  config: { title: 'Ulangan', questions: [
    { type: 'multiple_choice', question: 'Satu?', options: ['a', 'b'], correctIndex: 1 },
    { type: 'essay', question: 'Dua?', expectedAnswer: 'jawab' }
  ] }
};
const DOM = (...els: any[]) => Object.fromEntries(els.map(e => [e.id, e]));

const startHarness = async (limits: Partial<SocketHandlerLimits> = {}): Promise<Harness> => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trido-rooms-int-'));
  const httpServer: HttpServer = createServer();
  const io: RoomServer = new Server<ServerClientToServer, ServerServerToClient, SocketInterServerEvents, RoomSocketData>(httpServer, {
    cors: { origin: '*' }
  });
  const store = new RoomStore({ filePath: path.join(dir, 'rooms.json'), maxRooms: 50, ttlMs: 60_000, persistDebounceMs: 10 });
  const handlers = registerSocketHandlers(io, { store, limits: { hostUpdateDebounceMs: 0, ...limits } });
  await new Promise<void>(resolve => httpServer.listen(0, '127.0.0.1', resolve));
  const port = (httpServer.address() as AddressInfo).port;
  const clients: TestClient[] = [];

  const client: Harness['client'] = async () => {
    const socket = connect(`http://127.0.0.1:${port}`, { transports: ['websocket'], forceNew: true, reconnection: false });
    const c = new TestClient(socket);
    clients.push(c);
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', reject);
    });
    return c;
  };

  const barrier: Harness['barrier'] = async (host, roomId) => {
    const before = host.count('participants-update');
    host.emit('quiz-results-request', { roomId });
    for (let i = 0; i < 400 && host.count('participants-update') === before; i++) await sleep(5);
  };

  const openRoom: Harness['openRoom'] = async (roomId, domElements) => {
    const host = await client();
    host.emit('join-room', { roomId });
    const role = await host.waitFor('room-role');
    expect(role.role).toBe('host');
    if (domElements) {
      host.emit('dom-elements-update', { roomId, domElements });
      await barrier(host, roomId);
    }
    return { host, token: role.hostToken };
  };

  const viewer: Harness['viewer'] = async (roomId) => {
    const c = await client();
    c.emit('join-room', { roomId });
    const role = await c.waitFor('room-role');
    expect(role.role).toBe('viewer');
    await c.waitFor('canvas-init');
    return c;
  };

  const student: Harness['student'] = async (roomId, nickname, extra = {}) => {
    const c = await viewer(roomId);
    c.emit('student-join', { roomId, nickname, ...extra });
    const ack = await c.waitFor('student-ack');
    return { c, studentId: ack.studentId, nickname: ack.nickname };
  };

  const stop = async () => {
    for (const c of clients) c.close();
    handlers.dispose();
    await new Promise<void>(resolve => io.close(() => resolve()));
    store.flushSync();
    fs.rmSync(dir, { recursive: true, force: true });
  };

  return { port, store, handlers, clients, client, openRoom, viewer, student, barrier, stop };
};

let h: Harness;
beforeAll(() => { vi.spyOn(console, 'info').mockImplementation(() => {}); });
afterEach(async () => { if (h) await h.stop(); });

// ── roles + redaction ─────────────────────────────────────────────────────────

describe('room roles and quiz redaction on the wire', () => {
  beforeEach(async () => { h = await startHarness(); });

  it('first joiner is host with a token; later joiners are viewers', async () => {
    const { host, token } = await h.openRoom('room-roles');
    expect(token).toBeTruthy();
    const v = await h.viewer('room-roles');
    expect(v.all('room-role')[0]).toEqual({ roomId: 'room-roles', role: 'viewer' });
    expect(host.count('room-role')).toBe(1);
  });

  it('viewers get dom-elements-init WITHOUT answer keys, hosts get everything', async () => {
    const { token } = await h.openRoom('room-redact', DOM(MC, TF, ESSAY, MATCH, QAPP));
    const v = await h.viewer('room-redact');
    const init = await v.waitFor('dom-elements-init');
    const raw = JSON.stringify(init);
    expect(raw).not.toMatch(/correctIndex|isTrue|expectedAnswer|explanation|Klorofil menangkap|Di tilakoid|"jawab"/);
    expect(init['w-mc'].config.options).toHaveLength(3);
    expect(init['w-mc'].config.question).toBe('Fungsi klorofil?');
    // drag-match: lefts + shuffled rights, no pairing
    expect(init['w-match'].config.matchLefts).toEqual(['Kloroplas', 'Mitokondria', 'Ribosom']);
    expect(init['w-match'].config.matchRights.slice().sort()).toEqual(['Fotosintesis', 'Respirasi', 'Sintesis protein']);
    expect(init['w-match'].config.pairs.every((p: any) => p.right === '')).toBe(true);

    // the room itself keeps the full data (and the host sees it on a (re)join)
    const host2 = await h.client();
    host2.emit('join-room', { roomId: 'room-redact', hostToken: token });
    await host2.waitFor('room-role', p => p.role === 'host');
    const full = await host2.waitFor('dom-elements-init');
    expect(full['w-mc'].config.correctIndex).toBe(0);
    expect(full['w-match'].config.pairs[0]).toEqual({ left: 'Kloroplas', right: 'Fotosintesis' });
  });

  it('dom-elements-update: viewers receive the redacted copy, other host sockets the full one', async () => {
    const { host, token } = await h.openRoom('room-upd');
    const v = await h.viewer('room-upd');
    const host2 = await h.client();
    host2.emit('join-room', { roomId: 'room-upd', hostToken: token });
    await host2.waitFor('room-role', p => p.role === 'host');
    host.emit('dom-elements-update', { roomId: 'room-upd', domElements: DOM(MC) });
    const forViewer = await v.waitFor('dom-elements-update');
    const forHost2 = await host2.waitFor('dom-elements-update');
    expect(forViewer['w-mc'].config.correctIndex).toBeUndefined();
    expect(forViewer['w-mc'].config.explanation).toBeUndefined();
    expect(forHost2['w-mc'].config.correctIndex).toBe(0);
    // the sender never gets its own update echoed
    await sleep(40);
    expect(host.count('dom-elements-update')).toBe(0);
  });
});

// ── student mode ──────────────────────────────────────────────────────────────

describe('student-join', () => {
  beforeEach(async () => { h = await startHarness(); });

  it('acks with a sanitised nickname, makes nicknames unique, and updates only the host roster', async () => {
    const { host } = await h.openRoom('room-join', DOM(MC));
    const a = await h.student('room-join', '  <b>Budi</b>  ');
    const b = await h.student('room-join', 'budi');
    const c = await h.student('room-join', 'Budi');
    expect(a.nickname).toBe('Budi');
    expect(b.nickname).toBe('budi#2');
    expect(c.nickname).toBe('Budi#3');
    expect(new Set([a.studentId, b.studentId, c.studentId]).size).toBe(3);

    const roster = await host.waitFor('participants-update', p => p.participants.length === 3);
    expect(roster.participants.map((p: any) => p.nickname)).toEqual(['Budi', 'budi#2', 'Budi#3']);
    expect(roster.participants.every((p: any) => typeof p.id === 'string' && typeof p.joinedAt === 'number')).toBe(true);
    // students never see the roster
    expect(a.c.count('participants-update')).toBe(0);
    expect(b.c.count('participants-update')).toBe(0);
  });

  it('rejects invalid nicknames, hosts and sockets that never joined the room', async () => {
    const { host } = await h.openRoom('room-bad-join', DOM(MC));
    const v = await h.viewer('room-bad-join');
    for (const nickname of ['', '   ', '<i></i>', 12, null, 'x'.repeat(500)]) {
      v.emit('student-join', { roomId: 'room-bad-join', nickname });
    }
    await v.waitFor('sync-error', p => p.code === 'invalid_nickname');
    expect(v.count('student-ack')).toBe(0);

    host.emit('student-join', { roomId: 'room-bad-join', nickname: 'Guru' });
    await host.waitFor('sync-error', p => p.code === 'host_cannot_join');

    const stranger = await h.client(); // never emitted join-room
    stranger.emit('student-join', { roomId: 'room-bad-join', nickname: 'Hacker' });
    await stranger.waitFor('sync-error', p => p.code === 'not_in_room');
    expect(h.store.rooms.get('room-bad-join')!.quiz.students.size).toBe(0);
  });

  it('truncates long nicknames to 24 characters and strips control characters', async () => {
    await h.openRoom('room-nick', DOM(MC));
    const s = await h.student('room-nick', `${'A'.repeat(40)}`);
    expect(s.nickname).toHaveLength(24);
    const t = await h.student('room-nick', `Si${String.fromCharCode(0)}${String.fromCharCode(7)}${String.fromCodePoint(0x202e)}ti`);
    expect(t.nickname).toBe('Si ti');
  });

  it('a student can resume its identity after reconnecting (same id and nickname)', async () => {
    const { host } = await h.openRoom('room-resume', DOM(MC));
    const first = await h.student('room-resume', 'Ani');
    first.c.emit('quiz-answer', { roomId: 'room-resume', widgetId: 'w-mc', questionId: 'q0', answer: '1' });
    await first.c.waitFor('quiz-answer-ack');
    first.c.close();
    await host.waitFor('participants-update', p => p.participants.some((x: any) => x.nickname === 'Ani' && x.online === false));

    const again = await h.student('room-resume', 'Ani', { studentId: first.studentId });
    expect(again.studentId).toBe(first.studentId);
    expect(again.nickname).toBe('Ani');
    const room = h.store.rooms.get('room-resume')!;
    expect(room.quiz.students.size).toBe(1);
    expect(room.quiz.getAnswer('w-mc', 'q0', first.studentId)).toBe('1');
  });
});

describe('quiz-answer', () => {
  beforeEach(async () => { h = await startHarness(); });

  it('requires a prior student-join', async () => {
    await h.openRoom('room-ans1', DOM(MC));
    const v = await h.viewer('room-ans1');
    v.emit('quiz-answer', { roomId: 'room-ans1', widgetId: 'w-mc', questionId: 'q0', answer: '0' });
    const ack = await v.waitFor('quiz-answer-ack');
    expect(ack).toEqual({ widgetId: 'w-mc', questionId: 'q0', accepted: false, reason: 'not_joined' });
  });

  it('validates widget, question and answer shape/size', async () => {
    await h.openRoom('room-ans2', DOM(MC, TF, MATCH, ESSAY));
    const { c } = await h.student('room-ans2', 'Cici');
    const send = async (widgetId: string, questionId: string, answer: unknown) => {
      const before = c.count('quiz-answer-ack');
      c.emit('quiz-answer', { roomId: 'room-ans2', widgetId, questionId, answer });
      for (let i = 0; i < 400 && c.count('quiz-answer-ack') === before; i++) await sleep(5);
      return c.all('quiz-answer-ack').pop();
    };
    expect((await send('nope', 'q0', '0'))!.reason).toBe('unknown_widget');
    expect((await send('w-mc', 'q9', '0'))!.reason).toBe('unknown_question');
    expect((await send('w-mc', 'q0', '7'))!.reason).toBe('invalid_answer'); // option index out of range
    expect((await send('w-mc', 'q0', 3))!.reason).toBe('invalid_answer'); // not a string
    expect((await send('w-tf', 'q0', 'maybe'))!.reason).toBe('invalid_answer');
    expect((await send('w-essay', 'q0', 'x'.repeat(501)))!.reason).toBe('invalid_answer'); // > 500 chars
    expect((await send('w-essay', 'q0', ''))!.reason).toBe('invalid_answer');
    expect((await send('w-match', 'q0', { Kloroplas: 'Bukan pilihan' }))!.reason).toBe('invalid_answer');
    expect((await send('w-match', 'q0', 'string'))!.reason).toBe('invalid_answer');
    const big: Record<string, string> = {};
    for (let i = 0; i < 60; i++) big[`k${i}`] = 'v';
    expect((await send('w-match', 'q0', big))!.reason).toBe('invalid_answer'); // > 50 pairs
    expect((await send('w-mc', 'q0', '2'))!.accepted).toBe(true);
    expect((await send('w-tf', 'q0', 'true'))!.accepted).toBe(true);
    expect((await send('w-match', 'q0', { Kloroplas: 'Fotosintesis', Ribosom: 'Sintesis protein' }))!.accepted).toBe(true);
    expect((await send('w-essay', 'q0', 'Cahaya diserap'))!.accepted).toBe(true);
  });

  it('keeps one answer per (student, widget, question): later answers overwrite while open', async () => {
    const { host } = await h.openRoom('room-ans3', DOM(MC));
    const s = await h.student('room-ans3', 'Dedi');
    s.c.emit('quiz-answer', { roomId: 'room-ans3', widgetId: 'w-mc', questionId: 'q0', answer: '1' });
    s.c.emit('quiz-answer', { roomId: 'room-ans3', widgetId: 'w-mc', questionId: 'q0', answer: '2' });
    for (let i = 0; i < 200 && s.c.count('quiz-answer-ack') < 2; i++) await sleep(5);
    expect(s.c.all('quiz-answer-ack').every(a => a.accepted)).toBe(true);
    const res = await host.waitFor('quiz-results', p => p.perQuestion.q0?.counts['2'] === 1);
    expect(res.perQuestion.q0.total).toBe(1);
    expect(res.perQuestion.q0.counts['1']).toBeUndefined();
    expect(h.store.rooms.get('room-ans3')!.quiz.getAnswer('w-mc', 'q0', s.studentId)).toBe('2');
  });

  it('sends aggregated results ONLY to host sockets', async () => {
    const { host, token } = await h.openRoom('room-ans4', DOM(MC));
    const host2 = await h.client();
    host2.emit('join-room', { roomId: 'room-ans4', hostToken: token });
    await host2.waitFor('room-role', p => p.role === 'host');
    const a = await h.student('room-ans4', 'A');
    const b = await h.student('room-ans4', 'B');
    const c = await h.student('room-ans4', 'C');
    for (const [s, ans] of [[a, '0'], [b, '0'], [c, '1']] as const) {
      s.c.emit('quiz-answer', { roomId: 'room-ans4', widgetId: 'w-mc', questionId: 'q0', answer: ans });
    }
    const res = await host.waitFor('quiz-results', p => p.perQuestion.q0?.total === 3);
    expect(res.perQuestion.q0.counts).toEqual({ '0': 2, '1': 1 });
    expect(res.participants).toBe(3);
    expect(res.revealed).toBe(false);
    expect(Object.values(res.perStudent as Record<string, any>).map((s: any) => s.nickname).sort()).toEqual(['A', 'B', 'C']);
    await host2.waitFor('quiz-results', p => p.perQuestion.q0?.total === 3);
    for (const s of [a, b, c]) {
      expect(s.c.count('quiz-results')).toBe(0);
      expect(s.c.count('participants-update')).toBe(0);
      // a student only ever hears about its own answer
      expect(s.c.count('quiz-answer-ack')).toBe(1);
    }
  });

  it('rate-limits to 20 answers per 10 s per socket', async () => {
    await h.openRoom('room-rate', DOM(MC));
    const s = await h.student('room-rate', 'Spam');
    for (let i = 0; i < 25; i++) {
      s.c.emit('quiz-answer', { roomId: 'room-rate', widgetId: 'w-mc', questionId: 'q0', answer: String(i % 3) });
    }
    for (let i = 0; i < 400 && s.c.count('quiz-answer-ack') < 25; i++) await sleep(5);
    const acks = s.c.all('quiz-answer-ack');
    expect(acks).toHaveLength(25);
    expect(acks.filter(a => a.accepted)).toHaveLength(20);
    expect(acks.filter(a => !a.accepted && a.reason === 'rate_limited')).toHaveLength(5);
  });
});

describe('quiz-control: lock / unlock / reveal / reset', () => {
  beforeEach(async () => { h = await startHarness(); });

  const answer = async (c: TestClient, roomId: string, widgetId: string, questionId: string, ans: unknown) => {
    const before = c.count('quiz-answer-ack');
    c.emit('quiz-answer', { roomId, widgetId, questionId, answer: ans });
    for (let i = 0; i < 400 && c.count('quiz-answer-ack') === before; i++) await sleep(5);
    return c.all('quiz-answer-ack').pop()!;
  };

  it('students cannot control quizzes or request results', async () => {
    const { host } = await h.openRoom('room-ctl0', DOM(MC));
    const s = await h.student('room-ctl0', 'Eko');
    s.c.emit('quiz-control', { roomId: 'room-ctl0', widgetId: 'w-mc', action: 'reveal', correct: { q0: '0' } });
    s.c.emit('quiz-control', { roomId: 'room-ctl0', widgetId: 'w-mc', action: 'lock' });
    s.c.emit('quiz-results-request', { roomId: 'room-ctl0', widgetId: 'w-mc' });
    await h.barrier(host, 'room-ctl0');
    await sleep(40);
    expect(h.store.rooms.get('room-ctl0')!.quiz.isLocked('w-mc')).toBe(false);
    expect(s.c.count('quiz-reveal')).toBe(0);
    expect(s.c.count('quiz-results')).toBe(0);
    expect((await answer(s.c, 'room-ctl0', 'w-mc', 'q0', '1')).accepted).toBe(true);
  });

  it('lock rejects answers, unlock reopens, state is broadcast to everyone', async () => {
    const { host } = await h.openRoom('room-ctl1', DOM(MC));
    const s = await h.student('room-ctl1', 'Fani');
    expect((await answer(s.c, 'room-ctl1', 'w-mc', 'q0', '0')).accepted).toBe(true);
    host.emit('quiz-control', { roomId: 'room-ctl1', widgetId: 'w-mc', action: 'lock' });
    await s.c.waitFor('quiz-state', p => p.locked === true);
    const locked = await answer(s.c, 'room-ctl1', 'w-mc', 'q0', '2');
    expect(locked).toMatchObject({ accepted: false, reason: 'locked' });
    expect(h.store.rooms.get('room-ctl1')!.quiz.getAnswer('w-mc', 'q0', s.studentId)).toBe('0');
    host.emit('quiz-control', { roomId: 'room-ctl1', widgetId: 'w-mc', action: 'unlock' });
    await s.c.waitFor('quiz-state', p => p.locked === false);
    expect((await answer(s.c, 'room-ctl1', 'w-mc', 'q0', '2')).accepted).toBe(true);
  });

  it('keys never reach a student before reveal; reveal broadcasts them, grades and locks', async () => {
    const { host } = await h.openRoom('room-ctl2', DOM(MC, TF, MATCH, QAPP));
    const right = await h.student('room-ctl2', 'Benar');
    const wrong = await h.student('room-ctl2', 'Salah');

    await answer(right.c, 'room-ctl2', 'w-mc', 'q0', '0');
    await answer(wrong.c, 'room-ctl2', 'w-mc', 'q0', '1');
    await answer(right.c, 'room-ctl2', 'w-match', 'q0', { Kloroplas: 'Fotosintesis', Mitokondria: 'Respirasi', Ribosom: 'Sintesis protein' });
    await answer(wrong.c, 'room-ctl2', 'w-match', 'q0', { Kloroplas: 'Respirasi', Mitokondria: 'Fotosintesis', Ribosom: 'Sintesis protein' });
    await answer(right.c, 'room-ctl2', 'w-app', 'q0', '1');
    await answer(right.c, 'room-ctl2', 'w-app', 'q1', 'esai');

    for (const s of [right, wrong]) {
      const heard = JSON.stringify(s.c.log);
      expect(heard).not.toMatch(/correctIndex|expectedAnswer|"explanation"|Klorofil menangkap/);
      expect(s.c.count('quiz-reveal')).toBe(0);
    }

    // the host (client) supplies the answer key; the server also derives anything it leaves out
    host.emit('quiz-control', { roomId: 'room-ctl2', widgetId: 'w-mc', action: 'reveal', correct: { q0: '0' } });
    const reveal = await right.c.waitFor('quiz-reveal', p => p.widgetId === 'w-mc');
    expect(reveal.correct).toEqual({ q0: '0' });
    expect(reveal.explanations).toEqual({ q0: 'Klorofil menangkap foton.' });
    expect((await wrong.c.waitFor('quiz-reveal', p => p.widgetId === 'w-mc')).correct).toEqual({ q0: '0' });
    await host.waitFor('quiz-reveal', p => p.widgetId === 'w-mc'); // host hears it too
    expect(await right.c.waitFor('quiz-state', p => p.widgetId === 'w-mc' && p.revealed)).toMatchObject({ locked: true, revealed: true });

    const res = await host.waitFor('quiz-results', p => p.widgetId === 'w-mc' && p.revealed);
    expect(res.perQuestion.q0).toMatchObject({ total: 2, correct: 1 });
    const scores = Object.values(res.perStudent as Record<string, any>).map((s: any) => [s.nickname, s.score]).sort();
    expect(scores).toEqual([['Benar', 1], ['Salah', 0]]);

    // after reveal no more answers are accepted
    expect(await answer(wrong.c, 'room-ctl2', 'w-mc', 'q0', '0')).toMatchObject({ accepted: false, reason: 'locked' });

    // drag-match key derived by the server from the synced config (host sent none)
    host.emit('quiz-control', { roomId: 'room-ctl2', widgetId: 'w-match', action: 'reveal' });
    const mReveal = await wrong.c.waitFor('quiz-reveal', p => p.widgetId === 'w-match');
    expect(mReveal.correct.q0).toEqual({ Kloroplas: 'Fotosintesis', Mitokondria: 'Respirasi', Ribosom: 'Sintesis protein' });
    const mRes = await host.waitFor('quiz-results', p => p.widgetId === 'w-match' && p.revealed);
    expect(mRes.perQuestion.q0).toMatchObject({ total: 2, correct: 1 });

    // QUIZ_APP: essay is never graded
    host.emit('quiz-control', { roomId: 'room-ctl2', widgetId: 'w-app', action: 'reveal' });
    const aRes = await host.waitFor('quiz-results', p => p.widgetId === 'w-app' && p.revealed);
    expect(aRes.perQuestion.q0.correct).toBe(1);
    expect(aRes.perQuestion.q1.correct).toBeUndefined();
    const aStudent = Object.values(aRes.perStudent as Record<string, any>)[0] as any;
    expect(aStudent).toMatchObject({ score: 1, graded: 1 });
  });

  it('late joiners learn about lock/reveal state; reset clears answers and bumps the epoch', async () => {
    const { host } = await h.openRoom('room-ctl3', DOM(TF));
    const s1 = await h.student('room-ctl3', 'Gita');
    await answer(s1.c, 'room-ctl3', 'w-tf', 'q0', 'false');
    host.emit('quiz-control', { roomId: 'room-ctl3', widgetId: 'w-tf', action: 'reveal' });
    await s1.c.waitFor('quiz-reveal');

    const late = await h.student('room-ctl3', 'Hadi');
    const reveal = await late.c.waitFor('quiz-reveal');
    expect(reveal.correct).toEqual({ q0: 'true' });
    expect(await late.c.waitFor('quiz-state')).toMatchObject({ widgetId: 'w-tf', locked: true, revealed: true, epoch: 0 });
    expect(await answer(late.c, 'room-ctl3', 'w-tf', 'q0', 'true')).toMatchObject({ accepted: false, reason: 'locked' });

    host.emit('quiz-control', { roomId: 'room-ctl3', widgetId: 'w-tf', action: 'reset' });
    const state = await s1.c.waitFor('quiz-state', p => p.epoch === 1);
    expect(state).toMatchObject({ locked: false, revealed: false });
    const res = await host.waitFor('quiz-results', p => p.epoch === 1);
    expect(res.perQuestion.q0.total).toBe(0);
    expect(Object.keys(res.perStudent)).toHaveLength(0);
    expect((await answer(late.c, 'room-ctl3', 'w-tf', 'q0', 'true')).accepted).toBe(true);
  });

  it('quiz-results-request returns the current aggregate (one widget or all)', async () => {
    const { host } = await h.openRoom('room-ctl4', DOM(MC, TF));
    const s = await h.student('room-ctl4', 'Indra');
    await answer(s.c, 'room-ctl4', 'w-mc', 'q0', '2');
    await answer(s.c, 'room-ctl4', 'w-tf', 'q0', 'true');
    const before = host.count('quiz-results');
    host.emit('quiz-results-request', { roomId: 'room-ctl4', widgetId: 'w-mc' });
    await host.waitFor('quiz-results', () => host.count('quiz-results') > before);
    const all = host.count('quiz-results');
    host.emit('quiz-results-request', { roomId: 'room-ctl4' });
    for (let i = 0; i < 200 && host.count('quiz-results') < all + 2; i++) await sleep(5);
    expect(host.count('quiz-results')).toBe(all + 2);
    // unknown / malformed requests are ignored
    host.emit('quiz-results-request', { roomId: 'room-ctl4', widgetId: 5 });
    host.emit('quiz-control', { roomId: 'room-ctl4', widgetId: 'w-mc', action: 'explode' });
    host.emit('quiz-control', null);
    await h.barrier(host, 'room-ctl4');
    expect(h.store.rooms.get('room-ctl4')!.quiz.isLocked('w-mc')).toBe(false);
  });
});

// ── invariant: students/viewers can never write board state ───────────────────

describe('students never write board state', () => {
  beforeEach(async () => { h = await startHarness(); });

  it('drops canvas / delta / viewport / dom writes from a student and never relays them', async () => {
    const roomId = 'room-readonly';
    const { host } = await h.openRoom(roomId, DOM(MC));
    host.emit('canvas-update', { roomId, data: { version: 'host', objects: [{ id: 'o1' }] } });
    await h.barrier(host, roomId);
    const watcher = await h.viewer(roomId);
    const s = await h.student(roomId, 'Joko');
    const room = h.store.rooms.get(roomId)!;
    const snapshot = JSON.stringify({ state: room.state, dom: room.domElements, vp: room.lastViewport });
    const hostBefore = host.log.length;
    const watcherBefore = watcher.log.length;

    for (const c of [s.c, watcher]) {
      c.emit('canvas-update', { roomId, data: { version: 'evil', objects: [] } });
      c.emit('canvas-delta', { roomId, delta: { action: 'remove', objectId: 'o1' } });
      c.emit('canvas-delta', { roomId, delta: { action: 'add', objectId: 'evil', objectData: { id: 'evil' } } });
      c.emit('viewport-update', { roomId, viewport: [9, 0, 0, 9, 0, 0] });
      c.emit('dom-elements-update', { roomId, domElements: {} });
      c.emit('dom-elements-update', { roomId, domElements: DOM({ ...MC, config: { ...MC.config, correctIndex: 2 } }) });
    }
    await h.barrier(host, roomId);
    await sleep(60);

    expect(JSON.stringify({ state: room.state, dom: room.domElements, vp: room.lastViewport })).toBe(snapshot);
    expect(room.hostSocketId).toBe(host.socket.id);
    const hostNew = host.log.slice(hostBefore).map(l => l.ev).filter(e => !['participants-update'].includes(e));
    expect(hostNew).toEqual([]);
    expect(watcher.log.slice(watcherBefore).map(l => l.ev)).toEqual([]);
    expect(s.c.log.slice(0).map(l => l.ev).filter(e => /^(canvas|viewport|dom-elements)-update$|canvas-delta/.test(e))).toEqual([]);
  });

  it('joining as a student does not grant host rights even with a bad host token', async () => {
    const roomId = 'room-badtoken';
    await h.openRoom(roomId, DOM(MC));
    const c = await h.client();
    c.emit('join-room', { roomId, hostToken: 'not-the-token' });
    expect((await c.waitFor('room-role')).role).toBe('viewer');
    c.emit('student-join', { roomId, nickname: 'Kiki' });
    await c.waitFor('student-ack');
    c.emit('dom-elements-update', { roomId, domElements: {} });
    c.emit('quiz-control', { roomId, widgetId: 'w-mc', action: 'reveal' });
    await sleep(60);
    expect(Object.keys(h.store.rooms.get(roomId)!.domElements)).toEqual(['w-mc']);
    expect(h.store.rooms.get(roomId)!.quiz.isRevealed('w-mc')).toBe(false);
  });
});
