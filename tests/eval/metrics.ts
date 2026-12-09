/** Scores for the evaluation: pass@1, pass^k, per-category rates, cost and speed, and the targets. */

export interface Trial {
  pass: boolean;
  /** Ids of deterministic checks that failed. */
  fails: string[];
  judge?: { pass: boolean; score: number; reason: string } | null;
  modelCalls: number;
  toolCalls: number;
  elapsedMs: number;
  /** The largest model call, in characters sent. */
  maxCallChars: number;
}

export interface ScenarioResult { id: string; category: string; trials: Trial[] }

/**
 * pass@1: the share of trials that pass, averaged over scenarios.
 *
 * :param results: Scenario results.
 * :return: A number from 0 to 1 (0 when there are no results).
 */
export function passAt1(results: ScenarioResult[]): number {
  if (!results.length) return 0;
  const rate = (r: ScenarioResult) => r.trials.filter((t) => t.pass).length / Math.max(1, r.trials.length);
  return results.reduce((n, r) => n + rate(r), 0) / results.length;
}

/**
 * pass^k: the share of scenarios where every one of the k trials passes. It measures reliability:
 * a teacher needs the same request to work each time.
 *
 * :param results: Scenario results.
 * :return: A number from 0 to 1 (0 when there are no results).
 */
export function passPowK(results: ScenarioResult[]): number {
  if (!results.length) return 0;
  return results.filter((r) => r.trials.length > 0 && r.trials.every((t) => t.pass)).length / results.length;
}

/**
 * A percentile by the nearest-rank method.
 *
 * :param values: The numbers.
 * :param p: 0 to 100.
 * :return: The value, or 0 for an empty list.
 */
export function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}

export interface Summary {
  scenarios: number;
  trialsPerScenario: number;
  passAt1: number;
  passPowK: number;
  byCategory: Array<{ category: string; scenarios: number; passAt1: number; passPowK: number }>;
  meanModelCalls: number;
  meanToolCalls: number;
  p50Ms: number;
  p90Ms: number;
  maxCallChars: number;
  /** The report's targets and whether this run meets them. */
  targets: Array<{ name: string; want: string; got: string; met: boolean }>;
  failures: Array<{ id: string; trial: number; fails: string[]; judge?: string }>;
}

/**
 * Summarise a set of results against the targets from the research report.
 *
 * :param results: Scenario results.
 * :param opts.latency: Whether the times are real (a live run). A scripted run has no meaningful latency.
 * :return: The summary.
 */
export function summarize(results: ScenarioResult[], opts: { latency: boolean }): Summary {
  const trials = results.flatMap((r) => r.trials);
  const mean = (f: (t: Trial) => number) => (trials.length ? trials.reduce((n, t) => n + f(t), 0) / trials.length : 0);
  const cats = [...new Set(results.map((r) => r.category))];
  const byCategory = cats.map((category) => {
    const rs = results.filter((r) => r.category === category);
    return { category, scenarios: rs.length, passAt1: passAt1(rs), passPowK: passPowK(rs) };
  });
  const board = results.filter((r) => r.category === 'papan');
  const times = trials.map((t) => t.elapsedMs);
  const maxCallChars = Math.max(0, ...trials.map((t) => t.maxCallChars));
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const targets: Summary['targets'] = [
    { name: 'Board-building scenarios pass', want: '>= 90%', got: pct(passAt1(board)), met: passAt1(board) >= 0.9 },
    { name: 'Model calls per request (mean)', want: '<= 3', got: mean((t) => t.modelCalls).toFixed(1), met: mean((t) => t.modelCalls) <= 3 },
    { name: 'Largest model call', want: '<= 16000 chars', got: `${maxCallChars}`, met: maxCallChars <= 16000 },
  ];
  if (opts.latency) targets.push({ name: 'Time to finish (p90)', want: '<= 60 s', got: `${(percentile(times, 90) / 1000).toFixed(1)} s`, met: percentile(times, 90) <= 60000 });
  const failures: Summary['failures'] = [];
  for (const r of results) r.trials.forEach((t, i) => { if (!t.pass) failures.push({ id: r.id, trial: i + 1, fails: t.fails, judge: t.judge && !t.judge.pass ? t.judge.reason : undefined }); });
  return {
    scenarios: results.length, trialsPerScenario: results[0]?.trials.length ?? 0,
    passAt1: passAt1(results), passPowK: passPowK(results), byCategory,
    meanModelCalls: mean((t) => t.modelCalls), meanToolCalls: mean((t) => t.toolCalls),
    p50Ms: percentile(times, 50), p90Ms: percentile(times, 90), maxCallChars, targets, failures,
  };
}

/** A readable report in Markdown. */
export function toMarkdown(summary: Summary, meta: { mode: string; model: string; date: string }): string {
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const k = summary.trialsPerScenario;
  const lines = [
    `# Trido agent evaluation`,
    '',
    `Mode: ${meta.mode} · model: ${meta.model} · ${meta.date}`,
    `${summary.scenarios} scenarios × ${k} trial${k === 1 ? '' : 's'}.`,
    '',
    `| Measure | Value |`, `|---|---|`,
    `| pass@1 | ${pct(summary.passAt1)} |`,
    `| pass^${k} (every trial passes) | ${pct(summary.passPowK)} |`,
    `| Model calls per request | ${summary.meanModelCalls.toFixed(1)} |`,
    `| Tool calls per request | ${summary.meanToolCalls.toFixed(1)} |`,
    `| Time p50 / p90 | ${(summary.p50Ms / 1000).toFixed(1)} s / ${(summary.p90Ms / 1000).toFixed(1)} s |`,
    `| Largest model call | ${summary.maxCallChars} chars |`,
    '',
    `## By category`, '', `| Category | Scenarios | pass@1 | pass^${k} |`, `|---|---|---|---|`,
    ...summary.byCategory.map((c) => `| ${c.category} | ${c.scenarios} | ${pct(c.passAt1)} | ${pct(c.passPowK)} |`),
    '', `## Targets`, '', `| Target | Want | Got | Met |`, `|---|---|---|---|`,
    ...summary.targets.map((t) => `| ${t.name} | ${t.want} | ${t.got} | ${t.met ? 'yes' : 'NO'} |`),
  ];
  if (summary.failures.length) {
    lines.push('', '## Failures', '');
    for (const f of summary.failures) lines.push(`- \`${f.id}\` (trial ${f.trial}): ${f.fails.length ? f.fails.join(', ') : 'judge'}${f.judge ? ` — judge: ${f.judge}` : ''}`);
  }
  return `${lines.join('\n')}\n`;
}
