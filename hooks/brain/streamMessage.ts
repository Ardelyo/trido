import { useStore } from '../../store';
import type { ChatMessage } from '../../types';
import { newStreamMessageId } from './text';

/**
 * The model message that is created on the first streamed text/call and updated as deltas arrive.
 * Token-sized deltas are coalesced so the chat list re-renders at most ~25x/s.
 */
export const createStreamMessageWriter = (addMessage: (msg: ChatMessage) => void) => {
  let id: string | null = null;
  let pendingText = '';
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  const write = (text: string) => {
    if (!id) {
      id = newStreamMessageId();
      addMessage({ id, role: 'model', text });
      return;
    }
    const msgId = id;
    useStore.setState((state) => ({
      messages: state.messages.map((m) => (m.id === msgId ? { ...m, text } : m)),
    }));
  };
  const onText = (fullText: string) => {
    pendingText = fullText;
    if (!id) {
      write(fullText);
      return;
    }
    // Coalesce token-sized deltas so the chat list re-renders at most ~25x/s.
    if (!flushTimer) {
      flushTimer = setTimeout(() => {
        flushTimer = null;
        write(pendingText);
      }, 40);
    }
  };
  const cancelPendingFlush = () => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  };

  return {
    get id(): string | null {
      return id;
    },
    set id(value: string | null) {
      id = value;
    },
    write,
    onText,
    cancelPendingFlush,
  };
};

export type StreamMessageWriter = ReturnType<typeof createStreamMessageWriter>;
