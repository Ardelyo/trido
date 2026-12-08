import { expect, test } from '@playwright/test';
import { addWidget, boardState, openBoard } from './helpers';

// Regression for audit B2: flipping pages quickly used to overwrite the stored widgets of a page.
test('widgets stay on their own page when switching pages rapidly', async ({ page }) => {
  await openBoard(page);

  const pageButton = (n: number) => page.getByRole('button', { name: String(n), exact: true });
  const widgetId = await addWidget(page, '<h3 id="page1-widget">Page one widget</h3>');
  await expect(page.locator('[data-widget-root] #page1-widget')).toBeVisible();

  // Add page 2 with the real "+" button (becomes the current page).
  await page.getByRole('button', { name: 'Tambah Halaman Baru' }).click();
  await expect(pageButton(2)).toBeVisible();
  await expect.poll(async () => (await boardState(page)).currentPageIndex).toBe(1);
  expect((await boardState(page)).widgets).toEqual([]);
  await expect(page.locator('[data-widget-root]')).toHaveCount(0);

  // Rapid back-and-forth through the page indicator, without waiting for the canvas to settle in between.
  for (let i = 0; i < 6; i++) {
    await pageButton(1).click();
    await pageButton(2).click();
  }
  await pageButton(1).click();

  await expect.poll(async () => (await boardState(page)).currentPageIndex).toBe(0);
  await expect(page.locator('[data-widget-root] #page1-widget')).toBeVisible();

  const state = await boardState(page);
  expect(state.pageCount).toBe(2);
  expect(state.pageWidgets[0]).toEqual([widgetId]);
  expect(state.pageWidgets[1]).toEqual([]);
  expect(state.placeholders).toContain(widgetId);

  // Page 2 stays empty.
  await pageButton(2).click();
  await expect.poll(async () => (await boardState(page)).currentPageIndex).toBe(1);
  await expect(page.locator('[data-widget-root]')).toHaveCount(0);
  const onTwo = await boardState(page);
  expect(onTwo.widgets).toEqual([]);
  expect(onTwo.pageWidgets[0]).toEqual([widgetId]);

  // And page 1 still has it after the last switch back.
  await pageButton(1).click();
  await expect(page.locator('[data-widget-root] #page1-widget')).toBeVisible();
});
