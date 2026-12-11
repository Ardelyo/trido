# Agent tool: interactive app / simulation (design)

Date: 2026-12-11. Size: small change. Approved by the user in chat.

## Intent and why
When a teacher asks the Agen Kelas network (the default path for anyone with an AI key, and the
open agentic web submission) to "bikin simulasi", the agents have no tool that can produce a
working interactive page, so the result is at best a note or diagram. The server-AI path already
has `add_interactive_app`; the agent path does not. Give the agent path one equivalent tool.

## Goals
- `website_add_interactive_app` lets `trido_assistant` place a self-contained HTML/CSS/JS app on the board.
- It behaves like every other `website_*` write: validated, receipt with `ok`, one undoable AI turn,
  same card placement, same export to HTML.

## Non-goals
- No change to the server-AI path (`api/ai/generate.ts` still declares only `html`; `css`/`js` are not in its schema).
- No fix for the widget's Tailwind CDN dependency (it still needs internet for Tailwind classes).
- No other output types (documents, charts, exports). One tool only.

## Anti-goals
- Specialist agents must not gain a write tool.
- The app must not be able to reach Trido's data or load remote code.

## Approach
Only one sensible way fits the system: add an action to `public/site-actions.js` that calls a new
`TridoBoard.addInteractiveApp` in `services/agenticBoard.ts`, which uses `placeWidget('INTERACTIVE_APP', ...)`.
The widget (`AppBuilderTool`, sandbox `allow-scripts allow-forms`, no same-origin) already exists.
Alternatives (a separate runtime, or a new widget type) duplicate what exists.

## Design
- Tool input: `title` (required), `html` (required), `css`, `js`, `position`.
- Board method validates: html or js non-empty; combined size <= 40,000 chars; refuses
  `<script src>`, `<link href>`, `@import url(http...)`, `fetch(`, `XMLHttpRequest`, `WebSocket`, `import(`
  with a reason the model can act on ("self-contained: no external resources"). (Builder's call: the
  exact pattern list; keep it conservative and tested.)
- Added to the `writeOnce` method list so a repeated identical call does not add a second card.
- Registered in `agent-manifest.json` for `trido_assistant` only; `trido_classroom.hocon` gets one
  instruction bullet (only when asked; plain HTML/CSS/JS, no libraries; tell the teacher what the controls do);
  `npm run agentic:build` regenerates `trido_classroom.network.json`.
- `describeTool` label: "Membuat aplikasi interaktif".
- Prompt budget: the test caps one model call at 16,000 chars; the tool description stays short.

## Tests
`tests/agentic/network.check.mjs` (stub + write-action list + a call), `tests/agentPath.test.ts`,
a board validation unit test, one eval scenario. `npm run check` for types.

## Left to the builder
Exact wording of the tool description and hocon bullet; exact refusal reasons.
