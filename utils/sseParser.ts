/**
 * Minimal, dependency-free Server-Sent-Events parser (WHATWG "event stream" format).
 *
 * Pure and incremental: feed it arbitrary string chunks (they may split a line, a CRLF pair or an event
 * anywhere) and it returns the events completed so far. Used by the browser client (`services/aiService.ts`)
 * and by the server when it consumes Vertex `:streamGenerateContent?alt=sse`.
 */

export interface SseEvent {
  /** `event:` field (undefined when absent). */
  event?: string;
  /** Concatenated `data:` lines joined with "\n". */
  data: string;
  /** `id:` field (undefined when absent). */
  id?: string;
  /** `retry:` field in ms (undefined when absent / invalid). */
  retry?: number;
}

export class SseParser {
  private buffer = '';
  private dataLines: string[] = [];
  private eventName: string | undefined;
  private lastId: string | undefined;
  private retry: number | undefined;
  private hasFields = false;

  /** Feeds a chunk, returns every event completed by it. */
  push(chunk: string): SseEvent[] {
    if (!chunk) return [];
    const events: SseEvent[] = [];
    let text = this.buffer + chunk;
    // A "\r" at the very end may be the first half of "\r\n": keep it for the next chunk.
    let carry = '';
    if (text.endsWith('\r')) {
      carry = '\r';
      text = text.slice(0, -1);
    }
    // Normalise line endings.
    const normalised = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const lines = normalised.split('\n');
    this.buffer = (lines.pop() ?? '') + carry;
    for (const line of lines) {
      const ev = this.processLine(line);
      if (ev) events.push(ev);
    }
    return events;
  }

  /** Call at end-of-stream: dispatches a trailing event that was not terminated by a blank line. */
  flush(): SseEvent[] {
    const events: SseEvent[] = [];
    if (this.buffer) {
      const ev = this.processLine(this.buffer.replace(/\r$/, ''));
      this.buffer = '';
      if (ev) events.push(ev);
    }
    const tail = this.dispatch();
    if (tail) events.push(tail);
    return events;
  }

  private processLine(line: string): SseEvent | null {
    if (line === '') return this.dispatch();
    if (line.startsWith(':')) return null; // comment / heartbeat
    const idx = line.indexOf(':');
    const field = idx === -1 ? line : line.slice(0, idx);
    let value = idx === -1 ? '' : line.slice(idx + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    switch (field) {
      case 'data':
        this.dataLines.push(value);
        this.hasFields = true;
        break;
      case 'event':
        this.eventName = value;
        this.hasFields = true;
        break;
      case 'id':
        if (!value.includes('\u0000')) this.lastId = value;
        this.hasFields = true;
        break;
      case 'retry':
        if (/^\d+$/.test(value)) this.retry = Number(value);
        this.hasFields = true;
        break;
      default:
        break; // unknown fields are ignored per spec
    }
    return null;
  }

  private dispatch(): SseEvent | null {
    if (!this.hasFields) return null;
    const hadData = this.dataLines.length > 0;
    const ev: SseEvent = {
      data: this.dataLines.join('\n'),
      ...(this.eventName !== undefined ? { event: this.eventName } : {}),
      ...(this.lastId !== undefined ? { id: this.lastId } : {}),
      ...(this.retry !== undefined ? { retry: this.retry } : {})
    };
    this.dataLines = [];
    this.eventName = undefined;
    this.retry = undefined;
    this.hasFields = false;
    // Per spec an event without data is not dispatched.
    return hadData ? ev : null;
  }
}

/** Parses a complete SSE document at once. */
export const parseSseText = (text: string): SseEvent[] => {
  const parser = new SseParser();
  return [...parser.push(text), ...parser.flush()];
};

/** Parses each event's `data` as JSON; invalid JSON payloads are skipped (never thrown). */
export const parseSseJson = <T = unknown>(events: SseEvent[]): T[] => {
  const out: T[] = [];
  for (const ev of events) {
    try {
      out.push(JSON.parse(ev.data) as T);
    } catch {
      /* skip malformed event */
    }
  }
  return out;
};

/** Serialises one JSON payload as an SSE `data:` event (used by the server). */
export const formatSseData = (payload: unknown): string => `data: ${JSON.stringify(payload)}\n\n`;

/** Newline-delimited JSON (Ollama `/api/chat` stream) incremental splitter. */
export class NdjsonParser {
  private buffer = '';

  push(chunk: string): unknown[] {
    this.buffer += chunk;
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() ?? '';
    return this.parseLines(lines);
  }

  flush(): unknown[] {
    const rest = this.buffer;
    this.buffer = '';
    return this.parseLines([rest]);
  }

  private parseLines(lines: string[]): unknown[] {
    const out: unknown[] = [];
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      try {
        out.push(JSON.parse(line));
      } catch {
        /* partial / malformed line */
      }
    }
    return out;
  }
}
