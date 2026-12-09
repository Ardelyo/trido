import type { ChatMessage } from '../../types';

export const MAX_STORED_MESSAGES = 100;
export const MAX_LIVE_MESSAGES = 300;
export const GREETING_TEXT = 'Halo! Saya Trido AI. Ada yang bisa dibantu?';

let msgCounter = 0;
export const newMessageId = (): string => {
  const c: any = typeof globalThis !== 'undefined' ? (globalThis as any).crypto : undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  msgCounter += 1;
  return `msg_${Date.now().toString(36)}_${msgCounter.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
};

export const withMessageIds = (msgs: ChatMessage[]): ChatMessage[] =>
  msgs.map(m => (m.id ? m : { ...m, id: newMessageId() }));

/** Drops the oldest messages beyond `max` while keeping a leading model greeting. */
export const capMessages = (msgs: ChatMessage[], max = MAX_LIVE_MESSAGES): ChatMessage[] => {
  if (msgs.length <= max) return msgs;
  if (msgs[0]?.role === 'model') return [msgs[0], ...msgs.slice(-(max - 1))];
  return msgs.slice(-max);
};

export const prepareMessages = (msgs: ChatMessage[]): ChatMessage[] => capMessages(withMessageIds(msgs));
