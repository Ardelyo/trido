import React, { useCallback } from 'react';
import { useStore } from '../store';
import { AiServiceError, buildHistory, isStreamingEnabled } from '../services/aiService';
import type { AgentAction } from '../types';
import { isSelfCorrectEnabled } from '../utils/selfCorrectPolicy';
import { createLogger } from '../utils/logger';
import { sounds } from '../utils/sounds';
import { evaluateJevSystemOne, classifyIntent, detectLessonStart } from './brain/intent';
import { captureBoardContext, withComponentOutlines } from './brain/boardContext';
import { buildEnrichedPrompt, buildLessonContext } from './brain/promptBuilder';
import { cleanModelText, synthesizeFallbackResponse, newStreamMessageId } from './brain/text';
import { trackAiTurnTransaction } from './brain/turnTransaction';
import { createStreamMessageWriter } from './brain/streamMessage';
import { createModelTurnRunner } from './brain/modelTurn';
import { cancelActiveSelfCorrect, createSelfCorrectionStarter } from './brain/selfCorrection';
import { isGlobalProcessing, setGlobalProcessing } from './brain/lock';

// Public surface kept stable: other modules and tests import these from here.
export type { JevReflexResult } from './brain/intent';
export {
  normalizeSpokenNumbers,
  stripConversationalPrefix,
  evaluateJevSystemOne,
  classifyIntent,
} from './brain/intent';

const logger = createLogger('gemini-brain');

export const useGeminiBrain = () => {
  const setThinking = useStore((s) => s.setThinking);
  const addAction = useStore((s) => s.addAction);
  const addLog = useStore((s) => s.addLog);
  const addMessage = useStore((s) => s.addMessage);
  const setAgentMessage = useStore((s) => s.setAgentMessage);
  const isProcessingRef = React.useRef(false); // Ref Lock

  const processUserPrompt = useCallback(
    async (prompt: string, canvasRef: React.MutableRefObject<any>) => {
      // Lock guard to prevent concurrent requests
      if (isGlobalProcessing() || isProcessingRef.current) {
        addLog('Permintaan sebelumnya masih diproses, mohon tunggu.');
        addMessage({
          role: 'model',
          text: 'Tunggu sebentar, saya masih menyelesaikan permintaan sebelumnya...',
        });
        return;
      }

      setGlobalProcessing(true);
      isProcessingRef.current = true;
      // A new prompt supersedes a pending board repair of the previous one (and must not merge into its undo).
      cancelActiveSelfCorrect();
      let thinkingStarted = false;
      let txTracker: ReturnType<typeof trackAiTurnTransaction> | null = null;
      let startSelfCorrection: (() => void) | null = null;

      // Everything after the lock is taken lives in this try so the lock ALWAYS releases (B39).
      try {
        if (!canvasRef.current) {
          return;
        }
        const canvas = canvasRef.current;
        const storeState = useStore.getState();

        // ── JEV SYSTEM 1 REFLEX GATE (Instant Classifier <15ms) ───────────
        const isJevActive =
          storeState.experimentalConfig?.enabled && storeState.experimentalConfig?.jevModeEnabled !== false;
        let jevLockedTargetId: string | undefined = undefined;

        if (isJevActive) {
          const jevResult = evaluateJevSystemOne(prompt, storeState, canvas);
          if (jevResult.handled) {
            sounds.play('pop');
            const reply = jevResult.message || 'Perintah instan telah dijalankan.';
            addMessage({
              role: 'model',
              text: reply,
            });
            setAgentMessage(reply);
            addLog(`⚡ Jev System 1 Reflex: ${jevResult.actionTaken} (<15ms)`);
            return;
          }
          if (jevResult.lockIntent === 'modification') {
            jevLockedTargetId = jevResult.targetObjectId;
          }
        }

        setThinking(true);
        thinkingStarted = true;
        sounds.play('thinking');
        addLog(`Pemindaian neural dimulai...`);

        const abortController = new AbortController();
        useStore.getState().setTaskAbortController(abortController);

        const lessonDetection = detectLessonStart(prompt);
        if (lessonDetection.isLessonStart) {
          // Do not restart (and wipe the progress of) a lesson that is already running for the same subject.
          const existingPlan = useStore.getState().lessonPlan;
          if (existingPlan && existingPlan.subject === lessonDetection.subject) {
            addLog(`📚 Lesson already active (${existingPlan.subject}); continuing.`);
          } else {
            storeState.startLesson(lessonDetection.subject!, lessonDetection.topic!, lessonDetection.gradeLevel!);
            addLog(`📚 Lesson started: ${lessonDetection.subject} - ${lessonDetection.topic}`);
          }
        }

        // --- 1/2. VIEWPORT + CONTEXT CAPTURE ---
        const { tl, br, dataUrl, objectsJson } = captureBoardContext(canvas, storeState.domElements, true);

        // --- 3. AI REQUEST ---
        const intent = classifyIntent(prompt);
        const currentStoreState = useStore.getState();
        const { lessonPlan, activeMindmapNodes, attachedDocument } = currentStoreState;

        const enrichedPrompt = buildEnrichedPrompt({
          prompt,
          intent,
          attachedDocument,
          lessonPlan,
          activeMindmapNodes,
          jevLockedTargetId,
        });

        const forceTools = intent === 'creation' || intent === 'modification';

        const lessonContextObj = buildLessonContext(lessonPlan, activeMindmapNodes);

        const inputDocMedia = storeState.attachedDocument?.dataUrl || storeState.lastUploadedImage;

        const expConfig = storeState.experimentalConfig;
        const historyDepth = expConfig?.enabled && expConfig?.breakTheLimitAi !== false ? 20 : 8;
        // The user's current message is already in the store but is sent as `prompt`: exclude it from history
        // and start history on a user turn (no duplicated prompt / leading model turn).
        const history = buildHistory(storeState.messages, { currentPrompt: prompt, depth: historyDepth });

        const maxCalls = expConfig?.enabled && expConfig?.breakTheLimitAi !== false ? 60 : 18;
        const useStreaming = isStreamingEnabled();
        const selfCorrectOn = isSelfCorrectEnabled();

        // Ids that already existed: anything else on the board after the turn was made by this prompt.
        const startIds = new Set<string>([
          ...canvas
            .getObjects()
            .map((o: any) => o?.id)
            .filter(Boolean),
          ...Object.keys(storeState.domElements || {}),
        ]);

        // One undo for the whole prompt (streamed segments + corrective turn).
        txTracker = trackAiTurnTransaction();

        // ── Streamed model message: created on first text/call, updated as deltas arrive ──────────
        const stream = createStreamMessageWriter(addMessage);

        let enqueuedCount = 0;
        const enqueue = (actions: AgentAction[]) => {
          for (const a of actions) {
            addAction(a);
            enqueuedCount++;
          }
        };

        const runModelTurn = createModelTurnRunner({
          useStreaming,
          maxCalls,
          abortController,
          stream,
          enqueue,
          addMessage,
          setAgentMessage,
          storeState,
        });
        const wasAborted = () => abortController.signal.aborted || !useStore.getState().isThinking;

        // --- 3b. PRIMARY TURN ---
        const primary = await runModelTurn(
          {
            prompt: enrichedPrompt,
            canvasImageBase64: dataUrl,
            canvasObjects: objectsJson,
            viewport: { width: br.x - tl.x, height: br.y - tl.y },
            highResInputImage: inputDocMedia,
            history,
            pageContext: { current: storeState.currentPageIndex, total: storeState.pages.length },
            domElements: withComponentOutlines(storeState.domElements),
            intent,
            forceTools,
            lessonContext: lessonContextObj,
          },
          { tl, br },
          true,
        );
        stream.cancelPendingFlush();

        // Check if user clicked cancel during network generation
        if (wasAborted()) {
          logger.info('[GeminiBrain] Task was aborted by user during AI generation. Halting pipeline.');
          return;
        }

        if (primary.thought) addLog(`AI Thoughts: ${primary.thought}`);
        useStore.getState().setAttachedDocument(null);
        useStore.getState().setLastUploadedImage(null);
        if (primary.correctedCount > 0) addLog(`Auto-corrected ${primary.correctedCount} AI argument errors.`);
        if (primary.error) addLog(`Respons AI terputus sebagian: ${primary.error.message}`);

        const finalMsg =
          cleanModelText(primary.textResponse) ||
          synthesizeFallbackResponse(primary.functionCalls, storeState.lessonPlan);
        if (useStreaming) {
          // Replace the streamed text with the server's cleaned final text and attach usage metadata.
          const tele = primary.telemetry;
          const meta = {
            text: finalMsg,
            telemetryId: tele?.id,
            tokens: tele?.totalTokens,
            latencyMs: tele?.latencyMs,
            costIdr: tele?.costIdr,
            model:
              tele?.model ||
              primary.model ||
              storeState.selectedOllamaModel ||
              storeState.selectedGeminiModel ||
              storeState.selectedVertexModel,
            provider: tele?.provider || primary.provider || storeState.aiPreference,
          };
          if (stream.id) {
            const id = stream.id;
            useStore.setState((state) => ({
              messages: state.messages.map((m) => (m.id === id ? { ...m, ...meta } : m)),
            }));
          } else {
            const messageId = newStreamMessageId();
            stream.id = messageId;
            addMessage({ id: messageId, role: 'model', ...meta });
          }
          setAgentMessage(finalMsg);
        }
        const answerMsgId = stream.id as string | null;

        // --- 4. SELF-CORRECTION (board feedback) ---
        // Runs AFTER this prompt released the AI lock (so the chat is not blocked while the actions play): it waits
        // for the actions to finish, measures the board and, if the AI left overlapping / clipped / off-screen content,
        // sends up to SELF_CORRECT_MAX_ITERATIONS short layout-only requests. See brain/selfCorrection.ts.
        if (selfCorrectOn && enqueuedCount > 0 && intent !== 'question') {
          const tracker = txTracker;
          txTracker = null; // ownership moves to the self-correction run (it stops the tracker when done)
          startSelfCorrection = createSelfCorrectionStarter({
            canvas,
            startIds,
            intent,
            tracker,
            answerMsgId,
            finalMsg,
            isProcessingRef,
            runModelTurn,
            cancelPendingFlush: stream.cancelPendingFlush,
            setThinking,
            setAgentMessage,
            addLog,
          });
        }
      } catch (error: any) {
        if (
          error?.name === 'AbortError' ||
          error?.message?.includes('dibatalkan') ||
          (thinkingStarted && !useStore.getState().isThinking)
        ) {
          logger.info('[GeminiBrain] Task was aborted cleanly by user. Suppressing error alerts.');
          return;
        }

        logger.error('Failed to process prompt', error);

        let errorMsg = 'Sinkronisasi kognitif gagal. Coba lagi atau periksa koneksi AI.';
        if (error instanceof AiServiceError) {
          errorMsg = error.message;
        } else if (error.message?.includes('Ollama Error')) {
          errorMsg = `Kesalahan AI Lokal: ${error.message.replace('Ollama Error: ', '')}`;
          if (error.message.includes('memory')) errorMsg += ' (Sistem kehabisan RAM)';
        }

        addMessage({ role: 'model', text: errorMsg });
        addLog(`AI error: ${errorMsg}`);
        setAgentMessage(errorMsg);
      } finally {
        txTracker?.stop();
        useStore.getState().setTaskAbortController(null);
        setThinking(false);
        sounds.stop('thinking');
        setGlobalProcessing(false);
        isProcessingRef.current = false;
        // Board feedback loop: starts only once the lock is free, and only for a prompt that completed normally.
        if (startSelfCorrection) startSelfCorrection();
      }
    },
    [setThinking, addAction, addLog, addMessage, setAgentMessage],
  );

  return { processUserPrompt, isProcessing: () => isGlobalProcessing() || isProcessingRef.current };
};
