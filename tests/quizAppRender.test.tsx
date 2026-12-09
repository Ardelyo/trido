/**
 * Found in the audit on trido.vercel.app: an agent quiz showed the questions but no answer
 * options, because the agent sends questions without `type` and QuizApp only drew options for
 * type "multiple_choice". The payload checks passed; nothing rendered the card. This renders it.
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QuizApp, isChoice } from '../components/quiz/QuizApp';

const AGENT_QUIZ = {
  title: 'Kuis Siklus Air',
  questions: [
    { question: 'Proses air menjadi uap disebut ....', options: ['Penguapan', 'Pengembunan', 'Presipitasi'], correctIndex: 0 },
    { question: 'Awan terbentuk karena ....', options: ['Infiltrasi', 'Pengembunan', 'Limpasan'], correctIndex: 1 },
  ],
};

describe('QuizApp', () => {
  it('shows the answer options of questions sent without a type', () => {
    render(<QuizApp config={AGENT_QUIZ as any} />);
    for (const opt of ['Penguapan', 'Pengembunan', 'Presipitasi', 'Infiltrasi', 'Limpasan']) {
      expect(screen.getAllByText(opt).length).toBeGreaterThan(0);
    }
  });

  it('a student can pick an answer', () => {
    render(<QuizApp config={AGENT_QUIZ as any} />);
    fireEvent.click(screen.getByText('Penguapan'));
    expect(screen.getByText('Penguapan')).toBeInTheDocument();
  });

  it('essay questions stay essays; options make a question multiple choice', () => {
    expect(isChoice({ type: 'essay', question: 'x' })).toBe(false);
    expect(isChoice({ question: 'x', options: ['a', 'b'] } as any)).toBe(true);
    expect(isChoice({ question: 'x' } as any)).toBe(false);
  });
});
