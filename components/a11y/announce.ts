/**
 * Tiny pub/sub for screen-reader announcements. `<LiveAnnouncer />` (mounted once in App) renders the
 * polite / assertive live regions; anything may call `announce('Selesai')` without prop drilling.
 */
export type AnnouncePriority = 'polite' | 'assertive';

type Listener = (message: string, priority: AnnouncePriority) => void;
const listeners = new Set<Listener>();

export const announce = (message: string, priority: AnnouncePriority = 'polite'): void => {
  if (!message) return;
  listeners.forEach((l) => l(message, priority));
};

export const subscribeAnnouncements = (l: Listener): (() => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
