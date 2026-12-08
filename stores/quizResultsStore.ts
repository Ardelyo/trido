import { create } from 'zustand';
import type { QuizParticipant, QuizResultsPayload } from '../types';

/**
 * Host-side live quiz state (Student mode): who joined and the aggregated results per quiz widget.
 * Filled by `useSocketSync` from the server's `participants-update` / `quiz-results` events (host sockets only).
 */
interface QuizResultsState {
  /** True while this client is the connected host of its room: gates every "Hasil Langsung" control. */
  hostReady: boolean;
  roomId: string;
  results: Record<string, QuizResultsPayload>;
  participants: QuizParticipant[];
  setHostReady: (ready: boolean, roomId?: string) => void;
  setResults: (payload: QuizResultsPayload) => void;
  setParticipants: (participants: QuizParticipant[]) => void;
  clearWidget: (widgetId: string) => void;
  reset: () => void;
}

const MAX_TRACKED_WIDGETS = 200;

export const useQuizResultsStore = create<QuizResultsState>((set) => ({
  hostReady: false,
  roomId: '',
  results: {},
  participants: [],
  setHostReady: (ready, roomId) => set((s) => ({ hostReady: ready, roomId: roomId ?? s.roomId })),
  setResults: (payload) => {
    if (!payload || typeof payload.widgetId !== 'string' || !payload.perQuestion) return;
    set((s) => {
      const keys = Object.keys(s.results);
      const base = keys.length >= MAX_TRACKED_WIDGETS && !(payload.widgetId in s.results) ? {} : s.results;
      return { results: { ...base, [payload.widgetId]: payload } };
    });
  },
  setParticipants: (participants) => set({ participants: Array.isArray(participants) ? participants : [] }),
  clearWidget: (widgetId) => set((s) => {
    if (!(widgetId in s.results)) return s;
    const { [widgetId]: _removed, ...rest } = s.results;
    return { results: rest };
  }),
  reset: () => set({ results: {}, participants: [] }),
}));
