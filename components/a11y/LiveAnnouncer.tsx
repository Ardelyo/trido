import React, { useEffect, useRef, useState } from 'react';
import { subscribeAnnouncements, type AnnouncePriority } from './announce';

/**
 * Visually hidden live regions. Messages are written with a short debounce and a toggled zero-width suffix so
 * the same sentence announced twice in a row is still read, and streaming updates collapse into one announcement.
 */
export const LiveAnnouncer: React.FC<{ debounceMs?: number }> = ({ debounceMs = 250 }) => {
  const [polite, setPolite] = useState('');
  const [assertive, setAssertive] = useState('');
  const flip = useRef(false);
  const timers = useRef<Partial<Record<AnnouncePriority, ReturnType<typeof setTimeout>>>>({});

  useEffect(() => {
    const unsubscribe = subscribeAnnouncements((message, priority) => {
      clearTimeout(timers.current[priority]);
      const delay = priority === 'assertive' ? 0 : debounceMs;
      timers.current[priority] = setTimeout(() => {
        flip.current = !flip.current;
        const text = message + (flip.current ? '​' : '');
        if (priority === 'assertive') setAssertive(text);
        else setPolite(text);
      }, delay);
    });
    return () => {
      unsubscribe();
      Object.values(timers.current).forEach((t) => clearTimeout(t));
    };
  }, [debounceMs]);

  return (
    <>
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-testid="live-polite">
        {polite}
      </div>
      <div role="alert" aria-live="assertive" aria-atomic="true" className="sr-only" data-testid="live-assertive">
        {assertive}
      </div>
    </>
  );
};
