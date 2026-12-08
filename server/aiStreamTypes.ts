/**
 * Provider-neutral streaming primitives shared by the Gemini / Vertex / Ollama adapters and the
 * `/api/ai/generate-stream` route. Pure helpers only (no network, no Express).
 */
import type { CanvasObjectData } from '../types';
import type { ViewportBounds } from './aiTools';

/** Everything a provider needs to build one agent request (mirrors the positional args of `generateAgentActions*`). */
export interface AgentGenerateParams {
  prompt: string;
  canvasImageBase64: string;
  canvasObjects: CanvasObjectData[];
  viewport: ViewportBounds;
  highResInputImage?: string | null;
  history?: { role: 'user' | 'model'; text: string }[];
  pageContext?: { current: number; total: number };
  domElements?: Record<string, any>;
  intent?: string;
  forceTools?: boolean;
  lessonContext?: any;
  boardObservation?: string;
  /** Already-allowlisted model id. */
  model?: string;
  signal?: AbortSignal;
}

export interface RawFunctionCall {
  name: string;
  args: Record<string, any>;
}

export interface StreamUsage {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
  [key: string]: unknown;
}

/** What a provider adapter yields. Function calls are RAW here: the route validates/sanitises each one. */
export type ProviderStreamEvent =
  | { type: 'text'; delta: string }
  | { type: 'thought'; delta: string }
  | { type: 'functionCall'; call: RawFunctionCall }
  | { type: 'usage'; usage: StreamUsage }
  /** Authoritative final user-visible text (e.g. Ollama text-mode tool extraction removed the JSON). */
  | { type: 'final'; textResponse: string };

/**
 * Thrown by an adapter (before it emitted anything) when the provider/model cannot stream at all.
 * The route then answers with a single non-stream call and emits the same event types.
 */
export class StreamUnsupportedError extends Error {
  constructor(message = 'Streaming is not supported for this provider/model') {
    super(message);
    this.name = 'StreamUnsupportedError';
  }
}

/** Heuristic for "this error means streaming specifically does not work" (not auth / quota / abort). */
export const looksLikeStreamUnsupported = (err: any): boolean => {
  if (err instanceof StreamUnsupportedError || err?.name === 'StreamUnsupportedError') return true;
  const status = Number(err?.status ?? err?.code);
  const msg = String(err?.message || '').toLowerCase();
  if (status === 501) return true;
  if (/does not support (tools|streaming)|streaming (is )?not supported|streamgeneratecontent.*(not (found|supported)|unimplemented)/.test(msg)) return true;
  return false;
};

/**
 * Removes `<think>...</think>` / `<thought>...</thought>` blocks from a text stream, even when the tags are
 * split across chunks. Returns the visible text for every pushed chunk (possibly empty).
 */
export class ThinkTagFilter {
  private pending = '';
  private inside: 'think' | 'thought' | null = null;
  private static readonly OPEN: Array<['think' | 'thought', string]> = [['think', '<think>'], ['thought', '<thought>']];
  private static readonly CLOSE = { think: '</think>', thought: '</thought>' } as const;

  /** Reasoning text swallowed so far (callers may surface it as `thought`). */
  swallowed = '';

  push(chunk: string): string {
    this.pending += chunk;
    let out = '';
    // eslint-disable-next-line no-constant-condition
    while (true) {
      if (this.inside) {
        const close = ThinkTagFilter.CLOSE[this.inside];
        const idx = this.pending.indexOf(close);
        if (idx === -1) {
          // Keep a possible partial closing tag; swallow the rest.
          const keep = this.partialSuffixLength(this.pending, close);
          this.swallowed += this.pending.slice(0, this.pending.length - keep);
          this.pending = this.pending.slice(this.pending.length - keep);
          return out;
        }
        this.swallowed += this.pending.slice(0, idx);
        this.pending = this.pending.slice(idx + close.length);
        this.inside = null;
        continue;
      }
      let firstIdx = -1;
      let firstKind: 'think' | 'thought' | null = null;
      let firstTag = '';
      for (const [kind, tag] of ThinkTagFilter.OPEN) {
        const idx = this.pending.indexOf(tag);
        if (idx !== -1 && (firstIdx === -1 || idx < firstIdx)) {
          firstIdx = idx;
          firstKind = kind;
          firstTag = tag;
        }
      }
      if (firstIdx !== -1 && firstKind) {
        out += this.pending.slice(0, firstIdx);
        this.pending = this.pending.slice(firstIdx + firstTag.length);
        this.inside = firstKind;
        continue;
      }
      // No complete opening tag: emit everything except a trailing partial "<think..." prefix.
      const keep = Math.max(...ThinkTagFilter.OPEN.map(([, tag]) => this.partialSuffixLength(this.pending, tag)));
      out += this.pending.slice(0, this.pending.length - keep);
      this.pending = this.pending.slice(this.pending.length - keep);
      return out;
    }
  }

  /** Call at end of stream: releases a held partial tag as plain text (unless inside a think block). */
  flush(): string {
    const rest = this.inside ? '' : this.pending;
    if (this.inside) this.swallowed += this.pending;
    this.pending = '';
    this.inside = null;
    return rest;
  }

  private partialSuffixLength(text: string, tag: string): number {
    const max = Math.min(text.length, tag.length - 1);
    for (let len = max; len > 0; len--) {
      if (tag.startsWith(text.slice(text.length - len))) return len;
    }
    return 0;
  }
}

/** True when text starts like a raw JSON / fenced-JSON tool payload (local SLMs sometimes answer that way). */
export const looksLikeStructuredPayload = (text: string): boolean => {
  const t = text.trimStart();
  if (!t) return false;
  return t.startsWith('{') || t.startsWith('[') || /^```\s*(json)?/i.test(t);
};

/** Reads a fetch Response body as decoded text chunks; always cancels the reader when the consumer stops. */
export async function* iterateBodyText(
  body: ReadableStream<Uint8Array> | null | undefined,
  signal?: AbortSignal
): AsyncGenerator<string> {
  if (!body) return;
  const reader = body.getReader();
  const decoder = new TextDecoder();
  try {
    while (true) {
      if (signal?.aborted) break;
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        const text = decoder.decode(value, { stream: true });
        if (text) yield text;
      }
    }
    const tail = decoder.decode();
    if (tail) yield tail;
  } finally {
    await reader.cancel().catch(() => {});
  }
}
