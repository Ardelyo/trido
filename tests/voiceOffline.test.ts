import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  startOfflineVoice, transcribeWav, TranscribeHttpError, resolveVoiceEngine, describeVoiceEngine,
  getVoiceEnginePref, setVoiceEnginePref, VOICE_ENGINE_KEY, VOICE_ENGINE_EVENT, type OfflineVoiceState
} from '../hooks/offlineVoice';
import { useStore } from '../store';

const RATE = 16000;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 0xffffffff; };
}
const noise = (ms: number, amp = 0.004, seed = 1) => {
  const r = rng(seed);
  return Float32Array.from({ length: Math.round((ms / 1000) * RATE) }, () => (r() * 2 - 1) * amp);
};
const speech = (ms: number, amp = 0.3) =>
  Float32Array.from({ length: Math.round((ms / 1000) * RATE) }, (_, i) => amp * Math.sin((2 * Math.PI * 200 * i) / RATE) * (0.8 + 0.2 * Math.sin(i / 900)));
const cat = (...p: Float32Array[]) => {
  const out = new Float32Array(p.reduce((s, x) => s + x.length, 0));
  let o = 0; for (const x of p) { out.set(x, o); o += x.length; }
  return out;
};
const utterance = (seed = 1) => cat(noise(500, 0.004, seed), speech(700), noise(900, 0.004, seed + 1));
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 5; i++) await tick(); };

class FakeAudioContext {
  static last: FakeAudioContext | null = null;
  sampleRate = RATE;
  state = 'running';
  destination = {};
  closed = false;
  source = { connect: vi.fn(), disconnect: vi.fn() };
  gain = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
  processor: any = null;
  constructor() { FakeAudioContext.last = this; }
  createMediaStreamSource() { return this.source; }
  createGain() { return this.gain; }
  createScriptProcessor() {
    this.processor = { connect: vi.fn(), disconnect: vi.fn(), onaudioprocess: null as any };
    return this.processor;
  }
  resume() { return Promise.resolve(); }
  close() { this.closed = true; return Promise.resolve(); }
}

function makeStream() {
  const track = { stop: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() };
  return { stream: { getTracks: () => [track] } as unknown as MediaStream, track };
}

/** Pushes audio through the ScriptProcessor callback in 4096-sample blocks, like the browser would. */
function feed(signal: Float32Array) {
  const p = FakeAudioContext.last!.processor;
  for (let off = 0; off < signal.length; off += 4096) {
    const block = signal.slice(off, off + 4096);
    p.onaudioprocess?.({ inputBuffer: { getChannelData: () => block } });
  }
}

beforeEach(() => {
  FakeAudioContext.last = null;
  vi.stubGlobal('AudioContext', FakeAudioContext);
  vi.stubGlobal('AudioWorkletNode', undefined);
  localStorage.removeItem(VOICE_ENGINE_KEY);
});
afterEach(() => {
  delete (URL as any).createObjectURL;
  delete (URL as any).revokeObjectURL;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('offline voice pipeline: segmentation -> transcribe -> text', () => {
  it('sends each detected speech segment to the transcriber as a 16 kHz WAV and delivers the text', async () => {
    const { stream } = makeStream();
    const wavs: Uint8Array[] = [];
    const transcribe = vi.fn(async (wav: Uint8Array) => { wavs.push(wav); return 'Trido, buka kalkulator'; });
    const onSegmentText = vi.fn();
    const states: OfflineVoiceState[] = [];
    const h = await startOfflineVoice({ getStream: async () => stream, transcribe, onSegmentText, onState: (s) => states.push(s) });

    feed(utterance());
    await flush();

    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(onSegmentText).toHaveBeenCalledWith('Trido, buka kalkulator');
    const wav = wavs[0];
    expect(String.fromCharCode(...wav.subarray(0, 4))).toBe('RIFF');
    expect(new DataView(wav.buffer).getUint32(24, true)).toBe(16000);
    expect(wav.length).toBeGreaterThan(44 + 0.9 * RATE * 2); // > ~0.9 s of audio
    expect(states[0]).toBe('starting');
    expect(states).toContain('speech');
    expect(states).toContain('transcribing');
    expect(states[states.length - 1]).toBe('listening');
    h.stop();
  });

  it('does not transcribe silence or noise', async () => {
    const { stream } = makeStream();
    const transcribe = vi.fn(async () => 'x');
    const h = await startOfflineVoice({ getStream: async () => stream, transcribe, onSegmentText: vi.fn() });
    feed(noise(5000));
    await flush();
    expect(transcribe).not.toHaveBeenCalled();
    h.stop();
  });

  it('skips empty transcripts', async () => {
    const { stream } = makeStream();
    const onSegmentText = vi.fn();
    const h = await startOfflineVoice({ getStream: async () => stream, transcribe: async () => '', onSegmentText });
    feed(utterance());
    await flush();
    expect(onSegmentText).not.toHaveBeenCalled();
    h.stop();
  });
});

describe('offline voice pipeline: bounded queue, no overlap', () => {
  it('runs one request at a time and drops the oldest beyond 3 pending', async () => {
    const { stream } = makeStream();
    let active = 0;
    let maxActive = 0;
    const gates: Array<() => void> = [];
    const sizes: number[] = [];
    const transcribe = vi.fn((wav: Uint8Array) => {
      active++; maxActive = Math.max(maxActive, active);
      sizes.push(wav.length);
      return new Promise<string>((resolve) => gates.push(() => { active--; resolve(`t${sizes.length}`); }));
    });
    const onSegmentText = vi.fn();
    const h = await startOfflineVoice({ getStream: async () => stream, transcribe, onSegmentText });

    // 6 utterances arrive while the first request is still in flight
    for (let i = 0; i < 6; i++) feed(utterance(i * 3 + 1));
    await flush();
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(h.pending).toBe(3); // 5 queued, oldest 2 dropped

    // release them one by one
    for (let i = 0; i < 4; i++) { gates.shift()?.(); await flush(); }
    expect(transcribe).toHaveBeenCalledTimes(4); // 1 in flight + the 3 surviving
    expect(maxActive).toBe(1);
    expect(onSegmentText).toHaveBeenCalledTimes(4);
    h.stop();
  });

  it('honours a custom maxPending', async () => {
    const { stream } = makeStream();
    const transcribe = vi.fn(() => new Promise<string>(() => {}));
    const h = await startOfflineVoice({ getStream: async () => stream, transcribe, onSegmentText: vi.fn(), maxPending: 1 });
    for (let i = 0; i < 4; i++) feed(utterance(i * 3 + 1));
    await flush();
    expect(h.pending).toBe(1);
    h.stop();
  });

  it('discards queued segments that became stale', async () => {
    const { stream } = makeStream();
    const gates: Array<() => void> = [];
    const transcribe = vi.fn(() => new Promise<string>((r) => gates.push(() => r('ok'))));
    const h = await startOfflineVoice({ getStream: async () => stream, transcribe, onSegmentText: vi.fn(), maxSegmentAgeMs: 0 });
    feed(utterance(1));
    feed(utterance(4));
    await flush();
    await new Promise((r) => setTimeout(r, 5));
    gates.shift()?.();
    await flush();
    expect(transcribe).toHaveBeenCalledTimes(1); // the queued one was too old
    h.stop();
  });

  it('pauses uploads after a 429 instead of hammering the server, and does not count it as a failure', async () => {
    const { stream } = makeStream();
    const onFatalError = vi.fn();
    const transcribe = vi.fn(async () => { throw new TranscribeHttpError('rate', 429, 60_000); });
    const h = await startOfflineVoice({ getStream: async () => stream, transcribe, onSegmentText: vi.fn(), onFatalError, maxConsecutiveFailures: 1 });
    feed(utterance(1));
    await flush();
    feed(utterance(4));
    feed(utterance(7));
    await flush();
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(onFatalError).not.toHaveBeenCalled();
    expect(h.isActive).toBe(true);
    h.stop();
  });

  it('gives up (and releases the mic) after repeated server failures', async () => {
    const { stream, track } = makeStream();
    const onFatalError = vi.fn();
    const states: OfflineVoiceState[] = [];
    const transcribe = vi.fn(async () => { throw new TranscribeHttpError('down', 503); });
    const h = await startOfflineVoice({
      getStream: async () => stream, transcribe, onSegmentText: vi.fn(), onFatalError, onState: (s) => states.push(s), maxConsecutiveFailures: 2
    });
    for (let i = 0; i < 3; i++) { feed(utterance(i * 3 + 1)); await flush(); }
    expect(onFatalError).toHaveBeenCalledTimes(1);
    expect(h.isActive).toBe(false);
    expect(track.stop).toHaveBeenCalled();
    expect(states).toContain('error');
  });

  it('a successful transcript resets the failure counter', async () => {
    const { stream } = makeStream();
    const onFatalError = vi.fn();
    let n = 0;
    const transcribe = vi.fn(async () => { n++; if (n % 2 === 1) throw new TranscribeHttpError('x', 500); return 'ok'; });
    const h = await startOfflineVoice({ getStream: async () => stream, transcribe, onSegmentText: vi.fn(), onFatalError, maxConsecutiveFailures: 2 });
    for (let i = 0; i < 6; i++) { feed(utterance(i * 3 + 1)); await flush(); }
    expect(transcribe).toHaveBeenCalledTimes(6);
    expect(onFatalError).not.toHaveBeenCalled();
    h.stop();
  });
});

describe('offline voice pipeline: teardown (L1/L10)', () => {
  it('stop() releases tracks, nodes, the audio context and aborts the in-flight request; it is idempotent', async () => {
    const { stream, track } = makeStream();
    let signal: AbortSignal | undefined;
    const transcribe = vi.fn((_w: Uint8Array, s: AbortSignal) => { signal = s; return new Promise<string>(() => {}); });
    const onSegmentText = vi.fn();
    const states: OfflineVoiceState[] = [];
    const h = await startOfflineVoice({ getStream: async () => stream, transcribe, onSegmentText, onState: (s) => states.push(s) });
    const ctx = FakeAudioContext.last!;
    const processor = ctx.processor;
    feed(utterance());
    feed(utterance(4));
    await flush();
    expect(signal?.aborted).toBe(false);
    expect(h.isActive).toBe(true);

    h.stop();
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(ctx.closed).toBe(true);
    expect(ctx.source.disconnect).toHaveBeenCalled();
    expect(ctx.gain.disconnect).toHaveBeenCalled();
    expect(processor.disconnect).toHaveBeenCalled();
    expect(processor.onaudioprocess).toBeNull();
    expect(track.removeEventListener).toHaveBeenCalledWith('ended', expect.any(Function));
    expect(signal?.aborted).toBe(true);
    expect(h.isActive).toBe(false);
    expect(h.pending).toBe(0);
    expect(states[states.length - 1]).toBe('stopped');

    h.stop(); // second call: nothing more happens
    expect(track.stop).toHaveBeenCalledTimes(1);

    // a late result after stop must not be delivered
    expect(onSegmentText).not.toHaveBeenCalled();
  });

  it('ignores audio that arrives after stop()', async () => {
    const { stream } = makeStream();
    const transcribe = vi.fn(async () => 'x');
    const h = await startOfflineVoice({ getStream: async () => stream, transcribe, onSegmentText: vi.fn() });
    const callback = FakeAudioContext.last!.processor.onaudioprocess;
    h.stop();
    // a callback that was already scheduled when stop() ran must be a no-op
    const sig = utterance();
    for (let off = 0; off < sig.length; off += 4096) callback({ inputBuffer: { getChannelData: () => sig.slice(off, off + 4096) } });
    await flush();
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('a microphone that is unplugged (track ended) stops the pipeline and reports it', async () => {
    const { stream, track } = makeStream();
    const onFatalError = vi.fn();
    const h = await startOfflineVoice({ getStream: async () => stream, transcribe: async () => '', onSegmentText: vi.fn(), onFatalError });
    const ended = track.addEventListener.mock.calls.find((c) => c[0] === 'ended')![1] as () => void;
    ended();
    expect(onFatalError).toHaveBeenCalledTimes(1);
    expect(h.isActive).toBe(false);
    expect(track.stop).toHaveBeenCalled();
    expect(FakeAudioContext.last!.closed).toBe(true);
  });

  it('releases the stream if the audio context cannot be created, and rethrows', async () => {
    vi.stubGlobal('AudioContext', undefined);
    const { stream, track } = makeStream();
    await expect(startOfflineVoice({ getStream: async () => stream, transcribe: async () => '', onSegmentText: vi.fn() })).rejects.toThrow();
    expect(track.stop).toHaveBeenCalled();
  });

  it('releases everything if no capture API is available', async () => {
    class NoCapture extends FakeAudioContext { createScriptProcessor = undefined as any; }
    vi.stubGlobal('AudioContext', NoCapture);
    const { stream, track } = makeStream();
    await expect(startOfflineVoice({ getStream: async () => stream, transcribe: async () => '', onSegmentText: vi.fn() })).rejects.toThrow();
    expect(track.stop).toHaveBeenCalled();
    expect(FakeAudioContext.last!.closed).toBe(true);
  });

  it('propagates a getUserMedia failure (permission denied)', async () => {
    const states: OfflineVoiceState[] = [];
    await expect(startOfflineVoice({
      getStream: async () => { throw new Error('NotAllowedError'); }, transcribe: async () => '', onSegmentText: vi.fn(), onState: (s) => states.push(s)
    })).rejects.toThrow('NotAllowedError');
    expect(states).toEqual(['starting', 'error']);
  });

  it('uses an AudioWorklet when available, and cleans up its port and module URL', async () => {
    const created: any[] = [];
    class FakeWorkletNode {
      port: any = { onmessage: null };
      disconnect = vi.fn();
      connect = vi.fn();
      constructor() { created.push(this); }
    }
    const addModule = vi.fn(async () => {});
    class WorkletCtx extends FakeAudioContext { audioWorklet = { addModule }; }
    vi.stubGlobal('AudioContext', WorkletCtx);
    vi.stubGlobal('AudioWorkletNode', FakeWorkletNode);
    const create = vi.fn(() => 'blob:worklet');
    const revoke = vi.fn();
    (URL as any).createObjectURL = create;
    (URL as any).revokeObjectURL = revoke;

    const { stream } = makeStream();
    const onSegmentText = vi.fn();
    const h = await startOfflineVoice({ getStream: async () => stream, transcribe: async () => 'trido buka timer', onSegmentText });
    expect(create).toHaveBeenCalled();
    expect(addModule).toHaveBeenCalledWith('blob:worklet');
    expect(created).toHaveLength(1);

    const sig = utterance();
    for (let off = 0; off < sig.length; off += 2048) created[0].port.onmessage({ data: sig.slice(off, off + 2048) });
    await flush();
    expect(onSegmentText).toHaveBeenCalledWith('trido buka timer');

    h.stop();
    expect(created[0].port.onmessage).toBeNull();
    expect(created[0].disconnect).toHaveBeenCalled();
    expect(revoke).toHaveBeenCalledWith('blob:worklet');
  });

  it('falls back to ScriptProcessor when the worklet module fails to load', async () => {
    class FakeWorkletNode { constructor() { throw new Error('should not construct'); } }
    class WorkletCtx extends FakeAudioContext { audioWorklet = { addModule: vi.fn(async () => { throw new Error('CSP'); }) }; }
    vi.stubGlobal('AudioContext', WorkletCtx);
    vi.stubGlobal('AudioWorkletNode', FakeWorkletNode);
    (URL as any).createObjectURL = vi.fn(() => 'blob:w');
    (URL as any).revokeObjectURL = vi.fn();
    const { stream } = makeStream();
    const h = await startOfflineVoice({ getStream: async () => stream, transcribe: async () => 't', onSegmentText: vi.fn() });
    expect(FakeAudioContext.last!.processor).not.toBeNull();
    h.stop();
  });
});

describe('transcribeWav request (contract with /api/ai/transcribe)', () => {
  it('posts a data-URL WAV with the provider preference so Ollama mode uses the local Whisper', async () => {
    useStore.setState({ aiPreference: 'ollama', geminiApiKey: 'SECRET', ollamaBaseUrl: 'http://localhost:11434', selectedOllamaModel: 'gemma4:e2b', language: 'id' } as any);
    localStorage.setItem('trido_api_token', 'tok');
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ text: '  halo  ' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const ctl = new AbortController();

    const text = await transcribeWav(new Uint8Array([1, 2, 3]), ctl.signal);
    expect(text).toBe('halo');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/ai/transcribe');
    expect(init.method).toBe('POST');
    expect(init.signal).toBe(ctl.signal);
    expect((init.headers as Record<string, string>)['x-trido-token']).toBe('tok');
    const body = JSON.parse(init.body as string);
    expect(body.base64Audio).toBe('data:audio/wav;base64,AQID');
    expect(body.aiPreference).toBe('ollama');
    expect(body.language).toBe('id');
    expect(body.geminiApiKey).toBeUndefined(); // never sent to a local-only provider
    expect(body.selectedOllamaModel).toBe('gemma4:e2b');
    localStorage.removeItem('trido_api_token');
  });

  it('throws a typed error with Retry-After on 429', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 429, headers: { 'retry-after': '7' } })));
    const err: any = await transcribeWav(new Uint8Array(4), new AbortController().signal).catch((e) => e);
    expect(err).toBeInstanceOf(TranscribeHttpError);
    expect(err.status).toBe(429);
    expect(err.retryAfterMs).toBe(7000);
  });
});

describe('engine selection', () => {
  it('auto -> offline for Ollama or when the browser has no SpeechRecognition, otherwise browser', () => {
    expect(resolveVoiceEngine('auto', 'ollama', true)).toBe('offline');
    expect(resolveVoiceEngine('auto', 'vertex', true)).toBe('browser');
    expect(resolveVoiceEngine('auto', 'gemini', true)).toBe('browser');
    expect(resolveVoiceEngine('auto', 'auto', true)).toBe('browser');
    expect(resolveVoiceEngine('auto', 'vertex', false)).toBe('offline');
  });

  it('explicit choices win, except browser without SpeechRecognition', () => {
    expect(resolveVoiceEngine('offline', 'vertex', true)).toBe('offline');
    expect(resolveVoiceEngine('browser', 'ollama', true)).toBe('browser');
    expect(resolveVoiceEngine('browser', 'ollama', false)).toBe('offline');
  });

  it('labels are honest: "offline" only when the transcription is local too', () => {
    expect(describeVoiceEngine('offline', 'ollama')).toEqual({ label: 'Suara: Offline (di perangkat)', local: true });
    expect(describeVoiceEngine('browser', 'ollama')).toEqual({ label: 'Suara: Browser (cloud)', local: false });
    expect(describeVoiceEngine('offline', 'vertex').local).toBe(false);
    expect(describeVoiceEngine('offline', 'vertex').label).not.toMatch(/Offline/);
  });

  it('persists the preference in localStorage and announces changes', () => {
    expect(getVoiceEnginePref()).toBe('auto');
    const seen: string[] = [];
    const on = (e: Event) => seen.push((e as CustomEvent).detail.pref);
    window.addEventListener(VOICE_ENGINE_EVENT, on);
    setVoiceEnginePref('offline');
    expect(localStorage.getItem(VOICE_ENGINE_KEY)).toBe('offline');
    expect(getVoiceEnginePref()).toBe('offline');
    expect(seen).toEqual(['offline']);
    localStorage.setItem(VOICE_ENGINE_KEY, 'garbage');
    expect(getVoiceEnginePref()).toBe('auto');
    window.removeEventListener(VOICE_ENGINE_EVENT, on);
  });
});
