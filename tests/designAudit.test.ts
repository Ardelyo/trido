/**
 * The design ratchet. scripts/design-audit.mjs counts how far the interface is from Trido's
 * rules (hex colours in components, slate-*, tiny text, hand-built buttons, "AI template" marks).
 * No count may go above design/audit-baseline.json. When you fix some, run
 * `npm run design:audit:write` so the lower number becomes the new ceiling.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
// @ts-ignore plain script
import { audit, METRICS } from '../scripts/design-audit.mjs';

const baseline: Record<string, number> = JSON.parse(readFileSync('design/audit-baseline.json', 'utf8'));
const { counts, perFile } = audit();

describe('design audit', () => {
  it('has a baseline for every metric, and no stale ones', () => {
    expect(Object.keys(baseline).sort()).toEqual(Object.keys(METRICS).sort());
  });

  it.each(Object.keys(METRICS))('%s does not go up', (metric) => {
    const top = Object.entries(perFile[metric] as Record<string, number>).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([f, n]) => `${f} (${n})`).join(', ');
    expect(counts[metric], `${METRICS[metric].why}: ${counts[metric]} now, ceiling ${baseline[metric]}. Most in ${top}`).toBeLessThanOrEqual(baseline[metric]);
  });

  it('the default shadcn blue is gone from components', () => {
    expect(counts.defaultBlue).toBeLessThanOrEqual(2);
  });
});
