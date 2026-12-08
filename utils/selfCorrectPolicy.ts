/**
 * Loop guard for the board self-correction turn. Pure functions only (no store, no DOM, no network) so the
 * rules can be unit-tested; `hooks/useGeminiBrain.ts` wires them to the store and the AI service.
 *
 * Rules:
 *  - never loop when the user aborted;
 *  - at most `SELF_CORRECT_MAX_ITERATIONS` (2) corrective requests per user prompt;
 *  - only act on problems the allowed tools can fix (moving / resizing existing content), never on render errors;
 *  - only when the AI turn created something (no new content => nothing of the AI's to tidy);
 *  - stop when a correction did not change the problem set (no progress);
 *  - localStorage opt-out: `trido_selfcorrect=0`.
 */
import { CONFIG } from '../constants';
import { issueSignature } from './boardObserver';
import type { BoardIssue } from './boardObserver';

export const SELF_CORRECT_MAX_ITERATIONS = CONFIG.ai.selfCorrect.maxIterations;
/** Upper bound for "wait until the board stopped changing" before observing. */
export const SELF_CORRECT_WAIT_MAX_MS = CONFIG.ai.selfCorrect.waitMaxMs;
/** Extra pause after the action queue drains so async widgets (Mermaid/Markmap) can paint before we look. */
export const SELF_CORRECT_SETTLE_MS = CONFIG.ai.selfCorrect.settleMs;
export const SELF_CORRECT_INTENT = 'self_correct';
export const SELF_CORRECT_STATUS_TEXT = 'Merapikan tata letak…';
export const SELF_CORRECT_STORAGE_KEY = 'trido_selfcorrect';

/** Kinds the self-correction toolset (drag / resize / reorganize / relayout / pan) can actually repair. */
const FIXABLE_KINDS: ReadonlySet<BoardIssue['kind']> = new Set(['overlap', 'off_viewport', 'clipped', 'too_small']);

export const isActionableIssue = (issue: BoardIssue): boolean =>
  FIXABLE_KINDS.has(issue.kind) && issue.severity !== 'low';

export type SelfCorrectReason =
  | 'ok'
  | 'disabled'
  | 'aborted'
  | 'max_iterations'
  | 'no_new_content'
  | 'no_actionable_issues'
  | 'no_progress'
  | 'not_applicable_intent';

export interface SelfCorrectInput {
  enabled: boolean;
  /** The user aborted (cancel button / abort controller). */
  aborted: boolean;
  /** Corrective requests already sent for this user prompt (0 before the first). */
  iteration: number;
  maxIterations?: number;
  /** Items (canvas objects + widgets) that did not exist before this user prompt. */
  newItemCount: number;
  issues: BoardIssue[];
  /** Signature of the actionable issues seen before the previous correction (see `issueSignature`). */
  previousSignature?: string | null;
  /** The classified user intent; pure questions do not trigger layout repair. */
  userIntent?: string;
}

export interface SelfCorrectDecision {
  run: boolean;
  reason: SelfCorrectReason;
  actionable: BoardIssue[];
  signature: string;
}

export const decideSelfCorrect = (input: SelfCorrectInput): SelfCorrectDecision => {
  const actionable = input.issues.filter(isActionableIssue);
  const signature = issueSignature(actionable);
  const deny = (reason: SelfCorrectReason): SelfCorrectDecision => ({ run: false, reason, actionable, signature });
  const max = input.maxIterations ?? SELF_CORRECT_MAX_ITERATIONS;

  if (!input.enabled) return deny('disabled');
  if (input.aborted) return deny('aborted');
  if (input.iteration >= max) return deny('max_iterations');
  if (input.userIntent === 'question') return deny('not_applicable_intent');
  if (input.newItemCount <= 0) return deny('no_new_content');
  if (actionable.length === 0) return deny('no_actionable_issues');
  if (input.previousSignature && input.previousSignature === signature) return deny('no_progress');
  return { run: true, reason: 'ok', actionable, signature };
};

type StorageLike = { getItem: (key: string) => string | null } | null | undefined;

const defaultStorage = (): StorageLike => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
};

/** Self-correction is ON unless `localStorage.trido_selfcorrect === '0'`. */
export const isSelfCorrectEnabled = (storage: StorageLike = defaultStorage()): boolean => {
  try {
    return storage?.getItem(SELF_CORRECT_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
};

export type WaitResult = 'idle' | 'timeout' | 'aborted';

/**
 * Resolves once `isIdle()` is true (checked now and after every `subscribe` notification), or after `maxMs`,
 * or when `signal` aborts. Bounded: it can never hang.
 */
export const waitForIdle = (
  isIdle: () => boolean,
  subscribe: (listener: () => void) => () => void,
  opts: { maxMs?: number; signal?: AbortSignal } = {}
): Promise<WaitResult> => {
  const maxMs = opts.maxMs ?? SELF_CORRECT_WAIT_MAX_MS;
  return new Promise<WaitResult>(resolve => {
    if (opts.signal?.aborted) return resolve('aborted');
    if (isIdle()) return resolve('idle');
    let done = false;
    let unsubscribe: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (result: WaitResult) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      try { unsubscribe?.(); } catch { /* ignore */ }
      opts.signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };
    const onAbort = () => finish('aborted');
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => finish('timeout'), maxMs);
    unsubscribe = subscribe(() => {
      if (isIdle()) finish('idle');
    });
    // The subscription may have been established after the state already settled.
    if (isIdle()) finish('idle');
  });
};

/** Prompt of the corrective request (the board data travels in `boardObservation`). */
export const buildSelfCorrectPrompt = (): string =>
  'Perbaiki tata letak papan tulis sesuai pengamatan (objek bertumpuk, terpotong, atau di luar layar). Jangan membuat konten baru.';
