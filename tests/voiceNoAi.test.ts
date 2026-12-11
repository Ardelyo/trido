import { describe, it, expect, vi } from 'vitest';

vi.mock('../services/agentConfig', () => ({
  DEFAULT_AI_PATH: '/api/agent/v1',
  probeDefaultAi: vi.fn(async () => false),
  resolveAgentSetup: () => null,
}));

import { interpretCommand } from '../services/voiceInterpret';

describe('a spoken request when no AI is set up', () => {
  it('goes to the Asisten, which says what is missing, instead of "not understood"', async () => {
    expect(await interpretCommand('kasih contoh soal pecahan', [])).toEqual({ kind: 'content' });
  });
});
