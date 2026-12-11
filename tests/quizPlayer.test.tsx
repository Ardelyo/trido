import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QuizPlayer } from '../components/quiz/QuizPlayer';

const QUIZ = {
  title: 'Siklus air',
  questions: [
    {
      question: 'Air menjadi uap disebut ....',
      options: ['Pengembunan', 'Penguapan', 'Presipitasi'],
      correctIndex: 1,
      why: ['Itu uap menjadi air.', '', 'Itu air yang turun sebagai hujan.'],
      hint: 'Ingat air yang direbus.',
      explanation: 'Panas membuat air menjadi uap.',
    },
    { question: 'Awan terbentuk karena ....', options: ['Pengembunan', 'Limpasan', 'Infiltrasi'], correctIndex: 0, explanation: 'Uap mendingin.' },
  ],
};

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const answer = (option: string) => { fireEvent.click(screen.getByRole('radio', { name: option })); click('Periksa'); };
const show = (config: object = QUIZ, type = 'QUIZ_APP') => {
  const onProgress = vi.fn();
  const view = render(<QuizPlayer componentType={type} config={config} onProgress={onProgress} />);
  return { onProgress, view };
};

describe('QuizPlayer: one question at a time', () => {
  it('shows only the first question and its options', () => {
    show();
    expect(screen.getByText('Air menjadi uap disebut ....')).toBeInTheDocument();
    expect(screen.queryByText('Awan terbentuk karena ....')).not.toBeInTheDocument();
    expect(screen.getByText('Soal 1 dari 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Periksa' })).toBeDisabled();
  });

  it('a wrong answer says why and lets the class try again', () => {
    show();
    answer('Pengembunan');
    expect(screen.getByRole('status')).toHaveTextContent('Belum tepat');
    expect(screen.getByRole('status')).toHaveTextContent('Itu uap menjadi air.');
    expect(screen.queryByText('Panas membuat air menjadi uap.')).not.toBeInTheDocument();
    answer('Penguapan');
    expect(screen.getByRole('status')).toHaveTextContent('Benar');
    expect(screen.getByRole('status')).toHaveTextContent('Panas membuat air menjadi uap.');
  });

  it('gives a hint, and the answer when asked', () => {
    show();
    click('Petunjuk');
    expect(screen.getByText('Ingat air yang direbus.')).toBeInTheDocument();
    click('Tampilkan jawaban');
    expect(screen.getByRole('status')).toHaveTextContent('Jawabannya: Penguapan');
    expect(screen.getByRole('status')).toHaveTextContent('Panas membuat air menjadi uap.');
  });

  it('counts only first tries at the end, and can start over', () => {
    const { onProgress } = show();
    answer('Pengembunan');
    answer('Penguapan');
    click('Soal berikutnya');
    answer('Pengembunan');
    click('Lihat hasil');
    expect(screen.getByText('1 dari 2')).toBeInTheDocument();
    expect(screen.getByText(/benar pada percobaan pertama/)).toBeInTheDocument();
    click('Ulangi kuis');
    expect(screen.getByText('Soal 1 dari 2')).toBeInTheDocument();
    expect(onProgress).toHaveBeenLastCalledWith({});
  });

  it('keeps the progress it was saved with', () => {
    const { onProgress } = show();
    answer('Penguapan');
    const saved = onProgress.mock.calls.at(-1)![0];
    const next = render(<QuizPlayer componentType="QUIZ_APP" config={{ ...QUIZ, progress: saved }} />);
    expect(next.getAllByRole('status').at(-1)).toHaveTextContent('Benar');
  });

  it('forgets progress for a question that has changed, and ignores broken progress', () => {
    const { onProgress } = show();
    answer('Penguapan');
    const saved = onProgress.mock.calls.at(-1)![0];
    for (const config of [
      { ...QUIZ, questions: [{ ...QUIZ.questions[0], correctIndex: 0 }], progress: saved },
      { ...QUIZ, progress: 'rusak' },
      { ...QUIZ, progress: { [Object.keys(saved)[0]]: 5 } },
    ]) {
      const view = render(<QuizPlayer componentType="QUIZ_APP" config={config} />);
      expect(view.container.querySelector('[role=status]')?.textContent).toBe('');
      view.unmount();
    }
  });

  it('does not grade a question without a key', () => {
    show({ question: 'Pendapatmu?', options: ['Setuju', 'Tidak'] }, 'QUIZ_MULTIPLE_CHOICE');
    fireEvent.click(screen.getByRole('radio', { name: 'Setuju' }));
    expect(screen.queryByRole('button', { name: 'Periksa' })).not.toBeInTheDocument();
    expect(screen.getByText(/Kunci jawaban belum diisi/)).toBeInTheDocument();
  });

  it('does not invent options', () => {
    show({ question: 'Q?' }, 'QUIZ_MULTIPLE_CHOICE');
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.getByText(/belum punya pilihan jawaban/)).toBeInTheDocument();
  });

  it('answers that wrap to two lines are boxes, not pills', () => {
    show();
    expect(screen.getByRole('radio', { name: 'Penguapan' }).className).not.toContain('rounded-full');
  });

  it('says so when a card has nothing to ask', () => {
    show({}, 'QUIZ_APP');
    expect(screen.getByText('Tidak ada soal dalam kuis ini.')).toBeInTheDocument();
  });

  it('true or false is graded like any choice', () => {
    show({ statement: 'Air membeku pada 0 derajat.', isTrue: true }, 'QUIZ_TRUE_FALSE');
    answer('Salah');
    expect(screen.getByRole('status')).toHaveTextContent('Belum tepat');
    answer('Benar');
    expect(screen.getByRole('status')).toHaveTextContent('Benar');
  });

  it('an essay stays on the board and then shows the example answer', () => {
    show({ questions: [{ type: 'essay', question: 'Mengapa hujan?', expectedAnswer: 'Uap mengembun.' }] });
    expect(screen.getByRole('button', { name: 'Selesai menulis' })).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Karena uap.' } });
    click('Selesai menulis');
    expect(screen.getByRole('status')).toHaveTextContent('Tidak dikirim ke mana pun');
    expect(screen.getByRole('status')).toHaveTextContent('Uap mengembun.');
  });

  it('matching: pick a left item, then its partner', () => {
    show({ pairs: [{ left: 'Evaporasi', right: 'menguap' }, { left: 'Kondensasi', right: 'mengembun' }] }, 'QUIZ_DRAG_MATCH');
    click(/Evaporasi/);
    click(/^mengembun/);
    click(/Kondensasi/);
    click(/^menguap/);
    click('Periksa');
    expect(screen.getByRole('status')).toHaveTextContent('Belum tepat');
    expect(screen.getByRole('status')).toHaveTextContent('0 dari 2 pasangan benar');
    click(/Evaporasi/);
    click(/^menguap/);
    click(/Kondensasi/);
    click(/^mengembun/);
    click('Periksa');
    expect(screen.getByRole('status')).toHaveTextContent('Benar');
  });
});
