/**
 * Event guard: a per-canvas re-entrancy counter that marks "programmatic" canvas changes.
 *
 * Reconciling placeholders, `loadFromJSON` during undo / page switches and remote scene loads all fire fabric events
 * (`object:added`, `object:removed`, ...). Handlers that persist, record history or write back to the store call
 * `isSilenced(canvas)` and bail out, so programmatic changes never echo into the store or the undo stack.
 * A counter (not a boolean, not a timer) makes nested / overlapping guarded sections safe.
 */
const depths = new WeakMap<object, number>();

/** Enter a guarded section; the returned function leaves it (idempotent). */
export const beginSilent = (canvas: object): (() => void) => {
  depths.set(canvas, (depths.get(canvas) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    depths.set(canvas, Math.max(0, (depths.get(canvas) ?? 1) - 1));
  };
};

/** Run `fn` with the guard held (released even if it throws). */
export const withoutEvents = <T>(canvas: object, fn: () => T): T => {
  const end = beginSilent(canvas);
  try {
    return fn();
  } finally {
    end();
  }
};

export const isSilenced = (canvas: object): boolean => (depths.get(canvas) ?? 0) > 0;
