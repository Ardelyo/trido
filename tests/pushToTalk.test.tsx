import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, act, fireEvent, screen } from '@testing-library/react';
import { VoiceHost } from '../components/VoiceHost';
import { useStore } from '../store';
import { useVoice } from '../services/voice';

class FakeRecognition {
  static instances: FakeRecognition[] = [];
  continuous = false; interimResults = false; lang = ''; maxAlternatives = 1;
  onresult: any = null; onerror: any = null; onend: any = null;
  started = 0; stopped = 0; aborted = 0;
  constructor() { FakeRecognition.instances.push(this); }
  start() { this.started++; }
  stop() { this.stopped++; }
  abort() { this.aborted++; }
  /** One finished sentence; the first text is what the browser thinks is most likely. */
  hear(...alternatives: string[]) {
    const result: any = alternatives.map((transcript) => ({ transcript }));
    result.isFinal = true;
    this.onresult?.({ resultIndex: 0, results: [result] });
  }
}

const press = () => fireEvent.keyDown(window, { code: 'AltRight', key: 'Alt' });
const release = () => fireEvent.keyUp(window, { code: 'AltRight', key: 'Alt' });
const calculatorOpen = () => useStore.getState().isCalculatorOpen;
const rec = () => FakeRecognition.instances[0];

beforeEach(() => {
  localStorage.clear(); // the microphone choice is remembered between visits
  FakeRecognition.instances = [];
  (window as any).SpeechRecognition = FakeRecognition;
  useStore.setState({ isHandsFreeListening: false, isVoiceListening: false, isCalculatorOpen: false });
  useVoice.setState({ say: '', heard: '' });
});
afterEach(() => {
  cleanup();
  delete (window as any).SpeechRecognition;
  vi.useRealTimers();
});

describe('hold right Alt to talk', () => {
  it('runs what was said while held, without the word "Trido"', () => {
    render(<VoiceHost />);
    act(() => { press(); });
    expect(rec().started).toBe(1);
    expect(screen.getByRole('status').textContent).toContain('lepas Alt kanan');
    act(() => { rec().hear('buka kalkulator'); });
    expect(calculatorOpen()).toBe(false); // nothing runs until the key is let go
    act(() => { release(); });
    expect(rec().stopped).toBe(1);
    act(() => { rec().onend?.(); });
    expect(calculatorOpen()).toBe(true);
    expect(rec().started).toBe(1); // the microphone does not stay on
  });

  it('keeps the browser menu from taking the key, and ignores key repeat', () => {
    render(<VoiceHost />);
    let allowed = true;
    act(() => { allowed = press(); press(); });
    expect(allowed).toBe(false);
    expect(FakeRecognition.instances).toHaveLength(1);
  });

  it('says so when nothing was heard, even if the browser never ends', () => {
    vi.useFakeTimers();
    render(<VoiceHost />);
    act(() => { press(); });
    act(() => { release(); });
    act(() => { vi.advanceTimersByTime(6000); });
    expect(useVoice.getState().say).toContain('Tidak terdengar');
    expect(useVoice.getState().say).toContain('Izinkan'); // first use: the browser asks for the microphone
    expect(rec().aborted).toBe(1); // and it is not left on
  });

  it('waits for slow recognition before giving up on the last words', () => {
    vi.useFakeTimers();
    render(<VoiceHost />);
    act(() => { press(); });
    act(() => { release(); });
    act(() => { vi.advanceTimersByTime(4000); });
    act(() => { rec().hear('buka kalkulator'); rec().onend?.(); });
    expect(calculatorOpen()).toBe(true);
  });

  it('a second press while the first is still closing starts a new turn', () => {
    render(<VoiceHost />);
    act(() => { press(); });
    act(() => { rec().hear('buka kalkulator'); });
    act(() => { release(); });
    act(() => { press(); }); // the browser has not ended the first one yet
    expect(calculatorOpen()).toBe(true);
    expect(FakeRecognition.instances).toHaveLength(2);
    expect(FakeRecognition.instances[1].started).toBe(1);
  });

  it('says when words were thrown away by another key or by leaving the window', () => {
    render(<VoiceHost />);
    act(() => { press(); });
    act(() => { rec().hear('jelaskan siklus air'); });
    act(() => { fireEvent.keyDown(window, { code: 'ArrowLeft', key: 'ArrowLeft' }); });
    expect(useVoice.getState().say).toContain('Dibatalkan');
  });

  it('answers when what was said cannot be run', () => {
    render(<VoiceHost />);
    act(() => { press(); });
    act(() => { rec().hear('ya'); });
    act(() => { release(); rec().onend?.(); });
    expect(useVoice.getState().say).toContain('"ya"');
  });

  it('is dropped when another key joins (AltGr typing) or the window is left', () => {
    render(<VoiceHost />);
    for (const interrupt of [() => fireEvent.keyDown(window, { code: 'KeyE', key: 'é' }), () => fireEvent.blur(window)]) {
      FakeRecognition.instances = [];
      act(() => { press(); });
      act(() => { rec().hear('buka kalkulator'); });
      act(() => { interrupt(); });
      act(() => { release(); rec().onend?.(); });
      expect(rec().aborted).toBe(1);
      expect(calculatorOpen()).toBe(false);
    }
  });

  it('while "Hey Trido" is listening, uses that microphone and then keeps listening', async () => {
    vi.useFakeTimers();
    render(<VoiceHost />);
    await act(async () => { useVoice.getState().toggle(); });
    act(() => { press(); });
    act(() => { rec().hear('buka kalkulator'); });
    act(() => { release(); });
    await act(async () => { rec().onend?.(); await vi.advanceTimersByTimeAsync(300); });
    expect(calculatorOpen()).toBe(true);
    expect(FakeRecognition.instances).toHaveLength(1);
    expect(rec().started).toBe(2);
    expect(useStore.getState().isHandsFreeListening).toBe(true);
  });

  it('on the first screen there is no board to act on, so it only says so', () => {
    render(<VoiceHost planning />);
    act(() => { press(); });
    expect(FakeRecognition.instances).toHaveLength(0);
    expect(useVoice.getState().say).toContain('papan');
  });

  it('waits for dictation to finish, and says when the browser cannot recognise speech', () => {
    render(<VoiceHost />);
    useStore.setState({ isVoiceListening: true });
    act(() => { press(); });
    expect(FakeRecognition.instances).toHaveLength(0);
    expect(useVoice.getState().say).toContain('dikte');
    useStore.setState({ isVoiceListening: false });
    delete (window as any).SpeechRecognition;
    act(() => { release(); press(); });
    expect(useVoice.getState().say).toContain('Chrome');
  });
});

describe('listening for "Hey Trido"', () => {
  it('looks through the browser\'s other guesses for the wake word', async () => {
    render(<VoiceHost />);
    await act(async () => { useVoice.getState().toggle(); });
    expect(rec().maxAlternatives).toBeGreaterThan(1);
    act(() => { rec().hear('hei video buka kalkulator', 'hey trido buka kalkulator'); });
    expect(calculatorOpen()).toBe(true);
  });

  it('says what it heard and why nothing happened, for any sentence without "Trido"', async () => {
    render(<VoiceHost />);
    await act(async () => { useVoice.getState().toggle(); });
    for (const t of ['buka kalkulator', 'jelaskan siklus air untuk kelas lima']) {
      useVoice.setState({ say: '' });
      act(() => { rec().hear(t); });
      expect(useVoice.getState().say).toContain(`"${t}"`);
      expect(useVoice.getState().say).toContain('Alt kanan');
    }
    expect(calculatorOpen()).toBe(false);
    useVoice.setState({ say: '' });
    act(() => { rec().hear('baik'); });
    expect(useVoice.getState().say).toBe('');
  });

  it('answers "Ya?" to the wake word alone, then takes the next sentence', async () => {
    render(<VoiceHost />);
    await act(async () => { useVoice.getState().toggle(); });
    act(() => { rec().hear('hey trido'); });
    expect(useVoice.getState().say).toContain('Ya?');
    act(() => { rec().hear('buka kalkulator'); });
    expect(calculatorOpen()).toBe(true);
  });
});
