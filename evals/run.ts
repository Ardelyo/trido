/**
 * AI eval harness.
 *
 *   tsx evals/run.ts                          # replay (default): fixtures -> validateFunctionCalls + schema + assertions, offline
 *   tsx evals/run.ts --self-test              # the deliberately BAD fixtures must fail (guards the checker itself)
 *   tsx evals/run.ts --mode=live --yes-i-have-credits [--provider=gemini|vertex|ollama] [--record] [--only=id,id] [--lang=id,en]
 *
 * Replay never touches the network. Live mode calls the real adapters (costs money / needs credentials) and is refused
 * unless `--yes-i-have-credits` is passed. `--record` stores what the model returned as `evals/fixtures/<id>.json`
 * (overwriting synthetic ones), so the next replay is a regression test of real model behaviour.
 *
 * Case:    evals/cases/<id>.json     { id, lang, prompt, expect:{ toolsAnyOf, toolsForbidden, maxCalls, argChecks }, context? }
 * Fixture: evals/fixtures/<id>.json  { id, synthetic?, calls:[{name,args}], text? }
 * Bad:     evals/fixtures/bad/*.json { caseId, bad:true, mustFailWith, calls }  (must FAIL; used by --self-test)
 *
 * Entry syntax in toolsForbidden: `tool` (any call) or `tool:VALUE` (args.action / args.componentType equals VALUE).
 * argChecks: at least one call to `tool` must have a value at `path` (dot / [n] path; JSON strings such as
 * `configJson` are parsed on the way) that matches `regex` (flags default `i`) and/or has `type`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tools, validateFunctionCalls } from '../server/aiTools';

// ─── Types ────────────────────────────────────────────────────────────────────────────────────────────────────
export type EvalLang = 'id' | 'en' | 'jv-su';
export type ArgType = 'string' | 'number' | 'boolean' | 'array' | 'object' | 'present';

export interface ArgCheck {
  tool: string;
  path: string;
  regex?: string;
  flags?: string;
  type?: ArgType;
}

export interface EvalExpect {
  toolsAnyOf?: string[];
  toolsForbidden?: string[];
  maxCalls?: number;
  argChecks?: ArgCheck[];
}

export interface EvalCase {
  id: string;
  lang: EvalLang | string;
  prompt: string;
  expect: EvalExpect;
  /** Board state handed to validation / the live model. */
  context?: { canvasObjects?: any[]; domElements?: Record<string, any> };
}

export interface RawCall { name: string; args: Record<string, any> }

export interface EvalFixture {
  id?: string;
  caseId?: string;
  synthetic?: boolean;
  bad?: boolean;
  /** Bad fixtures only: regex that must match the joined failure messages (proves it failed for the right reason). */
  mustFailWith?: string;
  calls: RawCall[];
  text?: string;
  provider?: string;
  model?: string;
  latencyMs?: number;
  recordedAt?: string;
  validationErrors?: string[];
}

export interface CaseResult {
  id: string;
  lang: string;
  pass: boolean;
  failures: string[];
  callNames: string[];
  latencyMs?: number;
}

// ─── Paths / loading ──────────────────────────────────────────────────────────────────────────────────────────
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CASES_DIR = path.join(HERE, 'cases');
export const FIXTURES_DIR = path.join(HERE, 'fixtures');
export const BAD_FIXTURES_DIR = path.join(FIXTURES_DIR, 'bad');

const readJson = (file: string): any => JSON.parse(fs.readFileSync(file, 'utf8'));
const listJson = (dir: string): string[] =>
  fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort().map(f => path.join(dir, f)) : [];

export const loadCases = (dir = CASES_DIR): EvalCase[] => {
  const cases: EvalCase[] = [];
  for (const file of listJson(dir)) {
    const data = readJson(file);
    for (const c of Array.isArray(data) ? data : [data]) cases.push(c as EvalCase);
  }
  return cases;
};

export const loadFixture = (id: string, dir = FIXTURES_DIR): EvalFixture | null => {
  const file = path.join(dir, `${id}.json`);
  return fs.existsSync(file) ? (readJson(file) as EvalFixture) : null;
};

export const loadBadFixtures = (dir = BAD_FIXTURES_DIR): Array<{ file: string; fixture: EvalFixture }> =>
  listJson(dir).map(file => ({ file: path.basename(file), fixture: readJson(file) as EvalFixture }));

// ─── Schema check (independent of validateFunctionCalls) ─────────────────────────────────────────────────────
const jsType = (v: unknown): string => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);

export const checkCallSchema = (call: RawCall): string[] => {
  const errs: string[] = [];
  const def = tools.find(t => t.name === call?.name);
  if (!def) return [`schema: unknown tool "${call?.name}"`];
  const props: Record<string, any> = def.parameters?.properties || {};
  const args = call.args;
  if (!args || typeof args !== 'object' || Array.isArray(args)) return [`schema: ${call.name}.args must be an object`];
  for (const req of def.parameters?.required || []) {
    if (args[req] === undefined || args[req] === null) errs.push(`schema: ${call.name} missing required "${req}"`);
  }
  for (const [key, value] of Object.entries(args)) {
    const spec = props[key];
    if (!spec) { errs.push(`schema: ${call.name} has unknown arg "${key}"`); continue; }
    const t = String(spec.type || '').toUpperCase();
    const actual = jsType(value);
    const ok =
      t === 'STRING' ? actual === 'string'
        : t === 'NUMBER' || t === 'INTEGER' ? actual === 'number' && Number.isFinite(value as number) && (t !== 'INTEGER' || Number.isInteger(value))
          : t === 'BOOLEAN' ? actual === 'boolean'
            : t === 'ARRAY' ? actual === 'array'
              : t === 'OBJECT' ? actual === 'object'
                : true;
    if (!ok) errs.push(`schema: ${call.name}.${key} should be ${t.toLowerCase()} but is ${actual}`);
    else if (Array.isArray(spec.enum) && !spec.enum.includes(value)) {
      errs.push(`schema: ${call.name}.${key}="${String(value)}" not in [${spec.enum.join(', ')}]`);
    }
  }
  return errs;
};

// ─── Assertions ───────────────────────────────────────────────────────────────────────────────────────────────
const maybeParse = (v: unknown): unknown => {
  if (typeof v !== 'string') return v;
  const s = v.trim();
  if (!(s.startsWith('{') || s.startsWith('['))) return v;
  try { return JSON.parse(s); } catch { return v; }
};

/** `a.b[0].c` lookup that parses JSON-string values (configJson) on the way down. */
export const getByPath = (root: unknown, p: string): unknown => {
  const tokens = p.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  let cur: unknown = root;
  for (const tok of tokens) {
    cur = maybeParse(cur);
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = (cur as any)[tok];
  }
  return cur;
};

const matchesEntry = (call: RawCall, entry: string): boolean => {
  const [tool, value] = entry.split(':');
  if (call.name !== tool) return false;
  if (value === undefined) return true;
  return call.args?.action === value || call.args?.componentType === value;
};

const valueMatches = (value: unknown, check: ArgCheck): boolean => {
  if (value === undefined || value === null) return false;
  if (check.type && check.type !== 'present' && jsType(maybeParse(value)) !== check.type && jsType(value) !== check.type) return false;
  if (check.regex) {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    if (!new RegExp(check.regex, check.flags ?? 'i').test(text)) return false;
  }
  return true;
};

export const evaluateCase = (evalCase: EvalCase, fixture: EvalFixture | null): CaseResult => {
  const failures: string[] = [];
  const result = (calls: RawCall[]): CaseResult => ({
    id: evalCase.id, lang: evalCase.lang, pass: failures.length === 0, failures, callNames: calls.map(c => c?.name)
  });
  if (!fixture) { failures.push('no fixture for this case'); return result([]); }

  const rawCalls: RawCall[] = Array.isArray(fixture.calls) ? fixture.calls : [];
  rawCalls.forEach(c => failures.push(...checkCallSchema(c)));

  // validateFunctionCalls mutates (ID recovery, mermaid sanitising): give it a copy; assert on what would execute.
  const validation = validateFunctionCalls(
    JSON.parse(JSON.stringify(rawCalls)),
    JSON.parse(JSON.stringify(evalCase.context?.canvasObjects ?? [])),
    JSON.parse(JSON.stringify(evalCase.context?.domElements ?? {}))
  );
  for (const e of validation.errors) failures.push(`validation: ${e}`);
  for (const e of fixture.validationErrors ?? []) failures.push(`validation(recorded): ${e}`);
  const calls: RawCall[] = rawCalls.length ? (validation.isValid ? validation.fixedCalls : rawCalls) : [];

  const ex = evalCase.expect || {};
  if (typeof ex.maxCalls === 'number' && calls.length > ex.maxCalls) {
    failures.push(`expected at most ${ex.maxCalls} call(s) but got ${calls.length}: ${calls.map(c => c.name).join(', ')}`);
  }
  if (ex.toolsAnyOf?.length && !calls.some(c => ex.toolsAnyOf!.some(e => matchesEntry(c, e)))) {
    failures.push(`expected one of [${ex.toolsAnyOf.join(', ')}] but got [${calls.map(c => c.name).join(', ') || 'no calls'}]`);
  }
  for (const entry of ex.toolsForbidden ?? []) {
    const hit = calls.find(c => matchesEntry(c, entry));
    if (hit) failures.push(`forbidden call "${entry}" was made`);
  }
  for (const check of ex.argChecks ?? []) {
    const ofTool = calls.filter(c => c.name === check.tool);
    if (!ofTool.length) { failures.push(`argCheck ${check.tool}.${check.path}: no call to ${check.tool}`); continue; }
    if (!ofTool.some(c => valueMatches(getByPath(c.args, check.path), check))) {
      const seen = ofTool.map(c => JSON.stringify(getByPath(c.args, check.path))?.slice(0, 80)).join(' | ');
      failures.push(`argCheck ${check.tool}.${check.path} ${check.regex ? `/${check.regex}/` : ''}${check.type ?? ''} not satisfied (saw ${seen})`);
    }
  }
  return result(calls);
};

// ─── Replay + self-test ───────────────────────────────────────────────────────────────────────────────────────
export interface RunFilter { only?: string[]; langs?: string[] }

const applyFilter = (cases: EvalCase[], f: RunFilter = {}): EvalCase[] =>
  cases.filter(c => (!f.only?.length || f.only.includes(c.id)) && (!f.langs?.length || f.langs.includes(c.lang)));

export const runReplay = (filter: RunFilter = {}, casesDir = CASES_DIR, fixturesDir = FIXTURES_DIR): CaseResult[] =>
  applyFilter(loadCases(casesDir), filter).map(c => {
    const fx = loadFixture(c.id, fixturesDir);
    const r = evaluateCase(c, fx);
    if (fx?.latencyMs) r.latencyMs = fx.latencyMs;
    return r;
  });

export interface SelfTestResult { file: string; caseId: string; failedAsRequired: boolean; reasonMatched: boolean; failures: string[] }

/** Every bad fixture must FAIL (and for the stated reason). Also asserts there are at least 3. */
export const runSelfTest = (casesDir = CASES_DIR, badDir = BAD_FIXTURES_DIR): { ok: boolean; results: SelfTestResult[]; problems: string[] } => {
  const cases = new Map(loadCases(casesDir).map(c => [c.id, c]));
  const bad = loadBadFixtures(badDir);
  const problems: string[] = [];
  if (bad.length < 3) problems.push(`need at least 3 bad fixtures, found ${bad.length}`);
  const results: SelfTestResult[] = bad.map(({ file, fixture }) => {
    const caseId = fixture.caseId || fixture.id || '';
    const c = cases.get(caseId);
    if (!c) {
      problems.push(`${file}: unknown caseId "${caseId}"`);
      return { file, caseId, failedAsRequired: false, reasonMatched: false, failures: [] };
    }
    const r = evaluateCase(c, fixture);
    const failedAsRequired = !r.pass;
    const reasonMatched = !fixture.mustFailWith || new RegExp(fixture.mustFailWith, 'i').test(r.failures.join('\n'));
    if (!failedAsRequired) problems.push(`${file}: BAD fixture unexpectedly PASSED (the checker is too lenient)`);
    else if (!reasonMatched) problems.push(`${file}: failed, but not for the expected reason /${fixture.mustFailWith}/: ${r.failures.join(' ; ')}`);
    return { file, caseId, failedAsRequired, reasonMatched, failures: r.failures };
  });
  return { ok: problems.length === 0, results, problems };
};

// ─── Reporting ────────────────────────────────────────────────────────────────────────────────────────────────
const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(0)}%` : '-');
const percentile = (xs: number[], p: number): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};

export const formatTable = (results: CaseResult[]): string => {
  const langs = Array.from(new Set(results.map(r => r.lang))).sort();
  const rows: string[][] = [['lang', 'cases', 'pass', 'rate', 'p50 ms', 'p95 ms']];
  const row = (label: string, rs: CaseResult[]) => {
    const lat = rs.map(r => r.latencyMs).filter((x): x is number => typeof x === 'number');
    rows.push([
      label, String(rs.length), String(rs.filter(r => r.pass).length), pct(rs.filter(r => r.pass).length, rs.length),
      lat.length ? String(Math.round(percentile(lat, 50)!)) : '-', lat.length ? String(Math.round(percentile(lat, 95)!)) : '-'
    ]);
  };
  langs.forEach(l => row(l, results.filter(r => r.lang === l)));
  row('ALL', results);
  const widths = rows[0].map((_, i) => Math.max(...rows.map(r => r[i].length)));
  return rows.map(r => r.map((c, i) => c.padEnd(widths[i])).join('  ')).join('\n');
};

const printFailures = (results: CaseResult[], out: (s: string) => void) => {
  for (const r of results.filter(x => !x.pass)) {
    out(`FAIL ${r.id} [${r.lang}] calls=[${r.callNames.join(', ')}]`);
    r.failures.forEach(f => out(`     - ${f}`));
  }
};

// ─── Live mode (real adapters; never run from CI/tests) ───────────────────────────────────────────────────────
type Provider = 'gemini' | 'vertex' | 'ollama';

const callLive = async (provider: Provider, c: EvalCase, signal: AbortSignal) => {
  const viewport = { width: 1920, height: 1080 };
  const objects = c.context?.canvasObjects ?? [];
  const dom = c.context?.domElements ?? {};
  if (provider === 'gemini') {
    const { generateAgentActionsGemini } = await import('../server/geminiAdapter');
    return generateAgentActionsGemini(c.prompt, '', objects, viewport, null, [], { current: 1, total: 1 }, dom, undefined, undefined, true, undefined, undefined, signal);
  }
  if (provider === 'vertex') {
    const { generateAgentActionsVertex } = await import('../server/vertexAdapter');
    return generateAgentActionsVertex(c.prompt, '', objects, viewport, null, [], { current: 1, total: 1 }, dom, undefined, true, undefined, undefined, signal);
  }
  const { generateAgentActionsOllama } = await import('../server/ollamaAdapter');
  return generateAgentActionsOllama(c.prompt, '', objects, viewport, null, [], { current: 1, total: 1 }, dom, undefined, undefined, true, undefined, undefined, signal);
};

const runLive = async (args: Args, out: (s: string) => void): Promise<CaseResult[]> => {
  await import('dotenv/config');
  const provider = (args.provider ?? 'gemini') as Provider;
  if (!['gemini', 'vertex', 'ollama'].includes(provider)) throw new Error(`unknown --provider=${provider}`);
  const cases = applyFilter(loadCases(), { only: args.only, langs: args.langs });
  const results: CaseResult[] = [];
  for (const c of cases) {
    const started = Date.now();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 90_000);
    let fixture: EvalFixture;
    try {
      const res: any = await callLive(provider, c, ac.signal);
      fixture = {
        id: c.id, synthetic: false, calls: (res.functionCalls ?? []).map((f: any) => ({ name: f.name, args: f.args ?? {} })),
        text: res.textResponse, provider, latencyMs: Date.now() - started, recordedAt: new Date().toISOString(),
        validationErrors: res.validationErrors?.length ? res.validationErrors : undefined
      };
    } catch (err: any) {
      fixture = { id: c.id, calls: [], latencyMs: Date.now() - started, validationErrors: [`live call failed: ${err?.message ?? err}`] };
    } finally {
      clearTimeout(timer);
    }
    const r = evaluateCase(c, fixture);
    r.latencyMs = fixture.latencyMs;
    results.push(r);
    out(`${r.pass ? 'PASS' : 'FAIL'} ${c.id} (${fixture.latencyMs}ms)`);
    if (args.record && fixture.calls && !fixture.validationErrors?.some(e => e.startsWith('live call failed'))) {
      fs.mkdirSync(FIXTURES_DIR, { recursive: true });
      fs.writeFileSync(path.join(FIXTURES_DIR, `${c.id}.json`), `${JSON.stringify(fixture, null, 2)}\n`);
    }
  }
  return results;
};

// ─── CLI ──────────────────────────────────────────────────────────────────────────────────────────────────────
interface Args {
  mode: 'replay' | 'live';
  selfTest: boolean;
  yes: boolean;
  record: boolean;
  provider?: string;
  only?: string[];
  langs?: string[];
  json: boolean;
}

export const parseArgs = (argv: string[]): Args => {
  const get = (name: string) => {
    const hit = argv.find(a => a.startsWith(`--${name}=`));
    return hit ? hit.slice(name.length + 3) : undefined;
  };
  const list = (v?: string) => (v ? v.split(',').map(s => s.trim()).filter(Boolean) : undefined);
  return {
    mode: get('mode') === 'live' ? 'live' : 'replay',
    selfTest: argv.includes('--self-test'),
    yes: argv.includes('--yes-i-have-credits'),
    record: argv.includes('--record'),
    provider: get('provider'),
    only: list(get('only')),
    langs: list(get('lang')),
    json: argv.includes('--json')
  };
};

export const main = async (argv: string[], out: (s: string) => void = console.log): Promise<number> => {
  const args = parseArgs(argv);

  if (args.selfTest) {
    const st = runSelfTest();
    st.results.forEach(r => out(`${r.failedAsRequired && r.reasonMatched ? 'ok  ' : 'BAD '} ${r.file} -> case ${r.caseId}: ${r.failures[0] ?? 'did not fail'}`));
    st.problems.forEach(p => out(`PROBLEM: ${p}`));
    out(st.ok ? `self-test OK (${st.results.length} bad fixtures all rejected)` : 'self-test FAILED');
    return st.ok ? 0 : 1;
  }

  if (args.mode === 'live') {
    if (!args.yes) {
      out('Refusing to run live mode: it calls real model providers and costs money. Re-run with --yes-i-have-credits.');
      return 2;
    }
    const results = await runLive(args, out);
    out('');
    out(formatTable(results));
    printFailures(results, out);
    return results.every(r => r.pass) ? 0 : 1;
  }

  if (args.record) out('note: --record only applies to --mode=live; ignored in replay.');
  const results = runReplay({ only: args.only, langs: args.langs });
  if (args.json) out(JSON.stringify(results, null, 2));
  else {
    out(formatTable(results));
    printFailures(results, out);
    out(`${results.filter(r => r.pass).length}/${results.length} passed (replay, offline; ${results.length ? 'fixtures flagged synthetic unless recorded' : 'no cases found'})`);
  }
  return results.length > 0 && results.every(r => r.pass) ? 0 : 1;
};

const invokedDirectly = (() => {
  try { return !!process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; }
})();

if (invokedDirectly) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch(err => { console.error(err); process.exitCode = 1; });
}
