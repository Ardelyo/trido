/** Pure helpers for the Timer widget (end-timestamp based so it never drifts or skips the alarm). */

export type TimerMode = 'TIMER' | 'STOPWATCH' | 'CLOCK' | 'ALARM';

export interface TimerConfig {
  mode?: TimerMode;
  seconds?: number;
  isActive?: boolean;
  alarmAt?: string;
  isVisualPie?: boolean;
}

const MODES: TimerMode[] = ['TIMER', 'STOPWATCH', 'CLOCK', 'ALARM'];

/** Tolerant config parse: accepts objects, JSON strings, undefined and garbage without throwing. */
export function parseTimerConfig(config: unknown): TimerConfig {
  let raw: unknown = config;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { return {}; }
  }
  if (!raw || typeof raw !== 'object') return {};
  const c = raw as Record<string, unknown>;
  const out: TimerConfig = {};
  if (typeof c.mode === 'string' && (MODES as string[]).includes(c.mode)) out.mode = c.mode as TimerMode;
  if (typeof c.seconds === 'number' && Number.isFinite(c.seconds) && c.seconds > 0) out.seconds = Math.floor(c.seconds);
  if (typeof c.isActive === 'boolean') out.isActive = c.isActive;
  else if (typeof c.isRunning === 'boolean') out.isActive = c.isRunning;
  if (typeof c.alarmAt === 'string' && c.alarmAt) out.alarmAt = c.alarmAt;
  if (typeof c.isVisualPie === 'boolean') out.isVisualPie = c.isVisualPie;
  return out;
}

/** Whole seconds left until `endAt` (rounded up so 0 is only shown once the time is really up). */
export function computeTimeLeft(endAt: number, now: number): number {
  return Math.max(0, Math.ceil((endAt - now) / 1000));
}

export function hasExpired(endAt: number, now: number): boolean {
  return now >= endAt;
}

/** Elapsed whole seconds for a stopwatch that had `baseMs` accumulated before it was (re)started at `startedAt`. */
export function computeElapsedSeconds(baseMs: number, startedAt: number, now: number): number {
  return Math.max(0, Math.floor((baseMs + (now - startedAt)) / 1000));
}
