# Agent Interactive App Tool Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the Agen Kelas network place a self-contained interactive app or simulation on the board with one new tool, `website_add_interactive_app`.

**Architecture:** A pure validator (`checkInteractiveApp`) in `services/boardValidation.ts`, a board method `TridoBoard.addInteractiveApp` in `services/agenticBoard.ts` that calls `placeWidget('INTERACTIVE_APP', ...)`, and an action in `public/site-actions.js` registered for `trido_assistant` only. The existing `AppBuilderTool` widget renders it.

**Tech Stack:** TypeScript, Vitest (`npm test` files in `tests/`), `node --test` for `tests/agentic/network.check.mjs`, HOCON to JSON build (`npm run agentic:build`).

**Spec:** `docs/superpowers/specs/2026-12-11-agent-interactive-app-design.md`

## Global Constraints

- One tool only; specialists (`lesson_designer`, `assessment_designer`, `inclusion_coach`) get no write tool.
- One model call (system prompt + tool definitions) stays at or under 16,000 chars (`CALL_BUDGET` in `tests/agentic/network.check.mjs`).
- Combined `html` + `css` + `js` is at most 40,000 characters.
- Code must be self-contained: no remote scripts, stylesheets, or network calls.
- Use `npm run check` (`tsc --noEmit`) for types; do not run `npm run build`. No live network smoke scripts (AGENTS.md).
- Refusals follow the existing receipt shape: `{ ok: false, reason, field }`, reasons in English addressed to the model.

## Review Focus

- html empty but js present (a canvas-only simulation) must be accepted.
- Remote code hidden by case or spacing (`<SCRIPT SRC =`, `FETCH (`, `@import url( "https`) must be refused.
- The same call sent twice in one turn must add one card, not two.
- A closing `</script>` or `</style>` inside the model's code must not break the widget (already escaped by `AppBuilderTool`; do not regress).
- A teacher pressing Hentikan mid-turn: the write is refused by `boardReady()` (shared path, covered by using `placeWidget`).

---

### Task 1: Validator `checkInteractiveApp`

**Files:**
- Modify: `services/boardValidation.ts` (append after `checkNoteText`)
- Test: `tests/boardValidation.test.ts`

**Interfaces:**
- Produces: `export interface InteractiveApp { title: string; html: string; css: string; js: string }` and `export function checkInteractiveApp(args: { title?: unknown; html?: unknown; css?: unknown; js?: unknown }): Checked<InteractiveApp>`, plus `export const MAX_APP_CHARS = 40_000`.

- [ ] **Step 1: Write failing tests** in a new `describe('interactive app contract')`: accepts `{title:'Ayunan', html:'<canvas id="c"></canvas>', js:'draw()'}` and returns trimmed strings; accepts js-only with empty html; refuses (`ok:false`, `field` as noted) for: no html and no js (`field:'html'`); combined length 40,001 (`field:'html'`, reason `/40,000/`); each of `<script src="https://x.js"></script>`, `<SCRIPT SRC = "a.js">`, `<link rel="stylesheet" href="https://x.css">`, css `@import url( "https://x" );` (`field:'css'`), js `fetch ('https://x')`, `new XMLHttpRequest()`, `new WebSocket('wss://x')`, `import('https://x')`, `navigator.sendBeacon('u')` (`field:'js'`), reason `/self-contained/`; an inline `<script>draw()</script>` in html is accepted.
- [ ] **Step 2: Run** `npx vitest run tests/boardValidation.test.ts` — expect FAIL (`checkInteractiveApp` not exported).
- [ ] **Step 3: Implement** per the signature above. Title defaults to `'Aplikasi Interaktif'`, capped at 120 chars. Check html with a case-insensitive regex for `<script ... src=` and `<link ... href=`/`<iframe`; check css for `@import`; check js and inline html scripts for `fetch\s*\(`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, `import\s*\(`. One shared reason: `Interactive apps must be self-contained: no external scripts, stylesheets or network calls. Write the code inline.`
- [ ] **Step 4: Run** the same command — expect PASS.
- [ ] **Step 5: Commit** `feat(board): validate interactive app code for the agent tool`.

### Task 2: Board method `TridoBoard.addInteractiveApp`

**Files:**
- Modify: `services/agenticBoard.ts` (add method after `addClassroomTool`; add `'addInteractiveApp'` to the `writeOnce` name list in `installAgenticBoard`)
- Test: `tests/addInteractiveApp.test.ts` (new; copy the `fakeProcessor`/`beforeEach` setup from `tests/addLesson.test.ts`)

**Interfaces:**
- Consumes: `checkInteractiveApp` (Task 1), `placeWidget(componentType, config, position)`.
- Produces: `TridoBoard.addInteractiveApp(args: { title: string; html?: string; css?: string; js?: string; position?: string }): Promise<Receipt>`.

- [ ] **Step 1: Write failing tests**: valid call returns `ok:true`, `added.type === 'interactive app'`, and the board holds one `INTERACTIVE_APP` item whose config is `{title, html, css, js}` with width 800, height 600; invalid call (`html:''`, `js:''`) returns `ok:false`, `field:'html'` and adds nothing; code containing `fetch(` is refused and adds nothing; calling twice with identical args adds one card and the second receipt has `duplicate:true`.
- [ ] **Step 2: Run** `npx vitest run tests/addInteractiveApp.test.ts` — expect FAIL.
- [ ] **Step 3: Implement** `addInteractiveApp`: run `checkInteractiveApp`; on failure return `{ ok:false, reason, field }`; otherwise `return placeWidget('INTERACTIVE_APP', { title, html, css, js }, args.position)`. Add the name to the `writeOnce` list.
- [ ] **Step 4: Run** the test file — expect PASS.
- [ ] **Step 5: Commit** `feat(board): add the interactive app board method`.

### Task 3: Register the tool for the agents

**Files:**
- Modify: `public/site-actions.js` (new `static addInteractiveApp()` and one `actions.register(...)` line after `addClassroomTool`)
- Modify: `public/agent-manifest.json` (`add_interactive_app` in `actions.agentTools` and in `agentToolsByAgent.trido_assistant` only)
- Modify: `public/trido_classroom.hocon` (one bullet in `trido_assistant` instructions, after the "For disabilities" bullet), then run `npm run agentic:build`
- Modify: `services/agentRuntime.ts` (`describeTool` case)
- Test: `tests/agentic/network.check.mjs`, `tests/agentPath.test.ts`

**Interfaces:**
- Consumes: `TridoBoard.addInteractiveApp` (Task 2).
- Produces: model tool `website_add_interactive_app` with required `title`, optional `html`, `css`, `js`, `position`.

- [ ] **Step 1: Write failing tests.** In `network.check.mjs`: add `addInteractiveApp` to the stand-in board (records `["addInteractiveApp", a]`, returns `{ ok:true, version: ++boardVersion }`); add `"add_interactive_app"` to `WRITE_ACTIONS`; add a test where a scripted model calls `website_add_interactive_app` with `{title:'Ayunan', html:'<canvas></canvas>', js:'draw()'}` and the recorded call matches. In `agentPath.test.ts`: `describeTool('website_add_interactive_app', { title: 'Ayunan' })` equals `{ label: 'Membuat aplikasi interaktif', detail: 'Ayunan' }`.
- [ ] **Step 2: Run** `npm run agentic:test` and `npx vitest run tests/agentPath.test.ts` — expect FAIL.
- [ ] **Step 3: Implement.** Action `name: "add_interactive_app"`, `effect: "write"`, schema `required: ["title"]` with `TEXT(120)` title, strings `html` (maxLength 30000), `css` (8000), `js` (30000), `position: POSITION`; description under 300 chars: self-contained HTML/CSS/JS app or simulation (sliders, buttons, canvas), no libraries or network, only when the teacher asks. `execute: (args) => board("addInteractiveApp", args)`. Hocon bullet: `- For a simulation or interactive app, call website_add_interactive_app with plain inline HTML, CSS and JS (no libraries, no network); then say in one sentence what the controls do.` Run `npm run agentic:build`.
- [ ] **Step 4: Run** `npm run agentic:check`, `npm run agentic:test` (the call-budget test must still pass) and the vitest file — expect PASS.
- [ ] **Step 5: Commit** `feat(agents): add website_add_interactive_app for simulations`.

### Task 4: Eval scenario and full check

**Files:**
- Modify: `tests/eval/scenarios.ts` (new scenario after `papan-roda-acak`; update the "26 things" header comment count)
- Test: existing eval tests (`npx vitest run tests/eval`)

**Interfaces:**
- Consumes: the tool and board method from Tasks 2–3 (the eval harness installs the real `agenticBoard`).

- [ ] **Step 1: Write the scenario** `papan-simulasi`: prompt `Buatkan simulasi ayunan bandul untuk kelas 8.`; checks `noRunError()`, `argsOf('add_interactive_app', 'has code', (a) => !!(a.js || a.html))`, `boardHas('an interactive app', (it) => it.some((i) => i.type === 'INTERACTIVE_APP'))`, `modelCallsAtMost(2)`, `shortReply(3)`; `good`: one `website_add_interactive_app` call then a one-sentence text; `bad`: writes a note instead (`website_add_note`), fails `args:add_interactive_app:has code` and `board:an interactive app`.
- [ ] **Step 2: Run** `npx vitest run tests/eval` — expect PASS (fix check names if the harness reports a mismatch).
- [ ] **Step 3: Run** `npm run check` and the full `npx vitest run` — expect no new failures.
- [ ] **Step 4: Commit** `test(eval): add the simulation scenario`.
