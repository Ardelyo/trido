# Trido — Testing Guide

Trido has two automated test layers. They answer different questions and run in different tools:

| Layer | Tool | Where | Question it answers | Speed |
|---|---|---|---|---|
| **Unit / integration** | [Vitest](https://vitest.dev) + jsdom + Testing Library | `tests/*.test.ts(x)` | "Is this function / hook / server module correct in isolation?" | ~25 s for everything |
| **End-to-end (E2E)** | [Playwright](https://playwright.dev) (Chromium) + [axe-core](https://github.com/dequelabs/axe-core-npm) | `e2e/*.spec.ts` | "Does the real app, in a real browser, talking to the real server, still behave?" | ~40 s |

Rule of thumb: pure logic (sanitizers, parsers, room auth, error classification, rate limiter) belongs in Vitest. Anything that needs fabric.js, the DOM overlay, Zustand wired to the canvas, or two browsers and a Socket.IO server belongs in Playwright.

As of 2026-12-08: **41 Vitest files, 434 tests (432 pass, 2 skip)** and **10 Playwright tests in 6 spec files**. The numbers grow; `npx vitest run` and `npx playwright test --list` are the source of truth.

---

## 1. Quality gates (what CI runs)

`.github/workflows/ci.yml` runs, in order, on every push/PR to `main`:

```bash
npm ci
npm run check                          # tsc --noEmit (client + e2e files)
npx tsc -p tsconfig.server.json --noEmit
npm run lint                           # ESLint: warnings allowed, errors fail
npx vitest run
npm run build
node scripts/build-electron.js
npx playwright test --project=chromium
```
On failure the Playwright HTML report, `test-results/` and `e2e/.artifacts/` are uploaded as the `playwright-report` artifact (7 days). Chromium is cached under `~/.cache/ms-playwright`, keyed by the Playwright version.

Locally, during iteration, `npm run check` (< 3 s) is usually all you need; see `AGENTS.md`.

---

## 2. Unit & integration tests (Vitest)

```bash
npx vitest run                       # everything
npx vitest run tests/uiSanitize.test.ts
npx vitest                           # watch mode
npx vitest run --reporter=dot | tail # compact summary
```

* Config: `vitest.config.ts` (jsdom, globals, `tests/setup.ts`). `e2e/**` is excluded: Playwright specs must never be collected by Vitest.
* Server hardening, room auth, rate limiting and error classification are covered by `tests/serverHardening.test.ts`, `tests/serverRooms*.test.ts` and related files; UI utilities by `tests/ui*.test.ts`.
* **Offline Whisper:** `tests/whisperOffline.test.ts` needs Python + `faster_whisper` for two cases. They **skip** on machines without it. To make them mandatory (e.g. on a prepared box):

  ```bash
  TRIDO_REQUIRE_WHISPER=1 npx vitest run tests/whisperOffline.test.ts
  ```
* Tests must be hermetic: no live network, never call real Vertex/Gemini endpoints.

---

## 3. End-to-end tests (Playwright)

### 3.1 Running

```bash
npm run e2e                          # = playwright test
npx playwright test --trace off      # same, explicit
npx playwright test e2e/pages.spec.ts
npx playwright test -g "undo"        # by title
npx playwright show-report           # after a CI-style (html) run
```

You do **not** need to start the app: `playwright.config.ts` starts it via `webServer`:

* command `npx tsx server.ts` with `NODE_ENV=development SERVER_PORT=3100 PORT=3100 ROOMS_FILE_PATH=<tmp>/rooms.json`. One process serves the Vite dev middleware, the REST API and Socket.IO on **http://localhost:3100**.
* the rooms file lives in a fresh temp dir, so tests never read or write your real `rooms_persistence.json`;
* `reuseExistingServer: !process.env.CI`: locally an already-running server on port 3100 is reused (fast iteration), in CI a fresh one is always started.

A `globalSetup` (`e2e/global-setup.ts`) loads `/app` and the landing page once before the tests so Vite's first-load dependency optimisation (and its page reload) cannot interrupt the first real test on a cold cache.

Other config facts: one worker, no parallelism (all tests share one server), trace/video/screenshot off, 60 s test timeout, 15 s `expect` timeout, 1 retry in CI only.

**Browsers.** Chromium is the only project. If `/opt/pw-browsers/chromium` exists (sandboxed dev images with a preinstalled browser) the config uses it via `launchOptions.executablePath` and passes `--no-sandbox`; otherwise Playwright's own download is used. On a fresh machine run `npx playwright install chromium` once (CI does this for you). The project installs the Playwright packages with `--ignore-scripts`, so no browser is downloaded implicitly.

### 3.2 What is covered

| Spec | Guards against |
|---|---|
| `smoke.spec.ts` | Landing (`/?landing=true`) and `/app` load with **zero** `pageerror`s, vendored `window.fabric` (5.x) defined, canvas present; `/api/health` OK. |
| `widgets-xss.spec.ts` | Widget HTML with `onerror`, `javascript:`, `<svg onload>`, `<script>`, `srcdoc` iframes, `ontoggle`, `autofocus onfocus`, CSS `url(javascript:)` executes nothing (`window.__xss` stays `0`) while benign HTML renders (audit S2). |
| `undo-widgets.spec.ts` | Undo removes only the shape; the AI widget's state **and** its canvas placeholder survive, and redo restores the shape (audit B1). |
| `pages.spec.ts` | A widget stays on page 1 and never leaks to page 2 while rapidly flipping pages with the real page buttons (audit B2). |
| `room-sync.spec.ts` | Two browser contexts: host shape + widget reach the viewer. A raw `socket.io-client` viewer, a forged host token and a non-member all fail to change host/server state. Positive control: the real host token *can* write and a token-less rejoin is a viewer. |
| `a11y.spec.ts` | axe-core scan (WCAG 2.0 A + AA) of landing and `/app`, see below. |

### 3.3 Dev-only test hooks

E2E drives the app through hooks that only exist in the Vite **dev** server (this is why the tests run against `server.ts` in development mode, not against `dist/`):

* the Zustand store is importable in-page: `const { useStore } = await import('/store.ts')`;
* `window.__snapshotCanvas()` snapshots the live fabric canvas into `store.pages[currentPageIndex]` (it is also what autosave uses);
* AI widgets and shapes are created by queueing agent actions exactly like the AI does: `useStore.getState().addAction({ id, status: 'PENDING', type: 'RENDER_HTML' | 'CREATE_SHAPE', payload })`.

Helpers live in `e2e/helpers.ts` (`openBoard`, `addWidget`, `addRect`, `boardState`, `callStore`, `waitForAnimationsToSettle`). Prefer `expect.poll(...)` over fixed sleeps; the only fixed waits are short "nothing fired" grace periods in the XSS test.

### 3.4 Writing a stable test

1. Wait on state, not time (`expect.poll(() => boardState(page))`, `locator` assertions).
2. Use unique ids per test; do not assume a clean server (the room store is shared for the whole run).
3. New rooms: read the host room id from `sessionStorage['trido_host_room']`; the host token lands in `localStorage['trido_host_token_<roomId>']`; viewers join with `/app?room=<id>`.
4. Fail on `pageerror`: `trackPageErrors(page)` returns the collected messages.
5. Keep `npm run check` green: `e2e/**` and `playwright.config.ts` are type-checked with the rest of the project.

> **Heads-up for contributors:** the E2E server runs Vite in dev mode with file watching. If you (or another process) save a source file with a syntax error while the suite runs, the page shows Vite's error overlay and tests fail with "element not found". That is a real failure of the code at that moment, not flakiness; re-run once the tree compiles.

---

## 4. Accessibility gate and the known-issues allowlist

`e2e/a11y.spec.ts` runs `@axe-core/playwright` with the tags `wcag2a` and `wcag2aa` against the landing page and `/app` (after entrance animations settle, so colour contrast results are deterministic).

* **Artifacts:** every run writes the *complete* result (all impacts) to `e2e/.artifacts/a11y-landing.{json,html}` and `a11y-app.{json,html}` (gitignored). The HTML file is a quick human-readable list; CI uploads the folder when the job fails.
* **Gate:** the test fails on any `critical` or `serious` violation that is **not** covered by `e2e/a11y-known-issues.json`. `moderate`/`minor` findings (e.g. `meta-viewport`) are recorded in the artifacts but do not fail the run.
* **Allowlist format:**

  ```json
  {
    "rule": "color-contrast",
    "page": "landing",
    "selector": ".mt-10.pt-6.border-trido",
    "reason": "Landing footer copyright: text-trido/70 on #e4e3e0 = 3.29:1, needs 4.5:1."
  }
  ```
  `rule` is the axe rule id; `selector` is a *substring* of the node's CSS path as reported by axe (open the artifact JSON to copy it); `page` (`landing` | `app`) is optional; `reason` must say what is wrong and where to fix it.
* **Workflow:** the list is technical debt that must only shrink. Fix an issue, run `npm run e2e -- e2e/a11y.spec.ts`, and **delete its entry**; the test annotates entries that no longer match anything ("a11y-allowlist-stale") so you can see what to prune. Never add an entry to make a *new* regression pass; fix the regression instead. Adding an entry requires a reason and a reviewer's agreement.
* Automated axe checks only find a subset of real accessibility problems; they do not replace manual keyboard and screen-reader testing, which matters especially for Trido's teachers with motor disabilities.

---

## 5. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `Process from config.webServer was not able to start` | The server crashed at startup. Run `NODE_ENV=development SERVER_PORT=3100 PORT=3100 npx tsx server.ts` and read the stack (usually a syntax error in `server/**`). |
| Port 3100 is busy with an unrelated process | Locally the config *reuses* whatever answers `/api/health` on 3100. Stop the other process (or with `CI=1` the run fails fast instead of reusing it). |
| `browserType.launch: Executable doesn't exist` | Run `npx playwright install chromium` (not needed when `/opt/pw-browsers/chromium` exists). |
| Tests pass locally, fail in CI on contrast | Fonts/rendering differ slightly on `ubuntu-latest`; inspect `e2e/.artifacts/` from the failed run before touching the allowlist. |
| Vitest picks up a Playwright spec | Make sure `vitest.config.ts` still excludes `e2e/**`. |
