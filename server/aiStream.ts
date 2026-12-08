/**
 * Orchestration for `POST /api/ai/generate-stream`: provider streaming with mode fallback, per-call validation
 * and single-call (non-stream) fallback. Transport-agnostic: the route supplies `emit` (SSE writer).
 *
 * Client-facing event contract (one JSON object per SSE `data:` line):
 *   { type:'text', delta }
 *   { type:'functionCall', call:{ name, args } }          // already validated / sanitised, one per completed call
 *   { type:'done', textResponse, thought?, functionCallCount, validationErrors, usageMetadata?, streamed, provider, model, telemetry? }
 *   { type:'error', error, code, retryable }
 */
import type { CanvasObjectData } from '../types';
import { createLogger } from '../utils/logger';
import { filterCallsForIntent, getCapability, validateFunctionCalls } from './aiTools';
import { generateAgentActionsGemini, streamAgentActionsGemini } from './geminiAdapter';
import { generateAgentActionsOllama, streamAgentActionsOllama } from './ollamaAdapter';
import { generateAgentActionsVertex, streamAgentActionsVertex } from './vertexAdapter';
import { looksLikeStreamUnsupported } from './aiStreamTypes';
import type { AgentGenerateParams, ProviderStreamEvent, StreamUsage } from './aiStreamTypes';
import { normalizeStatus } from './aiErrors';

const logger = createLogger('ai-stream');

export type StreamMode = 'vertex' | 'gemini' | 'ollama';

export type AgentStreamEvent =
  | { type: 'text'; delta: string }
  | { type: 'functionCall'; call: { name: string; args: Record<string, any> } }
  | {
      type: 'done';
      textResponse: string;
      thought?: string;
      functionCallCount: number;
      validationErrors: string[];
      usageMetadata?: StreamUsage;
      streamed: boolean;
      provider?: string;
      model?: string;
      telemetry?: Record<string, unknown>;
    }
  | { type: 'error'; error: string; code: string; retryable: boolean };

/** Client-visible events only (`done` / `error` are produced by the route from the outcome). */
export type EmittedStreamEvent = Extract<AgentStreamEvent, { type: 'text' | 'functionCall' }>;

export interface StreamRunOptions {
  candidateModes: StreamMode[];
  /** Per-mode model id (already allowlisted). */
  modelFor: (mode: StreamMode) => string;
  params: Omit<AgentGenerateParams, 'model' | 'signal'>;
  geminiApiKey?: string;
  ollamaBaseUrl?: string;
  signal: AbortSignal;
  emit: (event: EmittedStreamEvent) => void;
  /** Called whenever a mode is about to be tried (telemetry bookkeeping). */
  onMode?: (mode: StreamMode, model: string) => void;
}

export interface StreamOutcome {
  ok: boolean;
  aborted: boolean;
  mode?: StreamMode;
  model?: string;
  textResponse: string;
  thought: string;
  functionCalls: Array<{ name: string; args: Record<string, any> }>;
  validationErrors: string[];
  usageMetadata?: StreamUsage;
  /** True when the provider streamed; false when one blocking call was emulated as a stream. */
  streamed: boolean;
  /** Something already reached the client, so the request can no longer be retried on another provider. */
  emittedAny: boolean;
  error?: unknown;
}

const upstreamStreamingEnabled = (): boolean => process.env.TRIDO_STREAM_UPSTREAM !== '0';

export const runAgentStream = async (opts: StreamRunOptions): Promise<StreamOutcome> => {
  const { candidateModes, modelFor, params, signal, emit } = opts;
  let emittedAny = false;
  let lastError: unknown = null;

  const baseOutcome = (): StreamOutcome => ({
    ok: false, aborted: false, textResponse: '', thought: '', functionCalls: [], validationErrors: [],
    streamed: true, emittedAny
  });

  const canvasObjects = (Array.isArray(params.canvasObjects) ? params.canvasObjects : []) as CanvasObjectData[];
  const domElements = params.domElements && typeof params.domElements === 'object' ? params.domElements : {};

  for (const mode of candidateModes) {
    if (signal.aborted) return { ...baseOutcome(), aborted: true };
    const model = modelFor(mode);
    opts.onMode?.(mode, model);
    const capability = getCapability(model);

    // One attempt's accumulators. Reset on retry; `emittedAny` is cross-attempt and blocks retries.
    let outcome = baseOutcome();
    outcome.mode = mode;
    outcome.model = model;
    let textAcc = '';
    let finalText: string | null = null;

    const reset = () => {
      outcome = { ...baseOutcome(), mode, model };
      textAcc = '';
      finalText = null;
    };

    const sendText = (delta: string) => {
      if (!delta) return;
      textAcc += delta;
      emittedAny = true;
      emit({ type: 'text', delta });
    };

    const sendCall = (raw: { name: string; args: Record<string, any> }) => {
      if (outcome.functionCalls.length >= capability.maxToolCallsPerRequest) {
        outcome.validationErrors.push(`Call cap reached (${capability.maxToolCallsPerRequest}); extra calls dropped`);
        return;
      }
      // Same validation / sanitisation as the blocking path, applied to each completed call.
      const validation = validateFunctionCalls([raw], canvasObjects, domElements);
      if (!validation.isValid) outcome.validationErrors.push(...validation.errors);
      for (const fixed of filterCallsForIntent(validation.fixedCalls, params.intent)) {
        outcome.functionCalls.push(fixed);
        emittedAny = true;
        emit({ type: 'functionCall', call: { name: fixed.name, args: fixed.args || {} } });
      }
    };

    const runStreamed = async () => {
      const full: AgentGenerateParams = { ...params, model, signal };
      const gen: AsyncGenerator<ProviderStreamEvent> =
        mode === 'vertex' ? streamAgentActionsVertex(full)
        : mode === 'gemini' ? streamAgentActionsGemini({ ...full, customKey: opts.geminiApiKey })
        : streamAgentActionsOllama({ ...full, customUrl: opts.ollamaBaseUrl });
      // `break` / a throw closes the generator, which cancels the upstream HTTP body or SDK stream.
      for await (const ev of gen) {
        if (signal.aborted) break;
        if (ev.type === 'text') sendText(ev.delta);
        else if (ev.type === 'thought') outcome.thought += ev.delta;
        else if (ev.type === 'functionCall') sendCall(ev.call);
        else if (ev.type === 'usage') outcome.usageMetadata = ev.usage;
        else if (ev.type === 'final') finalText = ev.textResponse;
      }
    };

    const runBlocking = async () => {
      outcome.streamed = false;
      let res: any;
      if (mode === 'vertex') {
        res = await generateAgentActionsVertex(
          params.prompt, params.canvasImageBase64, canvasObjects as any, params.viewport, params.highResInputImage,
          (params.history || []) as any, params.pageContext, domElements, params.intent, params.forceTools,
          params.lessonContext, model, signal, params.boardObservation
        );
      } else if (mode === 'gemini') {
        res = await generateAgentActionsGemini(
          params.prompt, params.canvasImageBase64, canvasObjects, params.viewport, params.highResInputImage,
          (params.history || []) as any, params.pageContext, domElements, opts.geminiApiKey, params.intent,
          params.forceTools, params.lessonContext, model, signal, params.boardObservation
        );
      } else {
        res = await generateAgentActionsOllama(
          params.prompt, params.canvasImageBase64, canvasObjects, params.viewport, params.highResInputImage,
          (params.history || []) as any, params.pageContext, domElements, opts.ollamaBaseUrl, params.intent,
          params.forceTools, params.lessonContext, model, signal, params.boardObservation
        );
      }
      if (signal.aborted) return;
      if (typeof res?.textResponse === 'string' && res.textResponse) sendText(res.textResponse);
      finalText = typeof res?.textResponse === 'string' ? res.textResponse : null;
      outcome.thought = res?.thought || '';
      outcome.usageMetadata = res?.usageMetadata;
      if (Array.isArray(res?.validationErrors)) outcome.validationErrors.push(...res.validationErrors);
      // Adapter output is already validated; only the intent allow-list and the call cap remain.
      for (const call of filterCallsForIntent<any>(Array.isArray(res?.functionCalls) ? res.functionCalls : [], params.intent)) {
        if (outcome.functionCalls.length >= capability.maxToolCallsPerRequest) break;
        outcome.functionCalls.push(call);
        emittedAny = true;
        emit({ type: 'functionCall', call: { name: call.name, args: call.args || {} } });
      }
    };

    const finish = (): StreamOutcome => ({
      ...outcome,
      ok: true,
      textResponse: (finalText ?? textAcc).trim(),
      emittedAny
    });

    for (let attempt = 0; attempt < 2; attempt++) {
      reset();
      try {
        logger.info(`Attempting /generate-stream with mode: ${mode}${attempt > 0 ? ' (retry)' : ''}`);
        if (upstreamStreamingEnabled()) await runStreamed();
        else await runBlocking();
        if (signal.aborted) return { ...outcome, ok: false, aborted: true, textResponse: textAcc, emittedAny };
        return finish();
      } catch (err: any) {
        if (signal.aborted) return { ...outcome, ok: false, aborted: true, textResponse: textAcc, emittedAny };

        // Mid-stream failure: part of the answer is already on the client. Keep it, report the error.
        if (emittedAny) {
          logger.warn(`Stream failed mid-way with mode: ${mode}`, { status: normalizeStatus(err) });
          return { ...outcome, ok: false, textResponse: textAcc.trim(), emittedAny, error: err };
        }

        // The provider/model cannot stream: answer with ONE blocking call and emit the same event types.
        if (upstreamStreamingEnabled() && looksLikeStreamUnsupported(err)) {
          logger.warn(`Streaming unsupported on ${mode}; falling back to a single call`);
          try {
            reset();
            await runBlocking();
            if (signal.aborted) return { ...outcome, ok: false, aborted: true, textResponse: textAcc, emittedAny };
            return finish();
          } catch (fallbackErr: any) {
            if (signal.aborted) return { ...outcome, ok: false, aborted: true, textResponse: textAcc, emittedAny };
            if (emittedAny) return { ...outcome, ok: false, textResponse: textAcc.trim(), emittedAny, error: fallbackErr };
            lastError = fallbackErr;
            break;
          }
        }

        const is500 = normalizeStatus(err) === 500 || err?.message?.includes('"code":500');
        if (attempt === 0 && is500) {
          logger.warn(`[Retry] 500 from ${mode} (stream), retrying in 1.2s...`);
          await new Promise(r => setTimeout(r, Number(process.env.TRIDO_STREAM_RETRY_DELAY_MS ?? 1200)));
          continue;
        }
        lastError = err;
        break;
      }
    }
  }

  return { ...baseOutcome(), error: lastError ?? new Error('Semua penyedia AI yang dikonfigurasi gagal memproses permintaan.') };
};
