import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const startMock = vi.hoisted(() => vi.fn());
vi.mock('../hooks/offlineVoice', async (orig) => ({
  ...(await orig<typeof import('../hooks/offlineVoice')>()),
  startOfflineVoice: startMock
}));

import { useAmbientListener } from '../hooks/useAmbientListener';
import { VOICE_ENGINE_KEY, setVoiceEnginePref, type OfflineVoiceOptions } from '../hooks/offlineVoice';
import { useStore } from '../store';

class FakeRecognition {
  static instances: FakeRecognition[] = [];
  continuous = false; interimResults = false; lang = '';
  onresult: any = null; onerror: any = null; onend: any = null;
  started = 0; stopped = 0;
  constructor() { FakeRecognition.instances.push(this); }
  start() { this.started++; }
  stop() { this.stopped++; }
  abort() {}
}

function fakeHandle() {
  return { stop: vi.fn(), isActive: true, pending: 0 };
}

let lastOpts: OfflineVoiceOptions;
let handle: ReturnType<typeof fakeHandle>;

beforeEach(() => {
  FakeRecognition.instances = [];
  (window as any).SpeechRecognition = FakeRecognition;
  localStorage.removeItem(VOICE_ENGINE_KEY);
  handle = fakeHandle();
  startMock.mockReset();
  startMock.mockImplementation(async (opts: OfflineVoiceOptions) => { lastOpts = opts; return handle; });
  useStore.setState({
    isHandsFreeListening: false, isAiDrawerOpen: false, isCalculatorOpen: false, aiPreference: 'vertex'
  } as any);
});
afterEach(() => {
  delete (window as any).SpeechRecognition;
});

describe('useAmbientListener engine selection', () => {
  it('auto + cloud provider + SpeechRecognition available -> browser engine', async () => {
    const { result } = renderHook(() => useAmbientListener());
    expect(result.current.voiceEngine).toBe('browser');
    expect(result.current.voiceEngineLabel).toBe('Suara: Browser (cloud)');
    await act(async () => { await result.current.startAmbient(); });
    expect(FakeRecognition.instances).toHaveLength(1);
    expect(startMock).not.toHaveBeenCalled();
    expect(result.current.voiceEngine).toBe('browser');
  });

  it('auto + Ollama -> offline engine, SpeechRecognition is never created', async () => {
    useStore.setState({ aiPreference: 'ollama' } as any);
    const { result } = renderHook(() => useAmbientListener());
    expect(result.current.voiceEngine).toBe('offline');
    expect(result.current.voiceEngineLabel).toBe('Suara: Offline (di perangkat)');
    expect(result.current.voiceEngineIsLocal).toBe(true);
    await act(async () => { await result.current.startAmbient(); });
    expect(startMock).toHaveBeenCalledTimes(1);
    expect(FakeRecognition.instances).toHaveLength(0);
    expect(useStore.getState().isHandsFreeListening).toBe(true);
  });

  it('auto + no SpeechRecognition -> offline engine, honestly labelled as cloud when the provider is cloud', async () => {
    delete (window as any).SpeechRecognition;
    const { result } = renderHook(() => useAmbientListener());
    expect(result.current.voiceEngine).toBe('offline');
    expect(result.current.voiceEngineLabel).toBe('Suara: Cloud AI (rekam di perangkat)');
    expect(result.current.voiceEngineIsLocal).toBe(false);
    await act(async () => { await result.current.startAmbient(); });
    expect(startMock).toHaveBeenCalledTimes(1);
  });

  it('an explicit offline preference wins, and changing it in Settings updates the hook live', async () => {
    const { result } = renderHook(() => useAmbientListener());
    expect(result.current.voiceEngine).toBe('browser');
    act(() => { setVoiceEnginePref('offline'); });
    expect(result.current.voiceEngine).toBe('offline');
    await act(async () => { await result.current.startAmbient(); });
    expect(startMock).toHaveBeenCalledTimes(1);
    expect(FakeRecognition.instances).toHaveLength(0);
  });

  it('an explicit browser preference is honoured even with Ollama', async () => {
    useStore.setState({ aiPreference: 'ollama' } as any);
    localStorage.setItem(VOICE_ENGINE_KEY, 'browser');
    const { result } = renderHook(() => useAmbientListener());
    await act(async () => { await result.current.startAmbient(); });
    expect(FakeRecognition.instances).toHaveLength(1);
    expect(startMock).not.toHaveBeenCalled();
  });
});

describe('useAmbientListener offline engine behaviour', () => {
  beforeEach(() => { localStorage.setItem(VOICE_ENGINE_KEY, 'offline'); });

  it('transcribed segments go through the wake-word gate', async () => {
    const onTranscriptDetected = vi.fn();
    const { result } = renderHook(() => useAmbientListener({ onTranscriptDetected }));
    await act(async () => { await result.current.startAmbient(); });

    act(() => { lastOpts.onSegmentText('buka kalkulator'); }); // no wake word: heard, never executed
    expect(useStore.getState().isCalculatorOpen).toBe(false);

    act(() => { lastOpts.onSegmentText('Trydo, buka kalkulator'); }); // fuzzy ASR wake word
    expect(useStore.getState().isCalculatorOpen).toBe(true);
    expect(onTranscriptDetected).toHaveBeenCalledWith('Trydo, buka kalkulator');
  });

  it('clearing the board still needs a spoken confirmation', async () => {
    const cleared = vi.fn();
    window.addEventListener('clearCanvas', cleared);
    const { result } = renderHook(() => useAmbientListener());
    await act(async () => { await result.current.startAmbient(); });
    act(() => { lastOpts.onSegmentText('Trido, bersihkan papan'); });
    expect(cleared).not.toHaveBeenCalled();
    act(() => { lastOpts.onSegmentText('ya'); });
    expect(cleared).toHaveBeenCalledTimes(1);
    window.removeEventListener('clearCanvas', cleared);
  });

  it('stop releases the pipeline and resets the store flag; unmount does too', async () => {
    const { result, unmount } = renderHook(() => useAmbientListener());
    await act(async () => { await result.current.startAmbient(); });
    expect(useStore.getState().isHandsFreeListening).toBe(true);
    act(() => { result.current.stopAmbient({ silent: true }); });
    expect(handle.stop).toHaveBeenCalledTimes(1);
    expect(useStore.getState().isHandsFreeListening).toBe(false);

    handle = fakeHandle();
    await act(async () => { await result.current.startAmbient(); });
    unmount();
    expect(handle.stop).toHaveBeenCalledTimes(1);
    expect(useStore.getState().isHandsFreeListening).toBe(false);
  });

  it('the store flag turning off also releases the microphone', async () => {
    const { result } = renderHook(() => useAmbientListener());
    await act(async () => { await result.current.startAmbient(); });
    await act(async () => { useStore.getState().setHandsFreeListening(false); });
    expect(handle.stop).toHaveBeenCalledTimes(1);
  });

  it('a fatal pipeline error turns hands-free off', async () => {
    const { result } = renderHook(() => useAmbientListener());
    await act(async () => { await result.current.startAmbient(); });
    act(() => { lastOpts.onFatalError?.(new Error('mic gone')); });
    expect(useStore.getState().isHandsFreeListening).toBe(false);
    expect(handle.stop).toHaveBeenCalled();
  });

  it('a start failure leaves hands-free off', async () => {
    startMock.mockRejectedValueOnce(new Error('NotAllowedError'));
    const { result } = renderHook(() => useAmbientListener());
    await act(async () => { await result.current.startAmbient(); });
    expect(useStore.getState().isHandsFreeListening).toBe(false);
  });

  it('stopping while the permission prompt is open releases the pipeline as soon as it resolves', async () => {
    let resolveStart!: (h: typeof handle) => void;
    startMock.mockImplementationOnce((opts: OfflineVoiceOptions) => {
      lastOpts = opts;
      return new Promise((r) => { resolveStart = r; });
    });
    const { result } = renderHook(() => useAmbientListener());
    let startPromise!: Promise<void>;
    act(() => { startPromise = result.current.startAmbient(); });
    act(() => { result.current.stopAmbient({ silent: true }); });
    await act(async () => { resolveStart(handle); await startPromise; });
    expect(handle.stop).toHaveBeenCalledTimes(1);
    expect(useStore.getState().isHandsFreeListening).toBe(false);
  });

  it('guards against a double start', async () => {
    const { result } = renderHook(() => useAmbientListener());
    await act(async () => { await Promise.all([result.current.startAmbient(), result.current.startAmbient()]); });
    expect(startMock).toHaveBeenCalledTimes(1);
  });

  it('exposes processing state and interim captions from the pipeline', async () => {
    const { result } = renderHook(() => useAmbientListener());
    await act(async () => { await result.current.startAmbient(); });
    act(() => { lastOpts.onState?.('transcribing'); });
    expect(result.current.isProcessingSnippet).toBe(true);
    expect(result.current.interimCaption).toBe('Memproses suara…');
    act(() => { lastOpts.onState?.('listening'); });
    expect(result.current.isProcessingSnippet).toBe(false);
    expect(result.current.interimCaption).toBe('');
  });
});
