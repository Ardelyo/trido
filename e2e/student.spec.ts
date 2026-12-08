/* eslint-disable @typescript-eslint/no-explicit-any -- socket payloads / page.evaluate bodies are untyped */
import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { io, type Socket } from 'socket.io-client';
import { addQuizWidget, addRect, boardState, hostRoomIdOf, openBoard, trackPageErrors } from './helpers';

/**
 * Student mode end to end (3 browser contexts + raw socket clients): host (/app) and two phone-sized students
 * (`?room=<id>`). Covers the nickname gate, answer secrecy on the wire and in the DOM, acks (aria-live), live counts
 * and roster on the host, lock / reveal / reset, CSV export, forged student writes and resuming after a reload.
 */

const SERVER = 'http://localhost:3100';
const PHONE = { width: 390, height: 844 };

// Unique strings so "does this leak?" checks cannot produce false positives from unrelated UI text.
const SECRET_EXPLANATION = 'PEMBAHASAN-RAHASIA-7QX';
const QUESTION = 'Apa ibu kota Indonesia?';
const OPTIONS = ['Bandung', 'Jakarta', 'Surabaya', 'Medan'];
const MC_CONFIG = {
  title: 'Kuis Ibu Kota',
  question: QUESTION,
  options: OPTIONS,
  correctIndex: 1,
  explanation: SECRET_EXPLANATION,
};
/** Everything that identifies an answer key / explanation in a synced widget config. */
const SECRET_PATTERN = /correct|explanation|rationale|rubric|solution|PEMBAHASAN-RAHASIA/i;

// ── wire capture ────────────────────────────────────────────────────────────────────────────────────────────

/** Every Socket.IO frame the page RECEIVES: websocket frames and long-polling response bodies. */
const captureWire = (page: Page) => {
  const frames: string[] = [];
  page.on('websocket', (ws) => {
    ws.on('framereceived', (f) => frames.push(typeof f.payload === 'string' ? f.payload : f.payload.toString('utf8')));
  });
  page.on('response', async (res) => {
    if (!res.url().includes('/socket.io/') || res.request().method() !== 'GET') return;
    try { frames.push(await res.text()); } catch { /* upgrade / aborted */ }
  });
  return frames;
};

// ── raw socket.io clients (no browser) ──────────────────────────────────────────────────────────────────────

interface RawClient {
  socket: Socket;
  events: Array<{ ev: string; args: any[] }>;
  of: (ev: string) => any[][];
  close: () => void;
}

const rawConnect = async (): Promise<RawClient> => {
  const socket = io(SERVER, { transports: ['websocket'], reconnection: false, forceNew: true });
  const events: RawClient['events'] = [];
  socket.onAny((ev, ...args) => events.push({ ev, args }));
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  return { socket, events, of: (ev) => events.filter((e) => e.ev === ev).map((e) => e.args), close: () => { socket.close(); } };
};

const rawJoinRoom = async (roomId: string, hostToken?: string): Promise<RawClient & { role: string }> => {
  const c = await rawConnect();
  c.socket.emit('join-room', { roomId, ...(hostToken ? { hostToken } : {}) });
  await expect.poll(() => c.of('room-role').length, { message: 'room-role' }).toBe(1);
  await expect.poll(() => c.of('canvas-init').length, { message: 'canvas-init' }).toBe(1);
  return Object.assign(c, { role: c.of('room-role')[0][0].role as string });
};

const rawStudent = async (roomId: string, nickname: string) => {
  const c = await rawJoinRoom(roomId);
  c.socket.emit('student-join', { roomId, nickname });
  await expect.poll(() => c.of('student-ack').length, { message: 'student-ack' }).toBe(1);
  return Object.assign(c, { studentId: c.of('student-ack')[0][0].studentId as string, nickname: c.of('student-ack')[0][0].nickname as string });
};

/** Emit a quiz answer and wait for its ack. */
const rawAnswer = async (c: RawClient, roomId: string, widgetId: string, questionId: string, answer: unknown) => {
  const before = c.of('quiz-answer-ack').length;
  c.socket.emit('quiz-answer', { roomId, widgetId, questionId, answer });
  await expect.poll(() => c.of('quiz-answer-ack').length).toBe(before + 1);
  return c.of('quiz-answer-ack')[before][0] as { accepted: boolean; reason?: string };
};

/** What a brand-new viewer is told (the server's authoritative, answer-redacted room state). */
const serverView = async (roomId: string) => {
  const probe = await rawJoinRoom(roomId);
  await expect.poll(() => probe.of('dom-elements-init').length).toBe(1);
  const view = {
    dom: (probe.of('dom-elements-init')[0][0] ?? {}) as Record<string, any>,
    canvas: probe.of('canvas-init')[0][0] as any,
    quizState: probe.of('quiz-state').map((a) => a[0]),
  };
  probe.close();
  return view;
};

// ── pages / contexts ────────────────────────────────────────────────────────────────────────────────────────

const waitForHostRole = async (page: Page, roomId: string) => {
  await expect
    .poll(() => page.evaluate((r) => localStorage.getItem(`trido_host_token_${r}`), roomId), { message: 'host token granted' })
    .toBeTruthy();
};

interface Room {
  host: Page;
  roomId: string;
  widgetId: string;
  hostToken: string;
  contexts: BrowserContext[];
  openStudent: () => Promise<{ page: Page; wire: string[]; errors: string[] }>;
  close: () => Promise<void>;
}

/** Host board with one multiple-choice quiz; `openStudent()` makes phone-sized viewer contexts. */
const createRoom = async (browser: Browser): Promise<Room> => {
  const hostCtx = await browser.newContext();
  const host = await hostCtx.newPage();
  await openBoard(host);
  await expect.poll(() => hostRoomIdOf(host)).toMatch(/^[A-Za-z0-9_-]{4,64}$/);
  const roomId = await hostRoomIdOf(host);
  await waitForHostRole(host, roomId);
  const hostToken = (await host.evaluate((r) => localStorage.getItem(`trido_host_token_${r}`), roomId)) as string;
  const widgetId = await addQuizWidget(host, 'QUIZ_MULTIPLE_CHOICE', MC_CONFIG);

  const contexts = [hostCtx];
  const openStudent = async () => {
    const ctx = await browser.newContext({ viewport: PHONE, hasTouch: true, deviceScaleFactor: 2 });
    contexts.push(ctx);
    const page = await ctx.newPage();
    const errors = trackPageErrors(page);
    const wire = captureWire(page);
    await openBoard(page, `?room=${roomId}`);
    // The widget arriving proves the socket is connected and joined (dom-elements-init follows join-room).
    await expect.poll(async () => (await boardState(page)).widgets, { message: 'student should receive the quiz widget' }).toContain(widgetId);
    return { page, wire, errors };
  };
  return { host, roomId, widgetId, hostToken, contexts, openStudent, close: async () => { for (const c of contexts) await c.close(); } };
};

const gateOf = (page: Page) => page.getByTestId('student-join-gate');

const joinAs = async (page: Page, nickname: string) => {
  const gate = gateOf(page);
  await expect(gate).toBeVisible();
  await gate.getByLabel(/Nama panggilan|Nickname/).fill(nickname);
  await gate.getByRole('button', { name: /^(Gabung|Join)$/ }).click();
  await expect(gate).toBeHidden();
};

const quizCard = (page: Page, widgetId: string) => page.getByTestId(`quiz-${widgetId}`);
const radioFor = (card: Locator, option: string) => card.getByRole('radio', { name: new RegExp(`\\b${option}\\b`) });
const statusLine = (page: Page) => page.getByTestId('student-status');

/** The host's live results panel for the (only) quiz widget. */
const openResults = async (host: Page) => {
  await host.getByRole('button', { name: /^Hasil Langsung/ }).click();
  const panel = host.getByRole('region', { name: 'Hasil Langsung' });
  await expect(panel).toBeVisible();
  return panel;
};

const barOf = (panel: Locator, option: string) => panel.locator('li', { hasText: option });

/** Tiny parser for our all-quoted CSV (cells: "...", `""` = quote). */
const parseQuotedCsv = (text: string): string[][] =>
  text
    .replace(/^\uFEFF/, '')
    .split('\n')
    .filter((l) => l.trim())
    .map((line) => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1].replace(/""/g, '"')));

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

test.describe('student mode', () => {
  test('full flow: gate, nicknames, no answer leak, answers + acks, live counts, lock, reveal, CSV, reset', async ({ browser }) => {
    test.setTimeout(90_000);
    const room = await createRoom(browser);
    const { host, widgetId, roomId } = room;
    try {
      // ── 1. students see the nickname gate and join; duplicate nicknames get #2 ─────────────────────────────────
      const a = await room.openStudent();
      const b = await room.openStudent();
      await expect(gateOf(a.page)).toBeVisible();
      await expect(gateOf(a.page).getByRole('dialog')).toBeVisible();
      await expect(gateOf(b.page)).toBeVisible();

      await joinAs(a.page, 'Budi');
      await joinAs(b.page, 'Budi');
      await expect(a.page.getByText('Masuk sebagai Budi', { exact: true })).toBeVisible();
      await expect(b.page.getByText('Masuk sebagai Budi#2', { exact: true })).toBeVisible();

      // ── 2. quiz visible to students, WITHOUT the answer key anywhere ───────────────────────────────────────────
      const cardA = quizCard(a.page, widgetId);
      const cardB = quizCard(b.page, widgetId);
      await expect(cardA).toContainText(QUESTION);
      for (const o of OPTIONS) await expect(radioFor(cardA, o)).toBeVisible();
      await expect(radioFor(cardA, 'Jakarta')).toBeEnabled();

      for (const s of [a, b]) {
        // wire: the capture works (control) and nothing secret was ever received
        const wire = s.wire.join('\n');
        expect(wire, 'control: the widget config was received over the socket').toContain(QUESTION);
        expect(wire, 'no answer key / explanation field or value on the wire before reveal').not.toMatch(SECRET_PATTERN);
        // DOM + store + storage
        const html = await s.page.evaluate(() => document.documentElement.outerHTML);
        expect(html).not.toContain(SECRET_EXPLANATION);
        expect(html).not.toMatch(/correctIndex/i);
        const dom = await s.page.evaluate(async () => {
          const storePath = '/store.ts';
          const { useStore } = await import(/* @vite-ignore */ storePath);
          return JSON.stringify(useStore.getState().domElements) + JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
        });
        expect(dom).toContain(QUESTION);
        expect(dom).not.toMatch(SECRET_PATTERN);
      }
      // Positive control on the host: it keeps the full config (otherwise "no leak" could just mean "no config").
      const hostCfg = await host.evaluate(async (id) => {
        const storePath = '/store.ts';
        const { useStore } = await import(/* @vite-ignore */ storePath);
        return useStore.getState().domElements[id].config;
      }, widgetId);
      expect(hostCfg).toMatchObject({ correctIndex: 1, explanation: SECRET_EXPLANATION });

      // ── 3. host panel: roster ──────────────────────────────────────────────────────────────────────────────────
      const panel = await openResults(host);
      await expect(host.getByTestId('results-meta')).toContainText('2 bergabung');
      await expect(host.getByTestId('results-meta')).toContainText('2 siswa online');
      await expect(panel).toContainText('Belum ada jawaban masuk');

      // ── 4. answers + aria-live acks + live counts ──────────────────────────────────────────────────────────────
      await expect(statusLine(a.page)).toHaveAttribute('aria-live', 'polite');
      await radioFor(cardA, 'Jakarta').check(); // the correct one
      await expect(statusLine(a.page)).toHaveText(/Jawaban terkirim/);
      await expect(radioFor(cardA, 'Jakarta')).toBeChecked();
      await expect(cardA).toContainText('Jawaban terkirim');

      await radioFor(cardB, 'Bandung').check(); // a wrong one
      await expect(statusLine(b.page)).toHaveText(/Jawaban terkirim/);

      await expect(barOf(panel, 'B. Jakarta')).toContainText('1 (50%)');
      await expect(barOf(panel, 'A. Bandung')).toContainText('1 (50%)');
      await expect(barOf(panel, 'C. Surabaya')).toContainText('0 (0%)');
      await expect(host.getByRole('button', { name: /^Hasil Langsung \(2\)$/ })).toBeVisible();

      // B changes their mind while unlocked: the count moves, it does not double.
      await radioFor(cardB, 'Medan').check();
      await expect(barOf(panel, 'D. Medan')).toContainText('1 (50%)');
      await expect(barOf(panel, 'A. Bandung')).toContainText('0 (0%)');
      await radioFor(cardB, 'Bandung').check();
      await expect(barOf(panel, 'A. Bandung')).toContainText('1 (50%)');

      // ── 5. lock: students see it, cannot answer ────────────────────────────────────────────────────────────────
      const wireBeforeReveal = a.wire.length;
      await host.getByRole('button', { name: 'Kunci', exact: true }).click();
      await expect(host.getByRole('button', { name: 'Buka kunci' })).toBeVisible();
      await expect(host.getByTestId('results-meta')).toContainText('Dikunci');
      for (const s of [a, b]) {
        await expect(quizCard(s.page, widgetId)).toContainText(/Dikunci oleh guru/);
        for (const o of OPTIONS) await expect(radioFor(quizCard(s.page, widgetId), o)).toBeDisabled();
      }
      await expect(radioFor(cardA, 'Jakarta')).toBeChecked(); // their answer is still shown
      // (The server-side rejection of a late answer is asserted with a raw client in the "forged writes" test.)
      await expect(barOf(panel, 'B. Jakarta')).toContainText('1 (50%)');

      // Still nothing secret on the wire while locked.
      expect(a.wire.slice(0, wireBeforeReveal).join('\n')).not.toMatch(SECRET_PATTERN);
      expect(b.wire.join('\n')).not.toMatch(SECRET_PATTERN);

      // ── 6. reveal: each student sees THEIR verdict ─────────────────────────────────────────────────────────────
      await host.getByRole('button', { name: 'Tampilkan jawaban' }).click();
      await expect(host.getByTestId('results-meta')).toContainText('Jawaban ditampilkan');
      await expect(a.page.getByTestId('verdict-q0')).toContainText('Benar');
      await expect(a.page.getByTestId('verdict-q0')).not.toContainText('Kurang tepat');
      await expect(b.page.getByTestId('verdict-q0')).toContainText('Kurang tepat');
      await expect(b.page.getByTestId('verdict-q0')).toContainText('Jawaban benar:');
      await expect(b.page.getByTestId('verdict-q0')).toContainText('B. Jakarta');
      await expect(a.page.getByTestId('verdict-q0')).toContainText(SECRET_EXPLANATION); // explanation only now
      await expect(statusLine(a.page)).toHaveText(/menampilkan jawaban/);
      await expect(panel).toContainText('50% benar (1/2)');
      // The reveal is what finally puts the key on the wire (control for the "no leak" assertions above).
      expect(a.wire.join('\n')).toContain(SECRET_EXPLANATION);
      expect(a.errors).toEqual([]);
      expect(b.errors).toEqual([]);

      // ── 7. CSV export has both students (graded) ───────────────────────────────────────────────────────────────
      const [download] = await Promise.all([host.waitForEvent('download'), host.getByRole('button', { name: 'Unduh CSV' }).click()]);
      expect(download.suggestedFilename()).toMatch(/^hasil-.*\.csv$/);
      const stream = await download.createReadStream();
      let csvText = '';
      for await (const chunk of stream) csvText += chunk.toString('utf8');
      const rows = parseQuotedCsv(csvText);
      const byName = Object.fromEntries(rows.slice(1).map((r) => [r[0], r]));
      expect(Object.keys(byName).sort()).toEqual(['Budi', 'Budi#2']);
      expect(rows[0][0]).toBe('Nama');
      expect(byName.Budi[1]).toContain('Jakarta');
      expect(byName['Budi#2'][1]).toContain('Bandung');
      expect(byName.Budi.slice(2)).toEqual(['1', '1', '100']); // score, max, %
      expect(byName['Budi#2'].slice(2)).toEqual(['0', '1', '0']);

      // ── 8. reset clears answers, lock and reveal everywhere ────────────────────────────────────────────────────
      await host.getByRole('button', { name: 'Reset', exact: true }).click();
      await host.getByRole('button', { name: 'Yakin reset?' }).click();
      for (const s of [a, b]) {
        const card = quizCard(s.page, widgetId);
        await expect(statusLine(s.page)).toHaveText(/mengatur ulang/);
        await expect(card.getByTestId('verdict-q0')).toHaveCount(0);
        await expect(card).not.toContainText(/Dikunci oleh guru/);
        for (const o of OPTIONS) {
          await expect(radioFor(card, o)).toBeEnabled();
          await expect(radioFor(card, o)).not.toBeChecked();
        }
      }
      await expect(panel).toContainText('Belum ada jawaban masuk');
      await expect(barOf(panel, 'B. Jakarta')).toContainText('0 (0%)');
      await expect(host.getByRole('button', { name: 'Kunci', exact: true })).toBeVisible();

      // …and the quiz is playable again after the reset.
      await radioFor(cardA, 'Surabaya').check();
      await expect(statusLine(a.page)).toHaveText(/Jawaban terkirim/);
      await expect(barOf(panel, 'C. Surabaya')).toContainText('1 (100%)');

      // Late joiner after a reveal+reset gets a clean, secret-free state.
      const view = await serverView(roomId);
      expect(JSON.stringify(view.dom)).not.toMatch(SECRET_PATTERN);
    } finally {
      await room.close();
    }
  });

  test('a student cannot change host state or read results; the server enforces lock and validates answers', async ({ browser }) => {
    test.setTimeout(60_000);
    const room = await createRoom(browser);
    const { host, widgetId, roomId, hostToken } = room;
    try {
      const a = await room.openStudent();
      await joinAs(a.page, 'Ani');
      await addRect(host, 'e2e_student_rect', { x: 300, y: 200 });
      await expect.poll(async () => (await boardState(a.page)).objects).toContain('e2e_student_rect');
      const before = await serverView(roomId);
      expect(Object.keys(before.dom)).toEqual([widgetId]);

      // A second student that ALSO sits in a real browser: forge writes from the student page's origin using the
      // same bundled socket.io client the app uses (the app's own socket is module-private).
      const forged = await a.page.evaluate(async (args) => {
        const url = performance.getEntriesByType('resource').map((e) => e.name).find((n) => /socket__io-client/.test(n));
        if (!url) throw new Error('socket.io-client bundle not found in the page');
        const mod: any = await import(/* @vite-ignore */ url);
        const socket = mod.io(window.location.origin, { transports: ['websocket'], reconnection: false, forceNew: true });
        const got: Array<{ ev: string; args: any[] }> = [];
        socket.onAny((ev: string, ...rest: any[]) => got.push({ ev, args: rest }));
        await new Promise<void>((res, rej) => { socket.once('connect', () => res()); socket.once('connect_error', rej); });
        socket.emit('join-room', { roomId: args.roomId });
        await new Promise<void>((res) => { const t = setInterval(() => { if (got.some((g) => g.ev === 'room-role')) { clearInterval(t); res(); } }, 20); });
        const role = got.find((g) => g.ev === 'room-role')!.args[0].role;
        socket.emit('canvas-update', { roomId: args.roomId, data: { version: '5.3.0', objects: [] } });
        socket.emit('canvas-delta', { roomId: args.roomId, delta: { action: 'remove', objectId: 'e2e_student_rect' } });
        socket.emit('canvas-delta', { roomId: args.roomId, delta: { action: 'add', objectId: 'evil', objectData: { id: 'evil', type: 'rect' } } });
        socket.emit('dom-elements-update', { roomId: args.roomId, domElements: {} });
        socket.emit('viewport-update', { roomId: args.roomId, viewport: [4, 0, 0, 4, 500, 500] });
        for (const action of ['lock', 'reveal', 'reset']) socket.emit('quiz-control', { roomId: args.roomId, widgetId: args.widgetId, action, correct: { q0: '0' } });
        socket.emit('quiz-results-request', { roomId: args.roomId, widgetId: args.widgetId });
        // ordering barrier: the server answers this only after it processed everything above
        socket.emit('student-join', { roomId: args.roomId, nickname: 'ForgedInPage' });
        await new Promise<void>((res) => { const t = setInterval(() => { if (got.some((g) => g.ev === 'student-ack')) { clearInterval(t); res(); } }, 20); });
        const names = got.map((g) => g.ev);
        socket.close();
        return { role, names };
      }, { roomId, widgetId });
      expect(forged.role).toBe('viewer');
      for (const ev of ['quiz-results', 'participants-update', 'quiz-reveal']) {
        expect(forged.names, `a student socket must never receive ${ev}`).not.toContain(ev);
      }

      // Same from a raw client that is a registered student.
      const hacker = await rawStudent(roomId, 'Hacker');
      for (const action of ['lock', 'reveal', 'reset', 'unlock']) {
        hacker.socket.emit('quiz-control', { roomId, widgetId, action, correct: { q0: '0' }, explanations: { q0: 'x' } });
      }
      hacker.socket.emit('quiz-results-request', { roomId });
      hacker.socket.emit('dom-elements-update', {
        roomId,
        domElements: { [widgetId]: { id: widgetId, html: '<b>pwn</b>', x: 1, y: 1, width: 10, height: 10, componentType: 'QUIZ_MULTIPLE_CHOICE', config: { question: 'pwned', options: ['x'] } } },
      });
      hacker.socket.emit('canvas-update', { roomId, data: { objects: [] } });

      // Validation of answers (the same socket orders these after the forged writes above).
      expect(await rawAnswer(hacker, roomId, 'no_such_widget', 'q0', '1')).toMatchObject({ accepted: false, reason: 'unknown_widget' });
      expect(await rawAnswer(hacker, roomId, widgetId, 'q9', '1')).toMatchObject({ accepted: false, reason: 'unknown_question' });
      expect(await rawAnswer(hacker, roomId, widgetId, 'q0', '99')).toMatchObject({ accepted: false, reason: 'invalid_answer' });
      expect(await rawAnswer(hacker, roomId, widgetId, 'q0', { a: 'b' })).toMatchObject({ accepted: false, reason: 'invalid_answer' });
      // If any forged `lock` had worked this would be rejected as 'locked'.
      expect(await rawAnswer(hacker, roomId, widgetId, 'q0', '2')).toMatchObject({ accepted: true });

      // A viewer that never registered as a student cannot answer at all.
      const lurker = await rawJoinRoom(roomId);
      expect(await rawAnswer(lurker, roomId, widgetId, 'q0', '1')).toMatchObject({ accepted: false, reason: 'not_joined' });

      // Nothing changed on the server, on the host page or on the student page.
      const after = await serverView(roomId);
      expect(Object.keys(after.dom)).toEqual([widgetId]);
      expect(after.dom[widgetId].config.question).toBe(QUESTION);
      expect(after.quizState).toEqual([]); // no widget is locked / revealed / reset
      const ids = (after.canvas?.objects ?? after.canvas ?? []).map((o: any) => o.id);
      expect(ids).toContain('e2e_student_rect');
      expect(ids).not.toContain('evil');
      expect((await boardState(host)).widgets).toEqual([widgetId]);
      expect((await boardState(host)).objects).toContain('e2e_student_rect');
      expect((await boardState(a.page)).widgets).toEqual([widgetId]);
      await expect(quizCard(a.page, widgetId)).not.toContainText(/Dikunci oleh guru/);
      await expect(radioFor(quizCard(a.page, widgetId), 'Jakarta')).toBeEnabled();
      for (const ev of ['quiz-results', 'participants-update', 'quiz-reveal']) {
        expect(hacker.events.map((e) => e.ev), `student socket must never receive ${ev}`).not.toContain(ev);
      }
      // …and the host's panel only counts the one legitimate answer.
      const panel = await openResults(host);
      await expect(barOf(panel, 'C. Surabaya')).toContainText('1 (100%)');
      await expect(host.getByTestId('results-meta')).toContainText('3 bergabung'); // Ani, ForgedInPage, Hacker (lurker never joined)

      // Positive control: the REAL host token can lock, and then the server rejects late answers and the student sees it.
      const owner = await rawJoinRoom(roomId, hostToken);
      expect(owner.role).toBe('host');
      owner.socket.emit('quiz-control', { roomId, widgetId, action: 'lock' });
      await expect(quizCard(a.page, widgetId)).toContainText(/Dikunci oleh guru/);
      expect(await rawAnswer(hacker, roomId, widgetId, 'q0', '3')).toMatchObject({ accepted: false, reason: 'locked' });
      await expect(barOf(panel, 'C. Surabaya')).toContainText('1 (100%)'); // the rejected answer did not count
      await expect(barOf(panel, 'D. Medan')).toContainText('0 (0%)');
      for (const c of [hacker, lurker, owner]) c.close();
      expect(a.errors).toEqual([]);
    } finally {
      await room.close();
    }
  });

  // CONFIRMED PRODUCT BUG (stores/studentQuizStore.ts onQuizState): `prev` is undefined for a widget the server never sent
  // a quiz-state for (the server only sends state for "stateful" widgets to late joiners), and the announcement is guarded
  // by `changed && prev`, so the FIRST lock of a widget never reaches the aria-live status line.
  test('the first lock of a quiz is announced to students in the aria-live status line', async ({ browser }) => {
    test.setTimeout(60_000);
    const room = await createRoom(browser);
    try {
      const a = await room.openStudent();
      await joinAs(a.page, 'Ani');
      await openResults(room.host);
      await room.host.getByRole('button', { name: 'Kunci', exact: true }).click();
      await expect(quizCard(a.page, room.widgetId)).toContainText(/Dikunci oleh guru/); // visual state is fine
      await expect(statusLine(a.page)).toHaveText(/Guru mengunci kuis/, { timeout: 5000 }); // the announcement is not
    } finally {
      await room.close();
    }
  });

  // CONFIRMED PRODUCT BUG (same cause): `wasReset = prev !== undefined && epoch > prev.epoch`. A reset of a quiz that was
  // never locked/revealed before arrives as the first quiz-state (epoch 1, prev undefined), so the student's stale local
  // answer is kept and shown as "sent" although the server wiped it.
  test('a first-time reset clears the student\'s own answer and announces it', async ({ browser }) => {
    test.setTimeout(60_000);
    const room = await createRoom(browser);
    try {
      const a = await room.openStudent();
      await joinAs(a.page, 'Ani');
      const card = quizCard(a.page, room.widgetId);
      await radioFor(card, 'Jakarta').check();
      await expect(statusLine(a.page)).toHaveText(/Jawaban terkirim/);
      const panel = await openResults(room.host);
      await expect(barOf(panel, 'B. Jakarta')).toContainText('1 (100%)');

      await room.host.getByRole('button', { name: 'Reset', exact: true }).click();
      await room.host.getByRole('button', { name: 'Yakin reset?' }).click();
      await expect(panel).toContainText('Belum ada jawaban masuk'); // the server did reset
      await expect(radioFor(card, 'Jakarta')).not.toBeChecked({ timeout: 5000 });
      await expect(statusLine(a.page)).toHaveText(/mengatur ulang/, { timeout: 5000 });
    } finally {
      await room.close();
    }
  });

  // CONFIRMED PRODUCT BUG (server/socketHandlers.ts join-room: `socket.emit('canvas-init', current.state || [])` + hooks/
  // useSocketSync.ts canvas-init: `canvas.loadFromJSON(data)`): the room state is an ARRAY of objects (deltas push into it),
  // but fabric's loadFromJSON needs `{objects: [...]}`, so a student who joins after the teacher drew sees none of the
  // shapes (widgets are fine: they travel separately).
  test('a student joining after the teacher drew sees the existing shapes', async ({ browser }) => {
    test.setTimeout(60_000);
    const room = await createRoom(browser);
    try {
      await addRect(room.host, 'e2e_late_rect', { x: 300, y: 200 });
      // let the host's delta reach the server before the student connects
      await expect.poll(async () => ((await serverView(room.roomId)).canvas?.objects ?? (await serverView(room.roomId)).canvas ?? []).map((o: any) => o.id)).toContain('e2e_late_rect');
      const a = await room.openStudent();
      await expect.poll(async () => (await boardState(a.page)).objects, { timeout: 8000 }).toContain('e2e_late_rect');
    } finally {
      await room.close();
    }
  });

  test('reloading a student page resumes the same identity (no duplicate participant, answer kept on the server)', async ({ browser }) => {
    test.setTimeout(60_000);
    const room = await createRoom(browser);
    const { host, widgetId, roomId } = room;
    try {
      const a = await room.openStudent();
      await joinAs(a.page, 'Ani');
      await radioFor(quizCard(a.page, widgetId), 'Jakarta').check();
      await expect(statusLine(a.page)).toHaveText(/Jawaban terkirim/);

      const panel = await openResults(host);
      await expect(host.getByTestId('results-meta')).toContainText('1 bergabung');
      await expect(barOf(panel, 'B. Jakarta')).toContainText('1 (100%)');

      const storedBefore = await a.page.evaluate((r) => ({
        nick: sessionStorage.getItem('trido_student_nickname'),
        id: sessionStorage.getItem(`trido_student_id_${r}`),
      }), roomId);
      expect(storedBefore.nick).toBe('Ani');
      expect(storedBefore.id).toBeTruthy();

      // Reload (same tab => same sessionStorage).
      await a.page.reload();
      await a.page.waitForFunction(() => typeof (window as any).__snapshotCanvas === 'function');

      // No gate again: the nickname is remembered and the server resumed the same student.
      await expect(a.page.getByText('Masuk sebagai Ani', { exact: true })).toBeVisible();
      await expect(gateOf(a.page)).toHaveCount(0);
      const storedAfter = await a.page.evaluate((r) => ({
        nick: sessionStorage.getItem('trido_student_nickname'),
        id: sessionStorage.getItem(`trido_student_id_${r}`),
      }), roomId);
      expect(storedAfter).toEqual(storedBefore);

      await expect(host.getByTestId('results-meta')).toContainText('1 bergabung'); // not 2
      await expect(host.getByTestId('results-meta')).toContainText('1 siswa online');
      await expect(barOf(panel, 'B. Jakarta')).toContainText('1 (100%)'); // the earlier answer still counts once

      // A brand-new tab with the same nickname is a DIFFERENT student (sessionStorage is per tab).
      const other = await room.openStudent();
      await joinAs(other.page, 'Ani');
      await expect(other.page.getByText('Masuk sebagai Ani#2', { exact: true })).toBeVisible();
      await expect(host.getByTestId('results-meta')).toContainText('2 bergabung');
      expect(a.errors).toEqual([]);
    } finally {
      await room.close();
    }
  });

  // After a reload the server still holds the student's answer (host counts it, grades it) but nothing sends it back,
  // and `studentQuizStore.answers` is memory-only. The student then sees an empty quiz and, after the reveal, the
  // verdict "Kamu belum menjawab" although the host's CSV scores them. Asserts the CORRECT behaviour.
  test('after a reload the student still sees their own answer and gets the right verdict on reveal', async ({ browser }) => {
    test.setTimeout(60_000);
    const room = await createRoom(browser);
    const { host, widgetId } = room;
    try {
      const a = await room.openStudent();
      await joinAs(a.page, 'Ani');
      await radioFor(quizCard(a.page, widgetId), 'Jakarta').check();
      await expect(statusLine(a.page)).toHaveText(/Jawaban terkirim/);
      const panel = await openResults(host);
      await expect(barOf(panel, 'B. Jakarta')).toContainText('1 (100%)');

      await a.page.reload();
      await expect(a.page.getByText('Masuk sebagai Ani', { exact: true })).toBeVisible();
      await expect(radioFor(quizCard(a.page, widgetId), 'Jakarta')).toBeChecked({ timeout: 5000 });

      await host.getByRole('button', { name: 'Tampilkan jawaban' }).click();
      await expect(a.page.getByTestId('verdict-q0')).toBeVisible();
      await expect(a.page.getByTestId('verdict-q0')).not.toContainText('belum menjawab');
      await expect(a.page.getByTestId('verdict-q0')).toContainText('Benar');
    } finally {
      await room.close();
    }
  });
});
