import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SELF_CORRECT_MAX_ITERATIONS,
  SELF_CORRECT_STATUS_TEXT,
  SELF_CORRECT_STORAGE_KEY,
  buildSelfCorrectPrompt,
  decideSelfCorrect,
  isActionableIssue,
  isSelfCorrectEnabled,
  waitForIdle
} from '../utils/selfCorrectPolicy';
import type { SelfCorrectInput } from '../utils/selfCorrectPolicy';
import type { BoardIssue } from '../utils/boardObserver';
import {
  applyIntentToSystemInstruction,
  buildSelfCorrectInstruction,
  filterCallsForIntent,
  getToolsForIntent,
  sanitizeBoardObservation,
  tools
} from '../server/aiTools';
import { generateSchema } from '../server/requestSchemas';

const issue = (kind: BoardIssue['kind'], severity: BoardIssue['severity'] = 'high', ids = ['a', 'b']): BoardIssue =>
  ({ kind, ids, detail: 'x', severity });

const base = (over: Partial<SelfCorrectInput> = {}): SelfCorrectInput => ({
  enabled: true,
  aborted: false,
  iteration: 0,
  newItemCount: 3,
  issues: [issue('overlap')],
  ...over
});

describe('decideSelfCorrect (loop guard)', () => {
  it('runs for new content with fixable issues', () => {
    const d = decideSelfCorrect(base());
    expect(d).toMatchObject({ run: true, reason: 'ok' });
    expect(d.actionable).toHaveLength(1);
  });

  it('never loops when the user aborted', () => {
    expect(decideSelfCorrect(base({ aborted: true }))).toMatchObject({ run: false, reason: 'aborted' });
  });

  it('respects the opt-out', () => {
    expect(decideSelfCorrect(base({ enabled: false }))).toMatchObject({ run: false, reason: 'disabled' });
  });

  it('allows at most 2 corrective iterations per prompt', () => {
    expect(SELF_CORRECT_MAX_ITERATIONS).toBe(2);
    expect(decideSelfCorrect(base({ iteration: 0 })).run).toBe(true);
    expect(decideSelfCorrect(base({ iteration: 1 })).run).toBe(true);
    expect(decideSelfCorrect(base({ iteration: 2 }))).toMatchObject({ run: false, reason: 'max_iterations' });
    expect(decideSelfCorrect(base({ iteration: 5 })).run).toBe(false);
    expect(decideSelfCorrect(base({ iteration: 1, maxIterations: 1 })).reason).toBe('max_iterations');
  });

  it('does nothing when the turn created no new content', () => {
    expect(decideSelfCorrect(base({ newItemCount: 0 }))).toMatchObject({ run: false, reason: 'no_new_content' });
  });

  it('ignores pure questions', () => {
    expect(decideSelfCorrect(base({ userIntent: 'question' }))).toMatchObject({ run: false, reason: 'not_applicable_intent' });
  });

  it('ignores issues that the allowed tools cannot fix', () => {
    const d = decideSelfCorrect(base({ issues: [issue('empty_render'), issue('too_small', 'low'), issue('overlap', 'low')] }));
    expect(d).toMatchObject({ run: false, reason: 'no_actionable_issues' });
    expect(decideSelfCorrect(base({ issues: [] })).reason).toBe('no_actionable_issues');
  });

  it('stops when the previous correction did not change the problem set', () => {
    const first = decideSelfCorrect(base());
    const again = decideSelfCorrect(base({ iteration: 1, previousSignature: first.signature }));
    expect(again).toMatchObject({ run: false, reason: 'no_progress' });
    const progressed = decideSelfCorrect(base({ iteration: 1, previousSignature: first.signature, issues: [issue('clipped', 'medium', ['c'])] }));
    expect(progressed.run).toBe(true);
  });

  it('check order: disabled > aborted > max_iterations', () => {
    expect(decideSelfCorrect(base({ enabled: false, aborted: true, iteration: 9 })).reason).toBe('disabled');
    expect(decideSelfCorrect(base({ aborted: true, iteration: 9 })).reason).toBe('aborted');
  });
});

describe('isActionableIssue', () => {
  it.each([
    ['overlap', 'high', true], ['overlap', 'medium', true], ['overlap', 'low', false],
    ['off_viewport', 'high', true], ['clipped', 'medium', true], ['too_small', 'medium', true],
    ['too_small', 'low', false], ['empty_render', 'high', false]
  ] as const)('%s/%s -> %s', (kind, severity, expected) => {
    expect(isActionableIssue(issue(kind, severity))).toBe(expected);
  });
});

describe('isSelfCorrectEnabled', () => {
  it('is on by default and off only for trido_selfcorrect=0', () => {
    expect(SELF_CORRECT_STORAGE_KEY).toBe('trido_selfcorrect');
    expect(isSelfCorrectEnabled({ getItem: () => null })).toBe(true);
    expect(isSelfCorrectEnabled({ getItem: () => '1' })).toBe(true);
    expect(isSelfCorrectEnabled({ getItem: k => (k === 'trido_selfcorrect' ? '0' : null) })).toBe(false);
    expect(isSelfCorrectEnabled(null)).toBe(true);
    expect(isSelfCorrectEnabled({ getItem: () => { throw new Error('denied'); } })).toBe(true);
  });

  it('reads jsdom localStorage by default', () => {
    localStorage.removeItem('trido_selfcorrect');
    expect(isSelfCorrectEnabled()).toBe(true);
    localStorage.setItem('trido_selfcorrect', '0');
    expect(isSelfCorrectEnabled()).toBe(false);
    localStorage.removeItem('trido_selfcorrect');
  });

  it('exposes the status line and a prompt', () => {
    expect(SELF_CORRECT_STATUS_TEXT).toBe('Merapikan tata letak…');
    expect(buildSelfCorrectPrompt().length).toBeGreaterThan(10);
  });
});

describe('waitForIdle', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const makeStore = () => {
    const listeners = new Set<() => void>();
    return {
      busy: true,
      subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
      notify() { listeners.forEach(l => l()); },
      get count() { return listeners.size; }
    };
  };

  it('resolves immediately when already idle', async () => {
    const s = makeStore();
    s.busy = false;
    await expect(waitForIdle(() => !s.busy, s.subscribe, { maxMs: 1000 })).resolves.toBe('idle');
    expect(s.count).toBe(0);
  });

  it('resolves idle when the store settles, and unsubscribes', async () => {
    const s = makeStore();
    const p = waitForIdle(() => !s.busy, s.subscribe, { maxMs: 20000 });
    expect(s.count).toBe(1);
    s.notify();
    s.busy = false;
    s.notify();
    await expect(p).resolves.toBe('idle');
    expect(s.count).toBe(0);
  });

  it('times out (bounded, never hangs)', async () => {
    const s = makeStore();
    const p = waitForIdle(() => !s.busy, s.subscribe, { maxMs: 20000 });
    await vi.advanceTimersByTimeAsync(19999);
    let settled = false;
    p.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    await expect(p).resolves.toBe('timeout');
    expect(s.count).toBe(0);
  });

  it('aborts promptly, also when the signal is already aborted', async () => {
    const s = makeStore();
    const ac = new AbortController();
    const p = waitForIdle(() => !s.busy, s.subscribe, { maxMs: 20000, signal: ac.signal });
    ac.abort();
    await expect(p).resolves.toBe('aborted');
    expect(s.count).toBe(0);
    await expect(waitForIdle(() => true, s.subscribe, { signal: ac.signal })).resolves.toBe('aborted');
  });
});

describe('server: self_correct intent', () => {
  it('only offers the five layout tools', () => {
    const names = getToolsForIntent('self_correct').map(t => t.name).sort();
    expect(names).toEqual(['drag_element', 'modify_object', 'pan_camera', 'relayout_mindmap', 'reorganize_canvas']);
    expect(getToolsForIntent('chat')).toBe(tools);
    expect(getToolsForIntent(undefined)).toBe(tools);
  });

  it('filterCallsForIntent drops every non-layout call and destructive modify_object actions', () => {
    const calls = [
      { name: 'drag_element', args: { objectId: 'a', toX: 1, toY: 2 } },
      { name: 'add_component', args: { componentType: 'TIMER' } },
      { name: 'clear_canvas', args: {} },
      { name: 'modify_object', args: { objectId: 'a', action: 'DELETE' } },
      { name: 'modify_object', args: { objectId: 'a', action: 'RESIZE', value: '200x100' } },
      { name: 'modify_object', args: { objectId: 'a', action: 'MOVE_TO_GRID' } },
      { name: 'reorganize_canvas', args: { strategy: 'AUTO_UNTANGLE' } },
      { args: {} }
    ];
    const kept = filterCallsForIntent(calls as any[], 'self_correct').map(c => `${c.name}:${c.args?.action ?? ''}`);
    expect(kept).toEqual(['drag_element:', 'modify_object:RESIZE', 'modify_object:MOVE_TO_GRID', 'reorganize_canvas:']);
    expect(filterCallsForIntent(calls as any[], 'chat')).toBe(calls);
  });

  it('prepends the instruction block with the required sentence and the observation', () => {
    const obs = '{"v":1,"issues":[]}';
    const sys = applyIntentToSystemInstruction('BASE PROMPT', 'self_correct', obs);
    expect(sys.startsWith('## SELF-CORRECTION MODE')).toBe(true);
    expect(sys).toContain('You are fixing layout problems listed below. Use only drag_element/modify_object/reorganize_canvas/relayout_mindmap/pan_camera; do not create new content; stop if no fix is needed.');
    expect(sys).toContain(obs);
    expect(sys.endsWith('BASE PROMPT')).toBe(true);
    expect(applyIntentToSystemInstruction('BASE PROMPT', 'chat', obs)).toBe('BASE PROMPT');
  });

  it('sanitizes and clamps the observation (cannot smuggle control chars or a huge payload)', () => {
    expect(sanitizeBoardObservation('a\u0000b\u0007c')).toBe('a b c');
    expect(sanitizeBoardObservation('x'.repeat(9000))).toHaveLength(4096);
    expect(sanitizeBoardObservation(undefined)).toBe('');
    expect(buildSelfCorrectInstruction('')).toContain('(no observation provided)');
  });

  it('request schema accepts self_correct + boardObservation <= 4KB and rejects larger', () => {
    const ok = generateSchema.safeParse({ prompt: 'fix', intent: 'self_correct', boardObservation: 'x'.repeat(4096) });
    expect(ok.success).toBe(true);
    const tooBig = generateSchema.safeParse({ prompt: 'fix', intent: 'self_correct', boardObservation: 'x'.repeat(4097) });
    expect(tooBig.success).toBe(false);
  });
});
