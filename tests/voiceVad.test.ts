import { describe, it, expect } from 'vitest';
import {
  createVad, createFramer, createResampler, encodeWav, frameRms, zeroCrossingRate, bytesToBase64, type VadEvent
} from '../utils/vad';

const RATE = 16000;
const FRAME = 320; // 20 ms

/** Deterministic PRNG so the noise is reproducible. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

function noise(ms: number, amp: number, seed = 1): Float32Array {
  const r = rng(seed);
  const out = new Float32Array(Math.round((ms / 1000) * RATE));
  for (let i = 0; i < out.length; i++) out[i] = (r() * 2 - 1) * amp;
  return out;
}

/** A voiced-like burst: a few harmonics with a slow amplitude wobble, plus optional background noise. */
function speech(ms: number, amp: number, noiseAmp = 0, seed = 7): Float32Array {
  const n = Math.round((ms / 1000) * RATE);
  const out = new Float32Array(n);
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const env = 0.75 + 0.25 * Math.sin(2 * Math.PI * 4 * t);
    const v = Math.sin(2 * Math.PI * 180 * t) + 0.5 * Math.sin(2 * Math.PI * 360 * t) + 0.25 * Math.sin(2 * Math.PI * 900 * t);
    out[i] = (amp * env * v) / 1.75 + (r() * 2 - 1) * noiseAmp;
  }
  return out;
}

function cat(...parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

function run(signal: Float32Array, opts?: Parameters<typeof createVad>[0], vad = createVad({ sampleRate: RATE, ...opts })) {
  const events: VadEvent[] = [];
  let t = 0;
  for (let off = 0; off + FRAME <= signal.length; off += FRAME) {
    t += 20;
    events.push(...vad.push(signal.subarray(off, off + FRAME), t));
  }
  return { events, vad };
}

const ends = (events: VadEvent[]) => events.filter((e): e is Extract<VadEvent, { type: 'end' }> => e.type === 'end');
const starts = (events: VadEvent[]) => events.filter((e) => e.type === 'start');

describe('VAD: energy + zero-crossing detector', () => {
  it('emits nothing for digital silence or faint room noise', () => {
    expect(run(new Float32Array(RATE * 3)).events).toEqual([]);
    expect(run(noise(3000, 0.004)).events).toEqual([]);
  });

  it('detects a speech burst: one start, one end, with pre-roll and a trimmed tail', () => {
    const sig = cat(noise(800, 0.004), speech(1200, 0.3, 0.004), noise(1500, 0.004, 9));
    const { events } = run(sig);
    expect(starts(events)).toHaveLength(1);
    const e = ends(events);
    expect(e).toHaveLength(1);
    expect(e[0].forced).toBe(false);
    // ~1200 ms of speech + up to 300 ms pre-roll + <= 200 ms kept tail
    expect(e[0].durationMs).toBeGreaterThanOrEqual(1200);
    expect(e[0].durationMs).toBeLessThanOrEqual(1200 + 300 + 220);
    expect(e[0].segment.length).toBe(Math.round((e[0].durationMs / 1000) * RATE));
    // the burst must dominate the segment energy
    expect(frameRms(e[0].segment)).toBeGreaterThan(0.05);
  });

  it('ignores bursts shorter than the minimum speech duration (clicks, coughs)', () => {
    const sig = cat(noise(600, 0.004), speech(120, 0.5), noise(2000, 0.004, 3));
    expect(run(sig).events).toEqual([]);
  });

  it('keeps very quiet speech (a teacher far from the mic) above a quiet room', () => {
    const sig = cat(noise(800, 0.001), speech(1000, 0.04, 0.001), noise(1500, 0.001, 4));
    const { events } = run(sig);
    expect(starts(events)).toHaveLength(1);
    expect(ends(events)).toHaveLength(1);
  });

  it('handles hard-clipped signals without NaN or runaway state', () => {
    const loud = speech(1000, 4); // way past full scale
    for (let i = 0; i < loud.length; i++) loud[i] = Math.max(-1, Math.min(1, loud[i]));
    const { events, vad } = run(cat(noise(600, 0.004), loud, noise(1500, 0.004, 5)));
    expect(ends(events)).toHaveLength(1);
    expect(Number.isFinite(vad.noiseFloor)).toBe(true);
    expect(vad.noiseFloor).toBeLessThan(0.05);
  });

  it('adapts to steady loud noise: it is learned as the floor instead of being treated as speech', () => {
    const hum = noise(6000, 0.05, 11);
    const { events } = run(hum);
    expect(events).toEqual([]);
    // ...but speech clearly above that noise is still found
    const sig = cat(hum, speech(1200, 0.6, 0.05), noise(1500, 0.05, 12));
    expect(ends(run(sig).events)).toHaveLength(1);
  });

  it('does not let speech raise the noise floor (it adapts up only slowly while idle)', () => {
    const { vad } = run(cat(noise(600, 0.004), speech(1500, 0.3, 0.004)));
    expect(vad.noiseFloor).toBeLessThan(0.01);
  });

  it('uses hysteresis: a dip between the stop and start thresholds does not split the segment', () => {
    // Loud - quieter-but-still-speech (above stop threshold, below start threshold) - loud again.
    const sig = cat(
      noise(800, 0.004), speech(500, 0.4, 0.004), speech(500, 0.04, 0.004, 3), speech(500, 0.4, 0.004, 5), noise(1500, 0.004, 6)
    );
    const { events } = run(sig);
    expect(ends(events)).toHaveLength(1);
    expect(ends(events)[0].durationMs).toBeGreaterThan(1500);
  });

  it('splits two utterances separated by more than the trailing silence', () => {
    const sig = cat(noise(600, 0.004), speech(700, 0.3, 0.004), noise(1000, 0.004, 2), speech(700, 0.3, 0.004, 5), noise(1200, 0.004, 3));
    expect(ends(run(sig).events)).toHaveLength(2);
  });

  it('merges words separated by a pause shorter than the trailing silence', () => {
    const sig = cat(noise(600, 0.004), speech(500, 0.3, 0.004), noise(350, 0.004, 2), speech(500, 0.3, 0.004, 5), noise(1200, 0.004, 3));
    expect(ends(run(sig).events)).toHaveLength(1);
  });

  it('force-closes a segment at the maximum length and keeps listening', () => {
    const sig = cat(noise(600, 0.004), speech(11000, 0.3, 0.004), noise(1500, 0.004, 3));
    const e = ends(run(sig).events);
    expect(e.length).toBeGreaterThanOrEqual(2);
    expect(e[0].forced).toBe(true);
    expect(e[0].durationMs).toBeLessThanOrEqual(8000 + 20);
    expect(e[e.length - 1].forced).toBe(false);
  });

  it('copies frames: reusing the caller buffer does not corrupt the segment', () => {
    const vad = createVad({ sampleRate: RATE });
    const shared = new Float32Array(FRAME);
    const sig = cat(noise(600, 0.004), speech(800, 0.3), noise(1500, 0.004, 3));
    const events: VadEvent[] = [];
    let t = 0;
    for (let off = 0; off + FRAME <= sig.length; off += FRAME) {
      shared.set(sig.subarray(off, off + FRAME));
      events.push(...vad.push(shared, (t += 20)));
    }
    const seg = ends(events)[0].segment;
    expect(frameRms(seg)).toBeGreaterThan(0.05);
  });

  it('flush() closes an open segment, reset() forgets state', () => {
    const vad = createVad({ sampleRate: RATE });
    const { events } = run(cat(noise(600, 0.004), speech(900, 0.3)), undefined, vad);
    expect(starts(events)).toHaveLength(1);
    expect(vad.state).toBe('speech');
    const flushed = vad.flush(5000);
    expect(ends(flushed)).toHaveLength(1);
    expect(ends(flushed)[0].forced).toBe(true);
    expect(vad.flush()).toEqual([]);
    vad.reset();
    expect(vad.state).toBe('calibrating');
  });

  it('measures rms and zero-crossing rate', () => {
    expect(frameRms(new Float32Array(0))).toBe(0);
    const sine = speech(100, 0.5);
    expect(frameRms(sine)).toBeGreaterThan(0.05);
    const hiss = noise(100, 0.5);
    expect(zeroCrossingRate(hiss)).toBeGreaterThan(0.4);
    expect(zeroCrossingRate(new Float32Array(FRAME).fill(0.2))).toBe(0);
  });
});

describe('PCM helpers', () => {
  it('encodes a valid 16-bit mono WAV and clips out-of-range samples', () => {
    const wav = encodeWav(new Float32Array([0, 0.5, -0.5, 2, -2, NaN]), 16000);
    const dv = new DataView(wav.buffer);
    const str = (o: number, n: number) => String.fromCharCode(...wav.subarray(o, o + n));
    expect(str(0, 4)).toBe('RIFF');
    expect(str(8, 4)).toBe('WAVE');
    expect(str(36, 4)).toBe('data');
    expect(dv.getUint16(20, true)).toBe(1); // PCM
    expect(dv.getUint16(22, true)).toBe(1); // mono
    expect(dv.getUint32(24, true)).toBe(16000);
    expect(dv.getUint16(34, true)).toBe(16);
    expect(dv.getUint32(40, true)).toBe(12);
    expect(wav.length).toBe(44 + 12);
    expect(dv.getInt16(46, true)).toBeGreaterThan(16000); // 0.5
    expect(dv.getInt16(50, true)).toBe(32767); // 2 -> clipped
    expect(dv.getInt16(52, true)).toBe(-32768); // -2 -> clipped
    expect(dv.getInt16(54, true)).toBe(0); // NaN -> 0
  });

  it('base64-encodes large buffers without overflowing the stack', () => {
    const bytes = new Uint8Array(300_000).fill(65);
    expect(bytesToBase64(bytes).length).toBe(400_000);
    expect(bytesToBase64(new Uint8Array([72, 105]))).toBe('SGk=');
  });

  it('resamples 48 kHz to 16 kHz across chunk boundaries with the right length and level', () => {
    const inRate = 48000;
    const n = inRate; // 1 s
    const input = new Float32Array(n);
    for (let i = 0; i < n; i++) input[i] = 0.5 * Math.sin((2 * Math.PI * 300 * i) / inRate);
    const rs = createResampler(inRate, 16000);
    const parts: Float32Array[] = [];
    for (let off = 0; off < n; off += 1000) parts.push(rs.process(input.subarray(off, Math.min(n, off + 1000))));
    const out = cat(...parts);
    expect(Math.abs(out.length - 16000)).toBeLessThanOrEqual(2);
    expect(frameRms(out)).toBeGreaterThan(0.3);
    expect(frameRms(out)).toBeLessThan(0.4); // 0.5/sqrt(2) = 0.354
  });

  it('resamples 44.1 kHz (non-integer ratio)', () => {
    const rs = createResampler(44100, 16000);
    const out = rs.process(new Float32Array(44100).fill(0.25));
    expect(Math.abs(out.length - 16000)).toBeLessThanOrEqual(2);
    expect(out[100]).toBeCloseTo(0.25, 5);
  });

  it('passes samples through when rates match, and the framer re-chunks exactly', () => {
    const x = new Float32Array([1, 2, 3]);
    expect(createResampler(16000, 16000).process(x)).toBe(x);
    const f = createFramer(4);
    expect(f.push(new Float32Array([1, 2, 3])).length).toBe(0);
    const frames = f.push(new Float32Array([4, 5, 6, 7, 8, 9]));
    expect(frames.map((a) => Array.from(a))).toEqual([[1, 2, 3, 4], [5, 6, 7, 8]]);
  });
});
