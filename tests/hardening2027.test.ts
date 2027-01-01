// @vitest-environment jsdom
/** What the January 2027 hardening promises: nothing lost, reachable by voice, nothing leaked. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mem = new Map<string, unknown>();
vi.mock('idb-keyval', () => ({
  get: async (k: string) => mem.get(k),
  set: async (k: string, v: unknown) => { mem.set(k, v); },
  del: async (k: string) => { mem.delete(k); },
  keys: async () => [...mem.keys()],
  update: async (k: string, fn: (old: unknown) => unknown) => { mem.set(k, fn(mem.get(k))); },
}));

import { CONFIG } from '../constants';
import { useStore } from '../store';
import { heardUiCommand, hideNumbers, listenForDialog, numbersShown } from '../services/voiceUi';
import { loadRoster, saveRoster } from '../utils/classRoster';
import { safeImageSource } from '../utils/safeImage';

const blankPage = () => ({ canvas: {}, dom: {}, previewDataUrl: '', mindmapNodes: [] });
const note = { id: 'n1', componentType: 'MARKDOWN_NOTE', config: { markdown: 'Air' }, html: '', x: 0, y: 0, width: 10, height: 10, scaleX: 1, scaleY: 1, rotation: 0, zIndex: 1 } as any;
const fresh = () => useStore.setState({ currentSessionId: null, sessions: [], pages: [blankPage()], currentPageIndex: 0, domElements: {}, messages: [{ role: 'model', text: 'Halo' }] });
const wait = () => vi.advanceTimersByTimeAsync(CONFIG.ui.autoSaveDebounceMs + 50);

describe('a board is not lost', () => {
  beforeEach(() => { vi.useFakeTimers(); mem.clear(); localStorage.clear(); fresh(); });
  afterEach(() => { vi.useRealTimers(); });

  it('saves a new board by itself and opens it again after a reload', async () => {
    useStore.getState().updateDomElement('n1', note);
    await wait();
    const id = useStore.getState().currentSessionId!;
    expect(id).toBeTruthy();
    expect(localStorage.getItem('trido_last_board')).toBe(id);

    // A reload: the store starts empty, the database and localStorage remain.
    useStore.setState({ currentSessionId: null, pages: [blankPage()], domElements: {} });
    localStorage.setItem('trido_last_board', id);
    await useStore.getState().restoreLastBoard();
    expect(useStore.getState().currentSessionId).toBe(id);
    expect(useStore.getState().domElements.n1.config).toEqual({ markdown: 'Air' });
  });

  it('keeps nothing for a board nobody touched', async () => {
    useStore.getState().touchBoard();
    await wait();
    expect(useStore.getState().currentSessionId).toBeNull();
    expect([...mem.keys()].filter((k) => String(k).startsWith('board_session_'))).toEqual([]);
  });
});

describe('the class list', () => {
  beforeEach(() => { localStorage.clear(); vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('starts empty, keeps names, and forgets yesterday\'s marks', () => {
    expect(loadRoster().students).toEqual([]);
    vi.setSystemTime(new Date('2027-01-05T08:00:00'));
    saveRoster({ className: '5A', students: [{ id: 1, name: 'Rani', status: 'S' }] });
    expect(loadRoster().students[0].status).toBe('S');
    vi.setSystemTime(new Date('2027-01-06T08:00:00'));
    expect(loadRoster().students).toEqual([{ id: 1, name: 'Rani' }]);
  });
});

describe('answering by voice', () => {
  afterEach(() => { hideNumbers(); document.body.innerHTML = ''; });

  it('needs the name (or the talk key) to agree, never to refuse', () => {
    const yes = vi.fn();
    const no = vi.fn();
    const stop = listenForDialog({ yes, no });
    expect(heardUiCommand('iya')).toBeNull();
    expect(yes).not.toHaveBeenCalled();
    heardUiCommand('Trido, ya');
    heardUiCommand('ya', true);
    expect(yes).toHaveBeenCalledTimes(2);
    heardUiCommand('batal');
    expect(no).toHaveBeenCalledTimes(1);
    stop();
    expect(heardUiCommand('batal')).toBeNull();
  });

  it('numbers the buttons and presses one by its number', () => {
    const clicked: string[] = [];
    for (const label of ['a', 'b']) {
      const button = document.createElement('button');
      button.textContent = label;
      button.onclick = () => clicked.push(label);
      button.getBoundingClientRect = () => ({ left: 10, top: 10, right: 60, bottom: 40, width: 50, height: 30, x: 10, y: 10, toJSON: () => ({}) }) as DOMRect;
      document.body.appendChild(button);
    }
    expect(heardUiCommand('klik 2')).toBeNull(); // no numbers on screen yet
    expect(heardUiCommand('tampilkan nomor')).toBeNull(); // not addressed to Trido
    expect(heardUiCommand('Trido, tampilkan nomor')?.say).toContain('2 nomor');
    heardUiCommand('klik dua');
    expect(clicked).toEqual(['b']);
    heardUiCommand('sembunyikan nomor');
    expect(numbersShown()).toBe(false);
  });
});

describe('pictures', () => {
  it('loads only from the board itself and trusted sites', () => {
    expect(safeImageSource('data:image/png;base64,AA')).toBeTruthy();
    expect(safeImageSource('https://upload.wikimedia.org/a.png')).toBeTruthy();
    for (const bad of ['https://evil.example/p.png?siswa=Rani', '//evil.example/p.png', 'http://upload.wikimedia.org/a.png', 'javascript:alert(1)']) {
      expect(safeImageSource(bad), bad).toBeNull();
    }
  });
});
