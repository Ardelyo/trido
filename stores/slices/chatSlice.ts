import type { StateCreator } from 'zustand';
import type { AppStore, ChatSlice } from './types';
import { GREETING_TEXT, capMessages, newMessageId } from './messages';

export const createChatSlice: StateCreator<AppStore, [], [], ChatSlice> = (set) => ({
  messages: [{ id: 'greeting', role: 'model', text: GREETING_TEXT }],
  lastUploadedImage: null,
  attachedDocument: null,
  setAttachedDocument: (doc) => set({
    attachedDocument: doc,
    lastUploadedImage: doc?.dataUrl || null
  }),
  setLastUploadedImage: (img) => set((state) => ({
    lastUploadedImage: img,
    attachedDocument: img ? state.attachedDocument : null
  })),
  addMessage: (msg) => set((state) => ({
    messages: capMessages([...state.messages, msg.id ? msg : { ...msg, id: newMessageId() }])
  })),
  
  clearMessages: () => set({ messages: [{ id: newMessageId(), role: 'model', text: GREETING_TEXT }] }),
});
