import type React from 'react';

/** Roving-tabindex arrow-key navigation for a horizontal `role="tablist"` (Left/Right/Home/End). */
export const tabKeys =
  <T extends string>(order: readonly T[], current: string, set: (v: T) => void) =>
  (e: React.KeyboardEvent<HTMLElement>) => {
    const i = order.indexOf(current as T);
    let next = -1;
    if (e.key === 'ArrowRight') next = (i + 1) % order.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + order.length) % order.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = order.length - 1;
    if (next < 0) return;
    e.preventDefault();
    set(order[next]);
    const tablist = e.currentTarget.closest('[role="tablist"]');
    requestAnimationFrame(() => tablist?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus());
  };
