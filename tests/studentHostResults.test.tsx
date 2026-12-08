import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useStore } from '../store';
import { useQuizResultsStore } from '../stores/quizResultsStore';
import { registerQuizTransport, type QuizTransport } from '../stores/quizSocketBridge';
import { QuizMultipleChoice } from '../components/quiz/QuizMultipleChoice';
import { QuizTrueFalse } from '../components/quiz/QuizTrueFalse';
import { QuizDragMatch } from '../components/quiz/QuizDragMatch';
import { QuizEssay } from '../components/quiz/QuizEssay';
import { QuizApp } from '../components/quiz/QuizApp';
import type { QuizResultsPayload } from '../types';

const config = {
  title: 'Fotosintesis', question: 'Fungsi klorofil?', options: ['Menyerap cahaya', 'Mengangkut air', 'Menyimpan amilum'], correctIndex: 0, explanation: 'Karena foton.',
};

let calls: Array<[string, ...unknown[]]>;
let unregister: () => void;

const transport = (): QuizTransport => ({
  roomId: 'r',
  isConnected: () => true,
  studentJoin: () => true,
  answer: () => true,
  control: (...a) => { calls.push(['control', ...a]); return true; },
  requestResults: (...a) => { calls.push(['results', ...a]); return true; },
});

/** DomOverlay wraps every widget body in an element carrying `data-widget-host`: mimic that. */
const renderInHost = (ui: React.ReactElement) =>
  render(<div data-widget-host="w-mc" style={{ position: 'relative' }}>{ui}</div>);

const results = (over: Partial<QuizResultsPayload> = {}): QuizResultsPayload => ({
  widgetId: 'w-mc', participants: 4, locked: false, revealed: false, epoch: 0,
  perQuestion: { q0: { counts: { '0': 3, '1': 1 }, total: 4 } },
  perStudent: { s1: { nickname: 'Ani', answers: { q0: '0' } } },
  ...over,
});

beforeEach(() => {
  calls = [];
  unregister = registerQuizTransport(transport());
  useQuizResultsStore.getState().reset();
  useQuizResultsStore.getState().setHostReady(true, 'r');
  useQuizResultsStore.getState().setParticipants([
    { id: 's1', nickname: 'Ani', joinedAt: 1, online: true }, { id: 's2', nickname: 'Budi', joinedAt: 2, online: false },
  ]);
  useStore.setState({ isViewerUrl: false } as any);
});

afterEach(() => { unregister(); cleanup(); vi.restoreAllMocks(); });

describe('host live results ("Hasil Langsung")', () => {
  it('is hidden for a standalone/offline host and for viewers', () => {
    useQuizResultsStore.getState().setHostReady(false);
    renderInHost(<QuizMultipleChoice config={config} />);
    expect(screen.queryByRole('button', { name: /Hasil Langsung/ })).toBeNull();
    cleanup();
    useQuizResultsStore.getState().setHostReady(true);
    useStore.setState({ isViewerUrl: true } as any);
    renderInHost(<QuizMultipleChoice config={config} />);
    expect(screen.queryByRole('button', { name: /Hasil Langsung/ })).toBeNull();
  });

  it('shows live bars per option, participants and requests results when opened', () => {
    renderInHost(<QuizMultipleChoice config={config} />);
    act(() => useQuizResultsStore.getState().setResults(results()));
    fireEvent.click(screen.getByRole('button', { name: /Hasil Langsung \(4\)/ }));
    expect(calls).toContainEqual(['results', 'w-mc']);
    const panel = screen.getByRole('region', { name: 'Hasil Langsung' });
    expect(within(panel).getByTestId('results-meta')).toHaveTextContent('1 siswa online · 2 bergabung');
    expect(within(panel).getByText('A. Menyerap cahaya').closest('li')).toHaveTextContent('3 (75%)');
    expect(within(panel).getByText('B. Mengangkut air').closest('li')).toHaveTextContent('1 (25%)');
    expect(within(panel).getByText('C. Menyimpan amilum').closest('li')).toHaveTextContent('0 (0%)');
    expect(within(panel).queryByText(/% benar/)).toBeNull(); // not before the reveal
  });

  it('lock/unlock, reveal (with the key from the widget config), and a two-step reset emit quiz-control', () => {
    renderInHost(<QuizMultipleChoice config={config} />);
    act(() => useQuizResultsStore.getState().setResults(results()));
    fireEvent.click(screen.getByRole('button', { name: /Hasil Langsung/ }));
    const panel = screen.getByRole('region', { name: 'Hasil Langsung' });

    fireEvent.click(within(panel).getByRole('button', { name: 'Kunci' }));
    act(() => useQuizResultsStore.getState().setResults(results({ locked: true })));
    fireEvent.click(within(panel).getByRole('button', { name: 'Buka kunci' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Tampilkan jawaban' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Reset' }));
    expect(calls.filter(c => c[0] === 'control')).toEqual([
      ['control', 'w-mc', 'lock', undefined],
      ['control', 'w-mc', 'unlock', undefined],
      ['control', 'w-mc', 'reveal', { correct: { q0: '0' }, explanations: { q0: 'Karena foton.' } }],
    ]);
    fireEvent.click(within(panel).getByRole('button', { name: 'Yakin reset?' }));
    expect(calls[calls.length - 1]).toEqual(['control', 'w-mc', 'reset', undefined]);
  });

  it('after the reveal it shows the % correct and disables reveal / lock', () => {
    renderInHost(<QuizMultipleChoice config={config} />);
    act(() => useQuizResultsStore.getState().setResults(results({
      locked: true, revealed: true, perQuestion: { q0: { counts: { '0': 3, '1': 1 }, total: 4, correct: 3 } },
    })));
    fireEvent.click(screen.getByRole('button', { name: /Hasil Langsung/ }));
    const panel = screen.getByRole('region', { name: 'Hasil Langsung' });
    expect(within(panel).getByText('75% benar (3/4)')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Tampilkan jawaban' })).toBeDisabled();
    expect(within(panel).getByTestId('results-meta')).toHaveTextContent('Jawaban ditampilkan');
  });

  it('"Unduh CSV" downloads per-student answers + score', async () => {
    let captured: Blob | undefined;
    (URL as any).createObjectURL = vi.fn((b: Blob) => { captured = b; return 'blob:x'; });
    (URL as any).revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderInHost(<QuizMultipleChoice config={config} />);
    act(() => useQuizResultsStore.getState().setResults(results()));
    fireEvent.click(screen.getByRole('button', { name: /Hasil Langsung/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Unduh CSV' }));
    expect(click).toHaveBeenCalledTimes(1);
    const text = await new Promise<string>((resolve) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.readAsText(captured!); });
    expect(text).toContain('"Ani","A. Menyerap cahaya","1","1","100"');
    expect(text).toContain('"Budi","","0","1","0"');
  });

  it('every quiz widget mounts the toggle for the host', () => {
    const cases: Array<[string, React.ReactElement]> = [
      ['mc', <QuizMultipleChoice config={config} />],
      ['tf', <QuizTrueFalse config={{ statement: 'S', isTrue: true }} />],
      ['essay', <QuizEssay config={{ question: 'Q' }} />],
      ['match', <QuizDragMatch config={{ pairs: [{ left: 'a', right: 'b' }] }} />],
      ['app', <QuizApp config={{ questions: [{ type: 'multiple_choice', question: 'Q', options: ['a'], correctIndex: 0 }] }} />],
    ];
    for (const [, ui] of cases) {
      const { unmount } = renderInHost(ui);
      expect(screen.getByRole('button', { name: /Hasil Langsung/ })).toBeInTheDocument();
      unmount();
    }
  });
});

describe('quiz widgets on a student (viewer) board are display-only', () => {
  beforeEach(() => { useStore.setState({ isViewerUrl: true } as any); });

  it('multiple choice ignores clicks and points to the student panel instead of "Periksa Jawaban"', () => {
    render(<QuizMultipleChoice config={{ question: 'Q', options: ['a', 'b'] }} />);
    fireEvent.click(screen.getByText('a'));
    expect(screen.queryByRole('button', { name: 'Periksa Jawaban' })).toBeNull();
    expect(screen.getByText(/panel Kuis/)).toBeInTheDocument();
  });

  it('drag-match renders lefts and the shuffled rights from the redacted config, with no pairing controls', () => {
    render(<QuizDragMatch config={{ pairs: [{ left: 'L1', right: '' }, { left: 'L2', right: '' }], matchRights: ['R2', 'R1'] }} />);
    expect(screen.getByText('L1')).toBeInTheDocument();
    expect(screen.getByText('R2')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cek Jawaban' })).toBeNull();
  });

  it('essay textarea is disabled', () => {
    render(<QuizEssay config={{ question: 'Q' }} />);
    expect(screen.getByRole('textbox')).toBeDisabled();
  });
});
