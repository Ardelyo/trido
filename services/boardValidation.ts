/**
 * Checks the agent's board writes against rules the model should follow but cannot be trusted to.
 * Each check names the exact item that is wrong, so the model can fix the call and try again.
 */

export interface Question {
  question: string;
  options: string[];
  correctIndex: number;
}

export type Checked<T> = { ok: true; value: T } | { ok: false; reason: string; field: string };

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Check multiple-choice questions before they reach students.
 *
 * Rules: every question has text; 3 to 6 distinct non-empty options; correctIndex is a whole number
 * that points at one option; no two questions are the same.
 *
 * :param raw: The questions as the agent sent them.
 * :return: The cleaned questions, or the first problem with the question number.
 */
export function checkQuestions(raw: unknown): Checked<Question[]> {
  const list = Array.isArray(raw) ? raw : [];
  if (!list.length) return { ok: false, reason: 'Add at least one question.', field: 'questions' };
  const seen = new Set<string>();
  const out: Question[] = [];
  for (let i = 0; i < list.length; i++) {
    const q: any = list[i];
    const n = i + 1;
    const question = String(q?.question ?? '').trim();
    if (!question) return { ok: false, reason: `Question ${n} has no text.`, field: 'questions' };
    const options = (Array.isArray(q?.options) ? q.options : []).map((o: unknown) => String(o ?? '').trim());
    if (options.length < 3 || options.length > 6 || options.some((o: string) => !o)) {
      return { ok: false, reason: `Question ${n} needs 3 to 6 non-empty options (it has ${options.length}).`, field: 'questions' };
    }
    if (new Set(options.map(norm)).size !== options.length) {
      return { ok: false, reason: `Question ${n} has two identical options. Make every option different.`, field: 'questions' };
    }
    const correctIndex = Number(q?.correctIndex);
    if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
      return { ok: false, reason: `Question ${n}: correctIndex ${String(q?.correctIndex)} does not point at one of its ${options.length} options (0 to ${options.length - 1}).`, field: 'questions' };
    }
    const key = norm(question);
    if (seen.has(key)) return { ok: false, reason: `Question ${n} repeats an earlier question.`, field: 'questions' };
    seen.add(key);
    out.push({ question, options, correctIndex });
  }
  return { ok: true, value: out };
}

/**
 * Check that a note's [n] markers point at sources that were passed with it, and that it holds no
 * active content.
 *
 * :param markdown: The note text.
 * :param sourceCount: How many sources came with the note.
 * :return: ok, or the problem.
 */
export function checkNoteText(markdown: string, sourceCount: number): Checked<true> {
  if (/<\s*(script|iframe|object|embed|style)\b|javascript\s*:|\son\w+\s*=/i.test(markdown)) {
    return { ok: false, reason: 'The note contains HTML or script. Write plain Markdown only.', field: 'markdown' };
  }
  const cited = [...markdown.matchAll(/\[(\d{1,3})\](?!\()/g)].map((m) => Number(m[1]));
  const bad = cited.find((n) => n < 1 || n > sourceCount);
  if (bad !== undefined) {
    return {
      ok: false,
      reason: sourceCount === 0
        ? `The note cites [${bad}] but passes no sources. Pass the search results in "sources", or remove the citation.`
        : `The note cites [${bad}] but only ${sourceCount} source${sourceCount === 1 ? ' was' : 's were'} passed.`,
      field: 'sources',
    };
  }
  return { ok: true, value: true };
}
