import { useEffect, useRef } from 'react';
import { useStore } from '../../store';
import { announce } from './announce';
import { useA11yLabels } from './labels';

const MAX_SPOKEN = 400;

/**
 * Turns AI state changes into screen-reader announcements without being chatty:
 *  - busy starts      -> "AI sedang berpikir…" (once);
 *  - busy ends        -> "Selesai." + the assistant's finished reply (never the streamed deltas);
 *  - aborted / errors -> short status.
 * Messages that arrive while the AI is idle (system notices) are announced once as well.
 * Renders nothing; the text goes through <LiveAnnouncer /> (debounced polite region).
 */
export const AiStatusAnnouncer: React.FC = () => {
  const labels = useA11yLabels();
  const labelsRef = useRef(labels);
  labelsRef.current = labels;

  const isThinking = useStore((s) => s.isThinking);
  const isActing = useStore((s) => s.isActing);
  const messages = useStore((s) => s.messages);
  const busy = isThinking || isActing;

  const wasBusy = useRef(false);
  const announcedCount = useRef(messages.length);
  const startedAtCount = useRef(messages.length);

  const speakLatestModelMessage = () => {
    for (let i = messages.length - 1; i >= announcedCount.current; i--) {
      const m = messages[i];
      if (m.role === 'model' && m.text) {
        const text = m.text.replace(/\s+/g, ' ').trim();
        return text.length > MAX_SPOKEN ? `${text.slice(0, MAX_SPOKEN)}…` : text;
      }
    }
    return '';
  };

  useEffect(() => {
    const L = labelsRef.current;
    if (busy && !wasBusy.current) {
      wasBusy.current = true;
      startedAtCount.current = messages.length;
      announce(isThinking ? L.aiThinking : L.aiActing);
    } else if (!busy && wasBusy.current) {
      wasBusy.current = false;
      const reply = speakLatestModelMessage();
      announcedCount.current = messages.length;
      announce(reply ? `${L.aiDone} ${L.assistantSaid}: ${reply}` : L.aiDone);
    } else if (!busy) {
      // idle: a new model message (e.g. a notice) is read once
      const reply = speakLatestModelMessage();
      announcedCount.current = messages.length;
      if (reply) announce(`${L.assistantSaid}: ${reply}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, isThinking, messages]);

  return null;
};
