import { useStore } from '../../store';
import type { AiTransaction } from '../../types';

/**
 * One user prompt = one undoable AI transaction, even though the action processor closes a transaction every time
 * its queue drains (which happens between streamed calls and during the self-correction turn). This keeps the
 * snapshot of the FIRST segment and folds later segments into it, so a single "Undo" reverts the whole prompt.
 */
export const trackAiTurnTransaction = () => {
  let base: AiTransaction | null = null;
  let merging = false;
  const unsubscribe = useStore.subscribe((state: any, prev: any) => {
    if (merging) return;
    const tx: AiTransaction | null = state.aiTransaction;
    if (tx === prev?.aiTransaction) return;
    if (!tx) {
      base = null;
      return;
    }
    if (
      base &&
      tx.generation === base.generation &&
      tx.sessionId === base.sessionId &&
      tx.pageIndex === base.pageIndex
    ) {
      const merged: AiTransaction = {
        ...tx,
        id: base.id,
        actionCount: base.actionCount + tx.actionCount,
        notes: [...base.notes, ...tx.notes],
        failures: [...base.failures, ...tx.failures],
        snapshot: base.snapshot,
      };
      merging = true;
      try {
        useStore.getState().setAiTransaction(merged);
      } finally {
        merging = false;
      }
      base = merged;
    } else {
      base = tx;
    }
  });
  return { notes: (): string[] => base?.notes ?? [], stop: unsubscribe };
};

export type AiTurnTransactionTracker = ReturnType<typeof trackAiTurnTransaction>;
