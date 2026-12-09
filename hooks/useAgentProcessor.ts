import React, { useEffect, useRef } from 'react';
import { useStore } from '../store';
import { getFabric } from '../utils/fabricRuntime';
import { createCursorTools, wait } from './agent/cursor';
import { createFindTargetObject } from './agent/findTarget';
import { actionHandlers } from './agent/handlers';
import { beginTransaction, finishTransaction, registerRevertAiTransaction } from './agent/transaction';
import type { AgentContext, TxState } from './agent/context';

export const useAgentProcessor = (canvasRef: React.MutableRefObject<any>) => {
  const popAction = useStore((state) => state.popAction);
  const setCursorPosition = useStore((state) => state.setCursorPosition);
  const setActing = useStore((state) => state.setActing);
  const setClicking = useStore((state) => state.setClicking);
  const setCurrentAction = useStore((state) => state.setCurrentAction);
  const setSpatialTarget = useStore((state) => state.setSpatialTarget);
  const setAccuracy = useStore((state) => state.setAccuracy);
  const updateDomElement = useStore((state) => state.updateDomElement);
  const moveWidget = useStore((state) => state.moveWidget);
  const deleteWidget = useStore((state) => state.deleteWidget);

  const processingRef = useRef(false);
  // One AI turn = one transaction: snapshot before the first action, summary + undo after the last.
  const txRef = useRef<TxState | null>(null);

  // Let the UI revert the last AI turn in one step.
  useEffect(() => {
    registerRevertAiTransaction(canvasRef);
  }, [canvasRef]);

  const { animateCursorTo, execute } = createCursorTools({
    processingRef,
    setCursorPosition,
    setCurrentAction,
    setSpatialTarget,
    setAccuracy,
    setClicking,
  });

  const runRef = useRef<() => Promise<void>>(null as any);
  runRef.current = async () => {
    if (processingRef.current || useStore.getState().actionQueue.length === 0) return;
    if (!canvasRef.current) return;

    processingRef.current = true;
    setActing(true);
    txRef.current = beginTransaction(canvasRef.current);

    while (useStore.getState().actionQueue.length > 0 && canvasRef.current) {
      const action = popAction();
      if (!action) break;
      if (txRef.current && !['MOVE_CURSOR', 'CLICK_ELEMENT', 'PAN_CAMERA'].includes(action.type)) txRef.current.count++;

      const canvas = canvasRef.current;
      const ctx: AgentContext = {
        canvas,
        fab: getFabric(),
        txRef,
        execute,
        animateCursorTo,
        wait,
        findTargetObject: createFindTargetObject(canvas),
        setCurrentAction,
        setClicking,
        setCursorPosition,
        updateDomElement,
        moveWidget,
        deleteWidget,
      };

      try {
        const handler = actionHandlers[action.type];
        if (handler) await handler(action, ctx);
      } catch (err) {
        console.error('Action failed:', err);
      }
    }

    const canvas = canvasRef.current;
    processingRef.current = false;
    setActing(false);
    setCurrentAction(null);

    const tx = txRef.current;
    txRef.current = null;
    finishTransaction(tx, canvas);
  };

  // Event-driven processing: subscribe to actionQueue changes instead of polling.
  // This fires immediately when a new action is enqueued, with no blind 100ms delay.
  useEffect(() => {
    // Run immediately in case there are already items in the queue
    runRef.current();

    // Subscribe to queue length changes — trigger on every new addition
    const unsub = useStore.subscribe(() => {
      const length = useStore.getState().actionQueue.length;
      if (!processingRef.current && length > 0) {
        runRef.current();
      }
    });

    return () => unsub();
  }, []);
};
