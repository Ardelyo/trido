import { describe, it, expect, vi } from 'vitest';

const { setup } = vi.hoisted(() => ({ setup: { value: null as any } }));
vi.mock('../services/agentConfig', () => ({
  DEFAULT_AI_PATH: '/api/agent/v1',
  probeDefaultAi: vi.fn(async () => false),
  resolveAgentSetup: () => setup.value,
}));

import { interpretCommand } from '../services/voiceInterpret';

describe('the quick check with the teacher\'s own Claude key', () => {
  it('tells Claude the call comes from a browser, or the browser blocks it', async () => {
    setup.value = { key: 'k', router: 'https://api.anthropic.com/v1', model: 'm', isDefault: false };
    const fetchMock = vi.fn(async () => ({ ok: false }) as Response);
    vi.stubGlobal('fetch', fetchMock);
    await interpretCommand('geser itu', []);
    expect((fetchMock.mock.calls[0] as any)[1].headers['anthropic-dangerous-direct-browser-access']).toBe('true');
    vi.unstubAllGlobals();
    setup.value = null;
  });
});

describe('a spoken request when no AI is set up', () => {
  it('goes to the Asisten, which says what is missing, instead of "not understood"', async () => {
    expect(await interpretCommand('kasih contoh soal pecahan', [])).toEqual({ kind: 'content' });
  });
});
