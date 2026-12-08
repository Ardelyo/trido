import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useAmbientListener } from '../hooks/useAmbientListener';
import { useStore } from '../store';

class FakeRecognition {
  static instances: FakeRecognition[] = [];
  continuous = false; interimResults = false; lang = '';
  onresult: any = null; onerror: any = null; onend: any = null;
  started = 0; stopped = 0; aborted = 0;
  constructor() { FakeRecognition.instances.push(this); }
  start() { this.started++; }
  stop() { this.stopped++; }
  abort() { this.aborted++; }
}

beforeEach(() => {
  FakeRecognition.instances = [];
  (window as any).SpeechRecognition = FakeRecognition;
  useStore.setState({ isHandsFreeListening: false, isAiDrawerOpen: false });
});
afterEach(() => {
  delete (window as any).SpeechRecognition;
  vi.useRealTimers();
});

describe('useAmbientListener microphone lifecycle (L1, L9, L10)', () => {
  it('start -> unmount stops the recogniser, detaches handlers and resets the store flag', async () => {
    const { result, unmount } = renderHook(() => useAmbientListener());
    await act(async () => { await result.current.startAmbient(); });
    expect(useStore.getState().isHandsFreeListening).toBe(true);
    const rec = FakeRecognition.instances[0];
    expect(rec.started).toBe(1);

    unmount();
    expect(rec.stopped).toBe(1);
    expect(rec.onend).toBeNull();
    expect(rec.onresult).toBeNull();
    expect(rec.onerror).toBeNull();
    expect(useStore.getState().isHandsFreeListening).toBe(false);
  });

  it('does not restart after unmount even if the engine fires onend late', async () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() => useAmbientListener());
    await act(async () => { await result.current.startAmbient(); });
    const rec = FakeRecognition.instances[0];
    const onend = rec.onend;
    unmount();
    // a late onend callback captured before teardown must be a no-op
    onend?.();
    await vi.advanceTimersByTimeAsync(1000);
    expect(rec.started).toBe(1);
  });

  it('a permission error stops listening instead of restarting forever', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useAmbientListener());
    await act(async () => { await result.current.startAmbient(); });
    const rec = FakeRecognition.instances[0];
    await act(async () => { rec.onerror?.({ error: 'not-allowed' }); });
    expect(useStore.getState().isHandsFreeListening).toBe(false);
    expect(rec.stopped).toBe(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(rec.started).toBe(1);
  });

  it('restarts after a normal end but gives up after 5 consecutive instant failures', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useAmbientListener());
    await act(async () => { await result.current.startAmbient(); });
    const rec = FakeRecognition.instances[0];
    for (let i = 0; i < 6 && useStore.getState().isHandsFreeListening; i++) {
      await act(async () => { rec.onend?.(); await vi.advanceTimersByTimeAsync(300); });
    }
    expect(useStore.getState().isHandsFreeListening).toBe(false);
    expect(rec.started).toBeLessThanOrEqual(5);
  });

  it('guards against a double start', async () => {
    const { result } = renderHook(() => useAmbientListener());
    await act(async () => { await Promise.all([result.current.startAmbient(), result.current.startAmbient()]); });
    expect(FakeRecognition.instances).toHaveLength(1);
  });

  it('stopped via the store flag also releases the microphone', async () => {
    const { result } = renderHook(() => useAmbientListener());
    await act(async () => { await result.current.startAmbient(); });
    const rec = FakeRecognition.instances[0];
    await act(async () => { useStore.getState().setHandsFreeListening(false); });
    expect(rec.stopped).toBe(1);
  });
});

describe('Whisper fallback recorder (L10, B13)', () => {
  it('stops the acquired stream when MediaRecorder construction throws', async () => {
    delete (window as any).SpeechRecognition;
    const track = { stop: vi.fn() };
    const stream = { getTracks: () => [track] } as any;
    (navigator as any).mediaDevices = { getUserMedia: vi.fn().mockResolvedValue(stream) };
    (globalThis as any).MediaRecorder = class { constructor() { throw new Error('unsupported'); } static isTypeSupported() { return true; } };

    const { result } = renderHook(() => useAmbientListener());
    await act(async () => { await result.current.startAmbient(); });
    expect(track.stop).toHaveBeenCalled();
    expect(useStore.getState().isHandsFreeListening).toBe(false);
    delete (globalThis as any).MediaRecorder;
  });
});
