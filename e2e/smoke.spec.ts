/* eslint-disable @typescript-eslint/no-explicit-any -- page.evaluate bodies touch untyped window globals */
import { expect, test } from '@playwright/test';
import { openBoard, trackPageErrors } from './helpers';

test.describe('smoke', () => {
  test('landing page loads without page errors', async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.goto('/?landing=true');
    await expect(page.locator('body')).not.toBeEmpty();
    await expect(page.locator('h1').first()).toBeVisible();
    // Give lazy modules and animations a moment to throw if they are going to.
    await page.waitForLoadState('networkidle');
    expect(errors, `unexpected page errors:\n${errors.join('\n')}`).toEqual([]);
  });

  test('/app loads with vendored fabric and a canvas, zero page errors', async ({ page }) => {
    const errors = trackPageErrors(page);
    await openBoard(page);

    const fabricVersion = await page.evaluate(() => (window as any).fabric?.version as string | undefined);
    expect(fabricVersion).toMatch(/^5\./);
    expect(await page.locator('canvas').count()).toBeGreaterThan(0);

    await page.waitForLoadState('networkidle');
    expect(errors, `unexpected page errors:\n${errors.join('\n')}`).toEqual([]);
  });

  test('health endpoint reports ok', async ({ request }) => {
    const res = await request.get('/api/health');
    expect(res.ok()).toBeTruthy();
    expect((await res.json()).status).toBe('ok');
  });
});
