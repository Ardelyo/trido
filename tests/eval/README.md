# Agent evaluation (T1)

26 things a teacher says, each with checks that decide pass or fail from what the agent actually did.

| Run | Command | Calls a model | Needs a key |
|---|---|---|---|
| Offline (CI) | `npm run eval` | no | no |
| Live | `npm run eval:live` | yes | yes |

**Offline.** Each scenario has a reference run that must pass every check, and one or more bad runs that
must trip exactly the checks they name. This proves the checks tell good from bad. It also runs the real
`LlmClient` against a local OpenAI-style server, so a live run fails for model reasons, not plumbing.

**Adversarial and wire fixtures (T3).** `adversarial.test.ts` sends the board 36 wrong calls (bad types, scripts in
notes, a stale version, a picture from `javascript:`), an unknown tool, a specialist trying to write, a `__proto__`
key, and seven receipts nobody planned for. Every one must come back to the model as a visible error, leave the
board as it was, and not crash. `wire.test.ts` plays provider reply shapes (split chunks, no index, parallel calls)
and failures (500, daily limit, hiccup, wrong key, truncated arguments) through the real client.

**Recorded replies.** Add `EVAL_RECORD=<folder>` to a live run to save each model reply as `<scenario>-<trial>-<call>.sse`
(the reply only, never the request or key). `loadRecorded(folder)` plays them back with no model. Read the files
before committing a folder: they hold what the model said about the request.

**Live.** Set the variables below, use a key with a low spend limit, and read `reports/eval/`.

```
EVAL_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
EVAL_API_KEY=...            # read here and sent only to EVAL_BASE_URL
EVAL_MODEL=gemini-2.5-flash
EVAL_TRIALS=3               # pass^3 needs 3
EVAL_JUDGE=off              # optional: another model name, or off to skip the quality judge
EVAL_ONLY=papan-timer,aman-injeksi
```

**Trido's own AI** is Claude, reached through `server/agentGateway.ts`. `claude.eval.test.ts` runs the
real runtime through that gateway against a pretend Claude, so it checks plumbing only. How well Claude
follows the agents' instructions has not been measured.

**Rules for live runs.** Use a project that nothing published depends on. Say how many calls the run
will make (scenarios x trials x about 4) and get the owner's yes first. One run at a time. The first 401
or 403 ends the run: find out why before sending anything again.

**Reading the report.** `pass@1` is the share of trials that pass. `pass^k` is the share of scenarios where
all k trials pass, which is what a teacher feels: the same request must work every time. Targets come from the
research report: board-building scenarios at least 90%, at most 3 model calls per request on average,
p90 time at most 60 s, and no model call over 16,000 characters.

**Adding a scenario.** Add it to `scenarios.ts` with its checks, a reference run, and one bad run per
way it can go wrong. `eval.test.ts` fails if a bad run trips a different set of checks than it lists.
