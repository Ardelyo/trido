/**
 * Checks the agent's board writes against rules the model should follow but cannot be trusted to.
 * Each check names the exact item that is wrong, so the model can fix the call and try again.
 */

export interface Question {
  question: string;
  options: string[];
  correctIndex: number;
}

export type Checked<T> = { ok: true; value: T } | { ok: false; reason: string; field: string };

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Check multiple-choice questions before they reach students.
 *
 * Rules: every question has text; 3 to 6 distinct non-empty options; correctIndex is a whole number
 * that points at one option; no two questions are the same.
 *
 * :param raw: The questions as the agent sent them.
 * :return: The cleaned questions, or the first problem with the question number.
 */
export function checkQuestions(raw: unknown): Checked<Question[]> {
  const list = Array.isArray(raw) ? raw : [];
  if (!list.length) return { ok: false, reason: 'Add at least one question.', field: 'questions' };
  const seen = new Set<string>();
  const out: Question[] = [];
  for (let i = 0; i < list.length; i++) {
    const q: any = list[i];
    const n = i + 1;
    const question = String(q?.question ?? '').trim();
    if (!question) return { ok: false, reason: `Question ${n} has no text.`, field: 'questions' };
    const options = (Array.isArray(q?.options) ? q.options : []).map((o: unknown) => String(o ?? '').trim());
    if (options.length < 3 || options.length > 6 || options.some((o: string) => !o)) {
      return { ok: false, reason: `Question ${n} needs 3 to 6 non-empty options (it has ${options.length}).`, field: 'questions' };
    }
    if (new Set(options.map(norm)).size !== options.length) {
      return { ok: false, reason: `Question ${n} has two identical options. Make every option different.`, field: 'questions' };
    }
    const correctIndex = Number(q?.correctIndex);
    if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
      return { ok: false, reason: `Question ${n}: correctIndex ${String(q?.correctIndex)} does not point at one of its ${options.length} options (0 to ${options.length - 1}).`, field: 'questions' };
    }
    const key = norm(question);
    if (seen.has(key)) return { ok: false, reason: `Question ${n} repeats an earlier question.`, field: 'questions' };
    seen.add(key);
    out.push({ question, options, correctIndex });
  }
  return { ok: true, value: out };
}

/**
 * Check that a note's [n] markers point at sources that were passed with it, and that it holds no
 * active content.
 *
 * :param markdown: The note text.
 * :param sourceCount: How many sources came with the note.
 * :return: ok, or the problem.
 */
export function checkNoteText(markdown: string, sourceCount: number): Checked<true> {
  if (/<\s*(script|iframe|object|embed|style)\b|javascript\s*:|\son\w+\s*=/i.test(markdown)) {
    return { ok: false, reason: 'The note contains HTML or script. Write plain Markdown only.', field: 'markdown' };
  }
  const cited = [...markdown.matchAll(/\[(\d{1,3})\](?!\()/g)].map((m) => Number(m[1]));
  const bad = cited.find((n) => n < 1 || n > sourceCount);
  if (bad !== undefined) {
    return {
      ok: false,
      reason: sourceCount === 0
        ? `The note cites [${bad}] but passes no sources. Pass the search results in "sources", or remove the citation.`
        : `The note cites [${bad}] but only ${sourceCount} source${sourceCount === 1 ? ' was' : 's were'} passed.`,
      field: 'sources',
    };
  }
  return { ok: true, value: true };
}

export interface InteractiveApp {
  title: string;
  html: string;
  css: string;
  js: string;
}

/** Most characters (html + css + js together) one interactive app may hold. */
export const MAX_APP_CHARS = 40_000;

const NOT_SELF_CONTAINED = 'Interactive apps must be self-contained: no external scripts, stylesheets or network calls. Write the code inline.';
const NETWORK_CALL = /\bfetch\s*\(|XMLHttpRequest|\bWebSocket\b|\bEventSource\b|sendBeacon|\bimport\s*\(/i;

/**
 * Check an interactive app (simulation, mini web page) before it goes on the board.
 *
 * Rules: some html or js; at most MAX_APP_CHARS in all; nothing that loads remote code or talks to
 * the network (script src, stylesheet link, iframe, @import, fetch, XMLHttpRequest, WebSocket,
 * EventSource, sendBeacon, dynamic import). The widget is also sandboxed; this keeps what the model
 * writes from depending on, or reaching, anything outside the card.
 *
 * :param args: The app as the agent sent it.
 * :return: The trimmed app, or the first problem with the field to fix.
 */
export function checkInteractiveApp(args: { title?: unknown; html?: unknown; css?: unknown; js?: unknown }): Checked<InteractiveApp> {
  const text = (v: unknown) => String(v ?? '').trim();
  const html = text(args?.html);
  const css = text(args?.css);
  const js = text(args?.js);
  const title = text(args?.title).slice(0, 120) || 'Aplikasi Interaktif';
  if (!html && !js) return { ok: false, reason: 'The app has no code. Give html (the page) and/or js (what it does).', field: 'html' };
  if (html.length + css.length + js.length > MAX_APP_CHARS) {
    return { ok: false, reason: `The app is too big. Keep html, css and js together under ${MAX_APP_CHARS.toLocaleString('en-US')} characters; make it simpler.`, field: 'html' };
  }
  const inlineScripts = [...html.matchAll(/<\s*script\b[^>]*>([\s\S]*?)<\s*\/\s*script\s*>/gi)].map((m) => m[1]).join('\n');
  if (/<\s*script\b[^>]*\bsrc\s*=|<\s*link\b[^>]*\bhref\s*=|<\s*iframe\b/i.test(html) || NETWORK_CALL.test(inlineScripts)) {
    return { ok: false, reason: NOT_SELF_CONTAINED, field: 'html' };
  }
  if (/@import/i.test(css)) return { ok: false, reason: NOT_SELF_CONTAINED, field: 'css' };
  if (NETWORK_CALL.test(js)) return { ok: false, reason: NOT_SELF_CONTAINED, field: 'js' };
  return { ok: true, value: { title, html, css, js } };
}

/** The three moments of a Pembelajaran Mendalam lesson, in teaching order. */
export const LESSON_PHASES = [
  { id: 'memahami', label: 'Memahami' },
  { id: 'mengaplikasi', label: 'Mengaplikasi' },
  { id: 'merefleksi', label: 'Merefleksi' },
] as const;

export type PhaseId = (typeof LESSON_PHASES)[number]['id'];

export interface LessonPhase {
  phase: PhaseId;
  label: string;
  title: string;
  minutes: number;
  markdown: string;
  /** True when the card states facts, so it needs a source or the "belum diverifikasi" mark. */
  facts: boolean;
  /** True when the text cites at least one [n]. */
  cited: boolean;
}

export interface Lesson {
  title: string;
  grade: string;
  minutes: number;
  phases: LessonPhase[];
  quiz: Question[];
}

const CITATION = /\[(\d{1,3})\](?!\()/;

/**
 * Whether a factual card should carry the "belum diverifikasi" mark: it states facts and has
 * neither a [n] citation nor any source attached.
 *
 * :param markdown: The card text.
 * :param sourceCount: Sources attached to the card.
 * :param facts: False when the author says the card holds no factual claims (activity, questions).
 * :return: True when the card must be marked.
 */
export function isUnverified(markdown: string, sourceCount: number, facts: boolean): boolean {
  return facts && sourceCount === 0 && !CITATION.test(markdown);
}

/**
 * Check a lesson before anything is shown to the teacher or placed on the board.
 *
 * Rules: a title; exactly one card each for memahami, mengaplikasi and merefleksi (any order, put
 * in teaching order here); whole-number minutes that add up to the total; plain Markdown whose
 * [n] marks point at passed sources; and a valid quiz when one is given.
 *
 * :param raw: The lesson as the agent sent it.
 * :param sourceCount: How many sources came with the lesson.
 * :return: The cleaned lesson, or the first problem.
 */
export function checkLesson(raw: unknown, sourceCount: number): Checked<Lesson> {
  const a: any = raw && typeof raw === 'object' ? raw : {};
  const title = String(a.title ?? '').trim();
  if (!title) return { ok: false, reason: 'The lesson needs a title.', field: 'title' };
  const list: any[] = Array.isArray(a.phases) ? a.phases : [];
  const byId = new Map<string, any>();
  for (const p of list) {
    const id = String(p?.phase ?? '');
    if (!LESSON_PHASES.some((x) => x.id === id)) {
      return { ok: false, reason: `Unknown phase "${id}". Use memahami, mengaplikasi and merefleksi, once each.`, field: 'phases' };
    }
    if (byId.has(id)) return { ok: false, reason: `The phase "${id}" appears twice. Use each of the three once.`, field: 'phases' };
    byId.set(id, p);
  }
  const missing = LESSON_PHASES.filter((x) => !byId.has(x.id)).map((x) => x.id);
  if (missing.length) return { ok: false, reason: `The lesson is missing: ${missing.join(', ')}. It needs memahami, mengaplikasi and merefleksi.`, field: 'phases' };

  const phases: LessonPhase[] = [];
  for (const def of LESSON_PHASES) {
    const p = byId.get(def.id);
    const markdown = String(p?.markdown ?? '').trim();
    if (!markdown) return { ok: false, reason: `The ${def.id} card has no text.`, field: 'phases' };
    const minutes = Number(p?.minutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240) {
      return { ok: false, reason: `The ${def.id} card needs whole minutes from 1 to 240 (got ${String(p?.minutes)}).`, field: 'phases' };
    }
    const text = checkNoteText(markdown, sourceCount);
    if (text.ok === false) return { ok: false, reason: `In ${def.id}: ${text.reason}`, field: text.field };
    phases.push({
      phase: def.id,
      label: def.label,
      title: String(p?.title ?? '').trim() || def.label,
      minutes,
      markdown,
      facts: p?.facts !== false,
      cited: CITATION.test(markdown),
    });
  }
  const sum = phases.reduce((n, p) => n + p.minutes, 0);
  const given = a.minutes === undefined ? sum : Number(a.minutes);
  if (!Number.isInteger(given) || given !== sum) {
    return { ok: false, reason: `The three phases add up to ${sum} minutes but the lesson says ${String(a.minutes)}. Make them match.`, field: 'minutes' };
  }

  let quiz: Question[] = [];
  if (Array.isArray(a.quiz) && a.quiz.length) {
    const q = checkQuestions(a.quiz);
    if (q.ok === false) return { ok: false, reason: `In the quiz: ${q.reason}`, field: 'quiz' };
    quiz = q.value;
  }
  return { ok: true, value: { title, grade: String(a.grade ?? '').trim(), minutes: sum, phases, quiz } };
}

/**
 * Find which entry of a list a spoken name means.
 *
 * An exact match (ignoring case and spacing) wins. Otherwise a name that is part of exactly one
 * entry is that entry. Anything else is refused with the list, so a typo or a short name such as
 * "a" cannot quietly change the wrong student or add a new one.
 *
 * :param names: The names on the card.
 * :param wanted: What the teacher or the model said.
 * :param noun: "student" or "team", for the message.
 * :return: The matching name, or a reason that lists the names.
 */
export function resolveName(names: string[], wanted: string, noun: string): { name: string } | { error: string } {
  const list = names.map((n) => String(n || '').trim()).filter(Boolean);
  const want = String(wanted || '').trim().toLowerCase();
  const shown = list.length ? list.join(', ') : '(none yet)';
  if (!want) return { error: `Say which ${noun}. On the card: ${shown}.` };
  const exact = list.filter((n) => n.toLowerCase() === want);
  if (exact.length === 1) return { name: exact[0] };
  if (exact.length > 1) return { error: `More than one ${noun} is called "${wanted}". On the card: ${shown}.` };
  const partial = list.filter((n) => n.toLowerCase().includes(want));
  if (partial.length === 1) return { name: partial[0] };
  if (partial.length > 1) return { error: `"${wanted}" could be any of: ${partial.join(', ')}. Use the full name.` };
  return { error: `No ${noun} called "${wanted}" is on the card. On the card: ${shown}.` };
}
