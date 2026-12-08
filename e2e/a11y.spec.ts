import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { openBoard, waitForAnimationsToSettle } from './helpers';

/**
 * Accessibility gate (axe-core, WCAG 2.0 A + AA).
 *
 * - Full results are written to e2e/.artifacts/ (gitignored) as JSON + a small HTML report.
 * - The test fails on any `critical` / `serious` violation that is NOT covered by e2e/a11y-known-issues.json.
 *   That file is the debt list: fix an issue, delete its entry. See docs/TESTING.md.
 */

interface KnownIssue {
  /** axe rule id, e.g. "color-contrast" */
  rule: string;
  /** substring matched against the node's CSS selector path (axe `target`), e.g. "button.foo" */
  selector: string;
  /** which scan the entry applies to; omit for both */
  page?: 'landing' | 'app';
  reason: string;
}

const ARTIFACT_DIR = path.join(import.meta.dirname, '.artifacts');
const KNOWN_ISSUES: KnownIssue[] = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, 'a11y-known-issues.json'), 'utf8'),
).entries;

const BLOCKING = new Set(['critical', 'serious']);

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

const scan = async (page: Page) =>
  new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();

const writeArtifacts = (name: string, results: Awaited<ReturnType<typeof scan>>) => {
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
    `<!doctype html><meta charset="utf-8"><title>axe: ${name}</title><h1>axe (wcag2a, wcag2aa): ${name}</h1>` +
      `<p>${escapeHtml(results.url)} - ${results.violations.length} violating rules</p>${rows}`,
  );
};

const isKnown = (pageName: string, ruleId: string, target: string): boolean =>
  KNOWN_ISSUES.some(
    (k) => k.rule === ruleId && target.includes(k.selector) && (!k.page || k.page === pageName),
  );

const assertNoNewBlockingViolations = (pageName: 'landing' | 'app', results: Awaited<ReturnType<typeof scan>>) => {
  const unexpected: string[] = [];
  const seenKnown = new Set<KnownIssue>();

  for (const v of results.violations) {
    if (!BLOCKING.has(String(v.impact))) continue;
    for (const node of v.nodes) {
      const target = node.target.join(' ');
      const match = KNOWN_ISSUES.find(
        (k) => k.rule === v.id && target.includes(k.selector) && (!k.page || k.page === pageName),
      );
      if (match) seenKnown.add(match);
      else if (!isKnown(pageName, v.id, target)) unexpected.push(`[${v.impact}] ${v.id}: ${target}\n    ${v.help}`);
    }
  }

  const stale = KNOWN_ISSUES.filter((k) => (!k.page || k.page === pageName) && !seenKnown.has(k));
  if (stale.length) {
    test.info().annotations.push({
      type: 'a11y-allowlist-stale',
      description: `Entries no longer matched on ${pageName} (fixed? remove them): ${stale.map((k) => `${k.rule}~${k.selector}`).join(', ')}`,
    });
  }
  expect(unexpected, `New critical/serious accessibility violations on ${pageName}:\n${unexpected.join('\n')}`).toEqual([]);
};

test.describe('accessibility (axe, wcag2a + wcag2aa)', () => {
  test('landing page has no new critical/serious violations', async ({ page }) => {
    await page.goto('/?landing=true');
    await expect(page.locator('h1').first()).toBeVisible();
    // Entrance animations change colours/opacity; let them settle so contrast results are stable.
    await waitForAnimationsToSettle(page);
    const results = await scan(page);
    writeArtifacts('landing', results);
    assertNoNewBlockingViolations('landing', results);
  });

  test('/app has no new critical/serious violations', async ({ page }) => {
    await openBoard(page);
    await waitForAnimationsToSettle(page);
    const results = await scan(page);
    writeArtifacts('app', results);
    assertNoNewBlockingViolations('app', results);
  });
});
