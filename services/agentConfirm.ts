import { create } from 'zustand';

/** One question the agent layer asks the teacher in Trido's own dialog. */
export interface AgentConfirmRequest {
  title: string;
  message: string;
  details?: Array<[string, string]>;
  confirmLabel: string;
  cancelLabel: string;
  /** Optional third button that also remembers the choice (for example "always allow"). */
  alwaysLabel?: string;
  variant?: 'danger' | 'primary';
}

export type AgentConfirmAnswer = 'confirm' | 'always' | 'cancel';

interface PendingConfirm extends AgentConfirmRequest {
  resolve: (answer: AgentConfirmAnswer) => void;
}

interface AgentConfirmState {
  queue: PendingConfirm[];
  answer: (answer: AgentConfirmAnswer) => void;
}

export const useAgentConfirm = create<AgentConfirmState>((set, get) => ({
  queue: [],
  answer: (answer) => {
    const [head, ...rest] = get().queue;
    if (!head) return;
    set({ queue: rest });
    head.resolve(answer);
  },
}));

/** Ask the teacher; resolves with the button they chose (closing the dialog = cancel). */
export function askAgentChoice(req: AgentConfirmRequest): Promise<AgentConfirmAnswer> {
  return new Promise((resolve) => {
    useAgentConfirm.setState((s) => ({ queue: [...s.queue, { ...req, resolve }] }));
  });
}

/** Ask a yes/no question. */
export async function askAgentConfirm(req: AgentConfirmRequest): Promise<boolean> {
  const answer = await askAgentChoice(req);
  return answer !== 'cancel';
}
