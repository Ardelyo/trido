import { beforeEach, describe, expect, it } from 'vitest';
import { useScreens } from '../services/screens';

describe('app screens', () => {
  beforeEach(() => useScreens.getState().closeScreen());

  it('shows one screen at a time and closes back to the board', () => {
    useScreens.getState().openScreen('settings');
    useScreens.getState().openScreen('guide');
    expect(useScreens.getState().screen).toBe('guide');
    useScreens.getState().closeScreen();
    expect(useScreens.getState().screen).toBeNull();
  });
});
