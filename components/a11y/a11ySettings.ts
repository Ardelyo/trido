/**
 * User-facing accessibility preferences ("Besar" UI scale + high-contrast theme), persisted in localStorage and
 * applied to <html> via a class / CSS variable (see index.css). Pure helpers so they can be unit tested.
 */
export const A11Y_STORAGE_KEY = 'trido.a11y.v1';

export type UiScale = 100 | 125 | 150;
export const UI_SCALES: readonly UiScale[] = [100, 125, 150];

export interface A11ySettings {
  uiScale: UiScale;
  /** `null` = follow the OS `prefers-contrast: more` setting. */
  highContrast: boolean | null;
  /** WCAG 2.1.4: single-character board shortcuts (V P E T + - 0 1). Voice-dictation users can switch them off. */
  singleKeyShortcuts: boolean;
}

export const DEFAULT_A11Y_SETTINGS: A11ySettings = { uiScale: 100, highContrast: null, singleKeyShortcuts: true };

const isScale = (v: unknown): v is UiScale => v === 100 || v === 125 || v === 150;

/** Validates untrusted JSON: unknown / malformed fields fall back to defaults. */
export const sanitizeA11ySettings = (raw: unknown): A11ySettings => {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    uiScale: isScale(o.uiScale) ? o.uiScale : DEFAULT_A11Y_SETTINGS.uiScale,
    highContrast: typeof o.highContrast === 'boolean' ? o.highContrast : null,
    singleKeyShortcuts: typeof o.singleKeyShortcuts === 'boolean' ? o.singleKeyShortcuts : true,
  };
};

const getStorage = (storage?: Pick<Storage, 'getItem' | 'setItem'>) => {
  if (storage) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : undefined;
  } catch {
    return undefined; // storage blocked (private mode / sandboxed iframe)
  }
};

export const loadA11ySettings = (storage?: Pick<Storage, 'getItem' | 'setItem'>): A11ySettings => {
  try {
    const raw = getStorage(storage)?.getItem(A11Y_STORAGE_KEY);
    return raw ? sanitizeA11ySettings(JSON.parse(raw)) : { ...DEFAULT_A11Y_SETTINGS };
  } catch {
    return { ...DEFAULT_A11Y_SETTINGS };
  }
};

export const saveA11ySettings = (
  settings: A11ySettings,
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
): void => {
  try {
    getStorage(storage)?.setItem(A11Y_STORAGE_KEY, JSON.stringify(sanitizeA11ySettings(settings)));
  } catch {
    /* quota / blocked: the setting still applies for this session */
  }
};

/** Effective high-contrast flag: explicit choice wins, otherwise follow the OS `prefers-contrast: more`. */
export const resolveHighContrast = (settings: A11ySettings, prefersMore = systemPrefersMoreContrast()): boolean =>
  settings.highContrast ?? prefersMore;

export const systemPrefersMoreContrast = (): boolean => {
  try {
    return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-contrast: more)').matches;
  } catch {
    return false;
  }
};

/** Applies settings to the document root: `a11y-hc` class, `a11y-scale-*` classes and the `--ui-scale` variable. */
export const applyA11ySettings = (settings: A11ySettings, root: HTMLElement = document.documentElement): void => {
  const s = sanitizeA11ySettings(settings);
  root.style.setProperty('--ui-scale', String(s.uiScale / 100));
  root.classList.toggle('a11y-scale-125', s.uiScale === 125);
  root.classList.toggle('a11y-scale-150', s.uiScale === 150);
  root.classList.toggle('a11y-hc', resolveHighContrast(s));
};

type Listener = (s: A11ySettings) => void;
const listeners = new Set<Listener>();

/** Persist + apply + notify subscribers (the settings UI). */
export const updateA11ySettings = (patch: Partial<A11ySettings>): A11ySettings => {
  const next = sanitizeA11ySettings({ ...loadA11ySettings(), ...patch });
  saveA11ySettings(next);
  applyA11ySettings(next);
  listeners.forEach((l) => l(next));
  return next;
};

export const subscribeA11ySettings = (l: Listener): (() => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
