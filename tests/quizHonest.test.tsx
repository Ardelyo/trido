/** Two things the quiz cards used to claim that were not true. */
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QuizEssay } from '../components/quiz/QuizEssay';
import { QuizMultipleChoice } from '../components/quiz/QuizMultipleChoice';
import { QuizTrueFalse } from '../components/quiz/QuizTrueFalse';

describe('quiz cards do not make things up', () => {
  it('an essay is not "sent" anywhere', () => {
    render(<QuizEssay config={{ question: 'Mengapa hujan?' }} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Karena uap.' } });
    fireEvent.click(screen.getByRole('button', { name: /Selesai/ }));
    expect(screen.queryByText('Terkirim')).not.toBeInTheDocument();
    expect(screen.getByText(/Tidak dikirim ke mana pun/)).toBeInTheDocument();
  });

  it('a question without options shows no invented ones', () => {
    render(<QuizMultipleChoice config={{ question: 'Q?' }} />);
    expect(screen.queryByText('Pilihan A')).not.toBeInTheDocument();
    expect(screen.getByText(/belum punya pilihan jawaban/)).toBeInTheDocument();
  });

  it('a question without a key does not grade', () => {
    render(<QuizMultipleChoice config={{ question: 'Q?', options: ['a', 'b', 'c'] }} />);
    fireEvent.click(screen.getByText('a'));
    expect(screen.queryByRole('button', { name: 'Periksa Jawaban' })).not.toBeInTheDocument();
    expect(screen.getByText(/Kunci jawaban belum diisi/)).toBeInTheDocument();
  });

  it('a statement without a key does not grade', () => {
    render(<QuizTrueFalse config={{ statement: 'Air mendidih.' }} />);
    expect(screen.queryByRole('button', { name: 'Periksa Jawaban' })).not.toBeInTheDocument();
    expect(screen.getByText(/Kunci jawaban belum diisi/)).toBeInTheDocument();
  });
});
