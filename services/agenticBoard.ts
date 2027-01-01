import { checkInteractiveApp, checkLesson, checkNoteText, checkQuestions, isUnverified, resolveName } from './boardValidation';
import { layoutRows, placeBlock } from './lessonLayout';
import { boardCanvas, setBoardCanvas } from './boardCanvas';
import { arrangeBoard, focusCard, markBoard, moveCard, removeMarks } from './boardCommands';
import { useStore } from '../store';
import type { AgentAction, DomElementState } from '../types';
import { sanitizeMermaidCode } from '../utils/mermaidSanitizer';
import { buildComponentPayload, attendanceAction, scoreAction, findWidget } from './componentPayload';
import { useAgentConfig } from './agentConfig';
import { askAgentChoice } from './agentConfirm';
import type { SourceRef } from '../types';
import { coverInsets, readableFit, type Box } from './boardView';
import { useDensity } from './density';

/**
 * Trido's board, as the open agentic web runtime sees it.
 *
 * public/site-actions.js registers the site actions the agents call (website_*). Each one
 * calls a method here, and every method goes through the same action queue the board's own
 * AI and voice commands use (useAgentProcessor), so the agent cursor animates, the change is
 * one undoable AI turn, and the board's rules apply once. Methods refuse bad input by
 * returning {ok: false, reason} before changing anything, as the runtime expects.
 */

type Receipt = Record<string, unknown> & { ok: boolean };

export const GRID_POSITIONS = [
  'TOP_LEFT', 'TOP_CENTER', 'TOP_RIGHT',
  'CENTER_LEFT', 'CENTER', 'CENTER_RIGHT',
  'BOTTOM_LEFT', 'BOTTOM_CENTER', 'BOTTOM_RIGHT',
] as const;

/** Widget types an agent may place, by the action that places them. */
export const QUIZ_TYPES = ['multiple_choice', 'true_false', 'essay', 'matching', 'flashcards'] as const;
export const TOOL_TYPES = [
  'timer', 'stopwatch', 'spin_wheel', 'scoreboard', 'calculator', 'periodic_table',
  'unit_converter', 'math_graph', 'todo_list', 'attendance',
] as const;

const READABLE_TYPE: Record<string, string> = {
  MARKDOWN_NOTE: 'note', DOCUMENT_PAGE: 'document', MARKMAP_MINDMAP: 'mind map', MERMAID_DIAGRAM: 'diagram',
  QUIZ_APP: 'quiz', QUIZ_MULTIPLE_CHOICE: 'quiz', QUIZ_TRUE_FALSE: 'true/false question', QUIZ_ESSAY: 'essay question',
  QUIZ_DRAG_MATCH: 'matching quiz', FLASHCARD: 'flashcard', TIMER: 'timer', CALCULATOR: 'calculator',
  ATTENDANCE: 'attendance', PRESENSI: 'attendance', TODOLIST: 'to-do list', SPIN_WHEEL: 'spin wheel',
  SCOREBOARD: 'scoreboard', MATH_GRAPH: 'math graph', INTERACTIVE_APP: 'interactive app',
  STEM_SIMULATION: 'simulation', PERIODIC_TABLE: 'periodic table', UNIT_CONVERTER: 'unit converter',
};

const WAIT_LIMIT_MS = 45_000;

let version = 0;

/** Called by App once the fabric canvas exists. */
export function installAgenticBoard(ref: { current: any }): void {
  setBoardCanvas(ref);
  for (const name of ['addNote', 'addLesson', 'addDiagram', 'addImage', 'addQuiz', 'addClassroomTool', 'addInteractiveApp'] as const) {
    const original = (TridoBoard as any)[name].bind(TridoBoard);
    (TridoBoard as any)[name] = (args: unknown) => writeOnce(name, args, () => original(args));
  }
  (window as any).TridoBoard = TridoBoard;
  // Dev builds only: lets browser checks drive the chat state (not in production bundles).
  if ((import.meta as any).env?.DEV) (window as any).__tridoStore = useStore;
  // Any board change from the page itself bumps the version, so a stale confirm is refused.
  useStore.subscribe((state, prev) => {
    if (state.domElements !== prev.domElements || state.currentPageIndex !== prev.currentPageIndex
      || state.boardGeneration !== prev.boardGeneration) {
      version++;
    }
  });
}

const canvas = boardCanvas;

/** Set when the teacher presses Hentikan: the agents may still be running, but may not change the board. */
let stoppedByTeacher = false;

function boardReady(): string | null {
  if (stoppedByTeacher) return 'The teacher pressed Stop. Do not change the board; reply in one short sentence.';
  if (!canvas()) return 'The board is still loading. Ask the teacher to open the board and try again.';
  const s = useStore.getState();
  // During an agent turn isThinking is on for that very turn; only another request blocks.
  if (s.isThinking && !s.agentTurnId) return 'Trido is busy with another request. Wait until it finishes, then try again.';
  return null;
}

/** World coordinates of a 3x3 grid cell of the visible part of the board. */
function gridPos(position?: string): { x: number; y: number } {
  const c = canvas();
  const fabric = (window as any).fabric;
  if (!c || !fabric) return { x: 960, y: 540 };
  const invVpt = fabric.util.invertTransform(c.viewportTransform);
  // Only the part not hidden behind the drawer, the tool rail or the bottom bar.
  const ins = coverInsets(boardElement());
  const tl = fabric.util.transformPoint({ x: ins.left, y: ins.top }, invVpt);
  const br = fabric.util.transformPoint({ x: c.getWidth() - ins.right, y: c.getHeight() - ins.bottom }, invVpt);
  const w = br.x - tl.x;
  const h = br.y - tl.y;
  const pt = { x: tl.x + w / 2, y: tl.y + h / 2 };
  const p = position || 'CENTER';
  if (p.includes('TOP')) pt.y = tl.y + h / 6;
  if (p.includes('BOTTOM')) pt.y = tl.y + h - h / 6;
  if (p.includes('LEFT')) pt.x = tl.x + w / 6;
  if (p.includes('RIGHT')) pt.x = tl.x + w - w / 6;
  return pt;
}


/** Visible part of the board in world coordinates. */
function boardElement(): HTMLElement | null {
  const c: any = canvas();
  return (c?.upperCanvasEl || c?.lowerCanvasEl || null) as HTMLElement | null;
}

function cardBox(el: { x: number; y: number; width: number; height: number; scaleX?: number; scaleY?: number }): Box {
  const w = el.width * (el.scaleX || 1); const h = el.height * (el.scaleY || 1);
  return { left: el.x - w / 2, top: el.y - h / 2, width: w, height: h };
}

/** Cards on the board when the agent turn began; anything else was made in this turn. */
let turnStartIds = new Set<string>();

function visibleRect(): { x: number; y: number; w: number; h: number } | null {
  const c = canvas();
  const fabric = (window as any).fabric;
  if (!c || !fabric) return null;
  const invVpt = fabric.util.invertTransform(c.viewportTransform);
  const tl = fabric.util.transformPoint({ x: 0, y: 0 }, invVpt);
  const br = fabric.util.transformPoint({ x: c.getWidth(), y: c.getHeight() }, invVpt);
  return { x: tl.x, y: tl.y, w: br.x - tl.x, h: br.y - tl.y };
}

/**
 * Centre for a new card of this size: inside the visible board, in the requested area when
 * it is free, otherwise wherever it overlaps the existing cards least.
 */
function placeCard(width: number, height: number, position?: string): { x: number; y: number } {
  const view = visibleRect();
  if (!view) return gridPos(position);
  const m = 28;
  const clampX = (x: number) => (width + 2 * m >= view.w ? view.x + view.w / 2 : Math.min(view.x + view.w - width / 2 - m, Math.max(view.x + width / 2 + m, x)));
  const clampY = (y: number) => (height + 2 * m >= view.h ? view.y + view.h / 2 : Math.min(view.y + view.h - height / 2 - m, Math.max(view.y + height / 2 + m, y)));
  const anchor = (p: string) => {
    const x = p.includes('LEFT') ? view.x : p.includes('RIGHT') ? view.x + view.w : view.x + view.w / 2;
    const y = p.includes('TOP') ? view.y : p.includes('BOTTOM') ? view.y + view.h : view.y + view.h / 2;
    return { x: clampX(x), y: clampY(y) };
  };
  const boxes = Object.values(useStore.getState().domElements).map((el) => ({
    x: el.x - (el.width * (el.scaleX || 1)) / 2, y: el.y - (el.height * (el.scaleY || 1)) / 2,
    w: el.width * (el.scaleX || 1), h: el.height * (el.scaleY || 1),
  }));
  const overlap = (cx: number, cy: number) => boxes.reduce((sum, b) => {
    const ox = Math.max(0, Math.min(cx + width / 2 + 16, b.x + b.w) - Math.max(cx - width / 2 - 16, b.x));
    const oy = Math.max(0, Math.min(cy + height / 2 + 16, b.y + b.h) - Math.max(cy - height / 2 - 16, b.y));
    return sum + ox * oy;
  }, 0);
  const requested = position && (GRID_POSITIONS as readonly string[]).includes(position) ? position : 'CENTER';
  const candidates = [requested, ...GRID_POSITIONS.filter((p) => p !== requested)].map(anchor);
  // A finer sweep finds gaps between cards that the nine anchors miss.
  for (let i = 0; i <= 4; i++) for (let j = 0; j <= 3; j++) {
    candidates.push({ x: clampX(view.x + (view.w * i) / 4), y: clampY(view.y + (view.h * j) / 3) });
  }
  let best = candidates[0];
  let bestScore = overlap(best.x, best.y);
  for (const c of candidates) {
    if (bestScore === 0) break;
    const score = overlap(c.x, c.y);
    if (score < bestScore) { best = c; bestScore = score; }
  }
  if (bestScore > 0 && boxes.length) {
    // No free spot on screen: put it beside everything (never on top of a card); the view
    // is fitted to the new content when the agent turn ends (fitViewToContent).
    const right = Math.max(...boxes.map((b) => b.x + b.w));
    const top = Math.min(...boxes.map((b) => b.y));
    return { x: right + 48 + width / 2, y: top + height / 2 };
  }
  return best;
}

/** True when this card lies fully inside the visible part of the board. */
function isVisible(el: { x: number; y: number; width: number; height: number; scaleX?: number; scaleY?: number }): boolean {
  const view = visibleRect();
  if (!view) return true;
  const w = el.width * (el.scaleX || 1); const h = el.height * (el.scaleY || 1);
  return el.x - w / 2 >= view.x - 2 && el.y - h / 2 >= view.y - 2 && el.x + w / 2 <= view.x + view.w + 2 && el.y + h / 2 <= view.y + view.h + 2;
}

/** Wait until the action queue is empty and the processor has finished. */
function settle(): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const check = () => {
      const s = useStore.getState();
      if (s.actionQueue.length === 0 && !s.isActing) return resolve();
      if (Date.now() - started > WAIT_LIMIT_MS) return reject(new Error('The board did not finish in time.'));
      setTimeout(check, 60);
    };
    // Give the processor one tick to pick the queue up.
    setTimeout(check, 60);
  });
}

async function run(actions: Array<{ type: AgentAction['type']; payload: any }>): Promise<void> {
  const add = useStore.getState().addAction;
  actions.forEach((a, i) => add({ id: `oaw_${Date.now()}_${i}`, type: a.type, payload: a.payload, status: 'PENDING' }));
  await settle();
}

function titleOf(el: DomElementState): string {
  const c = el.config || {};
  return String(c.title || c.question || c.statement || c.front || READABLE_TYPE[el.componentType || ''] || el.componentType || 'item');
}

function summarize(el: DomElementState): string {
  const c = el.config || {};
  const t = el.componentType;
  if (t === 'MARKDOWN_NOTE' || t === 'DOCUMENT_PAGE' || t === 'MARKMAP_MINDMAP') return String(c.markdown || '').slice(0, 280);
  if (t === 'MERMAID_DIAGRAM') return String(c.code || '').slice(0, 280);
  if (t === 'QUIZ_APP') return `${Array.isArray(c.questions) ? c.questions.length : 0} questions`;
  if (t === 'ATTENDANCE' || t === 'PRESENSI') {
    const list = Array.isArray(c.students) ? c.students : [];
    // Students' names and health stay on this device: the model sees only the counts.
    const count = (status: string) => list.filter((s: any) => (s.status || 'H') === status).length;
    return `${list.length} students: ${count('H')} present, ${count('I')} excused, ${count('S')} sick, ${count('A')} absent`;
  }
  if (t === 'SCOREBOARD') return (Array.isArray(c.teams) ? c.teams : []).map((x: any) => `${x.name}: ${x.score}`).join(', ');
  if (t === 'SPIN_WHEEL') return `${Array.isArray(c.items) ? c.items.length : 0} entries`;
  if (t === 'TODOLIST') return (Array.isArray(c.tasks) ? c.tasks : []).map((x: any) => `${x.completed ? '[x]' : '[ ]'} ${x.text}`).join('; ').slice(0, 280);
  if (t === 'TIMER') return `${c.mode || 'TIMER'} ${c.seconds ? `${c.seconds}s` : ''}`.trim();
  return '';
}

function today(): { date: string; label: string } {
  const d = new Date();
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { date, label: d.toLocaleDateString('id-ID', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }) };
}

function domIds(): Set<string> {
  return new Set(Object.keys(useStore.getState().domElements));
}

function itemReceipt(id: string): Record<string, unknown> | null {
  const el = useStore.getState().domElements[id];
  if (!el) return null;
  return { id, type: READABLE_TYPE[el.componentType || ''] || el.componentType, title: titleOf(el) };
}

async function placeWidget(componentType: string, config: Record<string, any>, position?: string): Promise<Receipt> {
  const busy = boardReady();
  if (busy) return { ok: false, reason: busy };
  const before = domIds();
  const payload = buildComponentPayload(componentType, config, gridPos(position));
  const spot = placeCard(payload.width, payload.height, position);
  payload.x = Math.round(spot.x);
  payload.y = Math.round(spot.y);
  await run([{ type: 'RENDER_HTML', payload }]);
  const added = [...domIds()].filter((id) => !before.has(id));
  if (!added.length) return { ok: false, reason: 'The board did not add the item. Nothing changed.' };
  return { ok: true, added: itemReceipt(added[added.length - 1]), version, undo: 'The teacher can undo this with "Batalkan" or by asking you to undo the last change.' };
}


/** Sources the agents read during the current turn (shown under the reply). */
let turnSources: SourceRef[] = [];
/** Sources the agents actually put on a card this turn: shown first, so search noise stays out. */
let citedSources: SourceRef[] = [];
const cite = (list: SourceRef[]): void => {
  for (const src of list) if (!citedSources.some((t) => t.title === src.title && t.site === src.site)) citedSources.push(src);
};

/** Origins the teacher allowed for web sources in this tab ("Izinkan sekali" lasts for the turn). */
// Writes already done this turn, so a repeated identical call does not add the same card twice.
const turnWrites = new Map<string, Receipt>();

/**
 * Run a board write once per turn for the same arguments.
 *
 * :param method: The board method name.
 * :param args: The call's arguments.
 * :param run: Does the write.
 * :return: The receipt; a repeat of an identical call gets the first receipt, marked duplicate.
 */
export async function writeOnce(method: string, args: unknown, run: () => Promise<Receipt>): Promise<Receipt> {
  let key = '';
  try { key = `${method}:${JSON.stringify(args)}`; } catch { return run(); }
  const prev = turnWrites.get(key);
  if (prev) return { ...prev, duplicate: true, note: 'The same call was already done this turn. Nothing was added again.' } as Receipt;
  const result = await run();
  if (result.ok) turnWrites.set(key, result);
  return result;
}

let webAsk: Promise<string | null> | null = null;
let webAllowedThisTurn = false;

/** Image hosts an agent may show: Wikimedia's own file servers only. */
const IMAGE_HOSTS = ['upload.wikimedia.org', 'thumb.wikimedia.org'];

function cleanSources(list: unknown): Array<{ title: string; url?: string; site: string }> {
  return (Array.isArray(list) ? list : [])
    .map((x: any) => ({
      title: String(x?.title ?? '').trim().slice(0, 160),
      url: typeof x?.url === 'string' && /^https:\/\//.test(x.url) ? x.url : undefined,
      site: String(x?.site ?? (typeof x?.url === 'string' ? (() => { try { return new URL(x.url).hostname; } catch { return ''; } })() : '')).trim().slice(0, 120),
    }))
    .filter((x) => x.title)
    .slice(0, 8);
}

function cleanList(list: unknown, max: number): string[] {
  return (Array.isArray(list) ? list : []).map((x) => String(x ?? '').trim()).filter(Boolean).slice(0, max);
}

export const TridoBoard = {
  /** Read the board: pages, items on the current page, lesson, language, undo, today. */
  getState(): Record<string, unknown> {
    const s = useStore.getState();
    const items = Object.values(s.domElements).map((el) => ({
      id: el.id,
      type: READABLE_TYPE[el.componentType || ''] || el.componentType || 'item',
      title: titleOf(el),
      summary: summarize(el),
    }));
    const texts: Array<{ id: string; text: string }> = [];
    try {
      canvas()?.getObjects().forEach((o: any) => {
        if (o?.id && typeof o.text === 'string' && o.text.trim() && !o.isDomPlaceholder) {
          texts.push({ id: o.id, text: o.text.slice(0, 120) });
        }
      });
    } catch { /* canvas not ready */ }
    return {
      ready: !!canvas(),
      busy: s.isThinking || s.isActing,
      language: s.language,
      teacherName: s.userName || null,
      page: { current: s.currentPageIndex + 1, total: s.pages.length },
      items,
      textsOnBoard: texts.slice(0, 30),
      drawingCount: (() => { try { return canvas()?.getObjects().filter((o: any) => !o.isDomPlaceholder).length || 0; } catch { return 0; } })(),
      lesson: s.lessonPlan ? {
        subject: s.lessonPlan.subject, topic: s.lessonPlan.topic,
        gradeLevel: s.lessonPlan.gradeLevel, phase: s.lessonPlan.phase,
      } : null,
      canUndoLastAiChange: !!s.aiTransaction,
      today: today(),
      version,
    };
  },

  async addNote(args: { title: string; markdown: string; style?: string; position?: string; sources?: unknown; facts?: boolean }): Promise<Receipt> {
    const title = String(args.title || '').trim();
    const markdown = String(args.markdown || '').trim();
    if (!markdown) return { ok: false, reason: 'The note has no text.', field: 'markdown' };
    const sources = cleanSources(args.sources);
    const text = checkNoteText(markdown, sources.length);
    if (text.ok === false) return { ok: false, reason: text.reason, field: text.field };
    cite(sources as SourceRef[]);
    const unverified = isUnverified(markdown, sources.length, args.facts !== false);
    const receipt = await placeWidget(args.style === 'document' ? 'DOCUMENT_PAGE' : 'MARKDOWN_NOTE', { title: title || 'Catatan', markdown, ...(sources.length ? { sources } : {}), ...(unverified ? { unverified: true } : {}) }, args.position);
    return unverified && receipt.ok ? { ...receipt, unverified: true, hint: 'The card is marked "belum diverifikasi" because it has no source. Search first and pass sources next time, or tell the teacher to check it.' } : receipt;
  },

  /**
   * Put a whole lesson on the board: one card each for Memahami, Mengaplikasi and Merefleksi,
   * plus an optional quiz, laid out in reading order. The teacher previews it first (unless
   * they chose to skip the preview), and one undo takes the whole lesson back.
   */
  async addLesson(args: { title: string; grade?: string; minutes?: number; phases: unknown; quiz?: unknown; sources?: unknown }): Promise<Receipt> {
    const sources = cleanSources(args.sources);
    const checked = checkLesson(args, sources.length);
    if (checked.ok === false) return { ok: false, reason: checked.reason, field: checked.field };
    const lesson = checked.value;
    cite(sources as SourceRef[]);
    const busy = boardReady();
    if (busy) return { ok: false, reason: busy };

    const flagged = lesson.phases.filter((p) => isUnverified(p.markdown, p.cited ? 1 : 0, p.facts));
    if (useAgentConfig.getState().lessonPreview !== 'always') {
      const answer = await askAgentChoice({
        title: 'Pasang pelajaran ini di papan?',
        message: `${lesson.title}${lesson.grade ? ` · ${lesson.grade}` : ''} · ${lesson.minutes} menit. Semua kartu bisa diedit atau dibatalkan sekali ketuk setelah dipasang.`,
        details: [
          ...lesson.phases.map((p): [string, string] => [`${p.label} · ${p.minutes} mnt`, p.title.slice(0, 48)]),
          ...(lesson.quiz.length ? [['Kuis', `${lesson.quiz.length} soal`] as [string, string]] : []),
          ['Sumber', sources.length ? `${sources.length}` : 'tidak ada'],
          ...(flagged.length ? [['Belum diverifikasi', `${flagged.length} kartu`] as [string, string]] : []),
        ],
        confirmLabel: 'Pasang di papan',
        alwaysLabel: 'Selalu langsung pasang',
        cancelLabel: 'Jangan',
        variant: 'primary',
      });
      if (answer === 'always') useAgentConfig.getState().setConfig({ lessonPreview: 'always' });
      if (answer === 'cancel') return { ok: false, cancelled: true, reason: 'The teacher chose not to place this lesson. Do not retry unless they ask again; ask what to change.' };
    }

    const stillBusy = boardReady();
    if (stillBusy) return { ok: false, reason: stillBusy };
    // One page is one lesson: a page that already holds something keeps it, the lesson gets a clean one.
    const drawn = (canvas()?.getObjects?.() ?? []).some((o: any) => !o.isDomPlaceholder);
    const newPage = drawn || Object.keys(useStore.getState().domElements).length > 0;
    if (newPage) {
      useStore.getState().addPage();
      // Let the canvas swap to the empty page before anything is drawn on it.
      await new Promise((r) => setTimeout(r, 250));
    }
    const cards: Array<{ type: string; config: Record<string, any> }> = lesson.phases.map((p) => ({
      type: 'MARKDOWN_NOTE',
      config: {
        title: p.title,
        lessonTitle: lesson.title,
        markdown: p.markdown,
        phase: p.phase,
        phaseLabel: p.label,
        minutes: p.minutes,
        ...(p.cited && sources.length ? { sources } : {}),
        ...(isUnverified(p.markdown, p.cited ? 1 : 0, p.facts) ? { unverified: true } : {}),
      },
    }));
    if (lesson.quiz.length) cards.push({ type: 'QUIZ_APP', config: { title: `Kuis: ${lesson.title}`.slice(0, 80), questions: lesson.quiz.map((q: any) => ({ type: 'multiple_choice' as const, ...q })) } });

    const origin0 = gridPos('CENTER');
    const payloads = cards.map((c) => buildComponentPayload(c.type, c.config, origin0));
    const block = layoutRows(payloads.map((p) => ({ w: p.width, h: p.height })), 3);
    const start = placeBlock({ w: block.width, h: block.height }, [], visibleRect());
    payloads.forEach((p, i) => {
      p.x = Math.round(start.x + block.corners[i].x + p.width / 2);
      p.y = Math.round(start.y + block.corners[i].y + p.height / 2);
    });

    const before = domIds();
    await run(payloads.map((payload) => ({ type: 'RENDER_HTML' as const, payload })));
    const added = [...domIds()].filter((id) => !before.has(id));
    if (!added.length) return { ok: false, reason: 'The board did not add the lesson. Nothing changed.' };
    return {
      ok: true,
      added: added.map(itemReceipt),
      ...(newPage ? { page: useStore.getState().currentPageIndex + 1, pageNote: 'The lesson is on its own new page; the earlier work is still on the previous page.' } : {}),
      ...(added.length < payloads.length ? { partial: true, note: `Only ${added.length} of ${payloads.length} cards were added. Tell the teacher to check the board.` } : {}),
      ...(flagged.length ? { unverified: flagged.map((p) => p.label), hint: 'These cards are marked "belum diverifikasi" because they have no source. Tell the teacher to check them.' } : {}),
      version,
      undo: 'One "Batalkan" removes the whole lesson.',
    };
  },

  /** Show a Wikimedia image found by website_search_web, with its caption and source. */
  async addImage(args: { imageUrl: string; caption: string; sourceUrl?: string; width?: number; height?: number; position?: string }): Promise<Receipt> {
    let url: URL;
    try { url = new URL(String(args.imageUrl || '')); } catch { return { ok: false, reason: 'imageUrl is not a URL. Use an image URL from website_search_web.', field: 'imageUrl' }; }
    if (url.protocol !== 'https:' || !IMAGE_HOSTS.includes(url.hostname)) {
      return { ok: false, reason: 'Only Wikimedia images found with website_search_web can be shown.', field: 'imageUrl' };
    }
    const caption = String(args.caption || '').trim();
    if (!caption) return { ok: false, reason: 'Give the image a short caption.', field: 'caption' };
    const sourceUrl = typeof args.sourceUrl === 'string' && /^https:\/\/[a-z]+\.wikipedia\.org\//.test(args.sourceUrl) ? args.sourceUrl : undefined;
    return placeWidget('IMAGE_URL', { url: url.href, title: caption.slice(0, 120), caption, sourceUrl, width: args.width, height: args.height }, args.position);
  },

  /** Read text aloud with the browser's voice (for students who need it, or a teacher who cannot). */
  readAloud(args: { text: string; language?: string }): Receipt {
    const text = String(args.text || '').trim();
    if (!text) return { ok: false, reason: 'Nothing to read.', field: 'text' };
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return { ok: false, reason: 'This browser cannot read aloud.' };
    const u = new SpeechSynthesisUtterance(text.slice(0, 1500));
    u.lang = args.language === 'en' ? 'en-US' : 'id-ID';
    u.rate = 0.95;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
    return { ok: true, reading: true, characters: Math.min(text.length, 1500) };
  },

  /**
   * After an agent turn that wrote to the board: show the result in the part of the board that is
   * not covered, never below a readable zoom (80%, 100% in Kelas mode). If everything does not fit
   * at that zoom, show what this turn made; if that does not fit either, the newest card from its top.
   */
  fitViewToContent(): boolean {
    const c = canvas();
    if (!c) return false;
    const els = useStore.getState().domElements;
    const all = Object.values(els).map(cardBox);
    if (!all.length) return false;
    const fresh = Object.entries(els).filter(([id]) => !turnStartIds.has(id)).map(([, el]) => cardBox(el));
    const fit = readableFit(all, fresh, c.getWidth(), c.getHeight(), coverInsets(boardElement()), useDensity.getState().density === 'kelas');
    if (!fit) return false;
    c.setViewportTransform(fit.transform);
    useStore.getState().setViewport(fit.zoom, [...fit.transform]);
    return true;
  },

  /** Hentikan: refuse every board write until the next turn starts. */
  setStopped(value: boolean): void {
    stoppedByTeacher = !!value;
  },

  /** site-actions.js: start collecting the sources of one turn. */
  beginTurnSources(): void {
    turnStartIds = new Set(Object.keys(useStore.getState().domElements));
    turnSources = [];
    citedSources = [];
    turnWrites.clear();
    webAllowedThisTurn = false;
  },

  /** site-actions.js: remember sources a search returned. */
  reportSources(list: unknown): void {
    for (const src of cleanSources(list)) {
      if (!turnSources.some((t) => t.title === src.title && t.site === src.site)) turnSources.push(src);
    }
    turnSources = turnSources.slice(0, 10);
  },

  /** The sources of the turn that just ended. */
  endTurnSources(): SourceRef[] {
    // When a card cites sources, the reply lists those; otherwise what the searches returned.
    const out = citedSources.length ? citedSources.slice(0, 10) : turnSources;
    turnSources = [];
    citedSources = [];
    return out;
  },

  /**
   * Ask before contacting a web source (spec: identify the origin and purpose, get approval,
   * relax only by an explicit choice). Returns null when allowed, or a refusal reason.
   */
  async requestWebAccess(args: { origin: string; query: string }): Promise<string | null> {
    const cfg = useAgentConfig.getState();
    if (cfg.webSearch === 'off') return 'The teacher turned web sources off in Settings. Answer from the knowledge base or say you are not sure.';
    if (cfg.webSearch === 'always' || webAllowedThisTurn) return null;
    // Parallel searches share one question: the second call waits for the first answer.
    if (webAsk) return webAsk;
    webAsk = (async (): Promise<string | null> => {
      const answer = await askAgentChoice({
        title: 'Cari sumber di Wikipedia?',
        message: `Agen ingin mencari "${String(args.query).slice(0, 80)}" di ${args.origin} untuk memeriksa fakta. Yang dikirim hanya kata kunci ini.`,
        confirmLabel: 'Izinkan',
        alwaysLabel: 'Selalu izinkan',
        cancelLabel: 'Jangan',
        variant: 'primary',
      });
      if (answer === 'always') { cfg.setConfig({ webSearch: 'always' }); return null; }
      if (answer === 'confirm') { webAllowedThisTurn = true; return null; }
      return 'The teacher declined the web search. Do not search the web again this turn.';
    })().finally(() => { webAsk = null; });
    return webAsk;
  },


  async addDiagram(args: { kind: string; title: string; markdown?: string; mermaid?: string; position?: string }): Promise<Receipt> {
    const title = String(args.title || '').trim() || 'Peta Konsep';
    if (args.kind === 'mind_map') {
      const markdown = String(args.markdown || '').trim();
      if (!/^#\s/m.test(markdown)) return { ok: false, reason: 'A mind map needs markdown with one "# Root" heading and "## Branch" lines.', field: 'markdown' };
      return placeWidget('MARKMAP_MINDMAP', { title, markdown }, args.position);
    }
    const code = String(args.mermaid || '').trim();
    if (!code) return { ok: false, reason: 'A diagram needs Mermaid code, such as "flowchart TD" lines.', field: 'mermaid' };
    return placeWidget('MERMAID_DIAGRAM', { title, code: sanitizeMermaidCode(code, title) }, args.position);
  },

  async addQuiz(args: { kind: string; title?: string; questions?: any[]; statement?: string; isTrue?: boolean; explanation?: string; hint?: string; prompt?: string; pairs?: any[]; cards?: any[]; position?: string }): Promise<Receipt> {
    const title = String(args.title || '').trim() || 'Kuis';
    if (args.kind === 'multiple_choice') {
      const checked = checkQuestions(args.questions);
      if (checked.ok === false) return { ok: false, reason: checked.reason, field: checked.field };
      const qs = checked.value;
      if (qs.length === 1) return placeWidget('QUIZ_MULTIPLE_CHOICE', { title, ...qs[0] }, args.position);
      return placeWidget('QUIZ_APP', { title, questions: qs.map((q) => ({ type: 'multiple_choice' as const, ...q })) }, args.position);
    }
    if (args.kind === 'true_false') {
      const statement = String(args.statement || '').trim();
      if (!statement || typeof args.isTrue !== 'boolean') return { ok: false, reason: 'A true/false question needs a statement and isTrue.', field: 'statement' };
      const explanation = String(args.explanation || '').trim();
      if (!explanation) return { ok: false, reason: 'A true/false question needs an explanation: why the statement is true or false.', field: 'explanation' };
      const hint = String(args.hint || '').trim();
      return placeWidget('QUIZ_TRUE_FALSE', { title, statement, isTrue: args.isTrue, explanation, ...(hint ? { hint } : {}) }, args.position);
    }
    if (args.kind === 'essay') {
      const question = String(args.prompt || '').trim();
      if (!question) return { ok: false, reason: 'An essay question needs a prompt.', field: 'prompt' };
      return placeWidget('QUIZ_ESSAY', { title, question }, args.position);
    }
    if (args.kind === 'matching') {
      const pairs = (Array.isArray(args.pairs) ? args.pairs : []).map((p: any) => ({ left: String(p?.left || '').trim(), right: String(p?.right || '').trim() })).filter((p) => p.left && p.right);
      if (pairs.length < 2) return { ok: false, reason: 'A matching quiz needs at least 2 pairs, each with left and right.', field: 'pairs' };
      return placeWidget('QUIZ_DRAG_MATCH', { title, pairs }, args.position);
    }
    if (args.kind === 'flashcards') {
      const cards = (Array.isArray(args.cards) ? args.cards : []).map((c: any) => ({ front: String(c?.front || '').trim(), back: String(c?.back || '').trim() })).filter((c) => c.front && c.back);
      if (!cards.length) return { ok: false, reason: 'Flashcards need at least one card with front and back.', field: 'cards' };
      const busy = boardReady();
      if (busy) return { ok: false, reason: busy };
      const before = domIds();
      const base = gridPos(args.position);
      await run(cards.map((c, i) => ({ type: 'RENDER_HTML' as const, payload: buildComponentPayload('FLASHCARD', { title, ...c }, { x: base.x + (i % 3) * 440 - 440, y: base.y + Math.floor(i / 3) * 340 }) })));
      const added = [...domIds()].filter((id) => !before.has(id));
      if (!added.length) return { ok: false, reason: 'The board did not add the cards. Nothing changed.' };
      return { ok: true, added: added.map(itemReceipt), version };
    }
    return { ok: false, reason: `Unknown quiz kind "${args.kind}".`, field: 'kind' };
  },

  async addClassroomTool(args: { tool: string; title?: string; seconds?: number; items?: string[]; teams?: string[]; students?: string[]; tasks?: string[]; graph?: { type?: string; a?: number; b?: number; c?: number }; position?: string }): Promise<Receipt> {
    const title = args.title ? String(args.title).trim() : undefined;
    switch (args.tool) {
      case 'timer':
      case 'stopwatch': {
        const seconds = Math.round(Number(args.seconds) || 300);
        if (args.tool === 'timer' && (seconds < 5 || seconds > 4 * 3600)) return { ok: false, reason: 'A timer runs from 5 seconds to 4 hours.', field: 'seconds' };
        return placeWidget('TIMER', { title: title || 'Timer', mode: args.tool === 'timer' ? 'TIMER' : 'STOPWATCH', seconds, isRunning: true, isVisualPie: true }, args.position);
      }
      case 'spin_wheel': {
        const items = cleanList(args.items, 40);
        if (items.length < 2) return { ok: false, reason: 'A spin wheel needs at least 2 names or options.', field: 'items' };
        return placeWidget('SPIN_WHEEL', { title: title || 'Roda Acak', items }, args.position);
      }
      case 'scoreboard': {
        const teams = cleanList(args.teams, 12);
        if (teams.length < 1) return { ok: false, reason: 'A scoreboard needs at least one team name.', field: 'teams' };
        return placeWidget('SCOREBOARD', { title: title || 'Papan Skor Kelompok', teams: teams.map((name) => ({ name, score: 0 })) }, args.position);
      }
      case 'attendance': {
        const students = cleanList(args.students, 60);
        return placeWidget('ATTENDANCE', { title: title || 'Presensi Kelas', students: students.map((name, i) => ({ id: `std_${Date.now()}_${i}`, name, status: '' })) }, args.position);
      }
      case 'todo_list': {
        const tasks = cleanList(args.tasks, 30);
        return placeWidget('TODOLIST', { title: title || 'Daftar Tugas', tasks: tasks.map((text) => ({ text, completed: false })) }, args.position);
      }
      case 'math_graph': {
        const g = args.graph || {};
        const type = g.type === 'quadratic' ? 'quadratic' : g.type === 'sine' ? 'sine' : 'linear';
        return placeWidget('MATH_GRAPH', { title: title || 'Grafik Fungsi', type, a: Number(g.a ?? 1), b: Number(g.b ?? 0), c: Number(g.c ?? 0) }, args.position);
      }
      case 'calculator':
        return placeWidget('CALCULATOR', { title: title || 'Kalkulator' }, args.position);
      case 'periodic_table':
      case 'unit_converter': {
        const s = useStore.getState();
        const open = args.tool === 'periodic_table' ? s.isPeriodicTableOpen : s.isUnitConverterOpen;
        if (!open) (args.tool === 'periodic_table' ? s.togglePeriodicTable : s.toggleUnitConverter)();
        return { ok: true, opened: args.tool, note: 'Opened as a floating tool panel, not a board item.' };
      }
      default:
        return { ok: false, reason: `Unknown tool "${args.tool}".`, field: 'tool' };
    }
  },

  /** Put a self-contained interactive app or simulation (inline HTML, CSS, JS) on the board. */
  async addInteractiveApp(args: { title?: string; html?: string; css?: string; js?: string; position?: string }): Promise<Receipt> {
    const checked = checkInteractiveApp(args);
    if (checked.ok === false) return { ok: false, reason: checked.reason, field: checked.field };
    return placeWidget('INTERACTIVE_APP', { ...checked.value }, args.position);
  },

  async editItem(args: { itemId: string; operation: string; title?: string; markdown?: string; mermaid?: string; mode?: string; position?: string; width?: number; height?: number }): Promise<Receipt> {
    const busy = boardReady();
    if (busy) return { ok: false, reason: busy };
    const doms = useStore.getState().domElements;
    const el = doms[args.itemId];
    const isText = !el && canvas()?.getObjects().some((o: any) => o.id === args.itemId);
    if (!el && !isText) return { ok: false, reason: `No item with id "${args.itemId}" on this page. Read the board again for current ids.`, field: 'itemId' };
    if (args.operation === 'delete') {
      await run([{ type: 'DELETE_OBJECT', payload: { objectId: args.itemId } }]);
      const gone = !useStore.getState().domElements[args.itemId] && !canvas()?.getObjects().some((o: any) => o.id === args.itemId);
      return gone ? { ok: true, deleted: args.itemId, version } : { ok: false, reason: 'The board kept the item. Nothing was deleted.' };
    }
    if (args.operation === 'move') {
      const to = gridPos(args.position);
      await run([{ type: 'DRAG_OBJECT', payload: { objectId: args.itemId, toX: to.x, toY: to.y } }]);
      return { ok: true, moved: args.itemId, to: args.position || 'CENTER', version };
    }
    if (args.operation === 'resize') {
      const w = Math.round(Number(args.width)); const h = Math.round(Number(args.height));
      if (!(w >= 200 && w <= 1600 && h >= 150 && h <= 1200)) return { ok: false, reason: 'Width 200-1600 and height 150-1200.', field: 'width' };
      await run([{ type: 'RESIZE_OBJECT', payload: { objectId: args.itemId, width: w, height: h } }]);
      return { ok: true, resized: args.itemId, version };
    }
    if (args.operation === 'update_content') {
      if (!el) return { ok: false, reason: 'Only notes, documents and diagrams have content to update; this is a drawing or text on the board.', field: 'itemId' };
      const config: Record<string, any> = {};
      if (args.title) config.title = String(args.title).trim();
      if (args.markdown) config.markdown = String(args.markdown);
      if (args.mermaid) config.code = sanitizeMermaidCode(String(args.mermaid), config.title || titleOf(el));
      if (!Object.keys(config).length) return { ok: false, reason: 'Give a new title, markdown or mermaid code.', field: 'markdown' };
      const before = JSON.stringify(el.config || {});
      await run([{ type: 'EDIT_HTML', payload: { objectId: args.itemId, config, action: args.mode === 'append' ? 'APPEND' : 'REPLACE' } }]);
      const after = JSON.stringify(useStore.getState().domElements[args.itemId]?.config || {});
      return after !== before ? { ok: true, updated: itemReceipt(args.itemId), version } : { ok: false, reason: 'The board kept the old content.' };
    }
    return { ok: false, reason: `Unknown operation "${args.operation}".`, field: 'operation' };
  },

  async updateClassroom(args: { kind: string; studentName?: string; status?: string; note?: string; teamName?: string; points?: number }): Promise<Receipt> {
    const busy = boardReady();
    if (busy) return { ok: false, reason: busy };
    const doms = useStore.getState().domElements;
    if (args.kind === 'attendance') {
      const name = String(args.studentName || '').trim();
      if (!name) return { ok: false, reason: 'Say which student.', field: 'studentName' };
      if (!['H', 'S', 'I', 'A'].includes(String(args.status))) return { ok: false, reason: 'Status is H (hadir), S (sakit), I (izin) or A (alpa).', field: 'status' };
      const card = findWidget(doms, ['ATTENDANCE', 'PRESENSI']);
      if (!card) return { ok: false, reason: 'There is no attendance card on this page. Add one first with website_add_classroom_tool (tool "attendance", students [...]).', field: 'kind' };
      const roll = (Array.isArray(card[1].config?.students) ? card[1].config.students : []).map((x: any) => String(x?.name || ''));
      const hit = resolveName(roll, name, 'student');
      if ('error' in hit) return { ok: false, reason: hit.error, field: 'studentName' };
      const edit = attendanceAction(doms, hit.name, String(args.status), args.note ? String(args.note) : undefined);
      await run([edit]);
      return { ok: true, attendance: { student: hit.name, status: args.status }, version };
    }
    if (args.kind === 'score') {
      const team = String(args.teamName || '').trim();
      const points = Math.round(Number(args.points));
      if (!team) return { ok: false, reason: 'Say which team.', field: 'teamName' };
      if (!Number.isFinite(points) || points === 0 || Math.abs(points) > 1000) return { ok: false, reason: 'Points is a whole number from -1000 to 1000, not 0.', field: 'points' };
      const card = findWidget(doms, ['SCOREBOARD', 'PAPAN_SKOR']);
      if (!card) return { ok: false, reason: 'There is no scoreboard on this page. Add one first with website_add_classroom_tool (tool "scoreboard", teams [...]).', field: 'kind' };
      const teams = (Array.isArray(card[1].config?.teams) ? card[1].config.teams : []).map((x: any) => String(x?.name || ''));
      const hit = resolveName(teams, team, 'team');
      if ('error' in hit) return { ok: false, reason: hit.error, field: 'teamName' };
      const edit = scoreAction(doms, hit.name, points);
      await run([edit]);
      const board = Object.values(useStore.getState().domElements).find((e) => e.componentType === 'SCOREBOARD' || e.componentType === 'PAPAN_SKOR');
      return { ok: true, scores: board?.config?.teams || [], version };
    }
    return { ok: false, reason: `Unknown kind "${args.kind}".`, field: 'kind' };
  },

  managePages(args: { operation: string; page?: number }): Receipt {
    const s = useStore.getState();
    if (s.isActing || s.isThinking) return { ok: false, reason: 'Trido is still working on the board. Try again in a moment.' };
    if (args.operation === 'add') {
      s.addPage();
      const n = useStore.getState();
      return { ok: true, page: { current: n.currentPageIndex + 1, total: n.pages.length }, version };
    }
    if (args.operation === 'go_to') {
      const index = Math.round(Number(args.page)) - 1;
      if (!(index >= 0 && index < s.pages.length)) return { ok: false, reason: `There are ${s.pages.length} pages. Pick 1 to ${s.pages.length}.`, field: 'page' };
      s.switchPage(index);
      const n = useStore.getState();
      return { ok: true, page: { current: n.currentPageIndex + 1, total: n.pages.length }, version };
    }
    return { ok: false, reason: `Unknown operation "${args.operation}".`, field: 'operation' };
  },

  /** Point at or tidy what is already there (the same commands the teacher can say). */
  pointAtBoard(args: { operation: string; target?: string; style?: string; direction?: string }): Receipt {
    const busy = boardReady();
    if (busy) return { ok: false, reason: busy };
    const target = typeof args.target === 'string' && args.target.trim() ? args.target.trim() : null;
    const style = (['highlight', 'underline', 'circle'] as const).find((x) => x === args.style) ?? 'highlight';
    const direction = (['left', 'right', 'up', 'down', 'center'] as const).find((x) => x === args.direction);
    let result: { ok: boolean; say: string };
    if (args.operation === 'mark') result = markBoard(style, target);
    else if (args.operation === 'remove_marks') result = removeMarks();
    else if (args.operation === 'focus') result = focusCard(target);
    else if (args.operation === 'arrange') result = arrangeBoard();
    else if (args.operation === 'move') {
      if (!direction) return { ok: false, reason: 'move needs a direction.', field: 'direction' };
      result = moveCard(target, direction);
    } else return { ok: false, reason: `Unknown operation "${args.operation}".`, field: 'operation' };
    return result.ok ? { ok: true, done: result.say, version } : { ok: false, reason: result.say, field: 'target' };
  },

  undoLastAiChange(): Receipt {
    const s = useStore.getState();
    if (!s.aiTransaction) return { ok: false, reason: 'There is no AI change to undo on this page.' };
    s.revertAiTransaction();
    return { ok: !useStore.getState().aiTransaction, undone: true, version };
  },

  /** Read-only check for start_new_board: what would be cleared. */
  checkNewBoard(args: { expectedVersion: number }): Receipt {
    const s = useStore.getState();
    if (args.expectedVersion !== version) return { ok: false, reason: 'The board changed since you read it. Read the board again and ask the teacher once more.', field: 'expectedVersion' };
    const items = Object.keys(s.domElements).length;
    return { ok: true, pages: s.pages.length, itemsOnThisPage: items, saved: !!s.currentSessionId };
  },

  async startNewBoard(args: { expectedVersion: number }): Promise<Receipt> {
    const check = TridoBoard.checkNewBoard(args);
    if (!check.ok) return check;
    const s = useStore.getState();
    if (s.currentSessionId) await s.saveCurrentSession();
    s.createNewSession();
    return { ok: true, newBoard: true, previousBoardSavedInHistory: !!s.currentSessionId };
  },
};
