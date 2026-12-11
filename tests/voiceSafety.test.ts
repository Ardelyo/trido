import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../store';
import { matchAndExecuteHandsFreeCommand as say } from '../hooks/useAmbientListener';
import { markBoard, otherTarget, resetBoardCommands } from '../services/boardCommands';
import { findRange, touchCard } from '../services/boardTargets';
import { interpretAndRun, useVoice } from '../services/voice';
import type { DomElementState } from '../types';

const card = (id: string, config: Record<string, unknown>, x = 0): DomElementState => ({
  id, html: '', componentType: 'MARKDOWN_NOTE', config, x, y: 0, width: 400, height: 300, scaleX: 1, scaleY: 1, rotation: 0, zIndex: 1,
});
const board = (...cards: DomElementState[]) => useStore.getState().setDomElements(Object.fromEntries(cards.map((c) => [c.id, c])));
const els = () => useStore.getState().domElements;

const revert = vi.fn();
const undoInk = vi.fn();
const abort = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  resetBoardCommands();
  touchCard('', 0);
  useStore.setState({ aiTransaction: null, isThinking: false, isActing: false, agentTurnId: null, isHandsFreeListening: true, revertAiTransaction: revert, undoCanvas: undoInk, abortTask: abort });
  board(card('a', { title: 'Daun', markdown: 'klorofil' }));
  revert.mockClear(); undoInk.mockClear(); abort.mockClear();
});
afterEach(() => { vi.runOnlyPendingTimers(); vi.useRealTimers(); });

vi.mock('../services/voiceInterpret', () => ({ interpretCommand: vi.fn(async () => ({ kind: 'arrange' })) }));

describe('"Trido, batalkan" never throws away later work', () => {
  it('takes back Trido\'s change while the board is still as Trido left it', () => {
    say('Trido, lingkari klorofil');
    say('Trido, batalkan');
    expect(revert).toHaveBeenCalledTimes(1);
  });

  it('only undoes the last step once the teacher has done something since', () => {
    say('Trido, lingkari klorofil');
    board(...Object.values(els()), card('b', { title: 'Tambahan' }, 600));
    say('Trido, batalkan');
    expect(revert).not.toHaveBeenCalled();
    expect(undoInk).toHaveBeenCalledTimes(1);
  });
});

describe('cancelling', () => {
  it('"batalkan" after the teacher resized a card does not restore Trido\'s older snapshot', () => {
    say('Trido, lingkari klorofil');
    board({ ...els().a, width: 700 });
    say('Trido, batalkan');
    expect(revert).not.toHaveBeenCalled();
  });

  it('a request the model is still working out is dropped when listening stops', async () => {
    const run = vi.fn();
    const asked = interpretAndRun('geser itu', 'geser itu', run);
    useStore.getState().setHandsFreeListening(false);
    await vi.runAllTimersAsync();
    await asked;
    expect(run).not.toHaveBeenCalled();
    expect(useVoice.getState().pending).toBe(false);
  });
});

describe('classroom talk', () => {
  it('cannot start the lesson follow-up without the wake word', () => {
    const sent = vi.fn();
    window.addEventListener('execute-voice-prompt', sent);
    board(card('m', { title: 'Amati', phase: 'memahami', phaseLabel: 'Memahami' }));
    say('Trido, lanjut');
    say('Trido, lanjut');
    expect(say('iya').matched).toBe(false);
    vi.advanceTimersByTime(3000);
    expect(sent).not.toHaveBeenCalled();
    say('Trido, iya');
    vi.advanceTimersByTime(3000);
    expect(sent).toHaveBeenCalledTimes(1);
    window.removeEventListener('execute-voice-prompt', sent);
  });
});

describe('while the assistant is working', () => {
  it('"berhenti" stops the assistant and keeps listening', () => {
    useStore.setState({ isThinking: true });
    say('Trido, berhenti');
    expect(abort).toHaveBeenCalledTimes(1);
    expect(useStore.getState().isHandsFreeListening).toBe(true);
  });

  it('"berhenti mendengarkan" switches the microphone off', () => {
    say('Trido, berhenti mendengarkan');
    expect(useStore.getState().isHandsFreeListening).toBe(false);
  });

  it('board commands wait, so the assistant keeps one clean undo', () => {
    useStore.setState({ isThinking: true });
    say('Trido, lingkari klorofil');
    expect(els().a.marks).toBeUndefined();
    expect(useVoice.getState().say).toContain('masih bekerja');
  });

  it('a pending request can be cancelled by "berhenti"', () => {
    const sent = vi.fn();
    window.addEventListener('execute-voice-prompt', sent);
    say('Trido, buat peta konsep air');
    expect(useVoice.getState().pending).toBe(true);
    say('Trido, berhenti');
    vi.advanceTimersByTime(3000);
    expect(sent).not.toHaveBeenCalled();
    window.removeEventListener('execute-voice-prompt', sent);
  });
});

describe('pointing', () => {
  it('"yang lain" does nothing once the other card is gone', () => {
    board(card('a', { markdown: 'klorofil' }), card('b', { markdown: 'klorofil lagi' }, 600));
    markBoard('circle', 'klorofil');
    board(els().a);
    expect(otherTarget().ok).toBe(false);
    expect(Object.keys(els())).toEqual(['a']);
  });

  it('lands on the word that was said, not inside another word', () => {
    const root = document.createElement('div');
    root.innerHTML = '<p>Zat cair berubah menjadi air</p>';
    const range = findRange(root, 'air')!;
    expect(range.startContainer.textContent!.slice(0, range.startOffset)).toBe('Zat cair berubah menjadi ');
  });

  it('marks the whole card when the words are not on screen', () => {
    const host = document.createElement('div');
    host.setAttribute('data-widget-host', 'a');
    host.textContent = 'Pertanyaan pertama';
    document.body.appendChild(host);
    markBoard('circle', 'klorofil');
    expect(els().a.marks![0].text).toBeNull();
    host.remove();
  });
});
