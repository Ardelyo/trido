import type React from 'react';
import { useStore } from '../../store';
import { sounds } from '../../utils/sounds';
import { toast } from '../../utils/toast';
import { getScene, captureScene, cloneJson } from '../../utils/scene';
import type { TxState } from './context';

/** Same { objects, widgets } scene the undo history uses (placeholders are never part of it). */
export const takeSnapshot = (canvas: any) => {
  try {
    // Same { objects, widgets } scene the undo history uses (placeholders are never part of it).
    const scene = captureScene(canvas, useStore.getState().domElements);
    return { canvas: { version: '5.3.1', objects: scene.objects }, dom: scene.widgets };
  } catch {
    return null;
  }
};

/** Registers the store callback that reverts the last AI turn in one step. */
export const registerRevertAiTransaction = (canvasRef: React.MutableRefObject<any>) => {
  useStore.getState().setRevertAiTransaction(() => {
    const st = useStore.getState();
    const tx = st.aiTransaction;
    const canvas = canvasRef.current;
    if (!tx || !canvas) return;
    // The snapshot belongs to one page of one board: never restore it onto a different page/board (B12).
    if (
      (tx.generation !== undefined && tx.generation !== st.boardGeneration) ||
      (tx.pageIndex !== undefined && tx.pageIndex !== st.currentPageIndex)
    ) {
      st.setAiTransaction(null);
      toast.info('Perubahan AI tidak bisa dibatalkan karena halaman atau papan sudah berganti.');
      return;
    }
    const scene = { objects: cloneJson(tx.snapshot.canvas?.objects ?? []), widgets: cloneJson(tx.snapshot.dom ?? {}) };
    const ctl = getScene(canvas);
    const finish = () => ctl?.commit();
    // objects + widgets restored atomically; placeholders are re-derived by the reconciler
    if (ctl) ctl.applyScene(scene, finish);
    else {
      canvas.loadFromJSON(tx.snapshot.canvas, () => canvas.renderAll());
      useStore.getState().setDomElements(scene.widgets);
    }
    useStore.getState().setAiTransaction(null);
    toast.success('Perubahan AI dibatalkan.');
  });
};

/** Opens a transaction: snapshot + the ids that already exist on the canvas. */
export const beginTransaction = (canvas: any): TxState => {
  const startState = useStore.getState();
  const startIds = new Set<string>();
  try {
    canvas.getObjects().forEach((o: any) => {
      if (o?.id) startIds.add(o.id);
    });
  } catch {
    /* canvas not ready: nothing is protected, nothing is removed */
  }
  return {
    snapshot: takeSnapshot(canvas),
    notes: [],
    failures: [],
    count: 0,
    startIds,
    generation: startState.boardGeneration,
    sessionId: startState.currentSessionId,
    pageIndex: startState.currentPageIndex,
  };
};

/** Closes the transaction: keeps a one-step undo and tells the user about anything that could not be applied. */
export const finishTransaction = (tx: TxState | null, canvas: any): void => {
  // Only offer undo if the board/page is still the one the snapshot was taken on (B12).
  if (tx && tx.count > 0 && tx.snapshot && tx.generation === useStore.getState().boardGeneration) {
    useStore.getState().setAiTransaction({
      id: `tx_${Date.now()}`,
      at: Date.now(),
      actionCount: tx.count,
      notes: tx.notes,
      failures: tx.failures,
      snapshot: tx.snapshot,
      sessionId: tx.sessionId,
      pageIndex: tx.pageIndex,
      generation: tx.generation,
    });
  }
  if (tx && tx.notes.length > 0) {
    useStore.setState((state) => {
      const msgs = [...state.messages];
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i].role === 'model') {
          msgs[i] = { ...msgs[i], edits: tx.notes };
          break;
        }
      }
      return { messages: msgs };
    });
  }
  if (tx && tx.failures.length > 0) {
    useStore.getState().addMessage({
      role: 'model',
      text: `⚠️ Sebagian perubahan tidak bisa diterapkan:\n${tx.failures.map((f) => `- ${f}`).join('\n')}\n\nSebutkan nama/ID yang tepat dan saya coba lagi.`,
    });
  }

  // Play success sound when queue is finished
  if (useStore.getState().actionQueue.length === 0 && canvas) {
    sounds.play('success');

    // Remove stray tiny circles - but ONLY ones created during this AI turn. User-drawn dots that already
    // existed (or were drawn meanwhile without an id) must never be deleted (B10).
    if (tx) {
      const toRemove: any[] = [];
      canvas.getObjects().forEach((obj: any) => {
        if (obj.type === 'circle' && obj.id && !tx.startIds.has(obj.id)) {
          if ((obj.radius || 0) < 8 && !obj.id.startsWith('node_') && !obj.id.startsWith('agent_')) {
            toRemove.push(obj);
          }
        }
      });
      if (toRemove.length > 0) {
        toRemove.forEach((obj) => canvas.remove(obj));
        canvas.requestRenderAll();
      }
    }
  }
};
