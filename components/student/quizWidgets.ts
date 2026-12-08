import type { DomElementState } from '../../types';
import {
  deterministicShuffle, extractQuestions, isQuizType, parseQuizConfig, type QuizQuestionSpec
} from '../../server/quizModel';

export interface StudentQuizWidget {
  id: string;
  title: string;
  componentType: string;
  questions: QuizQuestionSpec[];
}

/** Quiz widgets present in the synced (viewer) dom elements, in reading order (top-to-bottom, left-to-right). */
export const selectQuizWidgets = (domElements: Record<string, DomElementState> | undefined | null): StudentQuizWidget[] => {
  if (!domElements || typeof domElements !== 'object') return [];
  const out: Array<StudentQuizWidget & { y: number; x: number }> = [];
  for (const [id, el] of Object.entries(domElements)) {
    if (!el || typeof el !== 'object' || !isQuizType(el.componentType)) continue;
    const cfg = parseQuizConfig(el.config);
    let questions = extractQuestions(el.componentType, cfg);
    if (questions.length === 0) continue;
    // Defence in depth: an un-redacted drag-match (old server) must not show the pairs lined up.
    questions = questions.map(q =>
      q.kind === 'match' && !Array.isArray(cfg.matchRights) && q.rights ? { ...q, rights: deterministicShuffle(q.rights, `${id}|match`) } : q
    );
    out.push({
      id,
      title: typeof cfg.title === 'string' && cfg.title.trim() ? cfg.title : '',
      componentType: String(el.componentType),
      questions,
      y: Number.isFinite(el.y) ? el.y : 0,
      x: Number.isFinite(el.x) ? el.x : 0,
    });
  }
  out.sort((a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id));
  return out.map(({ y: _y, x: _x, ...w }) => w);
};
