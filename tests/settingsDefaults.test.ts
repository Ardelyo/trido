import { afterEach, describe, expect, it, vi } from 'vitest';
import { callVertex } from '../api/_lib/common';
import { getInitialTranscribeMode } from '../store';

const visit = (hostname: string) => {
  vi.stubGlobal('location', { ...window.location, hostname, host: hostname });
  (window as any).webkitSpeechRecognition = class {};
};

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  delete (window as any).webkitSpeechRecognition;
});

describe('microphone mode', () => {
  it('moves a saved on-device choice to the browser on the public website only', () => {
    localStorage.setItem('trido_transcribe_mode', 'faster_whisper');
    visit('trido.vercel.app');
    expect(getInitialTranscribeMode()).toBe('webspeech');
    visit('localhost');
    expect(getInitialTranscribeMode()).toBe('faster_whisper');
  });
});

describe('Vertex on the public site', () => {
  it('sends nothing unless switched on', async () => {
    const send = vi.fn();
    vi.stubGlobal('fetch', send);
    await expect(callVertex('gemini-3.8-flash', {})).rejects.toMatchObject({ status: 503 });
    expect(send).not.toHaveBeenCalled();
  });
});
