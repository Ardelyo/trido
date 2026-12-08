import { expect, test, type Browser, type Page } from '@playwright/test';
import { io, type Socket } from 'socket.io-client';
import { addRect, addWidget, boardState, openBoard } from './helpers';

const SERVER = 'http://localhost:3100';

interface RawClient {
  socket: Socket;
  role: () => 'host' | 'viewer' | undefined;
  hostToken: () => string | undefined;
  canvasInit: () => unknown;
  domInit: () => Record<string, unknown> | undefined;
  close: () => void;
}

/** A bare socket.io client (no browser) that records what the server tells it. */
const rawJoin = async (roomId: string, hostToken?: string): Promise<RawClient> => {
  const socket = io(SERVER, { transports: ['websocket'], reconnection: false, forceNew: true });
  let role: 'host' | 'viewer' | undefined;
  let token: string | undefined;
  let canvas: unknown;
  let dom: Record<string, unknown> | undefined;
  socket.on('room-role', (p: { role: 'host' | 'viewer'; hostToken?: string }) => {
    role = p.role;
    token = p.hostToken;
  });
  socket.on('canvas-init', (d: unknown) => { canvas = d; });
  socket.on('dom-elements-init', (d: Record<string, unknown>) => { dom = d; });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  socket.emit('join-room', { roomId, ...(hostToken ? { hostToken } : {}) });
  await expect.poll(() => role, { message: 'server should answer join-room with room-role' }).toBeDefined();
  await expect.poll(() => canvas !== undefined, { message: 'server should send canvas-init' }).toBe(true);
  return {
    socket,
    role: () => role,
    hostToken: () => token,
    canvasInit: () => canvas,
    domInit: () => dom,
    close: () => { socket.close(); },
  };
};

const objectsOf = (canvasInit: unknown): Array<{ id?: string }> => {
  if (Array.isArray(canvasInit)) return canvasInit as Array<{ id?: string }>;
  const objs = (canvasInit as { objects?: unknown } | null)?.objects;
  return Array.isArray(objs) ? (objs as Array<{ id?: string }>) : [];
};

/** What a brand-new late joiner sees = the server's authoritative room state. */
const serverState = async (roomId: string) => {
  const probe = await rawJoin(roomId);
  const state = { objectIds: objectsOf(probe.canvasInit()).map((o) => o.id), domIds: Object.keys(probe.domInit() ?? {}) };
  probe.close();
  return state;
};

const waitForHostRole = async (page: Page, roomId: string) => {
  await expect
    .poll(() => page.evaluate((r) => localStorage.getItem(`trido_host_token_${r}`), roomId), {
      message: 'host page should have been granted a host token by the server',
    })
    .toBeTruthy();
};

const hostRoomId = (page: Page) =>
  page.evaluate(() => sessionStorage.getItem('trido_host_room') ?? '');

const openHostAndViewer = async (browser: Browser) => {
  const hostCtx = await browser.newContext();
  const viewerCtx = await browser.newContext();
  const host = await hostCtx.newPage();
  await openBoard(host);
  await expect.poll(() => hostRoomId(host)).toMatch(/^[A-Za-z0-9_-]{4,64}$/);
  const roomId = await hostRoomId(host);
  await waitForHostRole(host, roomId);

  const viewer = await viewerCtx.newPage();
  await openBoard(viewer, `?room=${roomId}`);
  return { host, viewer, roomId, close: async () => { await hostCtx.close(); await viewerCtx.close(); } };
};

test.describe('room sync (host / viewer protocol)', () => {
  test('viewer receives the host shape and widget; viewer-initiated writes do not change host state', async ({ browser }) => {
    const { host, viewer, roomId, close } = await openHostAndViewer(browser);
    try {
      // The viewer must have been told it is a viewer (not promoted by the legacy fallback).
      await expect.poll(() => viewer.evaluate(async () => {
        const storePath = '/store.ts';
        const { useStore } = await import(/* @vite-ignore */ storePath);
        return useStore.getState().isViewerUrl as boolean;
      })).toBe(true);

      // Host draws a shape and adds a widget.
      await addRect(host, 'e2e_sync_rect', { x: 400, y: 300 });
      const widgetId = await addWidget(host, '<h3 id="synced">Hello viewers</h3>');

      // Viewer receives the widget (rendered, sanitised) and the shape.
      await expect.poll(async () => (await boardState(viewer)).widgets, { message: 'viewer should get the widget' })
        .toContain(widgetId);
      await expect(viewer.locator('[data-widget-root] #synced')).toHaveText('Hello viewers');
      await expect.poll(async () => (await boardState(viewer)).objects, { message: 'viewer should get the shape' })
        .toContain('e2e_sync_rect');

      // The server now holds both.
      await expect.poll(async () => serverState(roomId)).toMatchObject({ domIds: [widgetId] });
      expect((await serverState(roomId)).objectIds).toContain('e2e_sync_rect');

      // --- Viewer-initiated writes are rejected -----------------------------------------------------------
      const attacker = await rawJoin(roomId); // no token => viewer
      expect(attacker.role()).toBe('viewer');
      expect(attacker.hostToken()).toBeUndefined();

      const forged = await rawJoin(roomId, 'definitely-not-the-host-token');
      expect(forged.role()).toBe('viewer');

      for (const s of [attacker.socket, forged.socket]) {
        s.emit('canvas-update', { roomId, data: { version: '5.3.0', objects: [] } });
        s.emit('canvas-delta', { roomId, delta: { action: 'remove', objectId: 'e2e_sync_rect' } });
        s.emit('canvas-delta', { roomId, delta: { action: 'add', objectId: 'evil', objectData: { id: 'evil', type: 'rect' } } });
        s.emit('dom-elements-update', { roomId, domElements: {} });
        s.emit('viewport-update', { roomId, viewport: [3, 0, 0, 3, 99, 99] });
      }
      // A viewer that is not even in the room is rejected too.
      const outsider = io(SERVER, { transports: ['websocket'], reconnection: false, forceNew: true });
      await new Promise<void>((resolve) => outsider.once('connect', () => resolve()));
      outsider.emit('dom-elements-update', { roomId, domElements: {} });
      outsider.emit('canvas-update', { roomId, data: { objects: [] } });

      // Round-trip a no-op through the server so all of the above has certainly been processed.
      const sentinel = await rawJoin(roomId);
      sentinel.close();
      attacker.close();
      forged.close();
      outsider.close();

      const after = await serverState(roomId);
      expect(after.domIds).toEqual([widgetId]);
      expect(after.objectIds).toContain('e2e_sync_rect');
      expect(after.objectIds).not.toContain('evil');

      // Host and viewer pages are unchanged.
      const hostState = await boardState(host);
      expect(hostState.widgets).toEqual([widgetId]);
      expect(hostState.objects).toContain('e2e_sync_rect');
      const viewerState = await boardState(viewer);
      expect(viewerState.widgets).toEqual([widgetId]);
      expect(viewerState.objects).toContain('e2e_sync_rect');
    } finally {
      await close();
    }
  });

  test('positive control: a raw client holding the host token can write, a late joiner sees it', async () => {
    const roomId = `e2e${Math.random().toString(36).slice(2, 10)}`;
    const owner = await rawJoin(roomId);
    expect(owner.role()).toBe('host');
    const token = owner.hostToken();
    expect(token).toBeTruthy();

    owner.socket.emit('dom-elements-update', {
      roomId,
      domElements: { w1: { id: 'w1', html: '<b>x</b>', x: 1, y: 2, width: 300, height: 200 } },
    });
    await expect.poll(async () => (await serverState(roomId)).domIds).toEqual(['w1']);

    // Reconnecting with the token restores host rights; without it the same person is a viewer.
    const rejoinedWithToken = await rawJoin(roomId, token);
    expect(rejoinedWithToken.role()).toBe('host');
    const rejoinedWithout = await rawJoin(roomId);
    expect(rejoinedWithout.role()).toBe('viewer');

    rejoinedWithToken.socket.emit('dom-elements-update', { roomId, domElements: {} });
    await expect.poll(async () => (await serverState(roomId)).domIds).toEqual([]);

    owner.close();
    rejoinedWithToken.close();
    rejoinedWithout.close();
  });
});
