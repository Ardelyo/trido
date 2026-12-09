import type React from 'react';
import { useStore } from '../../store';
import type { Point } from '../../types';

// CONFIG: High-Speed Agent Action Emulation
const MIN_REACTION_TIME = 30;
const MAX_REACTION_TIME = 80;
const VERIFICATION_PAUSE = 40;

// --- PHYSICS ENGINE: Cubic Bezier ---
export const getBezierPoint = (t: number, p0: Point, p1: Point, p2: Point, p3: Point): Point => {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const mt3 = mt2 * mt;
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x: mt3 * p0.x + 3 * mt2 * t * p1.x + 3 * mt * t2 * p2.x + t3 * p3.x,
    y: mt3 * p0.y + 3 * mt2 * t * p1.y + 3 * mt * t2 * p2.y + t3 * p3.y,
  };
};

export const wait = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));

export interface CursorDeps {
  processingRef: React.MutableRefObject<boolean>;
  setCursorPosition: (pos: Point) => void;
  setCurrentAction: (action: string | null) => void;
  setSpatialTarget: (pos: Point | null) => void;
  setAccuracy: (val: number) => void;
  setClicking: (clicking: boolean) => void;
}

export const createCursorTools = (deps: CursorDeps) => {
  const { processingRef, setCursorPosition, setCurrentAction, setSpatialTarget, setAccuracy, setClicking } = deps;

  const animateCursorTo = (targetX: number, targetY: number): Promise<void> => {
    return new Promise((resolve) => {
      const startPos = useStore.getState().cursorPosition;

      // 1. Calculate Control Points for a natural "Hand Arc"
      const dist = Math.hypot(targetX - startPos.x, targetY - startPos.y);
      const arcScale = Math.min(dist * 0.3, 200);
      // Flip arc direction randomly
      const side = Math.random() > 0.5 ? 1 : -1;

      const cp1 = {
        x: startPos.x + (targetX - startPos.x) * 0.25 + Math.random() * arcScale * side,
        y: startPos.y + (targetY - startPos.y) * 0.25 + Math.random() * arcScale * side,
      };
      const cp2 = {
        x: targetX - (targetX - startPos.x) * 0.25 + Math.random() * (arcScale * 0.5) * side,
        y: targetY - (targetY - startPos.y) * 0.25 + Math.random() * (arcScale * 0.5) * side,
      };

      // 2. High-Speed Variable Motion
      const baseTime = 70;
      const travelTime = dist * 0.08;
      const duration = Math.min(220, Math.max(60, baseTime + travelTime));

      const startTime = performance.now();

      const tick = (now: number) => {
        // Abort check
        if (useStore.getState().actionQueue.length === 0 && !processingRef.current) return resolve();

        const elapsed = now - startTime;
        let p = Math.min(elapsed / duration, 1);

        // Easing: Ease Out Quart
        const ease = 1 - Math.pow(1 - p, 4);

        const next = getBezierPoint(ease, startPos, cp1, cp2, { x: targetX, y: targetY });
        setCursorPosition(next);

        if (p < 1) requestAnimationFrame(tick);
        else {
          setCursorPosition({ x: targetX, y: targetY }); // Snap
          resolve();
        }
      };
      requestAnimationFrame(tick);
    });
  };

  const execute = async (x: number, y: number, label: string, taskFn: () => void | Promise<void>) => {
    setCurrentAction(label);
    setSpatialTarget({ x, y });
    setAccuracy(Math.floor(Math.random() * 5) + 95);

    // 1. Move
    await animateCursorTo(x, y);

    // 2. Snappy cognitive pause
    const thinkingTime = Math.random() * (MAX_REACTION_TIME - MIN_REACTION_TIME) + MIN_REACTION_TIME;
    await wait(thinkingTime);

    // 3. Click
    setClicking(true);
    await wait(50);
    setClicking(false);

    // 4. Act
    await taskFn();

    // 5. Short verify pause
    await wait(VERIFICATION_PAUSE);
    setSpatialTarget(null);
  };

  return { animateCursorTo, execute };
};
