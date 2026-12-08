import { toCsv } from '../../utils/csv';
import type { QuizParticipant, QuizResultsPayload } from '../../types';
import {
  describeAnswer, extractCorrectAnswers, extractQuestions, isAnswerCorrect, type QuizAnswerValue
} from '../../server/quizModel';

/** Pure helpers for the host's live results panel (kept out of the component so they can be unit-tested). */

export const percent = (n: number, total: number): number => (total > 0 ? Math.round((n / total) * 100) : 0);

export interface StudentScoreRow {
  id: string;
  nickname: string;
  answers: Record<string, QuizAnswerValue>;
  score: number;
  graded: number;
}

/**
 * Per-student rows (roster order, then any answering student the roster does not know), graded locally against the
 * host's own widget config - the host always has the full answer key.
 */
export const buildStudentRows = (
  componentType: string,
  config: unknown,
  results: QuizResultsPayload | undefined,
  participants: QuizParticipant[]
): StudentScoreRow[] => {
  const specs = extractQuestions(componentType, config);
  const key = extractCorrectAnswers(componentType, config);
  const gradable = specs.filter(s => s.kind !== 'essay' && key[s.id] !== undefined);
  const byStudent = results?.perStudent ?? {};
  const rows: StudentScoreRow[] = [];
  const seen = new Set<string>();

  const push = (id: string, nickname: string) => {
    seen.add(id);
    const answers = byStudent[id]?.answers ?? {};
    let score = 0;
    for (const spec of gradable) {
      if (isAnswerCorrect(spec.kind, answers[spec.id], key[spec.id]) === true) score++;
    }
    rows.push({ id, nickname, answers, score, graded: gradable.length });
  };

  for (const p of participants) push(p.id, p.nickname);
  for (const [id, s] of Object.entries(byStudent)) if (!seen.has(id)) push(id, s.nickname);
  return rows;
};

export interface CsvLabels {
  name: string;
  question: string;
  score: string;
  max: string;
  percentage: string;
  trueLabel: string;
  falseLabel: string;
}

export const DEFAULT_CSV_LABELS: CsvLabels = {
  name: 'Nama', question: 'Soal', score: 'Skor', max: 'Maks', percentage: 'Nilai (%)', trueLabel: 'Benar', falseLabel: 'Salah',
};

/** CSV (all cells quoted + formula-neutralised via utils/csv): one row per student with each answer and the score. */
export const buildQuizResultsCsv = (
  componentType: string,
  config: unknown,
  results: QuizResultsPayload | undefined,
  participants: QuizParticipant[],
  labels: CsvLabels = DEFAULT_CSV_LABELS
): string => {
  const specs = extractQuestions(componentType, config);
  const rows = buildStudentRows(componentType, config, results, participants);
  const header: string[] = [
    labels.name,
    ...specs.map((s, i) => `${labels.question} ${i + 1}: ${s.prompt.replace(/\s+/g, ' ').slice(0, 80)}`),
    labels.score, labels.max, labels.percentage,
  ];
  const body = rows.map(r => [
    r.nickname,
    ...specs.map(s => describeAnswer(s, r.answers[s.id], { true: labels.trueLabel, false: labels.falseLabel })),
    r.graded > 0 ? r.score : '',
    r.graded > 0 ? r.graded : '',
    r.graded > 0 ? percent(r.score, r.graded) : '',
  ]);
  return toCsv([header, ...body]);
};

/** Triggers a browser download of UTF-8 CSV text (with BOM so Excel reads Indonesian characters correctly). */
export const downloadCsv = (filename: string, csv: string): void => {
  const bom = String.fromCharCode(0xfeff);
  const blob = new Blob([bom + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const csvFilename = (title: string, now = new Date()): string => {
  const slug = (title || 'kuis').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'kuis';
  return `hasil-${slug}-${now.toISOString().slice(0, 10)}.csv`;
};
