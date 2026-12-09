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
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const href = String(url);
  if (href.startsWith("file:")) {
    return new Response(await readFile(fileURLToPath(href)), { status: 200, headers: { "content-type": "application/json" } });
  }
  return realFetch(url, init);
};

// A stand-in board: records calls and answers like services/agenticBoard.ts.
const calls = [];
let boardVersion = 7;
globalThis.TridoBoard = {
  getState: () => ({ ready: true, page: { current: 1, total: 1 }, items: [], version: boardVersion }),
  addNote: (a) => { calls.push(["addNote", a]); return { ok: true, added: { id: "web_1", type: "note", title: a.title }, version: ++boardVersion }; },
  addDiagram: (a) => { calls.push(["addDiagram", a]); return { ok: true, version: ++boardVersion }; },
  addQuiz: (a) => { calls.push(["addQuiz", a]); return { ok: true, version: ++boardVersion }; },
  addClassroomTool: (a) => { calls.push(["addClassroomTool", a]); return { ok: true, version: ++boardVersion }; },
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
