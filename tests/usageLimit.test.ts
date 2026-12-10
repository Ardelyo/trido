// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { checkUsage, resetUsageLimits, USAGE_LIMITS } from '../server/usageLimit';
import { consentRequest } from '../services/agentRuntime';

const request = (headers: Record<string, string> = {}) => ({ headers: { host: 'trido.vercel.app', 'x-forwarded-for': '203.0.113.7', ...headers } });

describe('budgets for the server AI routes', () => {
  beforeEach(() => resetUsageLimits());

  it('lets the site itself through and refuses another website', () => {
    expect(checkUsage(request({ origin: 'https://trido.vercel.app' }), 'generate')).toBeNull();
    expect(checkUsage(request({ origin: 'https://other.example' }), 'generate')?.status).toBe(403);
  });

  it('stops one address after its per-minute budget, even without an Origin header', () => {
    for (let i = 0; i < USAGE_LIMITS.generate.perMinute; i++) expect(checkUsage(request(), 'generate', 1_000)).toBeNull();
    const refused = checkUsage(request(), 'generate', 1_000);
    expect(refused?.status).toBe(429);
    expect(refused?.retryAfter).toBeGreaterThan(0);
    // Transcription has its own budget, and another address is not affected.
    expect(checkUsage(request(), 'transcribe', 1_000)).toBeNull();
    expect(checkUsage(request({ 'x-forwarded-for': '198.51.100.2' }), 'generate', 1_000)).toBeNull();
  });
});

describe('the card shown before another site is contacted', () => {
  it('names the destination and shows the words that will be sent', () => {
    const card = consentRequest({ peerLabel: 'VoiceLoom', peerOrigin: 'linhnguyen-gt.github.io', requestText: 'Siklus air' });
    expect(card.message).toContain('VoiceLoom');
    expect(card.details).toEqual([['Situs', 'linhnguyen-gt.github.io'], ['Yang dikirim', 'Siklus air']]);
  });
});
