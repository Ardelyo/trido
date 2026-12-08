import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useStore } from '../store';
import { StudentQuizPanel } from '../components/student/StudentQuizPanel';
import { StudentJoinGate } from '../components/student/StudentJoinGate';
import { useStudentQuizStore } from '../stores/studentQuizStore';
import { registerQuizTransport, type QuizTransport } from '../stores/quizSocketBridge';
import { redactQuizConfigForViewers } from '../server/quizRedact';

const widget = (id: string, componentType: string, config: unknown, y: number): any => ({
  id, componentType, config, html: '', x: 0, y, width: 400, height: 300, scaleX: 1, scaleY: 1, rotation: 0, zIndex: 1,
});

/** What the server really sends to a student: the host's full config, redacted. */
const hostDom = {
  mc: widget('mc', 'QUIZ_MULTIPLE_CHOICE', {
    title: 'Fotosintesis', question: 'Fungsi klorofil?', options: ['Menyerap cahaya', 'Mengangkut air', 'Menyimpan amilum'], correctIndex: 0, explanation: 'Klorofil menangkap foton.',
  }, 1),
  tf: widget('tf', 'QUIZ_TRUE_FALSE', { statement: 'Siklus Calvin terjadi di stroma.', isTrue: true }, 2),
  es: widget('es', 'QUIZ_ESSAY', { question: 'Jelaskan reaksi terang.', expectedAnswer: 'Di tilakoid' }, 3),
  dm: widget('dm', 'QUIZ_DRAG_MATCH', { pairs: [{ left: 'Kloroplas', right: 'Fotosintesis' }, { left: 'Mitokondria', right: 'Respirasi' }] }, 4),
};

let calls: Array<[string, ...unknown[]]>;
let unregister: () => void;

const fakeTransport = (connected = true): QuizTransport => ({
  roomId: 'room-1',
  isConnected: () => connected,
  studentJoin: (...a) => { calls.push(['join', ...a]); return true; },
  answer: (...a) => { calls.push(['answer', ...a]); return true; },
  control: () => true,
  requestResults: () => true,
});

const store = () => useStudentQuizStore.getState();

beforeEach(() => {
  sessionStorage.clear();
  calls = [];
  unregister = registerQuizTransport(fakeTransport());
  useStudentQuizStore.getState().reset();
  useStore.setState({ language: 'id', domElements: redactQuizConfigForViewers(hostDom as any) } as any);
});

afterEach(() => { unregister(); cleanup(); });

const joined = () => act(() => {
  useStudentQuizStore.setState({ joinStatus: 'joined', nickname: 'Budi', studentId: 'sid' });
});

describe('StudentQuizPanel', () => {
  it('renders nothing until the student joined, then lists the quizzes on the board in reading order', () => {
    const { container } = render(<StudentQuizPanel />);
    expect(container).toBeEmptyDOMElement();
    joined();
    expect(screen.getByRole('complementary', { name: 'Kuis' })).toBeInTheDocument();
    const sections = screen.getAllByRole('region');
    expect(sections.map(s => s.getAttribute('data-testid'))).toEqual(['quiz-mc', 'quiz-tf', 'quiz-es', 'quiz-dm']);
    expect(screen.getByText('Masuk sebagai Budi')).toBeInTheDocument();
    expect(screen.getByText('Fungsi klorofil?')).toBeInTheDocument();
  });

  it('never shows an answer key before the reveal (nothing in the DOM mentions it)', () => {
    render(<StudentQuizPanel />);
    joined();
    const html = document.body.innerHTML;
    expect(html).not.toContain('Klorofil menangkap foton');
    expect(html).not.toContain('Di tilakoid');
    expect(screen.queryByTestId('verdict-q0')).toBeNull();
  });

  it('multiple choice: picking an option sends it, shows "Mengirim…", then the aria-live "Jawaban terkirim" after the ack', () => {
    render(<StudentQuizPanel />);
    joined();
    const group = screen.getByRole('group', { name: /Fungsi klorofil/ });
    fireEvent.click(within(group).getByRole('radio', { name: /Mengangkut air/ }));
    expect(calls).toEqual([['answer', 'mc', 'q0', '1']]);
    expect(within(group).getByText('Mengirim…')).toBeInTheDocument();
    expect((within(group).getByRole('radio', { name: /Mengangkut air/ }) as HTMLInputElement).checked).toBe(true);

    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toHaveTextContent('');
    act(() => store().onAnswerAck({ widgetId: 'mc', questionId: 'q0', accepted: true }));
    expect(status).toHaveTextContent('Jawaban terkirim');
    expect(within(group).getByText(/✓ Jawaban terkirim/)).toBeInTheDocument();

    // changing the answer re-sends (one answer per question; the server overwrites)
    fireEvent.click(within(group).getByRole('radio', { name: /Menyimpan amilum/ }));
    expect(calls[1]).toEqual(['answer', 'mc', 'q0', '2']);
  });

  it('true/false sends "true"/"false"', () => {
    render(<StudentQuizPanel />);
    joined();
    fireEvent.click(screen.getByRole('radio', { name: 'Salah' }));
    expect(calls).toEqual([['answer', 'tf', 'q0', 'false']]);
  });

  it('essay: submit is disabled until text is typed; the form submit (Enter on the button) sends the text', () => {
    render(<StudentQuizPanel />);
    joined();
    const section = screen.getByTestId('quiz-es');
    const submit = within(section).getByRole('button', { name: 'Kirim jawaban' });
    expect(submit).toBeDisabled();
    const box = within(section).getByRole('textbox', { name: 'Jelaskan reaksi terang.' });
    fireEvent.change(box, { target: { value: 'Terjadi di tilakoid' } });
    expect(submit).toBeEnabled();
    fireEvent.submit(box.closest('form')!);
    expect(calls).toEqual([['answer', 'es', 'q0', 'Terjadi di tilakoid']]);
    act(() => store().onAnswerAck({ widgetId: 'es', questionId: 'q0', accepted: true }));
    expect(within(section).getByRole('button', { name: 'Perbarui jawaban' })).toBeDisabled(); // unchanged
    expect(within(section).getByText('Sisa 481 karakter')).toBeInTheDocument();
  });

  it('drag-match: one select per left item; the pairing is sent as {left: right} once all are chosen', () => {
    render(<StudentQuizPanel />);
    joined();
    const section = screen.getByTestId('quiz-dm');
    const submit = within(section).getByRole('button', { name: 'Kirim jawaban' });
    const kloro = within(section).getByLabelText('Kloroplas') as HTMLSelectElement;
    const mito = within(section).getByLabelText('Mitokondria') as HTMLSelectElement;
    // the options list the rights, shuffled (not in the host's pair order)
    expect(Array.from(kloro.options).map(o => o.textContent)).toEqual(['— Pilih pasangan —', 'Respirasi', 'Fotosintesis']);
    fireEvent.change(kloro, { target: { value: 'Fotosintesis' } });
    expect(submit).toBeDisabled();
    fireEvent.change(mito, { target: { value: 'Respirasi' } });
    expect(submit).toBeEnabled();
    fireEvent.submit(kloro.closest('form')!);
    expect(calls).toEqual([['answer', 'dm', 'q0', { Kloroplas: 'Fotosintesis', Mitokondria: 'Respirasi' }]]);
  });

  it('shows a clear message when the teacher locked the question (ack rejected: locked) and disables inputs', () => {
    render(<StudentQuizPanel />);
    joined();
    const group = screen.getByRole('group', { name: /Fungsi klorofil/ });
    fireEvent.click(within(group).getByRole('radio', { name: /Menyerap cahaya/ }));
    act(() => store().onAnswerAck({ widgetId: 'mc', questionId: 'q0', accepted: false, reason: 'locked' }));
    expect(screen.getByRole('status')).toHaveTextContent('Soal dikunci oleh guru.');
    act(() => store().onQuizState({ widgetId: 'mc', locked: true, revealed: false, epoch: 0 }));
    for (const r of within(group).getAllByRole('radio')) expect(r).toBeDisabled();
    expect(screen.getByText(/Dikunci oleh guru — jawaban tidak dapat diubah/)).toBeInTheDocument();
  });

  it('after the reveal the student sees correct / incorrect for their OWN answer, plus the key and explanation', () => {
    render(<StudentQuizPanel />);
    joined();
    // Budi answers mc wrongly and tf correctly; leaves essay empty
    fireEvent.click(screen.getByRole('radio', { name: /Mengangkut air/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Benar' }));
    act(() => {
      store().onReveal({ widgetId: 'mc', correct: { q0: '0' }, explanations: { q0: 'Klorofil menangkap foton.' } });
      store().onReveal({ widgetId: 'tf', correct: { q0: 'true' } });
      store().onReveal({ widgetId: 'es', correct: { q0: 'Di tilakoid' } });
      store().onQuizState({ widgetId: 'mc', locked: true, revealed: true, epoch: 0 });
    });
    const mc = screen.getByTestId('quiz-mc');
    expect(within(mc).getByTestId('verdict-q0')).toHaveTextContent('✗ Kurang tepat');
    expect(within(mc).getByTestId('verdict-q0')).toHaveTextContent('Jawaban benar: A. Menyerap cahaya');
    expect(within(mc).getByTestId('verdict-q0')).toHaveTextContent('Pembahasan: Klorofil menangkap foton.');
    expect(within(mc).getByText('Pilihanmu')).toBeInTheDocument();
    expect(within(mc).getAllByText(/✓ Benar/).length).toBeGreaterThan(0); // marks the correct option with text, not colour alone

    expect(within(screen.getByTestId('quiz-tf')).getByTestId('verdict-q0')).toHaveTextContent('✓ Benar');
    expect(within(screen.getByTestId('quiz-es')).getByTestId('verdict-q0')).toHaveTextContent('Kamu belum menjawab');
    expect(screen.getByRole('status')).toHaveTextContent('Guru menampilkan jawaban');
    for (const r of within(mc).getAllByRole('radio')) expect(r).toBeDisabled();
  });

  it('a teacher reset clears the student\'s previous answer and re-enables the question', () => {
    render(<StudentQuizPanel />);
    joined();
    act(() => store().onQuizState({ widgetId: 'tf', locked: false, revealed: false, epoch: 0 }));
    fireEvent.click(screen.getByRole('radio', { name: 'Benar' }));
    expect((screen.getByRole('radio', { name: 'Benar' }) as HTMLInputElement).checked).toBe(true);
    act(() => store().onQuizState({ widgetId: 'tf', locked: false, revealed: false, epoch: 1 }));
    expect((screen.getByRole('radio', { name: 'Benar' }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByRole('status')).toHaveTextContent('Guru mengatur ulang kuis');
  });

  it('keyboard: everything is a native, focusable control; the sheet toggle exposes aria-expanded and collapses', () => {
    render(<StudentQuizPanel />);
    joined();
    const toggle = screen.getByRole('button', { name: /Kuis/ });
    expect(toggle.tagName).toBe('BUTTON');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAttribute('aria-controls');

    const radio = screen.getAllByRole('radio')[0] as HTMLInputElement;
    radio.focus();
    expect(document.activeElement).toBe(radio);
    expect(radio.tabIndex).toBeGreaterThanOrEqual(0);
    // space/enter on a focused native radio fires a click: simulate that activation
    fireEvent.click(radio);
    expect(calls[0]).toEqual(['answer', 'mc', 'q0', '0']);

    for (const el of document.querySelectorAll('input, select, textarea, button')) {
      expect((el as HTMLElement).tabIndex).not.toBe(-1);
    }

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)).toHaveAttribute('hidden');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });

  it('touch targets: option labels, selects, buttons and the textarea all meet the 44px minimum', () => {
    render(<StudentQuizPanel />);
    joined();
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio.closest('label')!.className).toContain('min-h-[44px]');
    }
    for (const select of document.querySelectorAll('select')) expect(select.className).toContain('min-h-[44px]');
    for (const button of screen.getAllByRole('button')) expect(button.className).toMatch(/min-h-\[44px\]/);
    expect(document.querySelector('textarea')!.className).toContain('min-h-[96px]');
  });

  it('tells the student when there is no quiz yet, and works when the answer cannot be sent (offline)', () => {
    unregister();
    unregister = registerQuizTransport(fakeTransport(false));
    useStore.setState({ domElements: {} } as any);
    render(<StudentQuizPanel />);
    joined();
    expect(screen.getByText(/Belum ada kuis di papan/)).toBeInTheDocument();
    act(() => { useStore.setState({ domElements: redactQuizConfigForViewers({ tf: hostDom.tf } as any) } as any); });
    fireEvent.click(screen.getByRole('radio', { name: 'Benar' }));
    expect(calls).toEqual([]);
    expect(screen.getByRole('status')).toHaveTextContent('Tidak tersambung');
  });

  it('English UI for non-Indonesian languages', () => {
    useStore.setState({ language: 'en' } as any);
    render(<StudentQuizPanel />);
    joined();
    expect(screen.getByText('Joined as Budi')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'False' })).toBeInTheDocument();
  });
});

describe('StudentJoinGate', () => {
  it('is an accessible dialog; submitting a nickname emits student-join, the ack closes the gate and persists the nickname', () => {
    render(<StudentJoinGate />);
    const dialog = screen.getByRole('dialog', { name: 'Gabung Kuis' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const input = screen.getByLabelText('Nama panggilan') as HTMLInputElement;
    expect(input.maxLength).toBe(24);
    expect(screen.getByRole('button', { name: 'Gabung' })).toBeDisabled();

    fireEvent.change(input, { target: { value: '  Budi  ' } });
    fireEvent.submit(input.closest('form')!);
    expect(calls).toEqual([['join', 'Budi', undefined]]);
    expect(store().joinStatus).toBe('joining');
    expect(screen.getByRole('button', { name: 'Menyambung…' })).toBeDisabled();

    act(() => store().onJoinAck({ studentId: 'sid', nickname: 'Budi' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sessionStorage.getItem('trido_student_nickname')).toBe('Budi');
  });

  it('shows the server\'s refusal in an alert and lets the student retry', () => {
    render(<StudentJoinGate />);
    const input = screen.getByLabelText('Nama panggilan');
    fireEvent.change(input, { target: { value: 'Budi' } });
    fireEvent.submit(input.closest('form')!);
    act(() => store().onJoinError('room_full'));
    expect(screen.getByRole('alert')).toHaveTextContent('Kelas sudah penuh');
    expect(screen.getByRole('button', { name: 'Gabung' })).toBeEnabled();
  });

  it('prefills the nickname remembered for this tab session', () => {
    sessionStorage.setItem('trido_student_nickname', 'Sari');
    render(<StudentJoinGate />);
    expect((screen.getByLabelText('Nama panggilan') as HTMLInputElement).value).toBe('Sari');
  });

  it('"Hanya menonton" and Escape dismiss the gate; a pill lets the student join later', () => {
    const { unmount } = render(<StudentJoinGate />);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Gabung kuis' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hanya menonton' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    unmount();
  });

  it('with no connection the join fails fast with a helpful message', () => {
    unregister();
    unregister = registerQuizTransport(fakeTransport(false));
    render(<StudentJoinGate />);
    const input = screen.getByLabelText('Nama panggilan');
    fireEvent.change(input, { target: { value: 'Budi' } });
    fireEvent.submit(input.closest('form')!);
    expect(screen.getByRole('alert')).toHaveTextContent('Belum tersambung ke papan');
  });
});
