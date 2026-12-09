/* eslint-disable @typescript-eslint/no-explicit-any -- page.evaluate bodies / socket frames are untyped */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { addQuizWidget, addRect, addWidget, boardState, hostRoomIdOf, openBoard } from './helpers';

/**
 * Opt-in CRDT transport end to end. Runs against the second server (TRIDO_CRDT=1, see playwright.config.ts, project
 * `crdt`). Two host pages share one host token (same teacher on two devices), a viewer follows read-only.
 */

const SECRET_EXPLANATION = 'PEMBAHASAN-RAHASIA-CRDT-9ZK';
const QUESTION = 'Apa ibu kota Indonesia CRDT?';
const QUIZ_CONFIG = { title: 'Kuis CRDT', question: QUESTION, options: ['Bandung', 'Jakarta', 'Surabaya', 'Medan'], correctIndex: 1, explanation: SECRET_EXPLANATION };
const SECRET_PATTERN = /correctIndex|explanation|rationale|rubric|PEMBAHASAN-RAHASIA/i;

const hostTokenOf = (page: Page, roomId: string) => page.evaluate((r) => localStorage.getItem(`trido_host_token_${r}`), roomId);

/** Every websocket frame the page receives, decoded as latin1 so binary Yjs bytes stay searchable. */
const captureFrames = (page: Page) => {
  const frames: string[] = [];
  const kinds = { binaryFrames: 0 };
  page.on('websocket', (ws) => {
    ws.on('framereceived', (f) => {
      if (typeof f.payload === 'string') frames.push(f.payload);
      else { kinds.binaryFrames++; frames.push(f.payload.toString('latin1')); }
    });
  });
  return { frames, kinds };
};

const setOnline = async (ctx: BrowserContext, online: boolean) => { await ctx.setOffline(!online); };

const objectIds = async (p: Page) => (await boardState(p)).objects;
const widgetIds = async (p: Page) => (await boardState(p)).widgets;

const rectFill = (p: Page, id: string) => p.evaluate(async (oid) => {
  const storePath = '/store.ts';
  const { useStore } = await import(/* @vite-ignore */ storePath);
  (window as any).__snapshotCanvas?.();
  const s = useStore.getState();
  return (s.pages[s.currentPageIndex]?.canvas?.objects as any[]).find((o) => o.id === oid)?.fill ?? null;
}, id);

const widgetX = (p: Page, id: string) => p.evaluate(async (wid) => {
  const storePath = '/store.ts';
  const { useStore } = await import(/* @vite-ignore */ storePath);
  return useStore.getState().domElements[wid]?.x ?? null;
}, id);

const moveWidget = (p: Page, id: string, x: number) => p.evaluate(async ({ wid, x }) => {
  const storePath = '/store.ts';
  const { useStore } = await import(/* @vite-ignore */ storePath);
  const cur = useStore.getState().domElements;
  useStore.getState().setDomElements({ ...cur, [wid]: { ...cur[wid], x } });
}, { wid: id, x });

const modifyFill = (p: Page, objectId: string, value: string) => p.evaluate(async (a) => {
  const storePath = '/store.ts';
  const { useStore } = await import(/* @vite-ignore */ storePath);
  useStore.getState().addAction({ id: `e2e_m_${Math.random().toString(36).slice(2, 8)}`, status: 'PENDING', type: 'MODIFY_PROPERTY', payload: { objectId: a.objectId, property: 'fill', value: a.value } });
}, { objectId, value });

const deleteObject = (p: Page, objectId: string) => p.evaluate(async (oid) => {
  const storePath = '/store.ts';
  const { useStore } = await import(/* @vite-ignore */ storePath);
  useStore.getState().addAction({ id: `e2e_d_${Math.random().toString(36).slice(2, 8)}`, status: 'PENDING', type: 'DELETE_OBJECT', payload: { objectId: oid } });
}, objectId);

const openRoom = async (browser: Browser) => {
  const ctxs: BrowserContext[] = [];
  const hostCtx = await browser.newContext();
  ctxs.push(hostCtx);
  const host1 = await hostCtx.newPage();
  const legacyWrites1: string[] = [];
  host1.on('websocket', (ws) => ws.on('framesent', (f) => { if (typeof f.payload === 'string') legacyWrites1.push(f.payload); }));
  await openBoard(host1);
  await expect.poll(() => hostRoomIdOf(host1)).toMatch(/^[A-Za-z0-9_-]{4,64}$/);
  const roomId = await hostRoomIdOf(host1);
  await expect.poll(() => hostTokenOf(host1, roomId), { message: 'host token granted' }).toBeTruthy();
  const token = (await hostTokenOf(host1, roomId)) as string;

  const open2 = async () => {
    const ctx = await browser.newContext();
    ctxs.push(ctx);
    await ctx.addInitScript(({ roomId, token }) => {
      try { sessionStorage.setItem('trido_host_room', roomId); localStorage.setItem(`trido_host_token_${roomId}`, token); } catch { /* ignore */ }
    }, { roomId, token });
    const page = await ctx.newPage();
    await openBoard(page);
    return { ctx, page };
  };
  const openViewer = async () => {
    const ctx = await browser.newContext();
    ctxs.push(ctx);
    const page = await ctx.newPage();
    const cap = captureFrames(page);
    await openBoard(page, `?room=${roomId}`);
    return { ctx, page, ...cap };
  };
  return { hostCtx, host1, roomId, token, legacyWrites1, open2, openViewer, close: async () => { for (const c of ctxs) await c.close(); } };
};

test.describe('CRDT transport (TRIDO_CRDT=1)', () => {
  test('server announces crdt and two hosts + a viewer converge on shape and widget edits', async ({ browser }) => {
    const room = await openRoom(browser);
    try {
      const { host1, roomId } = room;
      const { page: host2 } = await room.open2();
      expect(await hostRoomIdOf(host2)).toBe(roomId);
      const viewer = await room.openViewer();

      // host1 draws + adds a widget; host2 and the viewer converge.
      await addRect(host1, 'crdt_rect_1', { x: 400, y: 300, fill: '#ff0000' });
      const widgetId = await addWidget(host1, '<h3 id="crdt-w">Hello CRDT</h3>', { x: 200, y: 120 });
      for (const p of [host2, viewer.page]) {
        await expect.poll(() => objectIds(p), { message: 'shape converges' }).toContain('crdt_rect_1');
        await expect.poll(() => widgetIds(p), { message: 'widget converges' }).toContain(widgetId);
      }
      await expect(viewer.page.locator('[data-widget-root] #crdt-w')).toHaveText('Hello CRDT');

      // host2 edits (fill, new shape, widget move): host1 and the viewer follow.
      await modifyFill(host2, 'crdt_rect_1', '#00aa00');
      await addRect(host2, 'crdt_rect_2', { x: 600, y: 300 });
      await moveWidget(host2, widgetId, 333);
      for (const p of [host1, viewer.page]) {
        await expect.poll(() => objectIds(p)).toEqual(expect.arrayContaining(['crdt_rect_1', 'crdt_rect_2']));
        await expect.poll(() => rectFill(p, 'crdt_rect_1')).toBe('#00aa00');
        await expect.poll(() => widgetX(p, widgetId)).toBe(333);
      }

      // delete on host1 propagates to host2 and the viewer.
      await deleteObject(host1, 'crdt_rect_2');
      for (const p of [host2, viewer.page]) await expect.poll(() => objectIds(p)).not.toContain('crdt_rect_2');

      // Viewer never produced a write and no legacy write event was emitted by a CRDT host.
      const legacy = room.legacyWrites1.filter((f) => /canvas-update|canvas-delta|dom-elements-update|viewport-update/.test(f));
      expect(legacy, 'CRDT hosts must not emit legacy write events').toEqual([]);
      expect(room.legacyWrites1.some((f) => f.includes('y-update')), 'control: y-update was sent').toBe(true);
      expect(viewer.kinds.binaryFrames, 'control: viewer received binary Yjs frames').toBeGreaterThan(0);
    } finally {
      await room.close();
    }
  });

  test('quiz answer key never reaches the viewer (frames, store, DOM) while hosts keep it', async ({ browser }) => {
    const room = await openRoom(browser);
    try {
      const { host1 } = room;
      const { page: host2 } = await room.open2();
      const viewer = await room.openViewer();
      const quizId = await addQuizWidget(host1, 'QUIZ_MULTIPLE_CHOICE', QUIZ_CONFIG);
      await expect.poll(() => widgetIds(viewer.page)).toContain(quizId);
      await expect.poll(() => widgetIds(host2)).toContain(quizId);
      // A later edit goes through the same path: move it and wait for the viewer.
      await moveWidget(host1, quizId, 77);
      await expect.poll(() => widgetX(viewer.page, quizId)).toBe(77);

      const wire = viewer.frames.join('\n');
      expect(wire, 'control: question text arrived').toContain(QUESTION);
      expect(wire).not.toContain(SECRET_EXPLANATION);
      expect(wire).not.toMatch(SECRET_PATTERN);
      const dom = await viewer.page.evaluate(async () => {
        const storePath = '/store.ts';
        const { useStore } = await import(/* @vite-ignore */ storePath);
        return JSON.stringify(useStore.getState().domElements) + document.documentElement.outerHTML;
      });
      expect(dom).toContain(QUESTION);
      expect(dom).not.toMatch(SECRET_PATTERN);

      // Positive controls: both hosts still hold the full config.
      for (const p of [host1, host2]) {
        const cfg = await p.evaluate(async (id) => {
          const storePath = '/store.ts';
          const { useStore } = await import(/* @vite-ignore */ storePath);
          return JSON.stringify(useStore.getState().domElements[id]?.config ?? {});
        }, quizId);
        expect(cfg).toContain(SECRET_EXPLANATION);
      }
    } finally {
      await room.close();
    }
  });

  test('offline edits are kept and caught up (both ways) after reconnecting', async ({ browser }) => {
    const room = await openRoom(browser);
    try {
      const { host1, hostCtx } = room;
      const { page: host2 } = await room.open2();
      const viewer = await room.openViewer();
      await addRect(host1, 'crdt_base', { x: 300, y: 300 });
      for (const p of [host2, viewer.page]) await expect.poll(() => objectIds(p)).toContain('crdt_base');

      await setOnline(hostCtx, false);
      // host1 edits while offline; host2 edits meanwhile.
      await addRect(host1, 'crdt_offline_1', { x: 500, y: 200 });
      await addRect(host2, 'crdt_online_2', { x: 800, y: 200 });
      await expect.poll(() => objectIds(viewer.page)).toContain('crdt_online_2');
      expect(await objectIds(viewer.page)).not.toContain('crdt_offline_1');
      expect(await objectIds(host1)).not.toContain('crdt_online_2');

      await setOnline(hostCtx, true);
      const expected = ['crdt_base', 'crdt_offline_1', 'crdt_online_2'];
      for (const p of [host1, host2, viewer.page]) {
        await expect.poll(() => objectIds(p), { timeout: 30_000, message: 'all replicas catch up' }).toEqual(expect.arrayContaining(expected));
      }
      for (const p of [host1, host2, viewer.page]) expect((await objectIds(p)).sort()).toEqual([...expected].sort());
    } finally {
      await room.close();
    }
  });
});
