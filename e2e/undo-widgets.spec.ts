import { expect, test } from '@playwright/test';
import { addRect, addWidget, boardState, callStore, openBoard } from './helpers';

// Regression for audit B1: Undo used to delete every AI widget (fabric's loadFromJSON -> clear() fires
// object:removed for every object). Undo must only revert the shape.
test('undo removes the shape but keeps the AI widget state and its placeholder', async ({ page }) => {
  await openBoard(page);

  const widgetId = await addWidget(page, '<h3 id="keep-me">Persistent widget</h3>');
  await addRect(page, 'e2e_rect_1');

  const before = await boardState(page);
  expect(before.widgets).toEqual([widgetId]);
  expect(before.objects).toContain('e2e_rect_1');
  expect(before.placeholders).toContain(widgetId);

  await callStore(page, 'undoCanvas');

  await expect
    .poll(async () => (await boardState(page)).objects, { message: 'shape should be undone' })
    .not.toContain('e2e_rect_1');

  const after = await boardState(page);
  expect(after.widgets).toEqual([widgetId]);
  expect(after.placeholders).toContain(widgetId);
  await expect(page.locator('[data-widget-root] #keep-me')).toHaveText('Persistent widget');

  // Redo brings the shape back and the widget is still there.
  await callStore(page, 'redoCanvas');
  await expect
    .poll(async () => (await boardState(page)).objects, { message: 'shape should be redone' })
    .toContain('e2e_rect_1');
  const redone = await boardState(page);
  expect(redone.widgets).toEqual([widgetId]);
  expect(redone.placeholders).toContain(widgetId);
});
