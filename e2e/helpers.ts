/* eslint-disable @typescript-eslint/no-explicit-any -- page.evaluate bodies touch untyped window globals */
import { expect, type Page } from '@playwright/test';

/** Collects uncaught page errors so a test can assert there were none. */
export const trackPageErrors = (page: Page): string[] => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
};

/**
 * Open the board and wait until fabric, the canvas and the dev-only store hooks are ready.
 * Extra `search` (e.g. `?room=abc`) is appended to /app.
 */
export const openBoard = async (page: Page, search = ''): Promise<void> => {
  await page.goto(`/app${search}`);
  await page.waitForFunction(() => Boolean((window as any).fabric), undefined, { timeout: 30_000 });
  await expect(page.locator('canvas').first()).toBeAttached({ timeout: 30_000 });
  await page.waitForFunction(() => typeof (window as any).__snapshotCanvas === 'function', undefined, { timeout: 30_000 });
};

export interface BoardState {
  /** ids of widgets (domElements) on the current page */
  widgets: string[];
  /** ids of the persisted (drawn) fabric objects of the current page; widget placeholders are not persisted */
  objects: string[];
  /** ids of fabric objects that are widget placeholders */
  placeholders: string[];
  currentPageIndex: number;
  pageCount: number;
  /** widget ids stored per page (the current page reflects the live `domElements`) */
  pageWidgets: string[][];
  /** canvas object ids stored per page (the current page is re-snapshotted first) */
  pageObjects: string[][];
}

/** Snapshot of the live board via the dev-only store module and `window.__snapshotCanvas`. */
export const boardState = (page: Page): Promise<BoardState> =>
  page.evaluate(async () => {
    const storePath = '/store.ts';
    const { useStore } = await import(/* @vite-ignore */ storePath);
    (window as any).__snapshotCanvas?.();
    const s = useStore.getState();
    const objs: any[] = (s.pages[s.currentPageIndex]?.canvas?.objects as any[]) ?? [];
    const pageObjects: string[][] = s.pages.map((p: any) => ((p.canvas?.objects as any[]) ?? []).map((o) => o.id));
    const pageWidgets: string[][] = s.pages.map((p: any, i: number) =>
      Object.keys(i === s.currentPageIndex ? s.domElements : p.dom ?? {}),
    );
    return {
      widgets: Object.keys(s.domElements),
      objects: objs.map((o) => o.id),
      // Placeholders are derived state (never persisted): read them from the LIVE canvas.
      placeholders: ((window as any).__sceneState?.().placeholders ?? []).map((p: any) => p.id),
      currentPageIndex: s.currentPageIndex,
      pageCount: s.pages.length,
      pageWidgets,
      pageObjects,
    };
  });

/** Queue an AI widget (RENDER_HTML) and wait until the store has registered it; returns its generated id. */
export const addWidget = async (
  page: Page,
  html: string,
  opts: { x?: number; y?: number; width?: number; height?: number } = {},
): Promise<string> => {
  const before = (await boardState(page)).widgets;
  await page.evaluate(
    async (a) => {
      const storePath = '/store.ts';
      const { useStore } = await import(/* @vite-ignore */ storePath);
      useStore.getState().addAction({
        id: `e2e_w_${Math.random().toString(36).slice(2, 8)}`,
        status: 'PENDING',
        type: 'RENDER_HTML',
        payload: { html: a.html, x: a.x, y: a.y, width: a.width, height: a.height, componentType: 'CUSTOM' },
      });
    },
    { html, x: opts.x ?? 300, y: opts.y ?? 250, width: opts.width ?? 320, height: opts.height ?? 200 },
  );
  let created = '';
  await expect
    .poll(async () => {
      const now = (await boardState(page)).widgets;
      created = now.find((id) => !before.includes(id)) ?? '';
      return created;
    }, { message: 'widget should be registered in the store' })
    .not.toBe('');
  return created;
};

/** Queue a rectangle (CREATE_SHAPE) with a known id and wait until it exists on the canvas. */
export const addRect = async (
  page: Page,
  id: string,
  opts: { x?: number; y?: number; width?: number; height?: number; fill?: string } = {},
): Promise<void> => {
  await page.evaluate(
    async (a) => {
      const storePath = '/store.ts';
      const { useStore } = await import(/* @vite-ignore */ storePath);
      useStore.getState().addAction({
        id: `e2e_s_${Math.random().toString(36).slice(2, 8)}`,
        status: 'PENDING',
        type: 'CREATE_SHAPE',
        payload: { shapeType: 'RECTANGLE', x: a.x, y: a.y, width: a.width, height: a.height, fill: a.fill, nodeId: a.id },
      });
    },
    { id, x: opts.x ?? 700, y: opts.y ?? 400, width: opts.width ?? 120, height: opts.height ?? 80, fill: opts.fill ?? '#ff0000' },
  );
  await expect
    .poll(async () => (await boardState(page)).objects, { message: `shape ${id} should be on the canvas` })
    .toContain(id);
};

/** Call a zero-argument store action by name (e.g. `undoCanvas`). */
export const callStore = (page: Page, method: string, ...args: unknown[]): Promise<void> =>
  page.evaluate(
    async ({ method, args }) => {
      const storePath = '/store.ts';
      const { useStore } = await import(/* @vite-ignore */ storePath);
      useStore.getState()[method](...args);
    },
    { method, args },
  );

/** Wait until every finite CSS/Web animation has finished (entrance transitions), so visual scans are stable. */
export const waitForAnimationsToSettle = async (page: Page): Promise<void> => {
  await page.waitForLoadState('networkidle');
  await page.waitForFunction(
    () =>
      document
        .getAnimations()
        .every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity),
    undefined,
    { timeout: 15_000 },
  );
  // two frames for style/layout to flush
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
};

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// Appended helpers: quiz widgets (Student mode) and mocked AI endpoints (streaming / self-correction).
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
import type { Route } from '@playwright/test';

/** The host's room id (the board creator keeps it in sessionStorage for the tab). */
export const hostRoomIdOf = (page: Page): Promise<string> =>
  page.evaluate(() => sessionStorage.getItem('trido_host_room') ?? '');

/** Read something from the Zustand store; `selector` is a function SOURCE evaluated in the page, e.g. `s => s.isThinking`. */
export const readStore = <T = unknown>(page: Page, selector: string): Promise<T> =>
  page.evaluate(
    async (src) => {
      const storePath = '/store.ts';
      const { useStore } = await import(/* @vite-ignore */ storePath);
      const fn = new Function(`return (${src})`)();
      return fn(useStore.getState());
    },
    selector,
  ) as Promise<T>;

/**
 * Queue a quiz widget exactly like the AI's `add_component` does (RENDER_HTML with `componentType` + `config`) and wait
 * until the store has registered it; returns its generated id.
 */
export const addQuizWidget = async (
  page: Page,
  componentType: string,
  config: Record<string, unknown>,
  opts: { x?: number; y?: number; width?: number; height?: number } = {},
): Promise<string> => {
  const before = (await boardState(page)).widgets;
  await page.evaluate(
    async (a) => {
      const storePath = '/store.ts';
      const { useStore } = await import(/* @vite-ignore */ storePath);
      useStore.getState().addAction({
        id: `e2e_q_${Math.random().toString(36).slice(2, 8)}`,
        status: 'PENDING',
        type: 'RENDER_HTML',
        payload: { html: `<div>${a.componentType}</div>`, x: a.x, y: a.y, width: a.width, height: a.height, componentType: a.componentType, config: a.config },
      });
    },
    { componentType, config, x: opts.x ?? 640, y: opts.y ?? 380, width: opts.width ?? 480, height: opts.height ?? 520 },
  );
  let created = '';
  await expect
    .poll(async () => {
      const now = (await boardState(page)).widgets;
      created = now.find((id) => !before.includes(id)) ?? '';
      return created;
    }, { message: 'quiz widget should be registered in the store' })
    .not.toBe('');
  return created;
};

/** Full JSON of the objects on the current page's live canvas (via `window.__snapshotCanvas`). */
export const canvasObjectsJson = (page: Page): Promise<any[]> =>
  page.evaluate(async () => {
    const storePath = '/store.ts';
    const { useStore } = await import(/* @vite-ignore */ storePath);
    (window as any).__snapshotCanvas?.();
    const s = useStore.getState();
    return JSON.parse(JSON.stringify((s.pages[s.currentPageIndex]?.canvas?.objects as any[]) ?? []));
  });

/** Axis-aligned world-space box of a serialised fabric object (origin + scale aware, no rotation). */
export const jsonObjectBox = (o: any) => {
  const w = (o.width ?? 0) * Math.abs(o.scaleX ?? 1);
  const h = (o.height ?? 0) * Math.abs(o.scaleY ?? 1);
  const fx = o.originX === 'center' ? 0.5 : o.originX === 'right' ? 1 : 0;
  const fy = o.originY === 'center' ? 0.5 : o.originY === 'bottom' ? 1 : 0;
  return { left: (o.left ?? 0) - fx * w, top: (o.top ?? 0) - fy * h, width: w, height: h };
};

/** Overlapping area (px²) of two serialised fabric objects. */
export const overlapArea = (a: any, b: any): number => {
  const A = jsonObjectBox(a);
  const B = jsonObjectBox(b);
  const w = Math.min(A.left + A.width, B.left + B.width) - Math.max(A.left, B.left);
  const h = Math.min(A.top + A.height, B.top + B.height) - Math.max(A.top, B.top);
  return w > 0 && h > 0 ? w * h : 0;
};

/** Open the AI chat drawer (store action, idempotent) and send `text` through the real chat textarea. */
export const sendChatPrompt = async (page: Page, text: string): Promise<void> => {
  await page.evaluate(async () => {
    const storePath = '/store.ts';
    const { useStore } = await import(/* @vite-ignore */ storePath);
    if (!useStore.getState().isAiDrawerOpen) useStore.getState().toggleAiDrawer();
  });
  const box = page.locator('textarea').first();
  await expect(box).toBeEnabled();
  await box.fill(text);
  await box.press('Enter');
};

// ── AI endpoint mocks ───────────────────────────────────────────────────────────────────────────────────────

/** Serialise events as a Server-Sent-Events body (one JSON object per `data:` line). */
export const sseBody = (events: unknown[]): string => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');

export interface MockAiRequest {
  /** Parsed JSON body of the request. */
  body: any;
  /** 1-based index among requests to the same endpoint. */
  n: number;
}

export type MockStreamReply =
  /** A well-formed SSE body made of these events. */
  | { events: unknown[]; status?: number }
  /** An error status with a JSON body (e.g. 404 = "no streaming endpoint"). */
  | { status: number; json?: unknown };

export interface MockAiOptions {
  stream?: (req: MockAiRequest) => MockStreamReply | Promise<MockStreamReply>;
  generate?: (req: MockAiRequest) => { status?: number; json: unknown } | Promise<{ status?: number; json: unknown }>;
}

export interface MockAi {
  streamRequests: MockAiRequest[];
  generateRequests: MockAiRequest[];
  /** Any other `/api/ai/*` URL the page tried to reach (they all get a 500). */
  unmocked: string[];
}

const postJson = (route: Route): any => {
  try { return route.request().postDataJSON(); } catch { return null; }
};

/**
 * Route EVERY `/api/ai/**` call of the page to local fakes so no live provider is ever contacted. Status polling gets a
 * healthy "online" answer; `generate-stream` / `generate` go to the given handlers; anything else is a 500 and recorded
 * in `unmocked`. Playwright runs the most recently registered route first, so a test can still layer its own on top.
 */
export const mockAiEndpoints = async (page: Page, opts: MockAiOptions = {}): Promise<MockAi> => {
  const mock: MockAi = { streamRequests: [], generateRequests: [], unmocked: [] };

  await page.route('**/api/ai/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith('/api/ai/status')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ mode: 'gemini', model: 'mock-model', online: true, geminiStatus: { online: true, reason: 'mock' } }),
      });
    }
    if (path.endsWith('/api/ai/generate-stream')) {
      const req: MockAiRequest = { body: postJson(route), n: mock.streamRequests.length + 1 };
      mock.streamRequests.push(req);
      const reply: MockStreamReply = opts.stream ? await opts.stream(req) : { events: [{ type: 'done', textResponse: '', functionCallCount: 0, validationErrors: [], streamed: true }] };
      if ('events' in reply) {
        return route.fulfill({
          status: reply.status ?? 200,
          headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' },
          body: sseBody(reply.events),
        });
      }
      return route.fulfill({ status: reply.status, contentType: 'application/json', body: JSON.stringify(reply.json ?? { error: 'mock', code: 'server_error', retryable: false }) });
    }
    if (path.endsWith('/api/ai/generate')) {
      const req: MockAiRequest = { body: postJson(route), n: mock.generateRequests.length + 1 };
      mock.generateRequests.push(req);
      const reply = opts.generate ? await opts.generate(req) : { json: { textResponse: '', functionCalls: [], validationErrors: [] } };
      return route.fulfill({ status: reply.status ?? 200, contentType: 'application/json', body: JSON.stringify(reply.json) });
    }
    mock.unmocked.push(`${route.request().method()} ${path}`);
    return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'not mocked in e2e', code: 'server_error', retryable: false }) });
  });

  return mock;
};

// ── Hand-driven streaming `fetch` stub ──────────────────────────────────────────────────────────────────────

export interface StreamStubRequest {
  body: any;
  /** The page aborted the request (Cancel button / controller). */
  aborted: boolean;
  /** Chunks already handed to the page. */
  released: number;
  total: number;
  closed: boolean;
}

export interface StreamStub {
  requests: () => Promise<StreamStubRequest[]>;
  /** Hand the next `count` (default 1) chunks of request `index` to the page. */
  release: (index: number, count?: number) => Promise<void>;
  /** Normal end of stream. */
  close: (index: number) => Promise<void>;
  /** Connection drop: the reader rejects with a network error. */
  drop: (index: number) => Promise<void>;
}

/**
 * Replace `window.fetch` for `/api/ai/generate-stream` with a Response whose body is a real `ReadableStream` that only
 * emits a chunk when the TEST releases it. Request k (0-based) plays `plans[k]` (the last plan repeats). This makes
 * "text arrives before done" assertions deterministic without timers. Call BEFORE the page navigates.
 */
export const installStreamStub = async (page: Page, plans: string[][]): Promise<StreamStub> => {
  await page.addInitScript((plansArg: string[][]) => {
    const w = window as any;
    const realFetch = window.fetch.bind(window);
    const state = { plans: plansArg, reqs: [] as any[] };
    w.__e2eStream = state;
    window.fetch = (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : input?.url ?? String(input);
      if (!url.includes('/api/ai/generate-stream')) return realFetch(input, init);
      const idx = state.reqs.length;
      const plan: string[] = state.plans[Math.min(idx, state.plans.length - 1)] ?? [];
      let body: any = null;
      try { body = JSON.parse(init?.body as string); } catch { /* not JSON */ }
      const enc = new TextEncoder();
      const rec: any = { body, aborted: false, released: 0, total: plan.length, closed: false, ctrl: null as any };
      state.reqs.push(rec);
      const stream = new ReadableStream<Uint8Array>({
        start(ctrl) { rec.ctrl = ctrl; },
      });
      rec.release = (count: number) => {
        for (let i = 0; i < count && rec.released < plan.length; i++) {
          if (rec.aborted || rec.closed) return;
          rec.ctrl.enqueue(enc.encode(plan[rec.released++]));
        }
      };
      init?.signal?.addEventListener('abort', () => {
        if (rec.closed) return;
        rec.aborted = true;
        rec.closed = true;
        try { rec.ctrl.error(new DOMException('The operation was aborted.', 'AbortError')); } catch { /* already closed */ }
      }, { once: true });
      return Promise.resolve(new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    };
  }, plans);

  return {
    requests: () =>
      page.evaluate(() => ((window as any).__e2eStream?.reqs ?? []).map((r: any) => ({
        body: r.body, aborted: r.aborted, released: r.released, total: r.total, closed: r.closed,
      }))),
    release: (index, count = 1) =>
      page.evaluate(([i, c]) => { (window as any).__e2eStream.reqs[i as number].release(c as number); }, [index, count] as [number, number]),
    close: (index) =>
      page.evaluate((i) => {
        const r = (window as any).__e2eStream.reqs[i];
        if (r.closed) return;
        r.closed = true;
        try { r.ctrl.close(); } catch { /* already closed */ }
      }, index),
    drop: (index) =>
      page.evaluate((i) => {
        const r = (window as any).__e2eStream.reqs[i];
        if (r.closed) return;
        r.closed = true;
        try { r.ctrl.error(new TypeError('network error')); } catch { /* already closed */ }
      }, index),
  };
};
