/* eslint-disable @typescript-eslint/no-explicit-any -- page.evaluate bodies touch untyped window globals */
import { expect, test } from '@playwright/test';
import { addWidget, boardState, openBoard, trackPageErrors } from './helpers';

/** Every payload tries to bump window.__xss; the sanitizer must prevent all of them. */
const MALICIOUS_HTML = [
  '<h3 id="benign-title">Benign widget</h3>',
  '<p class="benign-body">Safe <b>bold</b> text</p>',
  '<img id="x1" src="x" onerror="window.__xss++">',
  '<img id="x2"/src=x/onerror="window.__xss++">',
  '<svg id="x3" onload="window.__xss++"><circle r="5"/></svg>',
  '<svg><script>window.__xss++</script></svg>',
  '<script>window.__xss++</script>',
  '<a id="x4" href="javascript:window.__xss++">js link</a>',
  '<a id="x5" href="jav&#x61;script:window.__xss++">entity js link</a>',
  '<iframe id="x6" srcdoc="<script>parent.__xss++</script>"></iframe>',
  '<details open ontoggle="window.__xss++"><summary>t</summary></details>',
  '<input autofocus onfocus="window.__xss++">',
  '<div id="x7" style="background:url(javascript:window.__xss++)">style</div>',
  '<a id="ok-link" href="https://example.com/">safe link</a>',
].join('\n');

test.describe('widget HTML sanitization', () => {
  test('malicious markup executes nothing while benign markup renders', async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.addInitScript(() => {
      (window as any).__xss = 0;
    });
    await openBoard(page);

    const id = await addWidget(page, MALICIOUS_HTML, { width: 420, height: 320 });

    const root = page.locator('[data-widget-root]').first();
    await expect(root).toBeVisible();
    await expect(root.locator('#benign-title')).toHaveText('Benign widget');
    await expect(root.locator('.benign-body b')).toHaveText('bold');

    // Dangerous elements/attributes were stripped.
    await expect(root.locator('script, iframe')).toHaveCount(0);
    await expect(root.locator('[onerror], [onload], [onfocus], [ontoggle]')).toHaveCount(0);
    const hrefs = await root.locator('a').evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''));
    expect(hrefs.filter((h) => /^\s*javascript:/i.test(h))).toEqual([]);
    await expect(root.locator('#ok-link')).toHaveAttribute('href', 'https://example.com/');

    // Give any async handler / image error event time to fire.
    await page.waitForTimeout(500);

    expect(await page.evaluate(() => (window as any).__xss)).toBe(0);
    expect(errors, `unexpected page errors:\n${errors.join('\n')}`).toEqual([]);
    expect((await boardState(page)).widgets).toContain(id);
  });
});
