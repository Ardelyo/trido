import { describe, it, expect } from 'vitest';
import { parseTimerConfig, computeTimeLeft, hasExpired, computeElapsedSeconds } from '../utils/timerMath';

describe('timerMath', () => {
  it('computes time left from an end timestamp', () => {
    expect(computeTimeLeft(10_000, 0)).toBe(10);
    expect(computeTimeLeft(10_000, 9_001)).toBe(1);
    expect(computeTimeLeft(10_000, 10_000)).toBe(0);
    expect(computeTimeLeft(10_000, 99_999)).toBe(0);
  });

  it('expires exactly at endAt', () => {
    expect(hasExpired(1000, 999)).toBe(false);
    expect(hasExpired(1000, 1000)).toBe(true);
  });

  it('is immune to throttled ticks (drift)', () => {
    // a background tab only ticks after 30s: remaining must still be exact
    expect(computeTimeLeft(300_000, 30_000)).toBe(270);
  });

  it('stopwatch accumulates across pauses', () => {
    expect(computeElapsedSeconds(5_000, 100_000, 102_500)).toBe(7);
  });

  it('parses configs defensively', () => {
    expect(parseTimerConfig(undefined)).toEqual({});
    expect(parseTimerConfig('{bad json')).toEqual({});
    expect(parseTimerConfig(null)).toEqual({});
    expect(parseTimerConfig('{"seconds":120,"mode":"TIMER"}')).toEqual({ seconds: 120, mode: 'TIMER' });
    expect(parseTimerConfig({ seconds: -5, mode: 'NOPE', isRunning: true })).toEqual({ isActive: true });
  });
});
