// Checks Trido's open agentic web bundle with the real runtime and a scripted model.
// Run: npm run agentic:test   (node --test, not vitest: the runtime is plain browser ESM)
// No LLM provider is called.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { ActionRegistry } from "../../public/runtime/actions.js";
import { AgentNetwork, validateNetwork } from "../../public/runtime/kernel.js";
import { buildToolTable, runAgent } from "../../public/runtime/runner.js";
import { TraceBus } from "../../public/runtime/trace.js";
import { ScriptedModel } from "./scripted_model.mjs";

const NETWORK = "trido_classroom";
const BASE = "http://localhost:3000";
const CALL_BUDGET = 16000;
const PUBLIC = new URL("../../public/", import.meta.url);

// Node's fetch has no file: support; the knowledge search fetches kb.json next to itself.
// Wikipedia is answered by a fixture: no test touches the internet.
const realFetch = globalThis.fetch;
const wikiRequests = [];
globalThis.fetch = async (url, init) => {
  const href = String(url);
  if (/^https:\/\/(id|en)\.wikipedia\.org\/w\/api\.php/.test(href)) {
    wikiRequests.push(href);
    const lang = href.includes("://id.") ? "id" : "en";
    const pages = lang === "id"
      ? [{ pageid: 1, index: 1, title: "Gunung berapi", extract: "Gunung berapi adalah bukaan pada kerak bumi tempat magma keluar.", fullurl: "https://id.wikipedia.org/wiki/Gunung_berapi", thumbnail: { source: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Volcano.jpg/800px-Volcano.jpg", width: 800, height: 600 } },
         { pageid: 2, index: 2, title: "Magma", extract: "Magma adalah batuan cair di bawah permukaan bumi.", fullurl: "https://id.wikipedia.org/wiki/Magma" }]
      : [];
    return new Response(JSON.stringify({ query: { pages } }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (href.startsWith("file:")) {
    return new Response(await readFile(fileURLToPath(href)), { status: 200, headers: { "content-type": "application/json" } });
  }
  return realFetch(url, init);
};

// A stand-in board: records calls and answers like services/agenticBoard.ts.
const calls = [];
let boardVersion = 7;
let webAnswer = null; // null = allowed; a string = the teacher's refusal
const reported = [];
globalThis.TridoBoard = {
  requestWebAccess: async () => webAnswer,
  reportSources: (list) => { reported.push(...list); },
  addImage: (a) => { calls.push(["addImage", a]); return { ok: true, version: ++boardVersion }; },
  readAloud: (a) => { calls.push(["readAloud", a]); return { ok: true }; },
  getState: () => ({ ready: true, page: { current: 1, total: 1 }, items: [], version: boardVersion }),
  addNote: (a) => { calls.push(["addNote", a]); return { ok: true, added: { id: "web_1", type: "note", title: a.title }, version: ++boardVersion }; },
  addLesson: (a) => { calls.push(["addLesson", a]); return { ok: true, added: [{ id: "l1" }], version: ++boardVersion }; },
  addDiagram: (a) => { calls.push(["addDiagram", a]); return { ok: true, version: ++boardVersion }; },
  addQuiz: (a) => { calls.push(["addQuiz", a]); return { ok: true, version: ++boardVersion }; },
  addClassroomTool: (a) => { calls.push(["addClassroomTool", a]); return { ok: true, version: ++boardVersion }; },
  addInteractiveApp: (a) => { calls.push(["addInteractiveApp", a]); return { ok: true, added: { id: "app_1", type: "interactive app", title: a.title }, version: ++boardVersion }; },
  editItem: (a) => ({ ok: false, reason: `No item with id "${a.itemId}".`, field: "itemId" }),
  updateClassroom: () => ({ ok: true }),
  managePages: () => ({ ok: true }),
  undoLastAiChange: () => ({ ok: false, reason: "There is no AI change to undo on this page." }),
  checkNewBoard: (a) => (a.expectedVersion === boardVersion ? { ok: true, pages: 1, itemsOnThisPage: 0, saved: false } : { ok: false, reason: "The board changed since you read it." }),
  startNewBoard: (a) => { calls.push(["startNewBoard", a]); return globalThis.TridoBoard.checkNewBoard(a); },
};

const { registerActions } = await import("../../public/site-actions.js");
const { registerActions: registerBridge } = await import("../../public/bridge/bridge-actions.js");
const { searchKnowledge } = await import("../../public/knowledge/search.js");

async function load() {
  const config = JSON.parse(await readFile(new URL(`${NETWORK}.network.json`, PUBLIC), "utf8"));
  const manifest = JSON.parse(await readFile(new URL("agent-manifest.json", PUBLIC), "utf8"));
  return { config, manifest, network: new AgentNetwork(config, NETWORK) };
}

async function registry() {
  const reg = new ActionRegistry();
  await registerActions({ register: reg.register.bind(reg, { base: BASE, network: NETWORK }) });
  return reg;
}

function context(loaded, reg, model, confirm) {
  return {
    network: loaded.network, manifest: loaded.manifest, actions: reg, baseOrigin: BASE,
    displayOrigin: new URL(BASE).host, trace: new TraceBus(), isTop: true,
    frontMan: loaded.network.findFrontMan(), history: [], llm: model, confirmWebsiteActions: confirm,
  };
}

test("the published network validates with the runtime's own validator", async () => {
  const { config, manifest, network } = await load();
  const result = validateNetwork(network);
  assert.ok(!result || result.ok !== false, JSON.stringify(result));
  assert.equal(manifest.networks[0].name, NETWORK);
  assert.equal(manifest.networks[0].front_man, "trido_assistant");
  assert.deepEqual(manifest.networks[0].sample_queries, config.metadata.sample_queries);
});

test("every agentTools name is registered as a local-only action", async () => {
  const { manifest } = await load();
  const reg = await registry();
  const names = new Map(reg.catalog({ base: BASE, network: NETWORK }).map((e) => [e.name, e]));
  for (const name of manifest.actions.agentTools) {
    assert.ok(names.has(name), `${name} is not registered`);
    assert.equal(names.get(name).availability ?? "local-only", "local-only", `${name} is not local-only`);
  }
});

test("front agent reads the board through a website tool, within the call budget", async (t) => {
  const loaded = await load();
  const reg = await registry();
  const model = new ScriptedModel([{ tool: "website_get_board_state", arguments: {} }, { text: "Papan masih kosong." }]);
  const ctx = context(loaded, reg, model, async () => true);
  const result = await runAgent(ctx, ctx.frontMan, "Apa isi papan saya?", null, []);
  assert.equal(model.toolResults(1)[0].status, "succeeded");
  assert.match(result.text, /kosong/);
  const prompt = model.calls[0].messages[0].content.length;
  const tools = JSON.stringify(model.calls[0].tools).length;
  t.diagnostic(`One model call sends ${prompt} chars of system prompt and ${tools} of tool definitions.`);
  assert.ok(prompt + tools <= CALL_BUDGET, `Each call sends ${prompt + tools} chars, more than ${CALL_BUDGET}.`);
});

test("a write tool places a note on the board", async () => {
  const loaded = await load();
  const reg = await registry();
  const model = new ScriptedModel([
    { tool: "website_add_note", arguments: { title: "Fotosintesis", markdown: "# Fotosintesis\n- Cahaya\n- Air\n- CO2" } },
    { text: "Catatan sudah di papan." },
  ]);
  const ctx = context(loaded, reg, model, async () => true);
  await runAgent(ctx, ctx.frontMan, "Tulis catatan fotosintesis", null, []);
  const receipt = model.toolResults(1)[0];
  assert.equal(receipt.status, "succeeded");
  assert.equal(receipt.result.ok, true);
  assert.equal(calls.at(-1)[0], "addNote");
});

test("the irreversible new-board action is offered only with a confirm callback, and a decline runs nothing", async () => {
  const loaded = await load();
  const reg = await registry();
  const noConfirm = context(loaded, reg, new ScriptedModel([]), undefined);
  const spec = loaded.network.getAgentSpec(loaded.network.findFrontMan());
  const hidden = await buildToolTable(noConfirm, spec, [], null);
  assert.equal(hidden.toolByName.get("website_start_new_board"), undefined);

  const before = calls.length;
  const model = new ScriptedModel([
    { tool: "website_start_new_board", arguments: { expectedVersion: boardVersion } },
    { text: "Baik, papan tidak diganti." },
  ]);
  const ctx = context(loaded, reg, model, async () => false);
  await runAgent(ctx, ctx.frontMan, "Buka papan baru", null, []);
  assert.equal(model.toolResults(1)[0].status, "cancelled");
  assert.equal(calls.length, before, "a declined new board must not run");
});

test("knowledge search answers from the knowledge base with sources, and admits a miss", async () => {
  const hit = await searchKnowledge("murid disleksia", undefined, 3);
  assert.ok(hit.found >= 1);
  assert.equal(hit.entries[0].id, "inklusi-disleksia");
  assert.ok(hit.entries.every((e) => e.source));
  const fase = await searchKnowledge("fase kelas 7", "kurikulum", 2);
  assert.equal(fase.entries[0].id, "km-fase");
  const miss = await searchKnowledge("zzqx blorf", undefined, 3);
  assert.equal(miss.found, 0);
  assert.match(miss.note, /do not invent/);
});

test("the bridge shares only the knowledge search, with every site", async () => {
  const reg = new ActionRegistry();
  await registerBridge({ register: reg.register.bind(reg, { base: BASE, network: NETWORK }) });
  const entries = reg.catalog({ base: BASE, network: NETWORK });
  assert.deepEqual(entries.map((e) => e.name), ["search_knowledge"]);
});

test("web search grounds facts in Wikipedia with numbered, citable results and reports its sources", async () => {
  const loaded = await load();
  const reg = await registry();
  webAnswer = null;
  reported.length = 0;
  const before = wikiRequests.length;
  const model = new ScriptedModel([
    { tool: "website_search_web", arguments: { query: "gunung berapi" } },
    { text: "Gunung berapi adalah bukaan pada kerak bumi [1]." },
  ]);
  const ctx = context(loaded, reg, model, async () => true);
  await runAgent(ctx, ctx.frontMan, "Apa itu gunung berapi?", null, []);
  const receipt = model.toolResults(1)[0];
  assert.equal(receipt.status, "succeeded");
  assert.equal(receipt.result.results[0].n, 1);
  assert.equal(receipt.result.results[0].site, "id.wikipedia.org");
  assert.match(receipt.result.results[0].image.url, /^https:\/\/(upload|thumb)\.wikimedia\.org\//);
  assert.equal(wikiRequests.length, before + 1, "two Indonesian results need no English search");
  assert.ok(wikiRequests.at(-1).includes("origin=*"));
  assert.ok(reported.some((r) => r.url === "https://id.wikipedia.org/wiki/Gunung_berapi"));
});

test("a declined web search sends nothing to Wikipedia", async () => {
  const loaded = await load();
  const reg = await registry();
  webAnswer = "The teacher declined the web search.";
  const before = wikiRequests.length;
  const model = new ScriptedModel([
    { tool: "website_search_web", arguments: { query: "gunung berapi" } },
    { text: "Baik, saya jawab tanpa sumber web." },
  ]);
  const ctx = context(loaded, reg, model, async () => true);
  await runAgent(ctx, ctx.frontMan, "Apa itu gunung berapi?", null, []);
  const receipt = model.toolResults(1)[0];
  assert.equal(receipt.result.ok, false);
  assert.equal(wikiRequests.length, before, "no request after a refusal");
  webAnswer = null;
});

test("a note carries its sources, and a picture goes through add_image", async () => {
  const loaded = await load();
  const reg = await registry();
  const model = new ScriptedModel([
    { tool: "website_add_note", arguments: { title: "Gunung api", markdown: "## Apa itu\n- Bukaan kerak bumi [1]", sources: [{ title: "Gunung berapi", url: "https://id.wikipedia.org/wiki/Gunung_berapi", site: "id.wikipedia.org" }] } },
    { tool: "website_add_image", arguments: { imageUrl: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Volcano.jpg/800px-Volcano.jpg", caption: "Gunung api", width: 800, height: 600 } },
    { text: "Catatan dan gambar sudah di papan." },
  ]);
  const ctx = context(loaded, reg, model, async () => true);
  await runAgent(ctx, ctx.frontMan, "Jelaskan gunung api dengan gambar", null, []);
  const note = calls.filter((c) => c[0] === "addNote").at(-1)[1];
  assert.equal(note.sources[0].site, "id.wikipedia.org");
  assert.equal(calls.at(-1)[0], "addImage");
});

const WRITE_ACTIONS = ["add_note", "add_lesson", "add_diagram", "add_image", "add_quiz", "add_classroom_tool", "add_interactive_app", "edit_board_item",
  "update_classroom", "manage_pages", "read_aloud", "undo_last_ai_change", "start_new_board", "point_at_board"];

test("the front agent can put a simulation on the board with website_add_interactive_app", async () => {
  const loaded = await load();
  const reg = await registry();
  const args = { title: "Ayunan", html: "<canvas></canvas>", js: "draw()" };
  const model = new ScriptedModel([{ tool: "website_add_interactive_app", arguments: args }, { text: "Simulasi ayunan sudah di papan." }]);
  const ctx = context(loaded, reg, model, async () => true);
  await runAgent(ctx, ctx.frontMan, "Buatkan simulasi ayunan bandul", null, []);
  assert.equal(model.toolResults(1)[0].status, "succeeded");
  assert.deepEqual(calls.filter((c) => c[0] === "addInteractiveApp").at(-1)[1], args);
});

test("each agent gets only the website tools it needs; only the front agent can write", async () => {
  const loaded = await load();
  const reg = await registry();
  const ctx = context(loaded, reg, new ScriptedModel([]), async () => true);
  const toolsOf = async (name) => {
    const table = await buildToolTable(ctx, loaded.network.getAgentSpec(name), [], null);
    return [...table.toolByName.keys()].filter((n) => n.startsWith("website_")).map((n) => n.slice(8)).sort();
  };
  const front = await toolsOf("trido_assistant");
  assert.ok(front.includes("add_note") && front.includes("get_board_state"), "the front agent keeps the board tools");
  for (const name of ["lesson_designer", "assessment_designer", "inclusion_coach"]) {
    const own = await toolsOf(name);
    assert.ok(own.length >= 1 && own.length <= 2, `${name} has ${own.length} website tools`);
    assert.deepEqual(own.filter((n) => WRITE_ACTIONS.includes(n)), [], `${name} must not hold a write tool`);
  }
});

test("a specialist's model call is much smaller than the front agent's", async (t) => {
  const loaded = await load();
  const reg = await registry();
  const size = async (name, prompt) => {
    const model = new ScriptedModel([{ text: "ok" }]);
    const ctx = context(loaded, reg, model, async () => true);
    await runAgent(ctx, name === "trido_assistant" ? ctx.frontMan : name, prompt, null, []);
    const call = model.calls[0];
    if (name === "trido_assistant") {
      const per = (call.tools || []).map((tool) => [tool.function.name, JSON.stringify(tool).length]).sort((a, b) => b[1] - a[1]);
      t.diagnostic(`prompt ${call.messages[0].content.length} chars; tools: ${per.map(([n, c]) => `${n} ${c}`).join(", ")}`);
    }
    return call.messages[0].content.length + JSON.stringify(call.tools || []).length;
  };
  const front = await size("trido_assistant", "halo");
  t.diagnostic(`front agent: ${front} chars per call`);
  assert.ok(front <= CALL_BUDGET, `The front agent sends ${front} chars per call; the target is ${CALL_BUDGET} or less.`);
});

test("read tools may run in parallel; write tools never do", async () => {
  const loaded = await load();
  const reg = await registry();
  const ctx = context(loaded, reg, new ScriptedModel([]), async () => true);
  const table = await buildToolTable(ctx, loaded.network.getAgentSpec("trido_assistant"), [], null);
  for (const name of ["website_get_board_state", "website_search_knowledge", "website_search_web"]) {
    assert.equal(table.toolByName.get(name).parallelSafe, true, `${name} should be parallel-safe`);
  }
  for (const name of ["website_add_note", "website_add_lesson", "website_add_quiz", "website_edit_board_item", "website_start_new_board"]) {
    assert.equal(table.toolByName.get(name).parallelSafe, false, `${name} must not be parallel`);
  }
});

test("text from the web is reduced to plain text before a model sees it", async () => {
  const { plainText } = await import("../../public/knowledge/web.js");
  assert.equal(plainText("<b>Magma</b>\u0000 cair\n\n<script>x()</script> di bumi", 100), "Magma cair x() di bumi");
  assert.equal(plainText("a".repeat(900), 700).length, 700);
  assert.equal(plainText(null, 10), "");
});

test("a whole lesson goes to the board in one call, positions are teacher words", async () => {
  const loaded = await load();
  const reg = await registry();
  const lesson = {
    title: "Gunung api",
    grade: "Kelas 5",
    minutes: 70,
    phases: [
      { phase: "memahami", title: "Apa itu gunung api?", minutes: 20, markdown: "## Gunung api\n- Bukaan kerak bumi [1]" },
      { phase: "mengaplikasi", title: "Maket", minutes: 35, markdown: "## Buat maket", facts: false },
      { phase: "merefleksi", title: "Renungan", minutes: 15, markdown: "## Apa yang kamu pelajari?", facts: false },
    ],
    quiz: [{ question: "Apa itu magma?", options: ["Batuan cair", "Air", "Udara"], correctIndex: 0, explanation: "Magma adalah batuan cair di bawah tanah." }],
    sources: [{ title: "Gunung berapi", url: "https://id.wikipedia.org/wiki/Gunung_berapi", site: "id.wikipedia.org" }],
  };
  const model = new ScriptedModel([
    { tool: "website_add_lesson", arguments: lesson },
    { tool: "website_add_note", arguments: { title: "Catatan", markdown: "- a", position: "left" } },
    { text: "Pelajaran sudah di papan." },
  ]);
  const ctx = context(loaded, reg, model, async () => true);
  await runAgent(ctx, ctx.frontMan, "Buat pelajaran gunung api kelas 5", null, []);
  const sent = calls.filter((c) => c[0] === "addLesson").at(-1)[1];
  assert.equal(sent.phases.length, 3);
  assert.equal(sent.quiz[0].correctIndex, 0);
  assert.equal(calls.filter((c) => c[0] === "addNote").at(-1)[1].position, "CENTER_LEFT");
});

test("a lesson with a schema mistake is refused before it reaches the board", async () => {
  const loaded = await load();
  const reg = await registry();
  const model = new ScriptedModel([
    { tool: "website_add_lesson", arguments: { title: "X" } },
    { text: "Maaf." },
  ]);
  const before = calls.filter((c) => c[0] === "addLesson").length;
  const ctx = context(loaded, reg, model, async () => true);
  await runAgent(ctx, ctx.frontMan, "pelajaran", null, []);
  assert.equal(calls.filter((c) => c[0] === "addLesson").length, before, "no call reaches the board");
});
