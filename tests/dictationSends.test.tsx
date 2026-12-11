import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';

const { processUserPrompt } = vi.hoisted(() => ({ processUserPrompt: vi.fn(async () => {}) }));
vi.mock('../hooks/useGeminiBrain', async (original) => ({
  ...(await original<typeof import('../hooks/useGeminiBrain')>()),
  useGeminiBrain: () => ({ processUserPrompt }),
}));

import { ChatInterface } from '../components/ChatInterface';
import { useStore } from '../store';
import { useVoice } from '../services/voice';

class FakeRecognition {
  static last: FakeRecognition;
  continuous = false; interimResults = false; lang = '';
  onresult: any = null; onerror: any = null; onend: any = null; onstart: any = null; onspeechend: any = null;
  constructor() { FakeRecognition.last = this; }
  start() {}
  stop() {}
  abort() {}
  hear(transcript: string) {
    const result: any = [{ transcript }];
    result.isFinal = true;
    this.onresult?.({ resultIndex: 0, results: [result] });
  }
}

const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const pressMic = async () => { await act(async () => { window.dispatchEvent(new Event('toggle-mic')); }); await pass(200); };

beforeEach(() => {
  vi.useFakeTimers();
  processUserPrompt.mockClear();
  (window as any).SpeechRecognition = FakeRecognition;
  (navigator as any).mediaDevices = { getUserMedia: vi.fn(async () => ({ getTracks: () => [] })) };
  useStore.setState({ transcribeMode: 'webspeech', isAiDrawerOpen: false, isVoiceListening: false, isThinking: false, chatInputText: '' });
  useVoice.setState({ say: '' });
});
afterEach(() => {
  cleanup();
  delete (window as any).SpeechRecognition;
  vi.useRealTimers();
});

describe('the microphone button', () => {
  const open = () => render(<ChatInterface canvasRef={{ current: {} } as any} />);

  it('sends by itself once the teacher stops talking, and shows the Asisten', async () => {
    open();
    await pressMic();
    act(() => { FakeRecognition.last.hear('jelaskan siklus air'); });
    await pass(4000);
    expect(processUserPrompt).toHaveBeenCalledWith('jelaskan siklus air', expect.anything());
    expect(useStore.getState().isVoiceListening).toBe(false);
    expect(useStore.getState().isAiDrawerOpen).toBe(true);
  });

  it('keeps listening while words keep coming', async () => {
    open();
    await pressMic();
    act(() => { FakeRecognition.last.hear('jelaskan siklus air'); });
    await pass(2000);
    act(() => { FakeRecognition.last.hear('untuk kelas lima'); });
    await pass(2000);
    expect(processUserPrompt).not.toHaveBeenCalled();
    await pass(2000);
    expect(processUserPrompt).toHaveBeenCalledWith('jelaskan siklus air untuk kelas lima', expect.anything());
  });

  it('sends anyway in a room that never goes quiet', async () => {
    open();
    await pressMic();
    // A new word every 2 s, so the 2.5 s pause never happens.
    for (let i = 0; i < 50 && !processUserPrompt.mock.calls.length; i++) {
      act(() => { FakeRecognition.last.hear('bla'); });
      await pass(2000);
    }
    expect(processUserPrompt).toHaveBeenCalledTimes(1);
  }, 20_000);

  it('does not stay on forever when nothing is heard, and says so', async () => {
    open();
    await pressMic();
    await pass(12000);
    expect(useStore.getState().isVoiceListening).toBe(false);
    expect(processUserPrompt).not.toHaveBeenCalled();
    expect(useVoice.getState().say).toContain('Tidak terdengar');
  });
});
