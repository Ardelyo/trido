import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  A11Y_STORAGE_KEY,
  DEFAULT_A11Y_SETTINGS,
  applyA11ySettings,
  loadA11ySettings,
  resolveHighContrast,
  sanitizeA11ySettings,
  saveA11ySettings,
  subscribeA11ySettings,
  updateA11ySettings,
} from '../components/a11y/a11ySettings';

const memoryStorage = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    raw: m,
  };
};

describe('a11y settings persistence (UI scale, high contrast, single-key shortcuts)', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.className = '';
    document.documentElement.removeAttribute('style');
  });
  afterEach(() => vi.restoreAllMocks());

  it('defaults: 100% scale, follow-system contrast, single-key shortcuts on', () => {
    expect(loadA11ySettings(memoryStorage())).toEqual(DEFAULT_A11Y_SETTINGS);
    expect(DEFAULT_A11Y_SETTINGS).toEqual({ uiScale: 100, highContrast: null, singleKeyShortcuts: true });
  });

  it('round-trips through storage', () => {
    const storage = memoryStorage();
    saveA11ySettings({ uiScale: 150, highContrast: true, singleKeyShortcuts: false }, storage);
    expect(JSON.parse(storage.raw.get(A11Y_STORAGE_KEY)!)).toEqual({ uiScale: 150, highContrast: true, singleKeyShortcuts: false });
    expect(loadA11ySettings(storage)).toEqual({ uiScale: 150, highContrast: true, singleKeyShortcuts: false });
  });

  it('survives corrupt / hostile stored values', () => {
    const storage = memoryStorage();
    storage.setItem(A11Y_STORAGE_KEY, '{not json');
    expect(loadA11ySettings(storage)).toEqual(DEFAULT_A11Y_SETTINGS);
    storage.setItem(A11Y_STORAGE_KEY, JSON.stringify({ uiScale: 9000, highContrast: 'yes', singleKeyShortcuts: 0 }));
    expect(loadA11ySettings(storage)).toEqual(DEFAULT_A11Y_SETTINGS);
    expect(sanitizeA11ySettings(null)).toEqual(DEFAULT_A11Y_SETTINGS);
    expect(sanitizeA11ySettings({ uiScale: 125 })).toEqual({ ...DEFAULT_A11Y_SETTINGS, uiScale: 125 });
  });

  it('does not throw when storage is unavailable', () => {
    const broken = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
    };
    expect(loadA11ySettings(broken)).toEqual(DEFAULT_A11Y_SETTINGS);
    expect(() => saveA11ySettings(DEFAULT_A11Y_SETTINGS, broken)).not.toThrow();
  });

  it('applies scale variable/classes and the high-contrast class to <html>', () => {
    const root = document.documentElement;
    applyA11ySettings({ uiScale: 125, highContrast: true, singleKeyShortcuts: true });
    expect(root.style.getPropertyValue('--ui-scale')).toBe('1.25');
    expect(root).toHaveClass('a11y-scale-125', 'a11y-hc');
    applyA11ySettings({ uiScale: 150, highContrast: false, singleKeyShortcuts: true });
    expect(root.style.getPropertyValue('--ui-scale')).toBe('1.5');
    expect(root).toHaveClass('a11y-scale-150');
    expect(root).not.toHaveClass('a11y-scale-125');
    expect(root).not.toHaveClass('a11y-hc');
    applyA11ySettings(DEFAULT_A11Y_SETTINGS);
    expect(root.style.getPropertyValue('--ui-scale')).toBe('1');
    expect(root.className).not.toMatch(/a11y-scale/);
  });

  it('"follow system" contrast uses prefers-contrast: more', () => {
    expect(resolveHighContrast({ ...DEFAULT_A11Y_SETTINGS, highContrast: null }, true)).toBe(true);
    expect(resolveHighContrast({ ...DEFAULT_A11Y_SETTINGS, highContrast: null }, false)).toBe(false);
    expect(resolveHighContrast({ ...DEFAULT_A11Y_SETTINGS, highContrast: false }, true)).toBe(false);
    expect(resolveHighContrast({ ...DEFAULT_A11Y_SETTINGS, highContrast: true }, false)).toBe(true);
  });

  it('updateA11ySettings persists, applies and notifies subscribers', () => {
    const seen: number[] = [];
    const off = subscribeA11ySettings((s) => seen.push(s.uiScale));
    const next = updateA11ySettings({ uiScale: 125 });
    expect(next.uiScale).toBe(125);
    expect(loadA11ySettings().uiScale).toBe(125);
    expect(document.documentElement).toHaveClass('a11y-scale-125');
    updateA11ySettings({ highContrast: true });
    expect(loadA11ySettings()).toMatchObject({ uiScale: 125, highContrast: true });
    off();
    updateA11ySettings({ uiScale: 100 });
    expect(seen).toEqual([125, 125]);
  });
});
