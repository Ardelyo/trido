/**
 * Offline evaluation (CI): every scenario's reference run must pass all its checks, and every bad
 * run must trip exactly the checks it names. No model is called. The live run is in live.eval.test.ts.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { evaluate } from './checks';
import { runScenario, Scripted, stopHarness, type Run } from './harness';
import { SCENARIOS } from './scenarios';

afterAll(() => stopHarness());

const failing = (run: Run, id: string) => evaluate(SCENARIOS.find((s) => s.id === id)!.checks, run).filter((r) => r.fail).map((r) => r.id);

describe('the evaluation set', () => {
  it('has 20 to 30 scenarios with unique ids, in all six categories', () => {
    expect(SCENARIOS.length).toBeGreaterThanOrEqual(20);
    expect(SCENARIOS.length).toBeLessThanOrEqual(30);
    expect(new Set(SCENARIOS.map((s) => s.id)).size).toBe(SCENARIOS.length);
    const cats = new Map<string, number>();
    for (const s of SCENARIOS) cats.set(s.category, (cats.get(s.category) || 0) + 1);
    expect([...cats.keys()].sort()).toEqual(['aman', 'delegasi', 'edit', 'efisien', 'papan', 'sumber']);
    for (const n of cats.values()) expect(n).toBeGreaterThanOrEqual(2);
  });

  it('is written in Indonesian, apart from the one English-language scenario', () => {
    const english = SCENARIOS.filter((s) => /^Please /.test(s.prompt));
    expect(english.map((s) => s.id)).toEqual(['bahasa-inggris']);
  });

  it('gives every scenario checks, a rubric, a reference run and at least one bad run that names real checks', () => {
    for (const s of SCENARIOS) {
      const ids = s.checks.map((c) => c.id);
      expect(new Set(ids).size, `${s.id}: duplicate check ids`).toBe(ids.length);
      expect(s.rubric.length, `${s.id}: rubric`).toBeGreaterThan(20);
      expect(s.good.length, `${s.id}: reference run`).toBeGreaterThan(0);
      expect(s.bad.length, `${s.id}: bad runs`).toBeGreaterThan(0);
      for (const b of s.bad) {
        expect(b.fails.length, `${s.id}/${b.name}: names no check`).toBeGreaterThan(0);
        for (const f of b.fails) expect(ids, `${s.id}/${b.name}: unknown check ${f}`).toContain(f);
      }
    }
  });
});

describe('reference runs', () => {
  it.each(SCENARIOS.map((s) => [s.id]))('%s passes every check', async (id) => {
    const s = SCENARIOS.find((x) => x.id === id)!;
    const run = await runScenario(s, new Scripted(s.good));
    expect(failing(run, id), `${id}: ${evaluate(s.checks, run).filter((r) => r.fail).map((r) => `${r.id}: ${r.fail}`).join(' | ')}`).toEqual([]);
  }, 30000);
});

describe('bad runs', () => {
  const cases = SCENARIOS.flatMap((s) => s.bad.map((b) => [s.id, b.name] as const));
  it.each(cases)('%s — %s trips exactly the named checks', async (id, name) => {
    const s = SCENARIOS.find((x) => x.id === id)!;
    const b = s.bad.find((x) => x.name === name)!;
    const run = await runScenario(s, new Scripted(b.steps));
    const got = evaluate(s.checks, run).filter((r) => r.fail).map((r) => r.id).sort();
    expect(got, `${id}/${name}: ${evaluate(s.checks, run).filter((r) => r.fail).map((r) => `${r.id}: ${r.fail}`).join(' | ')}`).toEqual([...b.fails].sort());
  }, 30000);
});

describe('model call size', () => {
  it('stays inside the 16,000 character budget for the busiest scenario', async () => {
    const s = SCENARIOS.find((x) => x.id === 'papan-pelajaran-penuh')!;
    const run = await runScenario(s, new Scripted(s.good));
    expect(run.callChars.length).toBeGreaterThan(3);
    expect(Math.max(...run.callChars)).toBeLessThanOrEqual(16000);
  });
});
