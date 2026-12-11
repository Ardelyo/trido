import { useEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../../store';
import { useScreens } from '../../services/screens';
import { isLessonPage, type Section } from '../../services/lesson';
import { bringIntoView, currentSections, showSection, useTeaching } from '../../services/teaching';

/**
 * Keeps one section on the board, the same way while preparing and while teaching.
 *
 * :param enabled: Off on a student's screen, which follows the teacher and is never steered here.
 * :return: The id of the card in focus, or null when the whole board shows.
 */
export function useSectionFocus(sections: Section[], enabled: boolean): string | null {
  const phase = useTeaching((s) => s.phase);
  const at = useTeaching((s) => s.at);
  const page = useStore((s) => s.currentPageIndex);
  const generation = useStore((s) => s.boardGeneration);
  const acting = useStore((s) => s.isActing || s.actionQueue.length > 0);
  const cardIds = useStore(useShallow((s) => Object.keys(s.domElements)));
  const drawerOpen = useStore((s) => s.isAiDrawerOpen);
  const screen = useScreens((s) => s.screen);
  const steered = enabled && (phase === 'mengajar' || isLessonPage(sections, page));
  const focused = steered ? sections.find((s) => s.key === at && s.page === page) : undefined;
  const lessonKey = `${generation}:${page}:${sections.some((s) => s.page === page && s.phase)}`;

  // Cards added just now (a new lesson, an answer during class) come to the front, first one first.
  const seen = useRef({ page, generation, cardIds });
  const arrived = useRef<string[]>([]);
  useEffect(() => {
    const before = seen.current;
    seen.current = { page, generation, cardIds };
    if (before.page !== page || before.generation !== generation) arrived.current = [];
    else arrived.current.push(...cardIds.filter((id) => !before.cardIds.includes(id)));
    if (!enabled || !arrived.current.length) return;
    // An agent outside the app may fill the board while the planning page is open.
    if (useTeaching.getState().phase === 'rencanakan') useTeaching.getState().openEditor();
    if (acting) return;
    const later = setTimeout(() => {
      const first = arrived.current[0];
      arrived.current = [];
      const teaching = useTeaching.getState().phase === 'mengajar';
      if (!first) return;
      if (teaching || isLessonPage(currentSections(), useStore.getState().currentPageIndex)) useTeaching.getState().goTo(first);
      else bringIntoView(first);
    }, 250);
    return () => clearTimeout(later);
  }, [page, generation, cardIds, acting, enabled]);

  // Opening another saved board from the planning page goes to that board.
  const loaded = useRef(generation);
  useEffect(() => {
    if (loaded.current === generation) return;
    loaded.current = generation;
    if (enabled && useTeaching.getState().phase === 'rencanakan') useTeaching.getState().openEditor();
  }, [generation, enabled]);

  // Arriving on a lesson page opens its first section.
  useEffect(() => {
    const teach = useTeaching.getState();
    if (!enabled || teach.phase === 'mengajar') return;
    if (sections.some((s) => s.key === teach.at && s.page === page)) return;
    const first = sections.find((s) => s.page === page && s.phase);
    if (first) teach.goTo(first.key);
    else if (teach.at !== null) teach.showAll();
    // Only when the board, page or its being a lesson changes: "Lihat seluruh papan" must stick.
  }, [lessonKey, enabled]);

  // Keep it centred when the screen changes shape.
  useEffect(() => {
    if (!focused?.cardId || (phase !== 'siapkan' && phase !== 'mengajar')) return;
    // The board changes size as panels come and go (some of them animated), so follow the board itself.
    let later = setTimeout(() => showSection(focused), 400);
    const refit = () => { clearTimeout(later); later = setTimeout(() => showSection(focused), 150); };
    const board = document.querySelector('[data-board-root]');
    const watch = board && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(refit) : null;
    if (board) watch?.observe(board);
    window.addEventListener('resize', refit);
    return () => { clearTimeout(later); watch?.disconnect(); window.removeEventListener('resize', refit); };
  }, [phase, focused?.key, drawerOpen]);

  // An export takes what is on screen, so show the whole board first.
  useEffect(() => {
    if (screen === 'export') useTeaching.getState().showAll();
  }, [screen]);

  return focused?.cardId ?? null;
}
