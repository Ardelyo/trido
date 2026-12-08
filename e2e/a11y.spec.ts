import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { addWidget, boardState, openBoard, waitForAnimationsToSettle } from './helpers';

/**
 * Accessibility gate (axe-core, WCAG 2.0/2.1/2.2 A + AA + best-practice) and keyboard / target-size checks.
 *
 * - Every scan writes full results to e2e/.artifacts/ (gitignored) as JSON + a small HTML report,
 *   and appends its counts to e2e/.artifacts/a11y-summary.json.
 * - The tests fail on ANY critical / serious / moderate violation that is not listed in
 *   e2e/a11y-known-issues.json. That file is an (intentionally empty) debt list: it must stay `[]`.
 *   If you really must tolerate something, add an entry { rule, selector, page?, reason } and delete it ASAP.
 * - Scans cover: landing, /app, settings, history, export dialog, a widget on the board, the AI chat
 *   drawer, the lesson planner dialog, the quick guide, the share dialog and the high-contrast + large-UI mode.
 * - docs/ACCESSIBILITY.md describes what is (and is not) covered.
 */

interface KnownIssue {
  /** axe rule id, e.g. "color-contrast" */
  rule: string;
  /** substring matched against the node's CSS selector path (axe `target`), e.g. "button.foo" */
  selector: string;
  /** which scan the entry applies to; omit for all */
  page?: string;
  reason: string;
}

const ARTIFACT_DIR = path.join(import.meta.dirname, '.artifacts');
const parsed = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'a11y-known-issues.json'), 'utf8'));
const KNOWN_ISSUES: KnownIssue[] = Array.isArray(parsed) ? parsed : (parsed.entries ?? []);

const BLOCKING = new Set(['critical', 'serious', 'moderate']);
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

type AxeResults = Awaited<ReturnType<AxeBuilder['analyze']>>;

const scan = async (page: Page): Promise<AxeResults> => new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();

const writeArtifacts = (name: string, results: AxeResults) => {
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(ARTIFACT_DIR, `a11y-${name}.json`),
    JSON.stringify({ url: results.url, timestamp: results.timestamp, violations: results.violations }, null, 2),
  );
  const rows = results.violations
    .map(
      (v) =>
        `<h3>${escapeHtml(v.id)} <small>(${escapeHtml(String(v.impact))}, ${v.nodes.length} node${v.nodes.length === 1 ? '' : 's'})</small></h3>` +
        `<p>${escapeHtml(v.help)} - <a href="${escapeHtml(v.helpUrl)}">docs</a></p>` +
        `<ul>${v.nodes.map((n) => `<li><code>${escapeHtml(n.target.join(' '))}</code></li>`).join('')}</ul>`,
    )
    .join('\n');
  fs.writeFileSync(
    path.join(ARTIFACT_DIR, `a11y-${name}.html`),
    `<!doctype html><meta charset="utf-8"><title>axe: ${name}</title><h1>axe (${AXE_TAGS.join(', ')}): ${name}</h1>` +
      `<p>${escapeHtml(results.url)} - ${results.violations.length} violating rules</p>${rows}`,
  );
  // Running summary across scans (one worker, so read-modify-write is safe).
  const summaryFile = path.join(ARTIFACT_DIR, 'a11y-summary.json');
  let summary: Record<string, unknown> = {};
  try {
    summary = JSON.parse(fs.readFileSync(summaryFile, 'utf8'));
  } catch {
    /* first scan */
  }
  summary[name] = {
    violatingRules: results.violations.length,
    nodes: results.violations.reduce((n, v) => n + v.nodes.length, 0),
    blocking: results.violations
      .filter((v) => BLOCKING.has(String(v.impact)))
      .map((v) => `${v.id} (${v.impact}, ${v.nodes.length})`),
    minor: results.violations.filter((v) => !BLOCKING.has(String(v.impact))).map((v) => `${v.id} (${v.impact}, ${v.nodes.length})`),
  };
  fs.writeFileSync(summaryFile, JSON.stringify(summary, null, 2));
};

const assertNoBlockingViolations = (name: string, results: AxeResults) => {
  const unexpected: string[] = [];
  const seenKnown = new Set<KnownIssue>();

  for (const v of results.violations) {
    if (!BLOCKING.has(String(v.impact))) continue;
    for (const node of v.nodes) {
      const target = node.target.join(' ');
      const match = KNOWN_ISSUES.find(
        (k) => k.rule === v.id && target.includes(k.selector) && (!k.page || k.page === name),
      );
      if (match) seenKnown.add(match);
      else unexpected.push(`[${v.impact}] ${v.id}: ${target}\n    ${v.help}\n    ${node.failureSummary?.split('\n').slice(0, 3).join(' | ') ?? ''}`);
    }
  }

  const stale = KNOWN_ISSUES.filter((k) => (!k.page || k.page === name) && !seenKnown.has(k));
  if (stale.length) {
    test.info().annotations.push({
      type: 'a11y-allowlist-stale',
      description: `Entries no longer matched on ${name} (fixed? remove them): ${stale.map((k) => `${k.rule}~${k.selector}`).join(', ')}`,
    });
  }
  expect(unexpected, `Critical/serious/moderate accessibility violations on "${name}":\n${unexpected.join('\n')}`).toEqual([]);
};

const scanAndAssert = async (page: Page, name: string) => {
  await waitForAnimationsToSettle(page);
  const results = await scan(page);
  writeArtifacts(name, results);
  assertNoBlockingViolations(name, results);
};

/** Sidebar navigation items (desktop viewport keeps the sidebar open). */
const sidebarItem = (page: Page, name: RegExp) => page.locator('aside').getByRole('button', { name }).first();

test.describe('accessibility (axe: wcag2a/2aa/21a/21aa/22aa + best-practice)', () => {
  test('landing page', async ({ page }) => {
    await page.goto('/?landing=true');
    await expect(page.locator('h1').first()).toBeVisible();
    await scanAndAssert(page, 'landing');
  });

  test('/app (board)', async ({ page }) => {
    await openBoard(page);
    await scanAndAssert(page, 'app');
  });

  test('/app with settings open', async ({ page }) => {
    await openBoard(page);
    await sidebarItem(page, /Pengaturan|Settings/).click();
    await expect(page.getByRole('dialog').first()).toBeVisible();
    await scanAndAssert(page, 'settings');
  });

  test('/app with session history open', async ({ page }) => {
    await openBoard(page);
    await sidebarItem(page, /Riwayat|History/).click();
    await expect(page.getByRole('dialog').first()).toBeVisible();
    await scanAndAssert(page, 'history');
  });

  test('/app with export dialog open', async ({ page }) => {
    await openBoard(page);
    await sidebarItem(page, /Ekspor|Export/).click();
    await expect(page.getByRole('dialog').first()).toBeVisible();
    await scanAndAssert(page, 'export');
  });

  test('/app with a widget on the board', async ({ page }) => {
    await openBoard(page);
    await addWidget(page, '<div style="padding:12px;font:16px sans-serif;color:#0a1a3a">Halo kelas</div>');
    await expect(page.locator('[data-widget-id]').first()).toBeVisible();
    await scanAndAssert(page, 'widget');
  });

  test('/app with the AI chat drawer open', async ({ page }) => {
    await openBoard(page);
    await page.getByRole('button', { name: /^Asisten|^Assistant/ }).first().click();
    await expect(page.getByRole('complementary', { name: /Asisten|Assistant/ })).toBeVisible();
    await scanAndAssert(page, 'chat');
  });

  test('/app with the lesson planner dialog open', async ({ page }) => {
    await openBoard(page);
    await page.evaluate(() => window.dispatchEvent(new Event('trido:open-lesson-planner')));
    await expect(page.getByRole('dialog').first()).toBeVisible();
    await scanAndAssert(page, 'lesson-planner');
  });

  test('/app with the quick guide open', async ({ page }) => {
    await openBoard(page);
    await sidebarItem(page, /Panduan|Guide/).click();
    await expect(page.getByRole('dialog').first()).toBeVisible();
    await scanAndAssert(page, 'quick-guide');
  });

  test('/app with the share dialog open', async ({ page }) => {
    await openBoard(page);
    await page.getByRole('button', { name: /Bagikan|Share/ }).first().click();
    await expect(page.getByRole('dialog').first()).toBeVisible();
    await scanAndAssert(page, 'share');
  });

  test('/app in high-contrast + large (150%) UI mode', async ({ page }) => {
    await page.addInitScript(() =>
      localStorage.setItem('trido.a11y.v1', JSON.stringify({ uiScale: 150, highContrast: true })),
    );
    await openBoard(page);
    await expect(page.locator('html')).toHaveClass(/a11y-hc/);
    await scanAndAssert(page, 'app-high-contrast-large');
  });
});

test.describe('keyboard and screen-reader contract', () => {
  test('skip link is first in tab order, becomes visible and moves focus to <main>', async ({ page }) => {
    await openBoard(page);
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: /Lewati ke konten|Skip to/ });
    await expect(skip).toBeFocused();
    // the link slides in (150 ms transition): wait until it is on screen
    await expect
      .poll(async () => {
        const box = await skip.boundingBox();
        return !!box && box.y >= 0 && box.width > 40;
      }, { message: 'skip link must be visible when focused' })
      .toBe(true);
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('main-content');
  });

  test('landmarks exist: header (banner), nav, main and the live regions', async ({ page }) => {
    await openBoard(page);
    await expect(page.getByRole('banner')).toHaveCount(1);
    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.getByRole('navigation').first()).toBeVisible();
    await expect(page.locator('[role="status"][aria-live="polite"]').first()).toBeAttached();
    await expect(page.locator('html')).toHaveAttribute('lang', /^[a-z]{2}/);
  });

  test('keyboard focus is always visible (focus ring has non-zero outline)', async ({ page }) => {
    await openBoard(page);
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      const outline = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return null;
        const cs = getComputedStyle(el);
        return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth), shadow: cs.boxShadow };
      });
      expect(outline, 'something must hold focus after Tab').not.toBeNull();
      expect(outline!.style !== 'none' && outline!.width >= 2, `focus indicator on tab stop #${i + 1}`).toBeTruthy();
    }
  });

  for (const dialog of [
    { name: 'settings', open: (p: Page) => sidebarItem(p, /Pengaturan|Settings/).click(), opener: /Pengaturan|Settings/ },
    { name: 'export', open: (p: Page) => sidebarItem(p, /Ekspor|Export/).click(), opener: /Ekspor|Export/ },
    { name: 'share', open: (p: Page) => p.getByRole('button', { name: /Bagikan|Share/ }).first().click(), opener: /Bagikan|Share/ },
  ]) {
    test(`${dialog.name} dialog: focus moves in, Tab is trapped, Esc closes and focus returns`, async ({ page }) => {
      await openBoard(page);
      await dialog.open(page);
      const dlg = page.getByRole('dialog').first();
      await expect(dlg).toBeVisible();
      await expect(dlg).toHaveAttribute('aria-modal', 'true');
      await expect.poll(() => dlg.evaluate((d) => d.contains(document.activeElement))).toBe(true);
      for (let i = 0; i < 40; i++) {
        await page.keyboard.press('Tab');
        const inside = await dlg.evaluate((d) => d.contains(document.activeElement));
        expect(inside, `Tab #${i + 1} escaped the dialog`).toBe(true);
      }
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      const restored = await page.evaluate(() => {
        const el = document.activeElement;
        return !!el && el !== document.body && !!el.closest('aside, header, main');
      });
      expect(restored, 'focus must return to the control that opened the dialog').toBe(true);
    });
  }

  test('typing in an input does not trigger canvas tool shortcuts', async ({ page }) => {
    await openBoard(page);
    await page.getByRole('button', { name: /^Asisten|^Assistant/ }).first().click();
    const box = page.getByRole('textbox').first();
    await box.click();
    const before = await page.evaluate(async () => {
      const storePath = '/store.ts';
      const { useStore } = await import(/* @vite-ignore */ storePath);
      return useStore.getState().activeTool;
    });
    await page.keyboard.type('prvte', { delay: 10 });
    const after = await page.evaluate(async () => {
      const storePath = '/store.ts';
      const { useStore } = await import(/* @vite-ignore */ storePath);
      return useStore.getState().activeTool;
    });
    expect(after).toBe(before);
    await expect(box).toHaveValue('prvte');
  });

  test('widgets can be moved, resized and deleted from the keyboard', async ({ page }) => {
    await openBoard(page);
    const id = await addWidget(page, '<div style="padding:12px;font:16px sans-serif">Widget</div>', { x: 300, y: 250, width: 320, height: 200 });
    const widget = page.locator(`[data-widget-id="${id}"]`);
    await expect(widget).toBeVisible();
    await expect(widget).toHaveAttribute('aria-keyshortcuts', /Arrow/);
    const read = () =>
      page.evaluate(async (wid) => {
        const storePath = '/store.ts';
        const { useStore } = await import(/* @vite-ignore */ storePath);
        const el = useStore.getState().domElements[wid];
        return el ? { x: el.x, y: el.y, width: el.width, height: el.height } : null;
      }, id);
    const start = await read();
    expect(start).not.toBeNull();
    await widget.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await read())!.x).toBe(start!.x + 10);
    await page.keyboard.press('Shift+ArrowDown');
    await expect.poll(async () => (await read())!.y).toBe(start!.y + 50);
    await page.keyboard.press('Alt+ArrowRight');
    await expect.poll(async () => (await read())!.width).toBeGreaterThan(start!.width);
    await page.keyboard.press('Delete');
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toBeVisible();
    await page.keyboard.press('Escape'); // cancel keeps the widget
    await expect(confirm).toHaveCount(0);
    expect((await boardState(page)).widgets).toContain(id);
    await widget.focus();
    await page.keyboard.press('Delete');
    await page.getByRole('alertdialog').getByRole('button', { name: /Hapus|Delete/ }).click();
    await expect.poll(async () => (await boardState(page)).widgets).not.toContain(id);
  });
});

test.describe('target size (WCAG 2.5.8 minimum 24px, 44px recommended for primary controls)', () => {
  test('no visible interactive element is smaller than 24x24 CSS px; primary controls reported below 44px', async ({ page }) => {
    await openBoard(page);
    await addWidget(page, '<div style="padding:12px">Widget</div>');
    await page.getByRole('button', { name: /^Asisten|^Assistant/ }).first().click();
    await waitForAnimationsToSettle(page);

    const report = await page.evaluate(() => {
      const SEL = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=switch], [role=radio], [role=checkbox], [tabindex]:not([tabindex="-1"])';
      const PRIMARY = 'header, aside nav, [role=toolbar], [data-a11y-primary], [data-widget-id] [data-widget-chrome]';
      const out: { selector: string; label: string; w: number; h: number; primary: boolean }[] = [];
      const seen = new Set<Element>();
      document.querySelectorAll(SEL).forEach((el) => {
        if (seen.has(el)) return;
        seen.add(el);
        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none' || cs.pointerEvents === 'none') return;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return;
        if (r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return;
        // Skip visually-hidden helpers (skip link when unfocused, sr-only inputs) and inline text links.
        if (r.width <= 1 || r.height <= 1) return;
        if (el.matches('a[href]') && el.closest('p, li') && cs.display === 'inline') return;
        if (el.matches('input[type=file]')) return;
        if (el.closest('[data-widget-id] > div:not([data-widget-chrome])') && !el.closest('[data-widget-chrome]')) return; // widget content is sandboxed AI HTML
        const label = (el.getAttribute('aria-label') || (el as HTMLElement).innerText || el.getAttribute('title') || el.tagName).trim().slice(0, 40);
        const cls = (el.getAttribute('class') ?? '').split(/\s+/).slice(0, 3).join('.');
        out.push({
          selector: `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}`,
          label,
          w: Math.round(r.width * 10) / 10,
          h: Math.round(r.height * 10) / 10,
          primary: !!el.closest(PRIMARY),
        });
      });
      return out;
    });

    fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
    const below44 = report.filter((r) => r.primary && (r.w < 44 || r.h < 44));
    fs.writeFileSync(
      path.join(ARTIFACT_DIR, 'a11y-target-sizes.json'),
      JSON.stringify({ checked: report.length, primaryBelow44: below44, below24: report.filter((r) => r.w < 24 || r.h < 24) }, null, 2),
    );
    if (below44.length) {
      test.info().annotations.push({
        type: 'a11y-target-below-44',
        description: `${below44.length} primary controls under 44px (see e2e/.artifacts/a11y-target-sizes.json): ${below44
          .slice(0, 8)
          .map((r) => `${r.label} ${r.w}x${r.h}`)
          .join('; ')}`,
      });
    }
    const tooSmall = report.filter((r) => r.w < 24 || r.h < 24);
    expect(
      tooSmall,
      `Interactive elements under 24x24 CSS px:\n${tooSmall.map((r) => `${r.selector} "${r.label}" ${r.w}x${r.h}`).join('\n')}`,
    ).toEqual([]);
  });
});
