import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { interpretCommand } = vi.hoisted(() => ({ interpretCommand: vi.fn() }));
vi.mock('../services/voiceInterpret', () => ({ interpretCommand }));

import { interpretAndRun, sendToAssistant, useVoice, cancelSend } from '../services/voice';
import { useStore } from '../store';

const sent = vi.fn();
const listen = (e: Event) => sent((e as CustomEvent).detail.prompt);

beforeEach(() => {
  vi.useFakeTimers();
  sent.mockClear();
  window.addEventListener('execute-voice-prompt', listen);
  useStore.setState({ isThinking: false, isActing: false, agentTurnId: null, isAiDrawerOpen: false, chatInputText: '', isHandsFreeListening: false });
});
afterEach(() => {
  cancelSend();
  window.removeEventListener('execute-voice-prompt', listen);
  vi.useRealTimers();
});

describe('a spoken request reaches the Asisten as it was said', () => {
  it('sends the teacher\'s own words, not the lower-cased matching text', async () => {
    sendToAssistant('jelaskan salah 1 pahlawan', 'Jelaskan salah satu Pahlawan');
    await vi.runAllTimersAsync();
    expect(sent).toHaveBeenCalledWith('Jelaskan salah satu Pahlawan');
  });

  it('keeps the words in the typing box while the Asisten is busy', () => {
    useStore.setState({ isThinking: true });
    sendToAssistant('contoh soal pecahan', 'Contoh soal pecahan');
    expect(useStore.getState().chatInputText).toBe('Contoh soal pecahan');
    expect(useStore.getState().isAiDrawerOpen).toBe(true);
    expect(useVoice.getState().say).toContain('masih bekerja');
  });

  it('asks to press Batal, not to speak, when the microphone is already off', () => {
    sendToAssistant('x y', 'x y');
    expect(useVoice.getState().say).toContain('tekan Batal');
    expect(useVoice.getState().say).not.toContain('ucapkan');
  });

  it('what was said with the key held goes to the Asisten when the quick check cannot help', async () => {
    for (const answer of [null, { kind: 'ignore' }]) {
      sent.mockClear();
      interpretCommand.mockResolvedValueOnce(answer);
      await interpretAndRun('contoh soal pecahan', 'Contoh soal pecahan', vi.fn(), true);
      await vi.runAllTimersAsync();
      expect(sent).toHaveBeenCalledWith('Contoh soal pecahan');
    }
  });

  it('overheard talk after "Trido" still goes nowhere', async () => {
    interpretCommand.mockResolvedValueOnce({ kind: 'ignore' });
    await interpretAndRun('tadi hujan', 'tadi hujan', vi.fn());
    await vi.runAllTimersAsync();
    expect(sent).not.toHaveBeenCalled();
  });
});
