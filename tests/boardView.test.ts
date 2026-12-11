import { describe, expect, it } from 'vitest';
import { coverInsets, minReadableZoom, readableFit, unionBox } from '../services/boardView';

const VIEW_W = 960, VIEW_H = 560;
const NO_COVER = { left: 88, right: 24, top: 24, bottom: 112 };
const DRAWER = { ...NO_COVER, right: 420 };

const card = (left: number, top: number, width = 400, height = 300) => ({ left, top, width, height });
/** Screen rectangle of a box under a transform. */
const onScreen = (b: { left: number; top: number; width: number; height: number }, t: number[]) => ({
  l: b.left * t[0] + t[4], t: b.top * t[3] + t[5], r: (b.left + b.width) * t[0] + t[4], b: (b.top + b.height) * t[3] + t[5],
});

describe('readableFit', () => {
  it('shows everything when it fits at a readable zoom, inside the uncovered area', () => {
    const all = [card(0, 0), card(450, 0)];
    const fit = readableFit(all, all, VIEW_W, VIEW_H, NO_COVER, false)!;
    expect(fit.shown).toBe('all');
    expect(fit.zoom).toBeGreaterThanOrEqual(0.8);
    for (const b of all) {
      const s = onScreen(b, fit.transform);
      expect(s.l).toBeGreaterThanOrEqual(NO_COVER.left - 1);
      expect(s.r).toBeLessThanOrEqual(VIEW_W - NO_COVER.right + 1);
    }
  });

  it('with the drawer open, nothing new ends up under it', () => {
    const fresh = [card(0, 0, 380, 300)];
    const fit = readableFit(fresh, fresh, VIEW_W, VIEW_H, DRAWER, false)!;
    const s = onScreen(fresh[0], fit.transform);
    expect(s.r).toBeLessThanOrEqual(VIEW_W - DRAWER.right + 1);
  });

  it('never goes below 80% (the audit saw 57%): shows this turn\'s cards instead of everything', () => {
    const old = [card(-3000, 0), card(3000, 0)];
    const fresh = [card(0, 0, 400, 300)];
    const fit = readableFit([...old, ...fresh], fresh, VIEW_W, VIEW_H, NO_COVER, false)!;
    expect(fit.zoom).toBeGreaterThanOrEqual(0.8);
    expect(fit.shown).toBe('fresh');
  });

  it('Kelas mode keeps 100% or more', () => {
    const fresh = [card(0, 0, 600, 400), card(650, 0, 600, 400)];
    const fit = readableFit(fresh, fresh, VIEW_W, VIEW_H, NO_COVER, true)!;
    expect(fit.zoom).toBeGreaterThanOrEqual(1);
  });

  it('a card too big to fit is shown from its top-left, so its title is on screen', () => {
    const big = [card(100, 100, 2000, 1500)];
    const fit = readableFit(big, big, VIEW_W, VIEW_H, NO_COVER, true)!;
    expect(fit.shown).toBe('first');
    const s = onScreen(big[0], fit.transform);
    expect(Math.round(s.l)).toBe(NO_COVER.left);
    expect(Math.round(s.t)).toBe(NO_COVER.top);
  });

  it('a lesson that does not fit opens on its first card, not on the quiz added last', () => {
    const lesson = [card(0, 0, 520, 420), card(560, 60, 520, 300), card(1120, 90, 520, 240), card(0, 470, 540, 620)];
    const fit = readableFit(lesson, lesson, VIEW_W, VIEW_H, NO_COVER, true)!;
    const s = onScreen(lesson[0], fit.transform);
    expect(fit.shown).toBe('first');
    expect(s.l).toBeGreaterThanOrEqual(NO_COVER.left);
    expect(s.t).toBeGreaterThanOrEqual(NO_COVER.top);
  });

  it('nothing on the board: no change', () => {
    expect(readableFit([], [], VIEW_W, VIEW_H, NO_COVER, false)).toBeNull();
  });
});

describe('coverInsets', () => {
  const rect = (l: number, t: number, w: number, h: number) => ({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h, x: l, y: t, toJSON() {} }) as DOMRect;

  it('adds the Asisten drawer to the right side', () => {
    document.body.innerHTML = '<aside data-board-cover="right"></aside>';
    const aside = document.querySelector('aside')!;
    aside.getBoundingClientRect = () => rect(880, 0, 380, 600);
    const ins = coverInsets({ getBoundingClientRect: () => rect(300, 0, 960, 600) });
    expect(ins.right).toBe(1260 - 880 + 16);
  });

  it('ignores a cover nested inside another (the result bar inside the drawer)', () => {
    document.body.innerHTML = '<aside data-board-cover="right"><div data-board-cover="bottom"></div></aside>';
    document.querySelector('aside')!.getBoundingClientRect = () => rect(880, 0, 380, 600);
    (document.querySelector('div') as HTMLElement).getBoundingClientRect = () => rect(900, 500, 300, 40);
    const ins = coverInsets({ getBoundingClientRect: () => rect(300, 0, 960, 600) });
    expect(ins.bottom).toBe(112);
  });

  it('always leaves a usable strip on a phone', () => {
    document.body.innerHTML = '<aside data-board-cover="right"></aside>';
    document.querySelector('aside')!.getBoundingClientRect = () => rect(10, 0, 380, 600);
    const ins = coverInsets({ getBoundingClientRect: () => rect(0, 0, 390, 600) });
    expect(390 - ins.left - ins.right).toBeGreaterThanOrEqual(195);
  });
});

it('helpers', () => {
  expect(minReadableZoom(false)).toBe(0.8);
  expect(minReadableZoom(true)).toBe(1);
  expect(unionBox([card(0, 0, 10, 10), card(20, 20, 10, 10)])).toEqual({ left: 0, top: 0, width: 30, height: 30 });
});
