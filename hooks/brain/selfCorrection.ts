import type React from 'react';
import { useStore } from '../../store';
import { createLogger } from '../../utils/logger';
import { observeBoard, collectWidgetProbes, buildObservationPayload } from '../../utils/boardObserver';
import {
  SELF_CORRECT_INTENT,
  SELF_CORRECT_MAX_ITERATIONS,
  SELF_CORRECT_SETTLE_MS,
  SELF_CORRECT_STATUS_TEXT,
  SELF_CORRECT_WAIT_MAX_MS,
  buildSelfCorrectPrompt,
  decideSelfCorrect,
  isSelfCorrectEnabled,
  waitForIdle,
} from '../../utils/selfCorrectPolicy';
import { captureBoardContext, withComponentOutlines } from './boardContext';
import { isGlobalProcessing, setGlobalProcessing } from './lock';
import type { ModelTurnResult } from './modelTurn';
import type { AiTurnTransactionTracker } from './turnTransaction';
import type { GenerateParams } from '../../services/aiService';
import type { Point } from '../../types';

const logger = createLogger('gemini-brain');

// The board-repair run that is waiting for / sending its corrective request (at most one at a time).
let activeSelfCorrect: { ctl: AbortController; stop: () => void } | null = null;
export const cancelActiveSelfCorrect = () => {
  const run = activeSelfCorrect;
  activeSelfCorrect = null;
  if (!run) return;
  run.ctl.abort();
  run.stop();
  if (useStore.getState().currentTaskAbortController === run.ctl) useStore.getState().setTaskAbortController(null);
};

const sleepUnlessAborted = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });

export interface SelfCorrectionDeps {
  canvas: any;
  /** Ids that already existed: anything else on the board after the turn was made by this prompt. */
  startIds: Set<string>;
  intent: string;
  tracker: AiTurnTransactionTracker | null;
  answerMsgId: string | null;
  finalMsg: string;
  isProcessingRef: React.MutableRefObject<boolean>;
  runModelTurn: (
    params: GenerateParams,
    view: { tl: Point; br: Point },
    showMessage: boolean,
    ctl?: AbortController,
  ) => Promise<ModelTurnResult>;
  cancelPendingFlush: () => void;
  setThinking: (thinking: boolean) => void;
  setAgentMessage: (msg: string | null) => void;
  addLog: (log: string) => void;
}

/**
 * Board feedback loop (runs AFTER the prompt released the AI lock, so the chat is not blocked while the actions play):
 * waits for the actions to finish, measures the board and, if the AI left overlapping / clipped / off-screen content,
 * sends up to SELF_CORRECT_MAX_ITERATIONS short layout-only requests. Returns the function that starts the run.
 */
export const createSelfCorrectionStarter = (deps: SelfCorrectionDeps): (() => void) => {
  const {
    canvas,
    startIds,
    intent,
    tracker,
    answerMsgId,
    finalMsg,
    isProcessingRef,
    runModelTurn,
    cancelPendingFlush,
    setThinking,
    setAgentMessage,
    addLog,
  } = deps;
  const boardGeneration = useStore.getState().boardGeneration;
  const pageIndex = useStore.getState().currentPageIndex;

  return () => {
    const ctl = new AbortController();
    cancelActiveSelfCorrect();
    activeSelfCorrect = { ctl, stop: () => tracker?.stop() };
    // The Cancel button aborts whatever controller is registered: this one while we wait / repair.
    useStore.getState().setTaskAbortController(ctl);

    const sameBoard = () => {
      const st = useStore.getState();
      return st.boardGeneration === boardGeneration && st.currentPageIndex === pageIndex;
    };
    const stopped = () => ctl.signal.aborted || !sameBoard();

    void (async () => {
      let iteration = 0;
      let previousSignature: string | null = null;
      try {
        while (iteration < SELF_CORRECT_MAX_ITERATIONS && !stopped()) {
          const settled = await waitForIdle(
            () => {
              const s = useStore.getState();
              return s.actionQueue.length === 0 && !s.isActing;
            },
            (listener) => useStore.subscribe(listener as any),
            { maxMs: SELF_CORRECT_WAIT_MAX_MS, signal: ctl.signal },
          );
          if (settled !== 'idle') {
            if (settled === 'timeout') addLog('Self-correct dilewati (papan masih bekerja).');
            break;
          }
          // Let async widgets (Mermaid / Markmap) paint before we look at them.
          await sleepUnlessAborted(SELF_CORRECT_SETTLE_MS, ctl.signal);
          if (stopped()) break;

          const st = useStore.getState();
          const fresh = captureBoardContext(canvas, st.domElements, false);
          const newIds = new Set<string>();
          for (const o of canvas.getObjects()) if (o?.id && !startIds.has(o.id)) newIds.add(o.id);
          for (const id of Object.keys(st.domElements || {})) if (!startIds.has(id)) newIds.add(id);

          const viewRect = {
            left: fresh.tl.x,
            top: fresh.tl.y,
            width: fresh.br.x - fresh.tl.x,
            height: fresh.br.y - fresh.tl.y,
          };
          const observation = observeBoard(canvas, st.domElements, viewRect, {
            focusIds: newIds,
            probes: collectWidgetProbes(Object.keys(st.domElements || {})),
          });
          const decision = decideSelfCorrect({
            enabled: isSelfCorrectEnabled(),
            aborted: stopped(),
            iteration,
            newItemCount: newIds.size,
            issues: observation.issues,
            previousSignature,
            userIntent: intent,
          });
          if (!decision.run) {
            if (decision.reason !== 'no_actionable_issues' && decision.reason !== 'no_new_content') {
              addLog(`Self-correct berhenti: ${decision.reason}`);
            }
            break;
          }

          // Another request (a new user prompt) owns the AI: never run two at once.
          if (isGlobalProcessing() || isProcessingRef.current) break;
          setGlobalProcessing(true);
          previousSignature = decision.signature;
          iteration++;
          addLog(
            `Self-correct ${iteration}/${SELF_CORRECT_MAX_ITERATIONS}: ${decision.actionable.map((i) => `${i.kind}(${i.ids.join(',')})`).join('; ')}`,
          );
          setThinking(true);
          setAgentMessage(SELF_CORRECT_STATUS_TEXT);
          try {
            await runModelTurn(
              {
                prompt: buildSelfCorrectPrompt(),
                canvasImageBase64: '',
                canvasObjects: fresh.objectsJson,
                viewport: { width: viewRect.width, height: viewRect.height },
                highResInputImage: null,
                history: [],
                pageContext: { current: st.currentPageIndex, total: st.pages.length },
                domElements: withComponentOutlines(st.domElements),
                intent: SELF_CORRECT_INTENT,
                forceTools: true,
                boardObservation: buildObservationPayload(observation, viewRect, decision.actionable),
              },
              { tl: fresh.tl, br: fresh.br },
              false,
              ctl,
            );
          } finally {
            cancelPendingFlush();
            setGlobalProcessing(false);
            if (!ctl.signal.aborted) setThinking(false);
          }
        }
      } catch (e: any) {
        // A failed repair must never turn a successful answer into an error.
        if (e?.name !== 'AbortError' && !ctl.signal.aborted)
          logger.warn('[GeminiBrain] Self-correct request failed', e);
      } finally {
        if (!ctl.signal.aborted) {
          // Everything the prompt did, as one list of chips on the answer.
          const allNotes = tracker?.notes() ?? [];
          if (answerMsgId && allNotes.length > 0) {
            useStore.setState((state) => ({
              messages: state.messages.map((m) => (m.id === answerMsgId ? { ...m, edits: allNotes } : m)),
            }));
          }
          if (useStore.getState().agentMessage === SELF_CORRECT_STATUS_TEXT) setAgentMessage(finalMsg);
        }
        tracker?.stop();
        if (activeSelfCorrect?.ctl === ctl) activeSelfCorrect = null;
        if (useStore.getState().currentTaskAbortController === ctl) useStore.getState().setTaskAbortController(null);
      }
    })();
  };
};
