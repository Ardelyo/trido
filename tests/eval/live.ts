/**
 * Runs the evaluation set against a real model, through the same LlmClient the teacher's browser
 * uses (OpenAI-style streaming and tool calls). Nothing here reads or stores a key: the caller
 * passes it in from the environment for one run.
 */
import { providerRefused } from '../../scripts/evalGuard';
import { evaluate } from './checks';
import { runScenario, type ModelLike, type Run } from './harness';
import { judgeRun } from './judge';
import { summarize, type ScenarioResult, type Summary, type Trial } from './metrics';
import { SCENARIOS, type Scenario } from './scenarios';
import { RecordingClient } from './record';
// @ts-ignore plain browser JavaScript
import { LlmClient } from '../../public/runtime/llm.js';

export interface LiveOptions {
  /** An OpenAI-compatible base URL, e.g. https://generativelanguage.googleapis.com/v1beta/openai */
  baseUrl: string;
  apiKey: string;
  /** The model the agents use. */
  model: string;
  /** The model that grades quality; defaults to the agent model. Empty string turns the judge off. */
  judgeModel?: string;
  /** Trials per scenario (pass^k needs k > 1). */
  trials?: number;
  /** Only these scenario ids. */
  only?: string[];
  /** The router is paid for by the site and takes no key. */
  publisherFunded?: boolean;
  /** Save every model reply to this folder as a replayable fixture (see record.ts). */
  recordTo?: string;
  onProgress?: (line: string) => void;
}

/**
 * Turn one run into a trial: deterministic checks first, then the judge when it is on.
 *
 * :param scenario: The scenario.
 * :param run: What happened.
 * :param judge: The judge, or null.
 * :return: The trial.
 */
export async function scoreRun(
  scenario: Scenario, run: Run, judge: { model: ModelLike; name: string } | null,
): Promise<Trial> {
  const fails = evaluate(scenario.checks, run).filter((r) => r.fail).map((r) => r.id);
  // The judge only grades quality, so it runs once the run is structurally sound.
  const verdict = judge && fails.length === 0 ? await judgeRun(judge.model, judge.name, scenario.rubric, scenario.prompt, run) : null;
  return {
    pass: fails.length === 0 && (verdict ? verdict.pass : true),
    fails,
    judge: verdict,
    modelCalls: run.modelCalls,
    toolCalls: run.tools.length,
    elapsedMs: run.elapsedMs,
    maxCallChars: Math.max(0, ...run.callChars),
  };
}

/**
 * Run the set against a live model.
 *
 * :param opts: Where the model is and how many trials.
 * :return: The results and their summary.
 */
export async function runLive(opts: LiveOptions): Promise<{ results: ScenarioResult[]; summary: Summary }> {
  const init = { baseUrl: opts.baseUrl, apiKey: opts.apiKey, trace: undefined, mock: false, publisherFunded: !!opts.publisherFunded };
  let tag = 'run';
  const client = (opts.recordTo ? new RecordingClient(init, opts.recordTo, () => tag) : new LlmClient(init)) as ModelLike;
  const judgeName = opts.judgeModel === undefined ? opts.model : opts.judgeModel;
  const judge = judgeName ? { model: client, name: judgeName } : null;
  const trials = Math.max(1, opts.trials ?? 3);
  const chosen = SCENARIOS.filter((s) => !opts.only || opts.only.includes(s.id));
  const results: ScenarioResult[] = [];
  for (const scenario of chosen) {
    const row: ScenarioResult = { id: scenario.id, category: scenario.category, trials: [] };
    for (let t = 1; t <= trials; t++) {
      let trial: Trial;
      let said = '';
      let refusal = '';
      tag = `${scenario.id}-${t}`;
      try {
        const run = await runScenario(scenario, client, { model: opts.model });
        trial = await scoreRun(scenario, run, judge);
        refusal = [run.error, trial.judge?.reason].find(providerRefused) || '';
        // For a failed trial, show what the agent did, so the cause can be read in the log.
        if (!trial.pass) said = ` | tools: ${run.tools.map((c) => c.tool).join(',')} | reply: ${run.reply.replace(/\s+/g, ' ').slice(0, 220)}`;
      } catch (err: any) {
        // A crash is a failed trial, not a stopped evaluation.
        trial = { pass: false, fails: [`crash: ${String(err?.message || err).slice(0, 160)}`], modelCalls: 0, toolCalls: 0, elapsedMs: 0, maxCallChars: 0 };
      }
      // A refusal is not a bad answer. Stop the whole run instead of asking again.
      if (refusal) throw new Error(`Evaluation stopped, the provider refused: ${refusal}`);
      row.trials.push(trial);
      opts.onProgress?.(`${scenario.id} ${t}/${trials}: ${trial.pass ? 'pass' : `FAIL ${trial.fails.join(', ') || trial.judge?.reason || ''}`}${said}`);
    }
    results.push(row);
  }
  return { results, summary: summarize(results, { latency: true }) };
}
