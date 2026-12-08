/**
 * On-device microphone pipeline for hands-free mode.
 *
 *   getUserMedia -> AudioContext (AudioWorklet, or ScriptProcessor fallback) -> 16 kHz mono
 *   -> energy VAD (utils/vad.ts) -> 16-bit WAV -> POST /api/ai/transcribe -> text
 *
 * Only speech segments are ever sent anywhere, and with `aiPreference === 'ollama'` the server transcribes them
 * with the local Faster-Whisper model, so nothing leaves the machine. (The browser SpeechRecognition engine, by
 * contrast, streams audio to a cloud service in Chrome.)
 *
 * Resource rules (audit L1/L10): every resource acquired here is released by `stop()` - tracks, nodes, the
 * audio context, the in-flight request and the queue - and `stop()` is idempotent. A failure while starting
 * releases whatever was already acquired before rethrowing.
 */
import { useStore } from '../store';
import { getAiAuthHeaders, geminiKeyForPreference } from '../services/aiService';
import { createFramer, createResampler, createVad, encodeWav, bytesToBase64, type VadOptions } from '../utils/vad';
import { createLogger } from '../utils/logger';

const logger = createLogger('offline-voice');

// ── Engine preference ────────────────────────────────────────────────────────

export type VoiceEnginePref = 'auto' | 'browser' | 'offline';
export type VoiceEngine = 'browser' | 'offline';

export const VOICE_ENGINE_KEY = 'trido_voice_engine';
export const VOICE_ENGINE_EVENT = 'trido:voice-engine-changed';

export function getVoiceEnginePref(): VoiceEnginePref {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(VOICE_ENGINE_KEY) : null;
    if (v === 'browser' || v === 'offline' || v === 'auto') return v;
  } catch {
    /* storage unavailable */
  }
  return 'auto';
}

export function setVoiceEnginePref(pref: VoiceEnginePref): void {
  try {
    localStorage.setItem(VOICE_ENGINE_KEY, pref);
  } catch {
    /* storage unavailable: the choice just will not persist */
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(VOICE_ENGINE_EVENT, { detail: { pref } }));
  }
}

export function hasBrowserSpeechRecognition(): boolean {
  return typeof window !== 'undefined' && !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}

/**
 * auto    -> offline when the AI provider is the local Ollama OR the browser has no SpeechRecognition; else browser
 * browser -> browser (falls back to offline when SpeechRecognition does not exist)
 * offline -> offline
 */
export function resolveVoiceEngine(
  pref: VoiceEnginePref,
  aiPreference: string | undefined,
  browserAvailable: boolean = hasBrowserSpeechRecognition()
): VoiceEngine {
  if (pref === 'offline') return 'offline';
  if (pref === 'browser') return browserAvailable ? 'browser' : 'offline';
  return aiPreference === 'ollama' || !browserAvailable ? 'offline' : 'browser';
}

/**
 * Honest caption for the engine in use. "Offline" is only claimed when the on-device pipeline is combined with
 * the local Whisper model (aiPreference 'ollama'); with a cloud provider the audio segments go to that provider.
 */
export function describeVoiceEngine(engine: VoiceEngine, aiPreference: string | undefined): { label: string; local: boolean } {
  if (engine === 'browser') return { label: 'Suara: Browser (cloud)', local: false };
  if (aiPreference === 'ollama') return { label: 'Suara: Offline (di perangkat)', local: true };
  return { label: 'Suara: Cloud AI (rekam di perangkat)', local: false };
}

// ── Transcription request ────────────────────────────────────────────────────

export class TranscribeHttpError extends Error {
  status: number;
  retryAfterMs?: number;
  constructor(message: string, status: number, retryAfterMs?: number) {
    super(message);
    this.name = 'TranscribeHttpError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

/** POSTs one 16 kHz WAV to /api/ai/transcribe (schema: server/requestSchemas.ts `transcribeSchema`). */
export async function transcribeWav(wav: Uint8Array, signal: AbortSignal): Promise<string> {
  const s = useStore.getState() as any;
  const apiUrl = (import.meta as any).env?.VITE_API_URL || '';
  const body: Record<string, unknown> = {
    base64Audio: `data:audio/wav;base64,${bytesToBase64(wav)}`,
    language: s.language || 'id',
    aiPreference: s.aiPreference,
    geminiApiKey: geminiKeyForPreference(s.aiPreference, s.geminiApiKey),
    ollamaBaseUrl: s.ollamaBaseUrl || undefined,
    selectedGeminiModel: s.selectedGeminiModel || undefined,
    selectedOllamaModel: s.selectedOllamaModel || undefined,
    selectedVertexModel: s.selectedVertexModel || undefined
  };
  const res = await fetch(`${apiUrl}/api/ai/transcribe`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', ...getAiAuthHeaders() },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const retryAfter = Number(res.headers?.get?.('retry-after'));
    throw new TranscribeHttpError(
      `transcribe failed (${res.status})`,
      res.status,
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : undefined
    );
  }
  const data = await res.json();
  return typeof data?.text === 'string' ? data.text.trim() : '';
}

// ── Capture pipeline ─────────────────────────────────────────────────────────

export type OfflineVoiceState = 'starting' | 'listening' | 'speech' | 'transcribing' | 'error' | 'stopped';

export interface OfflineVoiceOptions {
  onSegmentText: (text: string) => void;
  onState?: (state: OfflineVoiceState) => void;
  /** Called once when the pipeline gives up (mic unplugged, repeated server failures). It stops itself first. */
  onFatalError?: (err: unknown) => void;
  /** Injectable for tests / alternative capture sources. Defaults to getUserMedia({audio}). */
  getStream?: () => Promise<MediaStream>;
  /** Injectable for tests. Defaults to `transcribeWav`. */
  transcribe?: (wav: Uint8Array, signal: AbortSignal) => Promise<string>;
  vad?: VadOptions;
  /** Max segments waiting behind the in-flight request; the oldest is dropped beyond this. Default 3. */
  maxPending?: number;
  /** Segments older than this when their turn comes are discarded (a command heard 30 s late is a surprise). */
  maxSegmentAgeMs?: number;
  /** Consecutive server failures tolerated before giving up. Default 3. */
  maxConsecutiveFailures?: number;
}

export interface OfflineVoiceHandle {
  stop(): void;
  readonly isActive: boolean;
  /** Segments waiting (not counting the in-flight one). */
  readonly pending: number;
}

export const TARGET_SAMPLE_RATE = 16000;
const FRAME_MS = 20;
const WORKLET_NAME = 'trido-capture';
const WORKLET_SOURCE = `
class TridoCapture extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(2048); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice(0)); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor('${WORKLET_NAME}', TridoCapture);
`;

const DEFAULT_CONSTRAINTS: MediaStreamConstraints = {
  audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
};

export async function startOfflineVoice(opts: OfflineVoiceOptions): Promise<OfflineVoiceHandle> {
  const maxPending = Math.max(1, opts.maxPending ?? 3);
  const maxAgeMs = opts.maxSegmentAgeMs ?? 20_000;
  const maxFailures = Math.max(1, opts.maxConsecutiveFailures ?? 3);
  const transcribe = opts.transcribe ?? transcribeWav;
  const emit = (s: OfflineVoiceState) => {
    try { opts.onState?.(s); } catch (err) { logger.warn('onState handler threw', err); }
  };

  emit('starting');

  let stopped = false;
  let stream: MediaStream | null = null;
  let ctx: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let captureNode: AudioNode | null = null;
  let sink: GainNode | null = null;
  let workletUrl: string | null = null;
  let controller: AbortController | null = null;
  let inFlight = false;
  let blockedUntil = 0;
  let failures = 0;
  const queue: { samples: Float32Array; at: number }[] = [];
  const trackEndHandlers: { track: MediaStreamTrack; fn: () => void }[] = [];

  const release = () => {
    if (captureNode) {
      try { (captureNode as any).onaudioprocess = null; } catch { /* ignore */ }
      try {
        const port = (captureNode as any).port;
        if (port) port.onmessage = null;
      } catch { /* ignore */ }
      try { captureNode.disconnect(); } catch { /* already disconnected */ }
      captureNode = null;
    }
    if (source) { try { source.disconnect(); } catch { /* ignore */ } source = null; }
    if (sink) { try { sink.disconnect(); } catch { /* ignore */ } sink = null; }
    for (const { track, fn } of trackEndHandlers) {
      try { track.removeEventListener?.('ended', fn); } catch { /* ignore */ }
    }
    trackEndHandlers.length = 0;
    if (stream) {
      try { stream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
      stream = null;
    }
    if (ctx) {
      const c = ctx;
      ctx = null;
      try { void Promise.resolve(c.close()).catch(() => {}); } catch { /* ignore */ }
    }
    if (workletUrl) {
      try { URL.revokeObjectURL(workletUrl); } catch { /* ignore */ }
      workletUrl = null;
    }
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    queue.length = 0;
    if (controller) {
      try { controller.abort(); } catch { /* ignore */ }
      controller = null;
    }
    release();
    emit('stopped');
  };

  const fatal = (err: unknown) => {
    if (stopped) return;
    stop();
    emit('error');
    try { opts.onFatalError?.(err); } catch (e) { logger.warn('onFatalError handler threw', e); }
  };

  const drain = async (): Promise<void> => {
    if (inFlight || stopped) return;
    while (!stopped && queue.length > 0) {
      const item = queue.shift()!;
      if (Date.now() - item.at > maxAgeMs) continue; // stale
      if (Date.now() < blockedUntil) continue; // server asked us to slow down: drop instead of piling up
      inFlight = true;
      emit('transcribing');
      const ctl = new AbortController();
      controller = ctl;
      try {
        const text = await transcribe(encodeWav(item.samples, TARGET_SAMPLE_RATE), ctl.signal);
        if (stopped) return;
        failures = 0;
        if (text) {
          try { opts.onSegmentText(text); } catch (err) { logger.warn('onSegmentText handler threw', err); }
        }
      } catch (err: any) {
        if (stopped || ctl.signal.aborted) return;
        if (err instanceof TranscribeHttpError && err.status === 429) {
          blockedUntil = Date.now() + (err.retryAfterMs ?? 10_000);
          logger.warn('Transcription rate limited; pausing uploads');
        } else {
          failures += 1;
          logger.warn('Segment transcription failed', { status: err?.status, message: err?.message });
          if (failures >= maxFailures) {
            inFlight = false;
            fatal(err);
            return;
          }
        }
      } finally {
        if (controller === ctl) controller = null;
        inFlight = false;
      }
    }
    if (!stopped) emit('listening');
  };

  const enqueue = (samples: Float32Array) => {
    if (Date.now() < blockedUntil) return;
    queue.push({ samples, at: Date.now() });
    while (queue.length > maxPending) queue.shift(); // drop the oldest
    void drain();
  };

  try {
    stream = await (opts.getStream
      ? opts.getStream()
      : navigator.mediaDevices.getUserMedia(DEFAULT_CONSTRAINTS));
    if (stopped) { release(); return { stop, isActive: false, pending: 0 }; }

    const Ctor: typeof AudioContext | undefined =
      typeof AudioContext !== 'undefined' ? AudioContext : (globalThis as any).webkitAudioContext;
    if (!Ctor) throw new Error('AudioContext is not available in this browser');
    ctx = new Ctor();
    try { void Promise.resolve(ctx.resume?.()).catch(() => {}); } catch { /* ignore */ }

    const inRate = ctx.sampleRate || 48000;
    const resampler = createResampler(inRate, TARGET_SAMPLE_RATE);
    const framer = createFramer(Math.round((TARGET_SAMPLE_RATE * FRAME_MS) / 1000));
    const vad = createVad({ sampleRate: TARGET_SAMPLE_RATE, ...opts.vad });
    let clockMs = 0;

    const onSamples = (chunk: Float32Array) => {
      if (stopped) return;
      const frames = framer.push(resampler.process(chunk));
      for (const frame of frames) {
        clockMs += FRAME_MS;
        for (const ev of vad.push(frame, clockMs)) {
          if (ev.type === 'start') {
            if (!inFlight) emit('speech');
          } else {
            if (!inFlight) emit('listening');
            enqueue(ev.segment);
          }
        }
        if (stopped) return;
      }
    };

    source = ctx.createMediaStreamSource(stream);
    sink = ctx.createGain();
    sink.gain.value = 0; // keep the graph pulled without playing the mic back through the speakers

    let node: AudioNode | null = null;
    if (typeof AudioWorkletNode !== 'undefined' && ctx.audioWorklet?.addModule && typeof Blob !== 'undefined' && typeof URL?.createObjectURL === 'function') {
      try {
        workletUrl = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'application/javascript' }));
        await ctx.audioWorklet.addModule(workletUrl);
        if (stopped) { release(); return { stop, isActive: false, pending: 0 }; }
        const wn = new AudioWorkletNode(ctx, WORKLET_NAME, { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
        wn.port.onmessage = (e: MessageEvent) => onSamples(e.data as Float32Array);
        node = wn;
      } catch (err) {
        logger.warn('AudioWorklet unavailable, falling back to ScriptProcessor', err);
        node = null;
      }
    }
    if (!node) {
      if (!ctx.createScriptProcessor) throw new Error('No audio capture API available');
      const sp = ctx.createScriptProcessor(4096, 1, 1);
      sp.onaudioprocess = (e: AudioProcessingEvent) => onSamples(new Float32Array(e.inputBuffer.getChannelData(0)));
      node = sp;
    }
    captureNode = node;
    source.connect(node);
    node.connect(sink);
    sink.connect(ctx.destination);

    // Unplugged / revoked microphone: give up loudly instead of sitting "listening" to nothing.
    for (const track of stream.getTracks()) {
      if (typeof track.addEventListener !== 'function') continue;
      const fn = () => fatal(new Error('microphone track ended'));
      track.addEventListener('ended', fn);
      trackEndHandlers.push({ track, fn });
    }

    emit('listening');
  } catch (err) {
    stopped = true;
    queue.length = 0;
    release();
    emit('error');
    throw err;
  }

  return {
    stop,
    get isActive() { return !stopped; },
    get pending() { return queue.length; }
  };
}
