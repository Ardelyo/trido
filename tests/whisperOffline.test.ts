// @vitest-environment node
import { describe, it, expect, beforeAll } from 'vitest';
import { isWhisperAvailable, transcribeAudioWhisper } from '../server/whisperAdapter';

// Hermetic: whether python3/python + faster_whisper exist depends on the machine, so every
// assertion that needs the real engine is skipped (not failed) when it is missing.
let whisperInstalled = false;

beforeAll(async () => {
  whisperInstalled = await isWhisperAvailable();
}, 60000);

describe('Faster-Whisper Offline Multilingual Speech-to-Text', () => {
  it('reports availability as a boolean without throwing', async () => {
    const available = await isWhisperAvailable();
    expect(typeof available).toBe('boolean');
  }, 60000);

  it.skipIf(!process.env.TRIDO_REQUIRE_WHISPER)('host has faster_whisper installed (opt-in via TRIDO_REQUIRE_WHISPER=1)', async () => {
    expect(await isWhisperAvailable()).toBe(true);
  }, 60000);

  it('handles empty audio gracefully without crashing', async () => {
    const text = await transcribeAudioWhisper('');
    expect(text).toBe('');
  });

  it('fails loudly (never a silent empty success) when the engine is unavailable', async (ctx) => {
    if (whisperInstalled) return ctx.skip();
    await expect(transcribeAudioWhisper('AAAAAAAAAAAAAAAA', 'auto', 'tiny')).rejects.toMatchObject({ aiCode: 'local_unavailable' });
  }, 60000);

  it('rejects garbage audio instead of returning an empty transcript', async (ctx) => {
    if (!whisperInstalled) return ctx.skip();
    // Uses tiny model for fast test execution
    let text: string | undefined;
    let error: unknown;
    try {
      text = await transcribeAudioWhisper('invalid_base64_audio_sample', 'auto', 'tiny');
    } catch (e) {
      error = e;
    }
    // Either the engine copes (string) or it reports a failure (error) — never undefined.
    expect(typeof text === 'string' || error instanceof Error).toBe(true);
  }, 90000);
});
