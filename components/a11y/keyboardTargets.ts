import { loadA11ySettings, subscribeA11ySettings } from './a11ySettings';

/**
 * True when a keyboard event originates from something that owns the keyboard (text entry, select, slider,
 * a dialog, or the content of a board widget): global board shortcuts must then stay out of the way.
 */
export const isKeyboardOwnedByControl = (target: EventTarget | null | undefined): boolean => {
  const el = target instanceof Element ? target : null;
  if (!el) return false;
  if (el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"], [role="combobox"], [role="listbox"], [role="slider"], [role="spinbutton"], [role="searchbox"]')) {
    return true;
  }
  // Dialogs, menus and the interior of widgets (quiz, calculator, apps...) handle their own keys.
  return !!el.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [data-widget-host], [data-keyboard-owner]');
};

let singleKey = true;
let subscribed = false;

/** WCAG 2.1.4: single-character shortcuts (V, P, E, T, +, -, 0, 1) can be switched off in Settings. */
export const singleKeyShortcutsEnabled = (): boolean => {
  if (!subscribed && typeof window !== 'undefined') {
    subscribed = true;
    singleKey = loadA11ySettings().singleKeyShortcuts;
    subscribeA11ySettings((s) => {
      singleKey = s.singleKeyShortcuts;
    });
  }
  return singleKey;
};
