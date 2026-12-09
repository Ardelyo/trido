/* eslint-disable @typescript-eslint/no-explicit-any -- page.evaluate bodies touch untyped window globals */
import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { addRect, addWidget, boardState, callStore, openBoard, readStore } from './helpers';

// Single-source-of-truth contract: widgets live ONLY in the store, fabric placeholders are derived from it.

const widgetGeom = (page: Page, id: string) =>
  readStore<{ x: number; y: number; width: number; height: number; rotation: number } | null>(
    page,
    `s => { const w = s.domElements['${id}']; return w ? { x: w.x, y: w.y, width: w.width, height: w.height, rotation: w.rotation } : null; }`,
  );

const livePlaceholders = (page: Page) =>
  page.evaluate(() => (window as any).__sceneState().placeholders as { id: string; left: number; top: number; width: number; height: number }[]);

const selectPlaceholder = (page: Page, id: string) => page.evaluate((i) => (window as any).__sceneState().select(i), id);

/** Let the mouse reach the fabric placeholder underneath the widget (the DOM widget normally covers it). */
const exposePlaceholders = (page: Page) => page.addStyleTag({ content: '[data-widget-root], [data-widget-root] *{pointer-events:none !important}' });

const screenPoint = (page: Page, wx: number, wy: number) =>
  page.evaluate(async ([x, y]) => {
    const storePath = '/store.ts';
    const { useStore } = await import(/* @vite-ignore */ storePath);
    const vt: number[] = useStore.getState().viewportTransform;
    const r = document.querySelector('#smartboard-stage-container canvas')!.getBoundingClientRect();
    return { x: r.left + vt[0] * (x as number) + vt[4], y: r.top + vt[3] * (y as number) + vt[5] };
  }, [wx, wy]);

test.describe('scene model: store is the single source of truth', () => {
  test('mouse drag of a placeholder updates the store, and survives a page switch', async ({ page }) => {
    await openBoard(page);
    const id = await addWidget(page, '<h3>drag me</h3>', { x: 400, y: 300, width: 320, height: 200 });
    await exposePlaceholders(page);
    await expect.poll(async () => (await livePlaceholders(page)).map((p) => p.id)).toEqual([id]);

    const from = await screenPoint(page, 400, 300);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, from.y + 30, { steps: 5 });
    await page.mouse.move(from.x + 140, from.y + 90, { steps: 5 });
    await page.mouse.up();

    await expect.poll(async () => (await widgetGeom(page, id))!.x).toBeGreaterThan(500);
    const moved = (await widgetGeom(page, id))!;
    expect(moved.y).toBeGreaterThan(370);
    const ph = (await livePlaceholders(page))[0];
    expect(Math.abs(ph.left - moved.x)).toBeLessThan(1);
    expect(Math.abs(ph.top - moved.y)).toBeLessThan(1);

    // page 2 and back: geometry persists, still exactly one placeholder
    await page.getByRole('button', { name: 'Tambah Halaman Baru' }).click();
    await expect.poll(async () => (await boardState(page)).currentPageIndex).toBe(1);
    await expect.poll(async () => (await livePlaceholders(page)).length).toBe(0);
    await page.getByRole('button', { name: '1', exact: true }).click();
    await expect.poll(async () => (await boardState(page)).currentPageIndex).toBe(0);
    await expect.poll(async () => (await livePlaceholders(page)).map((p) => p.id)).toEqual([id]);
    expect(await widgetGeom(page, id)).toMatchObject({ x: moved.x, y: moved.y });
  });

  test('undo of a widget move restores its geometry (store and placeholder)', async ({ page }) => {
    await openBoard(page);
    const id = await addWidget(page, '<h3>undo move</h3>', { x: 400, y: 300 });
    await exposePlaceholders(page);
    const start = (await widgetGeom(page, id))!;

    const from = await screenPoint(page, 400, 300);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 100, from.y + 80, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => (await widgetGeom(page, id))!.x).toBeGreaterThan(start.x + 50);

    await callStore(page, 'undoCanvas');
    await expect.poll(async () => (await widgetGeom(page, id))!.x).toBe(start.x);
    expect((await widgetGeom(page, id))!.y).toBe(start.y);
    const ph = (await livePlaceholders(page))[0];
    expect(ph.left).toBe(start.x);
    await callStore(page, 'redoCanvas');
    await expect.poll(async () => (await widgetGeom(page, id))!.x).toBeGreaterThan(start.x + 50);
  });

  test('Delete key on a selected placeholder removes widget + placeholder; undo brings both back with state', async ({ page }) => {
    await openBoard(page);
    const id = await addWidget(page, '<h3 id="del-me">keep my content</h3>');
    await page.evaluate(async (i) => {
      const storePath = '/store.ts';
      const { useStore } = await import(/* @vite-ignore */ storePath);
      useStore.getState().updateDomElement(i, { config: { title: 'Penting', marks: [1, 2, 3] } });
    }, id);
    await selectPlaceholder(page, id);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await page.keyboard.press('Delete');

    await expect.poll(async () => (await boardState(page)).widgets).toEqual([]);
    expect((await livePlaceholders(page)).length).toBe(0);
    await expect(page.locator('[data-widget-root]')).toHaveCount(0);

    await callStore(page, 'undoCanvas');
    await expect.poll(async () => (await boardState(page)).widgets).toEqual([id]);
    expect((await livePlaceholders(page)).map((p) => p.id)).toEqual([id]);
    expect(await readStore(page, `s => s.domElements['${id}'].config`)).toEqual({ title: 'Penting', marks: [1, 2, 3] });
    await expect(page.locator('[data-widget-root] #del-me')).toHaveText('keep my content');
  });

  test('widgets on both pages survive rapid page flipping, one placeholder each', async ({ page }) => {
    await openBoard(page);
    const pageButton = (n: number) => page.getByRole('button', { name: String(n), exact: true });
    const w1 = await addWidget(page, '<h3>one</h3>', { x: 300, y: 250 });
    await page.getByRole('button', { name: 'Tambah Halaman Baru' }).click();
    await expect.poll(async () => (await boardState(page)).currentPageIndex).toBe(1);
    const w2 = await addWidget(page, '<h3>two</h3>', { x: 500, y: 350 });

    for (let i = 0; i < 8; i++) {
      await pageButton(1).click();
      await pageButton(2).click();
    }
    await pageButton(1).click();
    await expect.poll(async () => (await boardState(page)).currentPageIndex).toBe(0);
    await expect.poll(async () => (await livePlaceholders(page)).map((p) => p.id)).toEqual([w1]);
    let st = await boardState(page);
    expect(st.pageWidgets).toEqual([[w1], [w2]]);

    await pageButton(2).click();
    await expect.poll(async () => (await boardState(page)).currentPageIndex).toBe(1);
    await expect.poll(async () => (await livePlaceholders(page)).map((p) => p.id)).toEqual([w2]);
    st = await boardState(page);
    expect(st.pageWidgets).toEqual([[w1], [w2]]);
    // persisted canvases contain no placeholders
    const persisted = await page.evaluate(async () => {
      const storePath = '/store.ts';
      const { useStore } = await import(/* @vite-ignore */ storePath);
      (window as any).__snapshotCanvas?.();
      return JSON.stringify(useStore.getState().pages.map((p: any) => p.canvas));
    });
    expect(persisted).not.toContain('isDomPlaceholder');
  });

  test('saved board reloads from IndexedDB with its widgets and exactly one placeholder each', async ({ page }) => {
    await openBoard(page);
    const w = await addWidget(page, '<h3 id="persisted">saved widget</h3>', { x: 350, y: 280 });
    await addRect(page, 'persist_rect');
    await page.evaluate(async () => {
      const storePath = '/store.ts';
      const { useStore } = await import(/* @vite-ignore */ storePath);
      await useStore.getState().saveCurrentSession('Scene persist');
    });
    const sessionId = await readStore<string>(page, 's => s.currentSessionId');
    expect(sessionId).toBeTruthy();

    await page.reload();
    await page.waitForFunction(() => typeof (window as any).__sceneState === 'function', undefined, { timeout: 30_000 });
    await page.evaluate(async (id) => {
      const storePath = '/store.ts';
      const { useStore } = await import(/* @vite-ignore */ storePath);
      await useStore.getState().loadSessionData(id);
    }, sessionId);

    await expect.poll(async () => (await boardState(page)).widgets).toEqual([w]);
    await expect.poll(async () => (await livePlaceholders(page)).map((p) => p.id)).toEqual([w]);
    await expect(page.locator('[data-widget-root] #persisted')).toHaveText('saved widget');
    expect((await boardState(page)).objects).toContain('persist_rect');
  });

  test('legacy .trido (placeholders inside canvas JSON) imports with one placeholder per widget', async ({ page }) => {
    const fixture = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'tests/fixtures/legacy-board.trido.json'), 'utf8'));
    await openBoard(page);
    await page.evaluate(async (data) => {
      const storePath = '/store.ts';
      const { useStore } = await import(/* @vite-ignore */ storePath);
      await useStore.getState().importProjectSession(data);
    }, fixture);

    await expect.poll(async () => (await livePlaceholders(page)).map((p) => p.id).sort()).toEqual(['no_placeholder_1', 'note_1', 'web_1']);
    const st = await boardState(page);
    expect(st.widgets.sort()).toEqual(['no_placeholder_1', 'note_1', 'web_1']);
    expect(st.objects).toContain('shape_1');
    expect(st.objects).not.toContain('ghost_1');
    await expect(page.locator('[data-widget-root] #legacy-widget')).toHaveText('Widget lama');
    // undo/redo keep exactly one placeholder per widget
    await callStore(page, 'undoCanvas');
    await callStore(page, 'redoCanvas');
    expect((await livePlaceholders(page)).length).toBe(3);
  });

  test('AI undo (revertAiTransaction) reverts the shape of its turn and keeps the earlier widget + placeholder', async ({ page }) => {
    await openBoard(page);
    const w = await addWidget(page, '<h3>ai widget</h3>');
    await addRect(page, 'ai_rect');
    await expect.poll(async () => readStore(page, 's => !!s.aiTransaction')).toBe(true);
    await callStore(page, 'revertAiTransaction');
    // The widget was created in an earlier AI turn than the shape: reverting the shape's turn keeps the widget.
    await expect.poll(async () => (await boardState(page)).objects).not.toContain('ai_rect');
    expect((await boardState(page)).widgets).toEqual([w]);
    expect((await livePlaceholders(page)).map((p) => p.id)).toEqual([w]);
  });
});
