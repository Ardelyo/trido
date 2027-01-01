/**
 * What passes between the teacher's browser and Vertex's OpenAI-compatible chat endpoint.
 *
 * Vertex speaks the browser's format already, so nothing is translated: a request is rebuilt field
 * by field (only what the classroom needs gets through), and the reply is passed on while the token
 * count is read from it.
 */

const ROLES = new Set(['system', 'user', 'assistant', 'tool']);
const TOOL_NAME = /^[a-zA-Z0-9_.-]{1,64}$/;
const IMAGE_DATA = /^data:image\/(?:png|jpeg|gif|webp);base64,/;
/** Google's documented value for a tool call whose thought signature is not available. */
export const NO_SIGNATURE = 'skip_thought_signature_validator';

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

const cleanContent = (content: unknown): string | unknown[] => {
  if (!Array.isArray(content)) return text(content);
  return content.flatMap((part: any): unknown[] => {
    if (part?.type === 'text' && typeof part.text === 'string' && part.text) return [{ type: 'text', text: part.text }];
    // Only pictures sent with the request: a web address would make Google fetch it.
    const url = part?.type === 'image_url' ? text(part.image_url?.url) : '';
    return IMAGE_DATA.test(url) ? [{ type: 'image_url', image_url: { url } }] : [];
  });
};

const jsonArguments = (raw: unknown): string => {
  try {
    const value = JSON.parse(text(raw) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? JSON.stringify(value) : '{}';
  } catch {
    return '{}';
  }
};

/** The conversation, with every field the browser may not set removed. */
export const cleanMessages = (source: any[]): any[] => {
  const out: any[] = [];
  for (const m of source) {
    if (!m || !ROLES.has(m.role)) continue;
    const content = cleanContent(m.content);
    if (m.role === 'tool') {
      out.push({ role: 'tool', tool_call_id: text(m.tool_call_id), ...(m.name ? { name: text(m.name) } : {}), content: content.length ? content : '(tanpa hasil)' });
      continue;
    }
    const calls = m.role === 'assistant' && Array.isArray(m.tool_calls) ? m.tool_calls : [];
    const toolCalls = calls.flatMap((call: any, index: number): unknown[] => {
      const name = text(call?.function?.name);
      if (!TOOL_NAME.test(name)) return [];
      // Gemini 3 and later refuse a replayed call without its signature; only the first of a
      // parallel set carries one.
      const signature = text(call?.extra_content?.google?.thought_signature) || (index === 0 ? NO_SIGNATURE : '');
      return [{
        id: text(call?.id) || `call_${out.length}_${index}`,
        type: 'function',
        function: { name, arguments: jsonArguments(call?.function?.arguments) },
        ...(signature ? { extra_content: { google: { thought_signature: signature } } } : {}),
      }];
    });
    if (toolCalls.length) out.push({ role: 'assistant', content: content.length ? content : null, tool_calls: toolCalls });
    else if (content.length) out.push({ role: m.role, content });
  }
  // A conversation has to open with the user, after any instructions.
  const first = out.findIndex((m) => m.role !== 'system');
  while (first >= 0 && out[first] && out[first].role !== 'user') out.splice(first, 1);
  return out;
};

export const cleanTools = (tools: unknown): unknown[] =>
  (Array.isArray(tools) ? tools : []).flatMap((tool: any): unknown[] => {
    const fn = tool?.function;
    if (!fn || !TOOL_NAME.test(text(fn.name))) return [];
    const schema = fn.parameters && typeof fn.parameters === 'object' ? fn.parameters : {};
    return [{ type: 'function', function: { name: fn.name, description: text(fn.description), parameters: { ...schema, type: 'object' } } }];
  });

/** A generous guess at the input tokens, used to hold budget before the real count is known. */
export const estimateInputTokens = (messages: any[], tools: unknown[]): number => {
  let pictures = 0;
  const words = JSON.stringify({ messages, tools }, (_key, value) => {
    if (typeof value === 'string' && IMAGE_DATA.test(value)) { pictures += 1; return ''; }
    return value;
  });
  return Math.ceil(words.length / 3) + pictures * 2000;
};

export interface Usage { input: number; output: number }

/** Thinking is billed as output but is not in completion_tokens, so output is total minus prompt. */
export const usageFrom = (usage: any): Usage | null => {
  const input = Number(usage?.prompt_tokens);
  const total = Number(usage?.total_tokens);
  if (!Number.isFinite(input) || !Number.isFinite(total)) return null;
  return { input, output: Math.max(0, total - input, Number(usage?.completion_tokens) || 0) };
};

const NOTES: Record<string, string> = {
  length: 'Jawabannya terlalu panjang dan terpotong. Coba minta bagian yang lebih kecil.',
  content_filter: 'Maaf, saya tidak bisa membantu permintaan itu.',
};

/** Add the note a teacher needs when a reply ended early. */
export const withEndNote = (choice: any, field: 'delta' | 'message'): boolean => {
  const note = NOTES[choice?.finish_reason];
  if (!note) return false;
  const part = (choice[field] ??= {});
  part.content = part.content ? `${part.content}\n\n${note}` : note;
  // A cut-off reply can leave half a tool call: never hand that over to be run.
  delete part.tool_calls;
  return true;
};

/**
 * Pass Vertex's server-sent events to the browser, reading the token count on the way.
 *
 * :param upstream: Vertex's response body.
 * :param done: Called once, before the stream closes, with the usage if it was reported.
 * :param stop: Aborts the upstream request when the browser goes away.
 */
export const relayStream = (
  upstream: ReadableStream<Uint8Array>,
  done: (usage: Usage | null) => Promise<void>,
  stop: () => void,
): ReadableStream<Uint8Array> => {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const reader = upstream.getReader();
  let gone = false;
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (line: string) => { if (!gone) controller.enqueue(encoder.encode(`${line}\n\n`)); };
      let buffer = '';
      let usage: Usage | null = null;
      let finished = false;
      const handle = (line: string) => {
        if (!line.startsWith('data:')) return;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') return;
        try {
          const chunk = JSON.parse(payload);
          usage = usageFrom(chunk.usage) ?? usage;
          const choice = chunk.choices?.[0];
          if (choice?.finish_reason) finished = true;
          send(choice && withEndNote(choice, 'delta') ? `data: ${JSON.stringify(chunk)}` : `data: ${payload}`);
        } catch {
          /* a broken line is dropped */
        }
      };
      try {
        for (;;) {
          const { value, done: end } = await reader.read();
          buffer += end ? `${decoder.decode()}\n` : decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) handle(line.trim());
          if (end) break;
        }
        if (!finished) throw new Error('incomplete stream');
      } catch (err: any) {
        if (!gone) console.error('[agent-gateway] stream broke', { name: err?.name });
        send(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: '\n\nSambungan ke AI terputus. Coba lagi.' }, finish_reason: 'stop' }] })}`);
      } finally {
        await done(usage);
        if (!gone) {
          send('data: [DONE]');
          controller.close();
        }
      }
    },
    cancel() {
      gone = true;
      stop();
      reader.cancel().catch(() => {});
    },
  });
};
