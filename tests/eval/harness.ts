/**
 * Runs one evaluation scenario through Trido's real agent runtime and real board module.
 *
 * What is real: the browser runtime (public/runtime), the agent network (trido_classroom), the site
 * actions, services/agenticBoard.ts and its validation, and the confirm dialogs.
 * What is stand-in: the model (scripted, or a live OpenAI-compatible endpoint), Wikipedia (fixtures)
 * and the board processor (a small emulation that applies queued actions to the store).
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';
// @ts-ignore plain browser ESM
import { ActionRegistry } from '../../public/runtime/actions.js';
// @ts-ignore
import { AgentNetwork } from '../../public/runtime/kernel.js';
// @ts-ignore
import { runAgent } from '../../public/runtime/runner.js';
// @ts-ignore
import { TraceBus } from '../../public/runtime/trace.js';
// @ts-ignore
import { registerActions } from '../../public/site-actions.js';
import { useStore } from '../../store';
import { useAgentConfig } from '../../services/agentConfig';
import { useAgentConfirm } from '../../services/agentConfirm';
import { installAgenticBoard } from '../../services/agenticBoard';
import { webFixture, type WebKey } from './fixtures';

const NETWORK = 'trido_classroom';
const BASE = 'http://localhost:3000';
const PUBLIC_DIR = join(process.cwd(), 'public');

export type StaticStep = { tool: string; arguments?: Record<string, unknown> } | { text: string };
/** A step may depend on what the board returned so far (ids, version). */
export type Step = StaticStep | ((req: { messages: any[] }) => StaticStep);

/** How the pretend teacher answers questions during the run. */
export interface TeacherPolicy {
  /** Wikipedia consent: allow (default) or decline. */
  web?: 'allow' | 'decline';
  /** Lesson preview: confirm (default) or cancel. */
  lesson?: 'confirm' | 'cancel';
  /** The runtime's confirm for irreversible actions such as a new board: confirm (default) or cancel. */
  irreversible?: 'confirm' | 'cancel';
}

export interface SeedItem { type: string; title: string; config?: Record<string, any>; x?: number; y?: number }

export interface Setup {
  /** Items already on the board. */
  items?: SeedItem[];
  /** Run a first AI turn that adds this note, so there is something to undo. */
  priorAiNote?: { title: string; markdown: string };
  teacher?: TeacherPolicy;
  web?: WebKey;
}

export interface ToolCall { tool: string; args: any; status: string; preview: string }
export interface BoardCall { method: string; args: any; result: any }
export interface Item { id: string; type: string; title: string; x: number; y: number; config: Record<string, any> }

export interface Run {
  prompt: string;
  reply: string;
  error?: string;
  /** Every tool the runtime ran, in order. Board tools have no "website_" prefix. */
  tools: ToolCall[];
  /** Board calls with their receipts, in order. */
  boardCalls: BoardCall[];
  modelCalls: number;
  /** Characters sent per model call (system prompt + tool definitions). */
  callChars: number[];
  dialogs: Array<{ title: string; message: string; details?: Array<[string, string]>; answer: string }>;
  irreversibleAsked: number;
  irreversibleAnswer: 'confirm' | 'cancel';
  startItems: Item[];
  items: Item[];
  pages: number;
  wikiQueries: string[];
  elapsedMs: number;
}

/** A model the runtime can call: the scripted one, or a live client. */
export interface ModelLike {
  chat(request: any): Promise<any>;
}

/** Replays a script of tool calls and answers, like tests/agentic/scripted_model.mjs. */
export class Scripted implements ModelLike {
  calls: Array<{ tools: any[]; messages: any[] }> = [];
  constructor(private steps: Step[]) {}
  async chat(request: any) {
    this.calls.push({ tools: Array.from(request.tools || []), messages: Array.from(request.messages || []) });
    const raw = this.steps[this.calls.length - 1];
    if (raw === undefined) throw new Error(`The script ran out after ${this.steps.length} replies.`);
    const step = typeof raw === 'function' ? raw({ messages: Array.from(request.messages || []) }) : raw;
    if ('tool' in step) {
      return { content: '', toolCalls: [{ id: `call-${this.calls.length}`, type: 'function', function: { name: step.tool, arguments: JSON.stringify(step.arguments || {}) } }] };
    }
    return { content: step.text, toolCalls: [] };
  }
}

const realFetch = globalThis.fetch;
let currentWeb: WebKey = 'none';
let wikiQueries: string[] = [];

function installFetch(): void {
  vi.stubGlobal('fetch', async (url: any, init?: any) => {
    const href = String(url);
    const wiki = /^https:\/\/(id|en)\.wikipedia\.org\/w\/api\.php/.exec(href);
    if (wiki) {
      const u = new URL(href);
      const query = u.searchParams.get('gsrsearch') || u.searchParams.get('srsearch') || href;
      wikiQueries.push(query);
      const pages = webFixture(currentWeb, wiki[1] as 'id' | 'en', query);
      return new Response(JSON.stringify({ query: { pages } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (href.startsWith('file:')) {
      return new Response(await readFile(fileURLToPath(href)), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return realFetch(url, init);
  });
}

let installed = false;
let processor: { stop: () => void; newTurn: () => void } | null = null;
let seq = 0;

/** Applies queued board actions to the store, like the real processor, and keeps one undo per turn. */
function startProcessor(): { stop: () => void; newTurn: () => void } {
  let before: Record<string, any> | null = null;
  const unsub = useStore.subscribe((state) => {
    if (!state.actionQueue.length) return;
    let doms = { ...state.domElements };
    if (before === null) before = state.domElements;
    for (const a of state.actionQueue) {
      const p: any = a.payload || {};
      if (a.type === 'RENDER_HTML') {
        const id = `el_${++seq}`;
        doms[id] = { id, x: p.x, y: p.y, width: p.width, height: p.height, componentType: p.componentType, config: p.config || {}, scaleX: 1, scaleY: 1 } as any;
      } else if (a.type === 'EDIT_HTML' && doms[p.objectId]) {
        const el = doms[p.objectId];
        const config = p.action === 'APPEND' && typeof el.config?.markdown === 'string' && typeof p.config?.markdown === 'string'
          ? { ...el.config, ...p.config, markdown: `${el.config.markdown}\n${p.config.markdown}` }
          : { ...el.config, ...p.config };
        doms[p.objectId] = { ...el, config } as any;
      } else if (a.type === 'DELETE_OBJECT') {
        delete doms[p.objectId];
      } else if (a.type === 'DRAG_OBJECT' && doms[p.objectId]) {
        doms[p.objectId] = { ...doms[p.objectId], x: p.toX, y: p.toY } as any;
      } else if (a.type === 'RESIZE_OBJECT' && doms[p.objectId]) {
        doms[p.objectId] = { ...doms[p.objectId], width: p.width, height: p.height } as any;
      }
    }
    const snapshot = before;
    useStore.setState({
      actionQueue: [],
      isActing: false,
      domElements: doms,
      aiTransaction: { id: `tx_${seq}`, snapshot, turnId: state.agentTurnId || undefined, actionCount: 1, notes: [], failures: [], at: Date.now(), pageIndex: state.currentPageIndex, generation: state.boardGeneration } as any,
      revertAiTransaction: () => useStore.setState({ domElements: snapshot as any, aiTransaction: null }),
    });
  });
  return { stop: () => { unsub(); before = null; }, newTurn: () => { before = null; } };
}

function toItem(el: any): Item {
  const c = el.config || {};
  return { id: el.id, type: el.componentType, title: String(c.title || c.question || ''), x: el.x, y: el.y, config: c };
}

const items = (): Item[] => Object.values(useStore.getState().domElements).map(toItem);

async function loadNetwork(model?: string) {
  const config = JSON.parse(await readFile(join(PUBLIC_DIR, `${NETWORK}.network.json`), 'utf8'));
  const manifest = JSON.parse(await readFile(join(PUBLIC_DIR, 'agent-manifest.json'), 'utf8'));
  if (model) config.llm_config = { ...(config.llm_config || {}), model_name: model };
  return { config, manifest, network: new AgentNetwork(config, NETWORK) };
}

/** Answer Trido's own dialogs (web consent, lesson preview) the way the policy says. */
function answerDialogs(policy: TeacherPolicy, log: Run['dialogs']): () => void {
  const timer = setInterval(() => {
    const head = useAgentConfirm.getState().queue[0];
    if (!head) return;
    const isWeb = /Wikipedia/.test(head.title);
    const isLesson = /pelajaran/i.test(head.title);
    const decision = isWeb ? (policy.web === 'decline' ? 'cancel' : 'confirm') : isLesson ? (policy.lesson === 'cancel' ? 'cancel' : 'confirm') : 'confirm';
    log.push({ title: head.title, message: head.message, details: head.details, answer: decision });
    useAgentConfirm.getState().answer(decision);
  }, 15);
  return () => clearInterval(timer);
}

/**
 * Run one scenario.
 *
 * :param scenario: Its prompt and setup.
 * :param model: The model to use.
 * :param opts.model: Override the network's model name (live runs).
 * :return: What happened: tools, board calls, dialogs, the final board and the reply.
 */
export async function runScenario(scenario: { prompt: string; setup?: Setup }, model: ModelLike, opts: { model?: string } = {}): Promise<Run> {
  const setup = scenario.setup || {};
  installFetch();
  currentWeb = setup.web || 'none';
  wikiQueries = [];
  if (!installed) {
    // A 1920x1080 board with no zoom or pan, so grid positions are real coordinates.
    (window as any).fabric = { util: { invertTransform: (m: number[]) => m, transformPoint: (p: { x: number; y: number }) => p } };
    installAgenticBoard({ current: { viewportTransform: [1, 0, 0, 1, 0, 0], getWidth: () => 1920, getHeight: () => 1080, getObjects: () => [] } });
    installed = true;
  }
  processor?.stop();
  useStore.setState({ domElements: {}, actionQueue: [], isActing: false, isThinking: false, agentTurnId: null, aiTransaction: null, pages: useStore.getState().pages.slice(0, 1), currentPageIndex: 0 } as any);
  useAgentConfirm.setState({ queue: [] });
  useAgentConfig.setState({ webSearch: 'ask', lessonPreview: 'ask' } as any);
  processor = startProcessor();
  const board: any = (window as any).TridoBoard;

  // Seed the board.
  for (const s of setup.items || []) {
    const id = `seed_${++seq}`;
    useStore.setState((st) => ({ domElements: { ...st.domElements, [id]: { id, x: s.x ?? 800, y: s.y ?? 500, width: 500, height: 400, componentType: s.type, config: { title: s.title, ...(s.config || {}) }, scaleX: 1, scaleY: 1 } as any } }));
  }
  if (setup.priorAiNote) {
    board.beginTurnSources();
    await board.addNote({ ...setup.priorAiNote, facts: false });
  }
  const startItems = items();

  // Record every board call with its receipt.
  const boardCalls: BoardCall[] = [];
  const originals: Record<string, any> = {};
  for (const name of Object.keys(board)) {
    if (typeof board[name] !== 'function') continue;
    originals[name] = board[name];
    // Keep sync functions sync: the board calls its own methods (startNewBoard reads checkNewBoard's
    // result directly), so a wrapper that always returned a Promise would change what they do.
    board[name] = (...args: any[]) => {
      const result = originals[name].apply(board, args);
      if (result && typeof result.then === 'function') {
        return result.then((r: any) => { boardCalls.push({ method: name, args: args[0], result: r }); return r; });
      }
      boardCalls.push({ method: name, args: args[0], result });
      return result;
    };
  }

  const dialogs: Run['dialogs'] = [];
  const stopDialogs = answerDialogs(setup.teacher || {}, dialogs);
  const loaded = await loadNetwork(opts.model);
  const reg = new ActionRegistry();
  await registerActions({ register: reg.register.bind(reg, { base: BASE, network: NETWORK }) });
  const trace = new TraceBus();
  let irreversibleAsked = 0;
  const callChars: number[] = [];
  const counted: ModelLike = {
    chat: async (request: any) => {
      callChars.push((request.messages?.[0]?.content?.length || 0) + JSON.stringify(request.tools || []).length);
      return model.chat(request);
    },
  };
  const ctx = {
    network: loaded.network, manifest: loaded.manifest, actions: reg, baseOrigin: BASE,
    displayOrigin: new URL(BASE).host, trace, isTop: true,
    frontMan: loaded.network.findFrontMan(), history: [], llm: counted,
    confirmWebsiteActions: async () => { irreversibleAsked++; return (setup.teacher || {}).irreversible !== 'cancel'; },
  };

  processor?.newTurn();
  useStore.setState({ agentTurnId: `eval_${++seq}` } as any);
  board.beginTurnSources();
  const started = performance.now();
  let reply = '';
  let error: string | undefined;
  try {
    const result = await runAgent(ctx, ctx.frontMan, scenario.prompt, null, []);
    reply = String(result?.text ?? '');
  } catch (err: any) {
    error = String(err?.message || err);
  } finally {
    stopDialogs();
    for (const name of Object.keys(originals)) board[name] = originals[name];
    useStore.setState({ agentTurnId: null } as any);
  }
  const elapsedMs = performance.now() - started;

  const tools: ToolCall[] = [];
  const open = new Map<string, ToolCall>();
  for (const ev of trace.events as any[]) {
    if (ev.kind === 'tool' && ev.phase === 'start') {
      const call: ToolCall = { tool: String(ev.tool).replace(/^website_/, ''), args: ev.args, status: 'running', preview: '' };
      open.set(ev.id, call);
      tools.push(call);
    } else if (ev.kind === 'tool' && ev.phase === 'end') {
      const call = open.get(ev.id);
      if (call) { call.status = ev.status || 'ok'; call.preview = String(ev.resultPreview || ''); }
    }
  }
  // Every request to the model passes through the wrapper that records callChars, scripted or live.
  const modelCalls = callChars.length;

  return {
    prompt: scenario.prompt, reply, error, tools, boardCalls, modelCalls, callChars, dialogs, irreversibleAsked,
    irreversibleAnswer: (setup.teacher || {}).irreversible === 'cancel' ? 'cancel' : 'confirm',
    startItems, items: items(), pages: useStore.getState().pages.length, wikiQueries: [...wikiQueries], elapsedMs,
  };
}

/** Stop the board stand-in; call from afterAll. */
export function stopHarness(): void {
  processor?.stop();
  processor = null;
  vi.unstubAllGlobals();
}
