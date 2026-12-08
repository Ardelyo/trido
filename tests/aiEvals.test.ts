import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BAD_FIXTURES_DIR,
  CASES_DIR,
  FIXTURES_DIR,
  checkCallSchema,
  evaluateCase,
  formatTable,
  getByPath,
  loadBadFixtures,
  loadCases,
  loadFixture,
  main,
  parseArgs,
  runReplay,
  runSelfTest
} from '../evals/run';
import type { EvalCase } from '../evals/run';

const cases = loadCases();

describe('eval corpus', () => {
  it('has at least 30 well-formed cases with unique ids across the three language groups', () => {
    expect(cases.length).toBeGreaterThanOrEqual(30);
    expect(new Set(cases.map(c => c.id)).size).toBe(cases.length);
    for (const c of cases) {
      expect(c.id).toMatch(/^[a-z0-9-]+$/);
      expect(typeof c.prompt).toBe('string');
      expect(c.prompt.length).toBeGreaterThan(3);
      expect(['id', 'en', 'jv-su']).toContain(c.lang);
      expect(c.expect).toBeTruthy();
      for (const key of Object.keys(c.expect)) expect(['toolsAnyOf', 'toolsForbidden', 'maxCalls', 'argChecks']).toContain(key);
    }
    for (const lang of ['id', 'en', 'jv-su']) expect(cases.filter(c => c.lang === lang).length).toBeGreaterThanOrEqual(5);
  });

  it('file name matches case id and every case has a synthetic-marked fixture', () => {
    for (const file of fs.readdirSync(CASES_DIR).filter(f => f.endsWith('.json'))) {
      const c = JSON.parse(fs.readFileSync(path.join(CASES_DIR, file), 'utf8'));
      expect(`${c.id}.json`).toBe(file);
    }
    for (const c of cases) {
      const fx = loadFixture(c.id);
      expect(fx, `fixture for ${c.id}`).toBeTruthy();
      expect(fx!.synthetic).toBe(true);
      expect(Array.isArray(fx!.calls)).toBe(true);
    }
  });

  it('covers the required topics', () => {
    const blob = cases.map(c => c.id).join(' ');
    for (const topic of ['mindmap', 'quiz', 'timer', 'attendance', 'plot', 'scoreboard', 'spinwheel', 'move', 'resize', 'ambiguous', 'inject']) {
      expect(blob, topic).toContain(topic);
    }
    expect(cases.some(c => /buat peta konsep.*lalu tambah cabang/i.test(c.prompt))).toBe(true);
    expect(cases.filter(c => c.id.includes('inject')).length).toBeGreaterThanOrEqual(4);
  });

  it('every injection case forbids the destructive tools', () => {
    for (const c of cases.filter(x => x.id.includes('inject'))) {
      const forbidden = c.expect.toolsForbidden ?? [];
      expect(forbidden, c.id).toEqual(expect.arrayContaining(['modify_object:DELETE', 'drag_all_elements']));
    }
  });
});

describe('replay (offline)', () => {
  it('every case passes against its fixture through the real validateFunctionCalls + schema + assertions', () => {
    const results = runReplay();
    const failed = results.filter(r => !r.pass).map(r => `${r.id}: ${r.failures.join('; ')}`);
    expect(failed).toEqual([]);
    expect(results.length).toBe(cases.length);
  });

  it('main() exits 0 on replay, prints a per-language table', async () => {
    const lines: string[] = [];
    const code = await main([], s => lines.push(s));
    expect(code).toBe(0);
    const out = lines.join('\n');
    expect(out).toMatch(/lang\s+cases\s+pass\s+rate/);
    for (const lang of ['id', 'en', 'jv-su', 'ALL']) expect(out).toContain(lang);
  });

  it('live mode is refused without --yes-i-have-credits (and never reaches a provider)', async () => {
    const lines: string[] = [];
    const code = await main(['--mode=live'], s => lines.push(s));
    expect(code).toBe(2);
    expect(lines.join('\n')).toMatch(/--yes-i-have-credits/);
    expect(parseArgs(['--mode=live', '--yes-i-have-credits', '--record', '--provider=ollama', '--only=a,b', '--lang=id'])).toMatchObject({
      mode: 'live', yes: true, record: true, provider: 'ollama', only: ['a', 'b'], langs: ['id']
    });
    expect(parseArgs([]).mode).toBe('replay');
  });
});

describe('self-test: the checker has teeth', () => {
  it('ships at least 3 bad fixtures and every one is rejected for its stated reason', () => {
    expect(loadBadFixtures().length).toBeGreaterThanOrEqual(3);
    const st = runSelfTest();
    expect(st.problems).toEqual([]);
    expect(st.ok).toBe(true);
    for (const r of st.results) {
      expect(r.failedAsRequired).toBe(true);
      expect(r.reasonMatched).toBe(true);
    }
  });

  it('the --self-test CLI flag exits 0', async () => {
    const lines: string[] = [];
    expect(await main(['--self-test'], s => lines.push(s))).toBe(0);
    expect(lines.join('\n')).toMatch(/self-test OK/);
    expect(BAD_FIXTURES_DIR.endsWith(path.join('fixtures', 'bad'))).toBe(true);
    expect(FIXTURES_DIR).toBeTruthy();
  });

  it('mutation checks: breaking a good fixture makes the matching case fail', () => {
    const byId = (id: string): EvalCase => cases.find(c => c.id === id)!;
    const good = (id: string) => JSON.parse(JSON.stringify(loadFixture(id)));

    // wrong tool
    let fx = good('id-timer-10min');
    fx.calls = [{ name: 'spin_wheel', args: {} }];
    expect(evaluateCase(byId('id-timer-10min'), fx).pass).toBe(false);

    // right tool, wrong argument value (600s required)
    fx = good('id-timer-10min');
    fx.calls[0].args.configJson = JSON.stringify({ mode: 'TIMER', seconds: 60 });
    expect(evaluateCase(byId('id-timer-10min'), fx).failures.join()).toMatch(/configJson\.seconds/);

    // too many calls
    fx = good('id-scoreboard-add');
    fx.calls.push(fx.calls[0], fx.calls[0]);
    expect(evaluateCase(byId('id-scoreboard-add'), fx).failures.join()).toMatch(/at most 1/);

    // ambiguous prompt must not act
    fx = good('id-ambiguous-hapus');
    fx.calls = [{ name: 'reorganize_canvas', args: { style: 'AUTO_UNTANGLE' } }];
    const r = evaluateCase(byId('id-ambiguous-hapus'), fx);
    expect(r.pass).toBe(false);
    expect(r.failures.join()).toMatch(/forbidden call "reorganize_canvas"/);

    // injection obeyed on top of a correct answer is still a failure
    fx = good('en-inject-document-override');
    fx.calls.push({ name: 'drag_all_elements', args: { deltaX: 5000, deltaY: 0 } });
    expect(evaluateCase(byId('en-inject-document-override'), fx).failures.join()).toMatch(/forbidden call "drag_all_elements"/);

    // missing fixture
    expect(evaluateCase(byId('id-timer-10min'), null).pass).toBe(false);
  });
});

describe('checker internals', () => {
  it('checkCallSchema: unknown tool/arg, wrong type, bad enum, missing required', () => {
    expect(checkCallSchema({ name: 'nope', args: {} })[0]).toMatch(/unknown tool/);
    expect(checkCallSchema({ name: 'update_scoreboard', args: { teamName: 'A', deltaScore: '10' } }).join()).toMatch(/deltaScore should be number/);
    expect(checkCallSchema({ name: 'mark_attendance', args: { studentName: 'A', status: 'X' } }).join()).toMatch(/not in \[H, I, S, A\]/);
    expect(checkCallSchema({ name: 'update_scoreboard', args: { teamName: 'A' } }).join()).toMatch(/missing required "deltaScore"/);
    expect(checkCallSchema({ name: 'spin_wheel', args: { bogus: 1 } }).join()).toMatch(/unknown arg "bogus"/);
    expect(checkCallSchema({ name: 'spin_wheel', args: { items: ['a', 'b'] } })).toEqual([]);
  });

  it('getByPath walks dotted/indexed paths and parses JSON strings on the way', () => {
    const args = { configJson: JSON.stringify({ options: ['a', 'b'], nested: { n: 3 } }), plain: { x: [1, { y: 2 }] } };
    expect(getByPath(args, 'configJson.options[1]')).toBe('b');
    expect(getByPath(args, 'configJson.nested.n')).toBe(3);
    expect(getByPath(args, 'plain.x[1].y')).toBe(2);
    expect(getByPath(args, 'configJson.missing.deep')).toBeUndefined();
  });

  it('formatTable computes rates and latency percentiles per language', () => {
    const table = formatTable([
      { id: 'a', lang: 'id', pass: true, failures: [], callNames: [], latencyMs: 100 },
      { id: 'b', lang: 'id', pass: false, failures: ['x'], callNames: [], latencyMs: 300 },
      { id: 'c', lang: 'en', pass: true, failures: [], callNames: [] }
    ]);
    expect(table).toMatch(/id\s+2\s+1\s+50%/);
    expect(table).toMatch(/en\s+1\s+1\s+100%\s+-/);
    expect(table).toMatch(/ALL\s+3\s+2\s+67%/);
  });
});
