import { afterEach, describe, expect, it, vi } from 'vitest';
import { callVertex } from '../api/_lib/common';
import { noServerAiReply } from '../services/agentChat';
import { testAgentConnection } from '../services/agentConfig';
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

describe('when the website cannot answer', () => {
  it('says what to do instead of naming a server AI', () => {
    const reply = noServerAiReply(false);
    expect(reply).toContain('Pengaturan → Asisten AI');
    expect(reply).not.toContain('AI server');
  });
});

describe('testing a Claude key', () => {
  it('sends it in Claude\'s own header and reports a refused key', async () => {
    const send = vi.fn(async (_url: string, _init: any) => new Response('', { status: 401 }));
    vi.stubGlobal('fetch', send);
    const result = await testAgentConnection({ key: 'test-key', router: 'https://api.anthropic.com/v1', model: 'claude-haiku-5-5', providerName: 'Claude', isDefault: false });
    expect(result).toEqual({ ok: false, message: 'Kunci ditolak penyedia. Periksa lagi kuncinya.' });
    expect(send.mock.calls[0][0]).toBe('https://api.anthropic.com/v1/models');
    expect(send.mock.calls[0][1].headers).toMatchObject({ 'x-api-key': 'test-key', 'anthropic-dangerous-direct-browser-access': 'true' });
  });
});
