/**
 * On-device voice activity detection (VAD) and small PCM helpers.
 *
 * Pure and dependency-free so it can be unit tested with synthetic signals. It is an ENERGY + zero-crossing
 * detector with an adaptive noise floor and hysteresis - it only decides "is somebody talking", it does not
 * understand speech (that is the local Whisper model's job).
 *
 * Usage: feed consecutive mono Float32 frames (-1..1, typically 20-30 ms at 16 kHz):
 *   const vad = createVad();
 *   for (const frame of frames) for (const ev of vad.push(frame, tMs)) { ... }
 */

export interface VadOptions {
  /** Sample rate of the frames passed to push(). Default 16000. */
  sampleRate?: number;
  /** Minimum voiced duration before a segment is accepted. Default 250 ms. */
  minSpeechMs?: number;
  /** A segment is force-closed after this long. Default 8000 ms. */
  maxSegmentMs?: number;
  /** Silence that closes a segment. Default 600 ms. */
  trailingSilenceMs?: number;
  /** Audio kept from BEFORE the speech onset (so the first syllable is not clipped). Default 300 ms. */
  preRollMs?: number;
  /** Initial period used only to learn the noise floor; never triggers. Default 200 ms. */
  calibrationMs?: number;
  /** Absolute RMS below which a frame is never speech (guards against a digital-silence floor). Default 0.008. */
  minRms?: number;
  /** Speech starts above `noiseFloor * startFactor`. Default 3. */
  startFactor?: number;
  /** Speech continues above `noiseFloor * stopFactor` (hysteresis: stopFactor < startFactor). Default 1.8. */
  stopFactor?: number;
  /** Frames noisier than this zero-crossing rate (hiss) need extra energy to count as speech. Default 0.45. */
  zcrNoisy?: number;
  /** Short dips inside a word are bridged by this hangover while a candidate is forming. Default 120 ms. */
  onsetHangoverMs?: number;
}

export type VadEvent =
  | { type: 'start'; tMs: number }
  | { type: 'end'; tMs: number; segment: Float32Array; durationMs: number; forced: boolean };

export interface Vad {
  /** Feed one frame. Returns the events it caused (usually none). */
  push(frame: Float32Array, tMs: number): VadEvent[];
  /** Close an open segment right now (e.g. on stop). Returns [] if nothing is open. */
  flush(tMs?: number): VadEvent[];
  reset(): void;
  /** Introspection for tests / UI meters. */
  readonly state: 'calibrating' | 'idle' | 'candidate' | 'speech';
  readonly noiseFloor: number;
}

export function frameRms(frame: Float32Array): number {
  const n = frame.length;
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += frame[i] * frame[i];
  return Math.sqrt(sum / n);
}

/** Fraction of adjacent sample pairs that change sign (0..1). */
export function zeroCrossingRate(frame: Float32Array): number {
  const n = frame.length;
  if (n < 2) return 0;
  let crossings = 0;
  let prev = frame[0];
  for (let i = 1; i < n; i++) {
    const cur = frame[i];
    if ((prev >= 0) !== (cur >= 0)) crossings++;
    prev = cur;
  }
  return crossings / (n - 1);
}

function concat(chunks: Float32Array[], total: number): Float32Array {
  const out = new Float32Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

export function createVad(opts: VadOptions = {}): Vad {
  const sampleRate = opts.sampleRate ?? 16000;
  const minSpeechMs = opts.minSpeechMs ?? 250;
  const maxSegmentMs = opts.maxSegmentMs ?? 8000;
  const trailingSilenceMs = opts.trailingSilenceMs ?? 600;
  const preRollMs = opts.preRollMs ?? 300;
  const calibrationMs = opts.calibrationMs ?? 200;
  const minRms = opts.minRms ?? 0.008;
  const startFactor = opts.startFactor ?? 3;
  const stopFactor = opts.stopFactor ?? 1.8;
  const zcrNoisy = opts.zcrNoisy ?? 0.45;
  const onsetHangoverMs = opts.onsetHangoverMs ?? 120;
  /** Tail of silence kept at the end of an emitted segment. */
  const tailKeepMs = Math.min(200, trailingSilenceMs);

  const msOf = (samples: number) => (samples / sampleRate) * 1000;

  let state: Vad['state'] = 'calibrating';
  let noiseFloor = 0;
  let calibratedMs = 0;
  let floorInitialised = false;

  /** Ring of recent frames while idle (pre-roll). */
  let preRoll: Float32Array[] = [];
  let preRollSamples = 0;
  /** Frames of the segment being built (candidate or speech), including the pre-roll. */
  let segFrames: Float32Array[] = [];
  let segSamples = 0;
  let voicedMs = 0;
  let silenceMs = 0;
  let candidateGapMs = 0;
  let segStartT = 0;
  let lastT = 0;

  const updateFloor = (rms: number) => {
    if (!floorInitialised) {
      noiseFloor = rms;
      floorInitialised = true;
      return;
    }
    // Fast to follow the room getting quieter, slow to follow it getting louder (so speech cannot lift it).
    const a = rms < noiseFloor ? 0.2 : 0.02;
    noiseFloor += (rms - noiseFloor) * a;
  };

  const resetSegment = () => {
    segFrames = [];
    segSamples = 0;
    voicedMs = 0;
    silenceMs = 0;
    candidateGapMs = 0;
  };

  const startThreshold = (zcr: number) => {
    const base = Math.max(minRms, noiseFloor * startFactor);
    return zcr > zcrNoisy ? base * 1.5 : base;
  };
  const stopThreshold = (zcr: number) => {
    const base = Math.max(minRms * 0.6, noiseFloor * stopFactor);
    return zcr > zcrNoisy ? base * 1.3 : base;
  };

  const closeSegment = (tMs: number, forced: boolean): VadEvent[] => {
    // Trim trailing silence down to a short natural tail.
    let samples = segSamples;
    let frames = segFrames;
    const maxTail = Math.round((tailKeepMs / 1000) * sampleRate);
    let trim = Math.round((silenceMs / 1000) * sampleRate) - maxTail;
    if (trim > 0) {
      frames = frames.slice();
      while (trim > 0 && frames.length > 0) {
        const last = frames[frames.length - 1];
        if (last.length <= trim) {
          trim -= last.length;
          samples -= last.length;
          frames.pop();
        } else {
          frames[frames.length - 1] = last.subarray(0, last.length - trim);
          samples -= trim;
          trim = 0;
        }
      }
    }
    const segment = concat(frames, samples);
    const event: VadEvent = { type: 'end', tMs, segment, durationMs: msOf(segment.length), forced };
    resetSegment();
    preRoll = [];
    preRollSamples = 0;
    state = 'idle';
    return [event];
  };

  const vad: Vad = {
    get state() { return state; },
    get noiseFloor() { return noiseFloor; },

    reset() {
      state = 'calibrating';
      noiseFloor = 0;
      calibratedMs = 0;
      floorInitialised = false;
      preRoll = [];
      preRollSamples = 0;
      resetSegment();
    },

    flush(tMs = lastT) {
      if (state === 'speech') return closeSegment(tMs, true);
      if (state === 'candidate') {
        resetSegment();
        state = 'idle';
      }
      return [];
    },

    push(frame, tMs) {
      lastT = tMs;
      const n = frame.length;
      if (n === 0) return [];
      // Copy: callers (AudioWorklet ports, ring buffers) routinely reuse the underlying memory.
      const copy = new Float32Array(frame);
      const frameMs = msOf(n);
      const rms = frameRms(copy);
      const zcr = zeroCrossingRate(copy);
      const events: VadEvent[] = [];

      if (state === 'calibrating') {
        updateFloor(rms);
        calibratedMs += frameMs;
        pushPreRoll(copy);
        if (calibratedMs >= calibrationMs) state = 'idle';
        return events;
      }

      if (state === 'idle') {
        const isSpeech = rms > startThreshold(zcr);
        if (!isSpeech) {
          updateFloor(rms);
          pushPreRoll(copy);
          return events;
        }
        // Onset: begin a candidate that includes the pre-roll.
        segFrames = preRoll.slice();
        segSamples = preRollSamples;
        preRoll = [];
        preRollSamples = 0;
        segStartT = tMs - msOf(segSamples);
        voicedMs = 0;
        silenceMs = 0;
        candidateGapMs = 0;
        state = 'candidate';
        // fall through to candidate handling for this frame
      }

      if (state === 'candidate') {
        segFrames.push(copy);
        segSamples += n;
        if (rms > stopThreshold(zcr)) {
          voicedMs += frameMs;
          candidateGapMs = 0;
        } else {
          candidateGapMs += frameMs;
          if (candidateGapMs > onsetHangoverMs) {
            // A click or a cough, not speech: forget it (and let the noise floor learn from the quiet part).
            updateFloor(rms);
            const keep = segFrames.slice(-Math.ceil((preRollMs / 1000) * sampleRate / n));
            resetSegment();
            preRoll = keep;
            preRollSamples = keep.reduce((s, f) => s + f.length, 0);
            state = 'idle';
            return events;
          }
        }
        if (voicedMs >= minSpeechMs) {
          state = 'speech';
          silenceMs = candidateGapMs;
          events.push({ type: 'start', tMs: segStartT });
        } else {
          return events;
        }
        // The frame that confirmed the speech may itself already exceed the cap on pathological settings.
        if (msOf(segSamples) >= maxSegmentMs) events.push(...closeSegment(tMs, true));
        return events;
      }

      // state === 'speech'
      segFrames.push(copy);
      segSamples += n;
      if (rms > stopThreshold(zcr)) {
        silenceMs = 0;
      } else {
        silenceMs += frameMs;
      }
      if (silenceMs >= trailingSilenceMs) {
        events.push(...closeSegment(tMs, false));
      } else if (msOf(segSamples) >= maxSegmentMs) {
        events.push(...closeSegment(tMs, true));
      }
      return events;
    }
  };

  function pushPreRoll(frame: Float32Array) {
    preRoll.push(frame);
    preRollSamples += frame.length;
    const cap = Math.round((preRollMs / 1000) * sampleRate);
    while (preRoll.length > 1 && preRollSamples - preRoll[0].length >= cap) {
      preRollSamples -= preRoll[0].length;
      preRoll.shift();
    }
  }

  return vad;
}

// ── PCM helpers ──────────────────────────────────────────────────────────────

/**
 * Stateful area-averaging resampler for streaming audio (chunk boundaries are handled). Good enough for
 * speech: averaging over each output sample's input window acts as a cheap anti-alias filter when downsampling
 * (typically 44.1/48 kHz -> 16 kHz).
 */
export function createResampler(inRate: number, outRate: number) {
  const ratio = inRate / outRate;
  let carry = new Float32Array(0);
  let pos = 0; // read position (in input samples) of the next output window inside `carry`

  return {
    process(input: Float32Array): Float32Array {
      if (inRate === outRate) return input;
      const buf = new Float32Array(carry.length + input.length);
      buf.set(carry, 0);
      buf.set(input, carry.length);
      const out: number[] = [];
      while (pos + ratio <= buf.length + 1e-9) {
        const end = pos + ratio;
        let sum = 0;
        let weight = 0;
        for (let i = Math.floor(pos); i < Math.ceil(end) && i < buf.length; i++) {
          const w = Math.min(i + 1, end) - Math.max(i, pos);
          if (w <= 0) continue;
          sum += buf[i] * w;
          weight += w;
        }
        out.push(weight > 0 ? sum / weight : 0);
        pos = end;
      }
      const drop = Math.min(Math.floor(pos), buf.length);
      carry = buf.slice(drop);
      pos -= drop;
      return Float32Array.from(out);
    },
    reset() {
      carry = new Float32Array(0);
      pos = 0;
    }
  };
}

/** Re-chunks an arbitrary sample stream into fixed-size frames. */
export function createFramer(frameSize: number) {
  let pending = new Float32Array(0);
  return {
    push(samples: Float32Array): Float32Array[] {
      if (samples.length === 0) return [];
      const buf = new Float32Array(pending.length + samples.length);
      buf.set(pending, 0);
      buf.set(samples, pending.length);
      const frames: Float32Array[] = [];
      let off = 0;
      while (buf.length - off >= frameSize) {
        frames.push(buf.slice(off, off + frameSize));
        off += frameSize;
      }
      pending = buf.slice(off);
      return frames;
    },
    reset() {
      pending = new Float32Array(0);
    }
  };
}

/** Encodes mono Float32 PCM (-1..1, clipped) as a 16-bit little-endian PCM WAV file. */
export function encodeWav(samples: Float32Array, sampleRate = 16000): Uint8Array {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);
  let off = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, Number.isFinite(samples[i]) ? samples[i] : 0));
    view.setInt16(off, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
    off += 2;
  }
  return new Uint8Array(buffer);
}

/** Base64 of raw bytes without blowing the call stack on large inputs. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
}
