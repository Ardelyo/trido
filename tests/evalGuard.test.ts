/** Rules for automated model calls: they must never be able to take down the published site. */
import { describe, expect, it } from 'vitest';
import { createGuard, providerRefused } from '../scripts/evalGuard';

const guard = (over: Partial<Parameters<typeof createGuard>[0]> = {}) =>
  createGuard({ project: 'test-project', liveProject: 'live-project', maxCalls: 100, minGapMs: 0, ...over });

const answer = (status: number, sent: number[]) => async () => { sent.push(status); return status; };

describe('eval guard', () => {
  it('refuses the project the live site uses', () => {
    expect(() => guard({ project: 'live-project' })).toThrow(/live site/);
  });

  it('sends nothing more after one 401 or 403', async () => {
    for (const status of [401, 403]) {
      const g = guard();
      const sent: number[] = [];
      await g.run(answer(status, sent));
      expect(await g.run(answer(200, sent))).toMatch(/stopped/i);
      expect(sent).toEqual([status]);
    }
  });

  it('stops after three "too many requests" in a row, but not when one succeeds between', async () => {
    const g = guard();
    const sent: number[] = [];
    for (const status of [429, 429, 200, 429, 429, 429]) await g.run(answer(status, sent));
    expect(sent).toHaveLength(6);
    expect(await g.run(answer(200, sent))).toMatch(/stopped/i);
    expect(sent).toHaveLength(6);
  });

  it('stops at the call limit', async () => {
    const g = guard({ maxCalls: 2 });
    const sent: number[] = [];
    for (let i = 0; i < 4; i++) await g.run(answer(200, sent));
    expect(sent).toHaveLength(2);
  });

  it('keeps one call in flight at a time', async () => {
    const g = guard();
    let inFlight = 0;
    let most = 0;
    const slow = async () => {
      most = Math.max(most, ++inFlight);
      await new Promise((done) => setTimeout(done, 5));
      inFlight--;
      return 200;
    };
    await Promise.all([g.run(slow), g.run(slow), g.run(slow)]);
    expect(most).toBe(1);
  });

  it('recognises a refusal in an evaluation result', () => {
    expect(providerRefused('The AI provider at 127.0.0.1 refused the request (HTTP 403).')).toBe(true);
    expect(providerRefused('Kuis hanya berisi tiga soal.')).toBe(false);
    expect(providerRefused(undefined)).toBe(false);
  });
});
