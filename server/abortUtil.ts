/**
 * Small helpers to combine a hard timeout with an optional caller signal
 * (e.g. "client disconnected") into one AbortSignal.
 */

export const combineSignals = (timeoutMs: number, ...signals: Array<AbortSignal | undefined | null>): AbortSignal => {
  const list: AbortSignal[] = [AbortSignal.timeout(timeoutMs)];
  for (const s of signals) if (s) list.push(s);
  if (list.length === 1) return list[0];
  const anyFn = (AbortSignal as any).any as ((s: AbortSignal[]) => AbortSignal) | undefined;
  if (typeof anyFn === 'function') return anyFn.call(AbortSignal, list);

  // Fallback for runtimes without AbortSignal.any
  const controller = new AbortController();
  const abort = (reason?: unknown) => { if (!controller.signal.aborted) controller.abort(reason); };
  for (const s of list) {
    if (s.aborted) { abort(s.reason); break; }
    s.addEventListener('abort', () => abort(s.reason), { once: true });
  }
  return controller.signal;
};

/** True for the errors produced by an aborted/timed out fetch or SDK call. */
export const isAbortError = (err: any): boolean =>
  err?.name === 'AbortError' || err?.name === 'TimeoutError' || err?.code === 20 || err?.code === 23;
