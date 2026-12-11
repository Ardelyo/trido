/**
 * Translation between the OpenAI-style chat the agent runtime speaks in the browser and the Claude
 * Messages API.
 *
 * Claude asks for its thinking blocks to come back with the tool calls they led to, and the OpenAI
 * format has no field for them. They travel inside the tool call id ("toolu_x~<base64>"), which the
 * runtime returns unchanged, so the server stays stateless.
 *
 * Relative imports use ".js" suffixes so the module also resolves in a native-ESM bundle.
 */
import type {
  BetaContentBlockParam,
  BetaMessage,
  BetaMessageParam,
  BetaRawMessageStreamEvent,
} from '@anthropic-ai/sdk/resources/beta/messages/messages.js';

type Thinking = { type: 'thinking'; thinking: string; signature: string } | { type: 'redacted_thinking'; data: string };

const SEPARATOR = '~';

/** Claude accepts only letters, digits, "_" and "-" in a tool id. */
const safeId = (id: unknown): string => String(id ?? '').replace(/[^a-zA-Z0-9_-]/g, '_') || 'call';

const packId = (id: string, thinking: Thinking[]): string =>
  thinking.length ? `${id}${SEPARATOR}${Buffer.from(JSON.stringify(thinking), 'utf8').toString('base64url')}` : id;

/** Split a tool id from the browser into Claude's id and the thinking it carried. */
export const unpackId = (packed: unknown): { id: string; thinking: Thinking[] } => {
  const [id, carried] = String(packed ?? '').split(SEPARATOR);
  if (!carried) return { id: safeId(id), thinking: [] };
  try {
    const parsed = JSON.parse(Buffer.from(carried, 'base64url').toString('utf8'));
    // Rebuilt field by field: nothing else a client packs in here reaches the model.
    const thinking: Thinking[] = (Array.isArray(parsed) ? parsed : []).flatMap((b: any): Thinking[] => {
      if (b?.type === 'thinking' && typeof b.signature === 'string') {
        return [{ type: 'thinking', thinking: String(b.thinking ?? ''), signature: b.signature }];
      }
      if (b?.type === 'redacted_thinking' && typeof b.data === 'string') return [{ type: 'redacted_thinking', data: b.data }];
      return [];
    });
    return { id: safeId(id), thinking };
  } catch {
    return { id: safeId(id), thinking: [] };
  }
};

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((p: any) => (p?.type === 'text' ? String(p.text ?? '') : '')).join('')
      : '';

const userBlocks = (content: unknown): BetaContentBlockParam[] => {
  if (!Array.isArray(content)) return textOf(content) ? [{ type: 'text', text: textOf(content) }] : [];
  return content.flatMap((part: any): BetaContentBlockParam[] => {
    if (part?.type === 'text' && part.text) return [{ type: 'text', text: String(part.text) }];
    const url = part?.type === 'image_url' ? String(part.image_url?.url ?? '') : '';
    const data = /^data:(image\/(?:png|jpeg|gif|webp));base64,(.+)$/s.exec(url);
    if (data) return [{ type: 'image', source: { type: 'base64', media_type: data[1] as 'image/png', data: data[2] } }];
    if (url.startsWith('https://')) return [{ type: 'image', source: { type: 'url', url } }];
    return [];
  });
};

const parseArguments = (raw: unknown): Record<string, unknown> => {
  try {
    const value = JSON.parse(String(raw || '{}'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
};

/** OpenAI-style messages to Claude's system text and message list. */
export const toClaudeMessages = (source: any[]): { system: string; messages: BetaMessageParam[] } => {
  const system: string[] = [];
  const turns: { role: 'user' | 'assistant'; content: BetaContentBlockParam[] }[] = [];
  const push = (role: 'user' | 'assistant', blocks: BetaContentBlockParam[]) => {
    if (!blocks.length) return;
    const last = turns[turns.length - 1];
    if (last?.role === role) last.content.push(...blocks);
    else turns.push({ role, content: blocks });
  };

  for (const message of source) {
    if (message.role === 'system') {
      const text = textOf(message.content);
      if (text) system.push(text);
    } else if (message.role === 'user') {
      push('user', userBlocks(message.content));
    } else if (message.role === 'tool') {
      push('user', [{ type: 'tool_result', tool_use_id: unpackId(message.tool_call_id).id, content: textOf(message.content) || '(tanpa hasil)' }]);
    } else {
      const text = textOf(message.content);
      const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
      const blocks: BetaContentBlockParam[] = [];
      calls.forEach((call: any, index: number) => {
        const { id, thinking } = unpackId(call?.id);
        blocks.push(...thinking);
        // The words the model said came before its first tool call.
        if (index === 0 && text) blocks.push({ type: 'text', text });
        blocks.push({ type: 'tool_use', id, name: String(call?.function?.name ?? ''), input: parseArguments(call?.function?.arguments) });
      });
      if (!calls.length && text) blocks.push({ type: 'text', text });
      push('assistant', blocks);
    }
  }
  // A conversation has to open with the user.
  while (turns[0]?.role === 'assistant') turns.shift();
  return { system: system.join('\n\n'), messages: turns };
};

/** OpenAI-style function tools to Claude tools. */
export const toClaudeTools = (tools: any[] | undefined) =>
  (tools || []).flatMap((tool: any) => {
    const fn = tool?.function;
    if (!fn?.name) return [];
    const schema = fn.parameters && typeof fn.parameters === 'object' ? fn.parameters : {};
    return [{
      name: String(fn.name),
      description: String(fn.description ?? ''),
      input_schema: { ...schema, type: 'object' as const },
    }];
  });

const REFUSED = 'Maaf, saya tidak bisa membantu permintaan itu.';
const CUT_OFF = 'Jawabannya terlalu panjang dan terpotong. Coba minta bagian yang lebih kecil.';

/** Collects one reply, block by block, and says what the browser should receive. */
const createReply = () => {
  let thinking: Thinking[] = [];
  let calls: { id: string; type: 'function'; function: { name: string; arguments: string } }[] = [];
  return {
    /** A finished content block (text is forwarded by the caller as it arrives). */
    add(block: any): void {
      if (block.type === 'thinking' || block.type === 'redacted_thinking') thinking.push(block);
      else if (block.type === 'fallback') { thinking = []; calls = []; } // another model took over
      else if (block.type === 'tool_use') {
        const args = typeof block.input === 'string' ? block.input || '{}' : JSON.stringify(block.input ?? {});
        calls.push({ id: packId(block.id, thinking), type: 'function', function: { name: block.name, arguments: args } });
        thinking = [];
      }
    },
    /** The tool calls to run, any closing words and the finish reason. */
    finish(stopReason: string | null, saidSomething: boolean) {
      // A refused or truncated turn can leave half a tool call: never hand that over to be run.
      const unfinished = stopReason === 'refusal' || stopReason === 'max_tokens';
      const usable = unfinished ? [] : calls.filter((c) => {
        try { JSON.parse(c.function.arguments); return true; } catch { return false; }
      });
      const note = stopReason === 'refusal' ? REFUSED : stopReason === 'max_tokens' ? CUT_OFF : '';
      const reason = stopReason === 'refusal' ? 'content_filter' : stopReason === 'max_tokens' ? 'length' : usable.length ? 'tool_calls' : 'stop';
      return { toolCalls: usable, note: note && saidSomething ? `\n\n${note}` : note, reason };
    },
  };
};

const usageOf = (usage: any) => {
  const prompt = (usage?.input_tokens ?? 0) + (usage?.cache_creation_input_tokens ?? 0) + (usage?.cache_read_input_tokens ?? 0);
  const completion = usage?.output_tokens ?? 0;
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion };
};

/** A finished Claude message as an OpenAI chat completion. */
export const toCompletion = (message: BetaMessage) => {
  const reply = createReply();
  let text = '';
  for (const block of message.content as any[]) {
    if (block.type === 'text') text += block.text;
    else reply.add(block);
  }
  const done = reply.finish(message.stop_reason, !!text);
  return {
    id: message.id,
    object: 'chat.completion',
    model: message.model,
    choices: [{
      index: 0,
      message: { role: 'assistant', content: text + done.note || null, ...(done.toolCalls.length ? { tool_calls: done.toolCalls } : {}) },
      finish_reason: done.reason,
    }],
    usage: usageOf(message.usage),
  };
};

/**
 * Claude's stream events as the server-sent events of an OpenAI chat stream. Text is passed on as
 * it arrives; tool calls are sent once the reply has ended, when it is known they are complete.
 *
 * :param events: The SDK's raw message stream.
 * :param stop: Aborts the upstream request when the browser goes away.
 * :return: The bytes to send to the browser.
 */
export const toOpenAiStream = (events: AsyncIterable<BetaRawMessageStreamEvent>, stop: () => void): ReadableStream<Uint8Array> => {
  const encoder = new TextEncoder();
  let gone = false;
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      let id = '';
      let model = '';
      const send = (delta: Record<string, unknown> | null, finish: string | null = null, extra: Record<string, unknown> = {}) => {
        if (gone) return;
        const chunk = { id, object: 'chat.completion.chunk', model, choices: delta ? [{ index: 0, delta, finish_reason: finish }] : [], ...extra };
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
      };
      const reply = createReply();
      const open = new Map<number, any>();
      let said = false;
      let stopReason: string | null = null;
      let usage: any = {};
      try {
        for await (const event of events as AsyncIterable<any>) {
          if (event.type === 'message_start') {
            id = event.message.id;
            model = event.message.model;
            usage = event.message.usage ?? {};
          } else if (event.type === 'content_block_start') {
            const block = { ...event.content_block };
            if (block.type === 'tool_use') block.input = '';
            open.set(event.index, block);
          } else if (event.type === 'content_block_delta') {
            const block = open.get(event.index);
            const delta = event.delta;
            if (delta.type === 'text_delta') { said = true; send({ content: delta.text }); }
            else if (block && delta.type === 'input_json_delta') block.input += delta.partial_json;
            else if (block && delta.type === 'thinking_delta') block.thinking = (block.thinking ?? '') + delta.thinking;
            else if (block && delta.type === 'signature_delta') block.signature = delta.signature;
          } else if (event.type === 'content_block_stop') {
            const block = open.get(event.index);
            if (block && block.type !== 'text') reply.add(block);
          } else if (event.type === 'message_delta') {
            stopReason = event.delta.stop_reason ?? stopReason;
            usage = { ...usage, ...event.usage };
          }
        }
        // A timeout ends the SDK's stream quietly. Without a stop reason the reply is unfinished.
        if (!stopReason) throw new Error('incomplete stream');
        const done = reply.finish(stopReason, said);
        if (done.note) send({ content: done.note });
        if (done.toolCalls.length) send({ tool_calls: done.toolCalls.map((call, index) => ({ index, ...call })) });
        send({}, done.reason);
        send(null, null, { usage: usageOf(usage) });
      } catch (err: any) {
        console.error('[agent-gateway] stream broke', { name: err?.name });
        send({ content: `${said ? '\n\n' : ''}Sambungan ke AI terputus. Coba lagi.` }, 'stop');
      } finally {
        if (!gone) {
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        }
      }
    },
    cancel() {
      gone = true;
      stop();
    },
  });
};
