import { useEffect, useRef, type RefObject } from 'react';

/** Everything a keyboard user can land on with Tab. */
export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(',');

const isVisible = (el: HTMLElement): boolean => {
  if (el.getAttribute('aria-hidden') === 'true') return false;
  if (el.tabIndex < 0) return false; // roving-tabindex members / programmatic-only focus targets are not Tab stops
  if (el.closest('[inert]')) return false;
  // jsdom has no layout, so only treat explicit hiding as invisible.
  const style = el.ownerDocument.defaultView?.getComputedStyle(el);
  return !(style && (style.display === 'none' || style.visibility === 'hidden'));
};

export const getFocusable = (root: HTMLElement | null): HTMLElement[] =>
  root ? Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isVisible) : [];

/** Open traps, innermost last: only the top one reacts to Tab/Escape so stacked dialogs behave. */
const trapStack: symbol[] = [];

export interface FocusTrapOptions {
  /** Called when Escape is pressed while this trap is the innermost one. Omit to leave Escape alone. */
  onEscape?: () => void;
  /** CSS selector (inside the container) for the element that should receive focus first. */
  initialFocus?: string;
  /** Return focus to the previously focused element when the trap deactivates (default true). */
  restoreFocus?: boolean;
}

/**
 * Keyboard focus management for dialogs / drawers.
 *
 *  - on activation remembers the opener and moves focus inside (`[data-autofocus]`, `options.initialFocus`,
 *    else the first focusable control, else the container itself which should carry `tabIndex={-1}`);
 *  - keeps Tab / Shift+Tab inside the container (no keyboard trap: Escape always leaves, see `onEscape`);
 *  - restores focus to the opener on deactivation.
 */
export function useFocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  active: boolean,
  options: FocusTrapOptions = {},
): void {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    if (!active) return;
    const container = containerRef.current;
    if (!container) return;

    const token = Symbol('focus-trap');
    trapStack.push(token);
    const opener = (container.ownerDocument.activeElement as HTMLElement | null) ?? null;

    const focusFirst = () => {
      const { initialFocus } = optionsRef.current;
      const target =
        (initialFocus ? container.querySelector<HTMLElement>(initialFocus) : null) ??
        container.querySelector<HTMLElement>('[data-autofocus]') ??
        getFocusable(container)[0] ??
        container;
      target.focus({ preventScroll: true });
    };
    focusFirst();

    const onKeyDown = (e: KeyboardEvent) => {
      if (trapStack[trapStack.length - 1] !== token) return;
      if (e.key === 'Escape' && optionsRef.current.onEscape && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        optionsRef.current.onEscape();
        return;
      }
      if (e.key !== 'Tab') return;
      const nodes = getFocusable(container);
      if (nodes.length === 0) {
        e.preventDefault();
        container.focus();
        return;
      }
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const current = container.ownerDocument.activeElement;
      const inside = !!current && container.contains(current);
      if (e.shiftKey && (!inside || current === first || current === container)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || current === last)) {
        e.preventDefault();
        first.focus();
      }
    };

    // If something steals focus (e.g. a click on the backdrop), pull it back in.
    const onFocusIn = (e: FocusEvent) => {
      if (trapStack[trapStack.length - 1] !== token) return;
      const target = e.target as Node | null;
      if (target && !container.contains(target) && !(target as HTMLElement).closest?.('[data-a11y-allow-focus]')) {
        focusFirst();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('focusin', onFocusIn);
      const i = trapStack.indexOf(token);
      if (i >= 0) trapStack.splice(i, 1);
      if (optionsRef.current.restoreFocus !== false && opener && typeof opener.focus === 'function' && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [active, containerRef]);
}
