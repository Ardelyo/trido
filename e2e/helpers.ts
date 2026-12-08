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
  /** ids of every fabric object on the live canvas (placeholders included) */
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
      placeholders: objs.filter((o) => o.isDomPlaceholder).map((o) => o.id),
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
