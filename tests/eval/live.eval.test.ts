/**
 * The live evaluation. It calls a real model, so it only runs when EVAL_BASE_URL is set:
 *
 *   EVAL_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai \
 *   EVAL_API_KEY=... EVAL_MODEL=gemini-2.5-flash EVAL_TRIALS=3 npm run eval:live
 *
 * Optional: EVAL_JUDGE=<model> (default: the agent model; set to "off" to skip the judge),
 * EVAL_ONLY=id1,id2 to run a few scenarios, EVAL_RECORD=<folder> to save every reply as a fixture. Use a key with a low spend limit. The report is
 * written to reports/eval/. The key is read here and goes nowhere else.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { stopHarness } from './harness';
import { runLive } from './live';
import { toMarkdown } from './metrics';

afterAll(() => stopHarness());

const on = !!process.env.EVAL_BASE_URL;

describe.skipIf(!on)('live evaluation', () => {
  it('runs the set against a real model and writes a report', async () => {
    const baseUrl = process.env.EVAL_BASE_URL || '';
    const apiKey = process.env.EVAL_API_KEY || '';
    const model = process.env.EVAL_MODEL || '';
    expect(baseUrl, 'EVAL_BASE_URL').toMatch(/^https?:\/\//);
    expect(model, 'EVAL_MODEL').not.toBe('');
    const judge = process.env.EVAL_JUDGE;
    const { summary } = await runLive({
      baseUrl, apiKey, model,
      judgeModel: judge === 'off' ? '' : judge || undefined,
      trials: Number(process.env.EVAL_TRIALS || 3),
      only: process.env.EVAL_ONLY ? process.env.EVAL_ONLY.split(',').map((s) => s.trim()) : undefined,
      publisherFunded: process.env.EVAL_PUBLISHER_FUNDED === '1',
      recordTo: process.env.EVAL_RECORD || undefined,
      onProgress: (line) => console.log(line),
    });
    const date = new Date().toISOString().slice(0, 10);
    const dir = join(process.cwd(), 'reports', 'eval');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `live-${date}-${model.replace(/[^\w.-]/g, '_')}.md`);
    writeFileSync(file, toMarkdown(summary, { mode: 'live', model, date }), 'utf8');
    console.log(`Report: ${file}`);
    expect(summary.scenarios).toBeGreaterThan(0);
  }, 3 * 60 * 60 * 1000);
});
