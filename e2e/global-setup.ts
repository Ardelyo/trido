import { chromium, type FullConfig } from '@playwright/test';
import { chromiumLaunchOptions } from './browser';

/**
 * Warm-up: the first page load makes Vite discover and pre-bundle dependencies and may trigger a full page
 * reload ("optimized dependencies changed"). Doing that once here keeps the first real test from being
 * interrupted by a navigation (cold CI cache).
 */
export default async function globalSetup(config: FullConfig): Promise<void> {
  const baseURL = config.projects[0]?.use?.baseURL ?? 'http://localhost:3100';
  const browser = await chromium.launch(chromiumLaunchOptions);
  try {
    const page = await browser.newPage();
    for (const route of ['/app', '/?landing=true']) {
      await page.goto(`${baseURL}${route}`, { waitUntil: 'networkidle', timeout: 90_000 });
      await page.waitForFunction(() => Boolean(document.body && document.body.children.length), undefined, { timeout: 30_000 });
    }
    // Let any dependency-optimizer reload settle, then confirm the board is up.
    await page.goto(`${baseURL}/app`, { waitUntil: 'networkidle', timeout: 90_000 });
    await page.waitForFunction(() => Boolean((window as unknown as { fabric?: unknown }).fabric), undefined, { timeout: 30_000 });
  } finally {
    await browser.close();
  }
}
