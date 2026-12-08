import { useStore } from '../../store';

/**
 * True when the board runs as a viewer/student. The board copy of a quiz widget is then display-only: the synced config
 * has no answer key, so students answer through the Student quiz panel and see the verdict after the host reveals.
 */
export const useQuizViewerMode = (): boolean => useStore((s) => s.isViewerUrl);

export const QUIZ_VIEWER_HINT = 'Jawab lewat panel Kuis di bagian bawah layar.';
