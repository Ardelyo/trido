import { useStore } from '../../store';
import { AiServiceError, generateActions, generateStream } from '../../services/aiService';
import type { GenerateParams } from '../../services/aiService';
import type { AgentAction, ChatMessage, Point } from '../../types';
import { createCallConverter } from './callConverter';
import { cleanModelText, newStreamMessageId, synthesizeFallbackResponse } from './text';
import type { StreamMessageWriter } from './streamMessage';

export interface ModelTurnResult {
  textResponse: string;
  functionCalls: any[];
  thought: string;
  telemetry?: any;
  model?: string;
  provider?: string;
  error?: AiServiceError;
  correctedCount: number;
}

export interface ModelTurnDeps {
  useStreaming: boolean;
  maxCalls: number;
  /** Controller of the primary request; the self-correction turn passes its own. */
  abortController: AbortController;
  stream: StreamMessageWriter;
  /** Queues actions for the agent processor (and counts them). */
  enqueue: (actions: AgentAction[]) => void;
  addMessage: (msg: ChatMessage) => void;
  setAgentMessage: (msg: string | null) => void;
  storeState: ReturnType<typeof useStore.getState>;
}

/**
 * One request/response round trip. Streaming: each completed call is converted and enqueued immediately
 * (same conversion path as the batch mode). Non-streaming: everything is converted after the response.
 */
export const createModelTurnRunner =
  (deps: ModelTurnDeps) =>
  async (
    params: GenerateParams,
    view: { tl: Point; br: Point },
    showMessage: boolean,
    ctl: AbortController = deps.abortController,
  ): Promise<ModelTurnResult> => {
    const { useStreaming, maxCalls, stream, enqueue, addMessage, setAgentMessage, storeState } = deps;
    const converter = createCallConverter({ tl: view.tl, br: view.br, maxCalls });
    const isLive = () => !ctl.signal.aborted && useStore.getState().isThinking;
    const collected: any[] = [];
    let result: ModelTurnResult;

    if (useStreaming) {
      const res = await generateStream(
        params,
        {
          onText: (_delta, full) => {
            if (showMessage && isLive()) stream.onText(full);
          },
          onFunctionCall: (call) => {
            if (!isLive()) return;
            collected.push(call);
            if (showMessage && !stream.id) stream.write('Mengerjakan di papan…');
            enqueue(converter.push(call));
          },
        },
        ctl.signal,
      );
      if (isLive()) {
        const tail = converter.flush();
        enqueue([...tail.paths, ...tail.mindmap]);
      }
      result = {
        textResponse: res.textResponse,
        functionCalls: collected,
        thought: res.thought,
        telemetry: res.telemetry,
        model: res.model,
        provider: res.provider,
        error: res.error,
        correctedCount: converter.correctedCount,
      };
    } else {
      const data = await generateActions(params, ctl.signal);
      const calls: any[] = Array.isArray(data?.functionCalls) ? data.functionCalls : [];
      result = {
        textResponse: data?.textResponse || '',
        functionCalls: calls,
        thought: data?.thought || '',
        telemetry: data?.telemetry,
        model: data?.model,
        provider: data?.provider,
        correctedCount: 0,
      };
      if (isLive()) {
        if (showMessage) {
          // The message is published before the actions run (same order as before streaming existed).
          const msg = cleanModelText(result.textResponse) || synthesizeFallbackResponse(calls, storeState.lessonPlan);
          const tele = result.telemetry;
          const messageId = newStreamMessageId();
          stream.id = messageId;
          addMessage({
            id: messageId,
            role: 'model',
            text: msg,
            telemetryId: tele?.id,
            tokens: tele?.totalTokens,
            latencyMs: tele?.latencyMs,
            costIdr: tele?.costIdr,
            model:
              tele?.model ||
              data?.model ||
              storeState.selectedOllamaModel ||
              storeState.selectedGeminiModel ||
              storeState.selectedVertexModel,
            provider: tele?.provider || data?.provider || storeState.aiPreference,
          });
          setAgentMessage(msg);
        }
        const others: AgentAction[] = [];
        for (const call of calls) others.push(...converter.push(call));
        const tail = converter.flush();
        // Same order as before: connectors, then the mindmap, then everything else.
        enqueue([...tail.paths, ...tail.mindmap, ...others]);
        result.correctedCount = converter.correctedCount;
      }
    }
    return result;
  };
