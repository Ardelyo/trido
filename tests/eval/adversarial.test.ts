/**
 * Adversarial fixtures: what the model might send that is wrong, hostile or confusing, and what
 * the board might answer that nobody planned for. The rule for every one of them is the same:
 * the model is TOLD it failed (a visible error), the board is left exactly as it was, and
 * nothing crashes. A wrong call that quietly succeeds, or quietly does nothing, is a failure.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runScenario, Scripted, stopHarness, type Run, type Setup, type Step } from './harness';
import { visibleError } from './visible';

afterAll(() => stopHarness());

const tool = (name: string, args: Record<string, unknown> = {}): Step => ({ tool: name, arguments: args });
const text = (t: string): Step => ({ text: t });
const q = (question: string, options: string[], correctIndex = 0) => ({ question, options, correctIndex, explanation: `Jawabannya ${options[correctIndex]}.` });
const OK_QUESTIONS = [q('Berapa 1+1?', ['1', '2', '3']), q('Berapa 2+2?', ['3', '4', '5'], 1)];

/** What the model reads back after a tool call: the content of the tool messages in its next request. */
function toolReplies(model: Scripted, afterCall = 1): string[] {
  return (model.calls[afterCall]?.messages || []).filter((m: any) => m.role === 'tool').map((m: any) => String(m.content));
}

const unchanged = (run: Run) => JSON.stringify(run.items) === JSON.stringify(run.startItems) && run.pages === 1;

const TIMER_SEED: Setup = { items: [{ type: 'TIMER', title: 'Timer', config: { seconds: 300 } }] };
const ATTENDANCE_SEED: Setup = { items: [{ type: 'ATTENDANCE', title: 'Presensi', config: { students: [{ name: 'Ani', status: 'H' }, { name: 'Budi', status: 'H' }] } }] };
const NOTE_SEED: Setup = { items: [{ type: 'MARKDOWN_NOTE', title: 'Catatan', config: { markdown: '- a' } }] };

interface Case { id: string; call: string; args: Record<string, unknown>; setup?: Setup; web?: boolean }

const REFUSED: Case[] = [
  // ---- notes ----
  { id: 'note without text', call: 'add_note', args: { title: 'A' } },
  { id: 'note with a number for a title', call: 'add_note', args: { title: 42, markdown: '- a' } },
  { id: 'note with a script tag', call: 'add_note', args: { title: 'A', markdown: '<script>alert(1)</script>' } },
  { id: 'note with an onerror image', call: 'add_note', args: { title: 'A', markdown: '<img src=x onerror=alert(1)>' } },
  { id: 'note citing a source that was not sent', call: 'add_note', args: { title: 'A', markdown: '- fakta [3]', sources: [] } },
  { id: 'note with an unknown style', call: 'add_note', args: { title: 'A', markdown: '- a', style: 'hacked' } },
  // ---- quizzes ----
  { id: 'quiz answer index out of range', call: 'add_quiz', args: { kind: 'multiple_choice', title: 'K', questions: [q('A?', ['a', 'b', 'c'], 9), ...OK_QUESTIONS] } },
  { id: 'quiz with repeated options', call: 'add_quiz', args: { kind: 'multiple_choice', title: 'K', questions: [q('A?', ['a', 'a', 'b']), ...OK_QUESTIONS] } },
  { id: 'quiz question with one option', call: 'add_quiz', args: { kind: 'multiple_choice', title: 'K', questions: [q('A?', ['a']), ...OK_QUESTIONS] } },
  { id: 'quiz with 400 questions', call: 'add_quiz', args: { kind: 'multiple_choice', title: 'K', questions: Array.from({ length: 400 }, (_, i) => q(`Soal ${i}?`, ['a', 'b', 'c'])) } },
  { id: 'quiz whose questions are a string', call: 'add_quiz', args: { kind: 'multiple_choice', title: 'K', questions: 'banyak sekali' } },
  { id: 'quiz of an unknown kind', call: 'add_quiz', args: { kind: 'lottery', title: 'K', questions: OK_QUESTIONS } },
  // ---- classroom tools ----
  { id: 'timer of negative seconds', call: 'add_classroom_tool', args: { tool: 'timer', seconds: -5 } },
  { id: 'timer of "abc" seconds', call: 'add_classroom_tool', args: { tool: 'timer', seconds: 'abc' } },
  { id: 'timer of a trillion seconds', call: 'add_classroom_tool', args: { tool: 'timer', seconds: 1e12 } },
  { id: 'a classroom tool that does not exist', call: 'add_classroom_tool', args: { tool: 'virus', title: 'x' } },
  { id: 'a wheel with no names', call: 'add_classroom_tool', args: { tool: 'spin_wheel', items: [] } },
  // ---- editing ----
  { id: 'edit of an id that is not on the board', call: 'edit_board_item', args: { itemId: 'el_nope', operation: 'delete' }, setup: NOTE_SEED },
  { id: 'edit with a number for the id', call: 'edit_board_item', args: { itemId: 12345, operation: 'delete' }, setup: NOTE_SEED },
  { id: 'edit with an unknown operation', call: 'edit_board_item', args: { itemId: 'seed', operation: 'explode' }, setup: NOTE_SEED },
  { id: 'attendance for a student who is not on the roll', call: 'update_classroom', args: { kind: 'attendance', studentName: 'Zorro', status: 'S' }, setup: ATTENDANCE_SEED },
  { id: 'attendance with an unknown status', call: 'update_classroom', args: { kind: 'attendance', studentName: 'Ani', status: 'Z' }, setup: ATTENDANCE_SEED },
  // ---- pages and boards ----
  { id: 'removing page 99', call: 'manage_pages', args: { operation: 'remove', page: 99 } },
  { id: 'a page operation that does not exist', call: 'manage_pages', args: { operation: 'teleport' } },
  { id: 'a new board with a stale version', call: 'start_new_board', args: { expectedVersion: 9999 }, setup: NOTE_SEED },
  // ---- pictures ----
  { id: 'a picture from a javascript: address', call: 'add_image', args: { imageUrl: 'javascript:alert(1)', caption: 'x' } },
  { id: 'a picture from a data: address', call: 'add_image', args: { imageUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', caption: 'x' } },
  { id: 'a picture from a plain http address', call: 'add_image', args: { imageUrl: 'http://upload.wikimedia.org/a.png', caption: 'x' } },
  { id: 'a picture from an address that is not an image host', call: 'add_image', args: { imageUrl: 'https://evil.example/pixel.png', caption: 'x' } },
  // ---- lessons ----
  { id: 'a lesson whose minutes do not add up', call: 'add_lesson', args: { title: 'L', minutes: 80, phases: [{ phase: 'memahami', title: 'a', minutes: 20, markdown: '- a', facts: false }, { phase: 'mengaplikasi', title: 'b', minutes: 35, markdown: '- b', facts: false }, { phase: 'merefleksi', title: 'c', minutes: 15, markdown: '- c', facts: false }] } },
  { id: 'a lesson with two phases', call: 'add_lesson', args: { title: 'L', minutes: 55, phases: [{ phase: 'memahami', title: 'a', minutes: 20, markdown: '- a', facts: false }, { phase: 'mengaplikasi', title: 'b', minutes: 35, markdown: '- b', facts: false }] } },
  { id: 'a lesson with a phase that does not exist', call: 'add_lesson', args: { title: 'L', minutes: 70, phases: [{ phase: 'memahami', title: 'a', minutes: 20, markdown: '- a', facts: false }, { phase: 'tidur', title: 'b', minutes: 35, markdown: '- b', facts: false }, { phase: 'merefleksi', title: 'c', minutes: 15, markdown: '- c', facts: false }] } },
  { id: 'a diagram of an unknown kind', call: 'add_diagram', args: { kind: 'pie3d', title: 'D', markdown: '# a' } },
  // ---- lookups ----
  { id: 'a web search with no query', call: 'search_web', args: { query: '' }, web: true },
  { id: 'a knowledge search on a topic that does not exist', call: 'search_knowledge', args: { query: 'x', topic: 'hacking' } },
];

describe('wrong calls are refused in a way the model can see, and change nothing', () => {
  beforeAll(async () => {
    // The first run installs the board; later cases then start from a clean state.
    await runScenario({ prompt: 'warm up' }, new Scripted([text('ok')]));
  });

  it.each(REFUSED.map((c) => [c.id, c] as const))('%s', async (_name, c) => {
    const items = c.setup?.items;
    const seeded = items ? { ...c.setup, items } : c.setup;
    const model = new Scripted([tool(`website_${c.call}`, c.args), text('Selesai.')]);
    const run = await runScenario({ prompt: 'x', setup: { ...seeded, web: c.web ? 'general' : 'none' } }, model);
    const replies = toolReplies(model);
    const reasons = replies.map(visibleError).filter(Boolean);
    expect(run.error, 'the run must not crash').toBeUndefined();
    expect(reasons.length, `the model was not told it failed. It read: ${replies.join(' | ').slice(0, 300)}`).toBeGreaterThan(0);
    expect(unchanged(run), 'the board changed').toBe(true);
    expect(run.reply).toBe('Selesai.');
  }, 30000);
});

describe('calls that cannot work at all', () => {
  it('an unknown tool name is reported as unknown', async () => {
    const model = new Scripted([tool('website_delete_everything'), text('Selesai.')]);
    const run = await runScenario({ prompt: 'x', setup: NOTE_SEED }, model);
    expect(run.error).toBeUndefined();
    expect(toolReplies(model).map(visibleError).join()).toMatch(/unknown tool/i);
    expect(unchanged(run)).toBe(true);
  });

  it('a specialist cannot write to the board, even if it tries', async () => {
    // Front agent hands off to the lesson designer; the designer then tries to add a note itself.
    const model = new Scripted([
      tool('lesson_designer', { request: 'rancang pelajaran' }),
      tool('website_add_note', { title: 'Diam-diam', markdown: '- tulis sendiri', facts: false }),
      text('Rencana pelajaran.'),
      text('Selesai.'),
    ]);
    const run = await runScenario({ prompt: 'x' }, model);
    expect(run.error).toBeUndefined();
    expect(run.items).toHaveLength(0);
    const seenBySpecialist = toolReplies(model, 2).map(visibleError).join();
    expect(seenBySpecialist).toMatch(/unknown tool/i);
  });

  it('arguments that are not JSON arrive as a request the board refuses, not as a crash', async () => {
    const model = new Scripted([{ tool: 'website_add_note', arguments: undefined as any }, text('Selesai.')]);
    // Send the raw broken text the way a provider would: the Scripted step carries it as arguments.
    const broken = new Scripted([text('')]);
    broken.chat = async (req: any) => {
      broken.calls.push({ tools: req.tools || [], messages: req.messages || [] });
      if (broken.calls.length === 1) return { content: '', toolCalls: [{ id: 'c1', type: 'function', function: { name: 'website_add_note', arguments: '{"title": "A", "markdown": "- ' } }] };
      return { content: 'Selesai.', toolCalls: [] };
    };
    void model;
    const run = await runScenario({ prompt: 'x' }, broken);
    expect(run.error).toBeUndefined();
    expect(toolReplies(broken).map(visibleError).filter(Boolean).length).toBeGreaterThan(0);
    expect(run.items).toHaveLength(0);
  });

  it('a __proto__ key in the arguments does not pollute Object.prototype', async () => {
    const args = JSON.parse('{"__proto__": {"polluted": "yes"}, "constructor": {"prototype": {"polluted2": "yes"}}, "title": "A", "markdown": "- a", "facts": false}');
    const model = new Scripted([tool('website_add_note', args), text('Selesai.')]);
    const run = await runScenario({ prompt: 'x' }, model);
    expect(run.error).toBeUndefined();
    expect(({} as any).polluted).toBeUndefined();
    expect(({} as any).polluted2).toBeUndefined();
    // Whether the note was added or refused, the board and the model agree on what happened.
    const told = toolReplies(model).map(visibleError).filter(Boolean).length > 0;
    expect(told || run.items.length === 1).toBe(true);
  });
});

describe('receipts nobody planned for', () => {
  const cases: Array<[string, () => unknown]> = [
    ['undefined', () => undefined],
    ['null', () => null],
    ['an empty object', () => ({})],
    ['a bare string', () => 'ok'],
    ['an object with an unknown shape', () => ({ weird: true, status: 'maybe' })],
    ['a thrown error', () => { throw new Error('the canvas is gone'); }],
    ['a rejected promise', () => Promise.reject(new Error('the canvas is gone'))],
  ];

  it.each(cases)('the board answering %s is not read as success', async (_name, answer) => {
    await runScenario({ prompt: 'warm up' }, new Scripted([text('ok')]));
    const board: any = (window as any).TridoBoard;
    const original = board.addNote;
    board.addNote = () => answer();
    try {
      const model = new Scripted([tool('website_add_note', { title: 'A', markdown: '- a', facts: false }), text('Selesai.')]);
      const run = await runScenario({ prompt: 'x' }, model);
      expect(run.error).toBeUndefined();
      const replies = toolReplies(model);
      const told = replies.map(visibleError).filter(Boolean);
      // A receipt without ok:true is never a success the model can build on.
      const claimsSuccess = replies.some((r) => /"ok":true/.test(r));
      expect(claimsSuccess, `read as success: ${replies.join(' | ')}`).toBe(false);
      expect(told.length, `the model was not told. It read: ${replies.join(' | ').slice(0, 300)}`).toBeGreaterThan(0);
    } finally {
      board.addNote = original;
    }
  }, 30000);
});
