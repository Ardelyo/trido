import { describe, expect, it } from 'vitest';
import { agentIsActive, deriveAiStatus, type AiStatusInput } from '../services/aiStatus';
import type { ResolvedAgentSetup } from '../services/agentConfig';

const defaultAgent: ResolvedAgentSetup = { key: '', router: 'https://x/api/agent/v1', model: '', providerName: 'AI Trido', isDefault: true };
const keyAgent: ResolvedAgentSetup = { key: 'k', router: 'https://g', model: 'm', providerName: 'Google Gemini', isDefault: false };

const base = (over: Partial<AiStatusInput> = {}): AiStatusInput => ({
  server: { mode: 'unavailable' },
  aiPreference: 'auto',
  isOnline: true,
  agent: null,
  ...over,
});

describe('one AI status for the whole app', () => {
  it('is ready through the agent team even when the server AI is unavailable (the old contradiction)', () => {
    const s = deriveAiStatus(base({ agent: defaultAgent }));
    expect(s.ready).toBe(true);
    expect(s.mode).toBe('agent');
    expect(s.text).toContain('AI Trido');
    expect(s.text).not.toMatch(/tidak tersedia/i);
  });

  it('says AI is not ready, with a way to fix it, when nothing is connected', () => {
    const s = deriveAiStatus(base());
    expect(s.ready).toBe(false);
    expect(s.action).toBe('OPEN_SETTINGS');
    expect(s.detail).toMatch(/Pengaturan/);
  });

  it('names the teacher\'s own key provider', () => {
    const s = deriveAiStatus(base({ agent: keyAgent }));
    expect(s.text).toBe('Agen Kelas · Google Gemini');
    expect(s.detail).toMatch(/kunci Anda/);
  });

  it('prefers the offline Ollama choice over the agent team', () => {
    const s = deriveAiStatus(base({ agent: defaultAgent, aiPreference: 'ollama', selectedOllamaModel: 'trido-model:latest' }));
    expect(s.mode).toBe('ollama');
    expect(s.ready).toBe(true);
    expect(agentIsActive(defaultAgent, 'ollama', true)).toBe(false);
  });

  it('is honest when offline: board still works, AI does not', () => {
    const s = deriveAiStatus(base({ agent: defaultAgent, isOnline: false }));
    expect(s.ready).toBe(false);
    expect(s.text).toMatch(/internet/i);
    expect(agentIsActive(defaultAgent, 'auto', false)).toBe(false);
  });

  it('uses the offline model when the internet is down but Ollama is ready', () => {
    const s = deriveAiStatus(base({ isOnline: false, server: { mode: 'unavailable', ollamaOnline: true, ollamaHasModel: true } }));
    expect(s.mode).toBe('ollama');
    expect(s.ready).toBe(true);
  });

  it('reports server Gemini and Vertex plainly, fixing the legacy model name', () => {
    expect(deriveAiStatus(base({ server: { mode: 'gemini', model: 'gemini-3.7-flash' } })).detail).toContain('gemini-3.8-flash');
    expect(deriveAiStatus(base({ server: { mode: 'vertex', model: 'gemini-3.8-flash' } })).text).toBe('AI siap · Vertex');
  });

  it('asks to download the local model when Ollama runs without one', () => {
    const s = deriveAiStatus(base({ server: { mode: 'unavailable', ollamaOnline: true, ollamaHasModel: false } }));
    expect(s.action).toBe('PULL_MODEL');
  });

  it('never uses off-brand purple', () => {
    for (const mode of ['gemini', 'vertex', 'unavailable'] as const) {
      const s = deriveAiStatus(base({ server: { mode } }));
      expect(`${s.color} ${s.dot}`).not.toMatch(/purple|violet|indigo/);
    }
  });
});
