import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { BoardWelcome, WELCOME_EXAMPLES } from '../components/BoardWelcome';
import { useStore } from '../store';
import { useAiStatusView } from '../services/aiStatus';

const READY = { mode: 'agent', ready: true, action: null, color: '', dot: '', modelLabel: '', text: 'Agen Kelas · AI Trido', detail: '' } as any;
const NOT_READY = { ...READY, mode: 'unavailable', ready: false, text: 'AI belum siap', detail: 'Belum ada AI yang terhubung.' };

function fakeCanvas(objects = 0) {
  return { current: { getObjects: () => new Array(objects), on: vi.fn(), off: vi.fn() } };
}

beforeEach(() => {
  useStore.setState({ domElements: {}, isThinking: false, isAiDrawerOpen: false } as any);
  useAiStatusView.getState().set(READY);
});

describe('BoardWelcome', () => {
  it('on an empty board: says what Trido does and runs an example in one click', async () => {
    const run = vi.fn();
    render(<BoardWelcome canvasRef={fakeCanvas() as any} onRun={run} onOpenSettings={() => {}} />);
    expect(await screen.findByRole('heading', { name: /Mau mengajar apa hari ini/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: WELCOME_EXAMPLES[0].label }));
    expect(run).toHaveBeenCalledWith(WELCOME_EXAMPLES[0].prompt);
  });

  it('is gone once a card is on the board', () => {
    useStore.setState({ domElements: { a: { id: 'a' } } } as any);
    render(<BoardWelcome canvasRef={fakeCanvas() as any} onRun={() => {}} onOpenSettings={() => {}} />);
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('without a working AI, offers Atur AI instead of examples that would fail', async () => {
    useAiStatusView.getState().set(NOT_READY);
    const open = vi.fn();
    render(<BoardWelcome canvasRef={fakeCanvas() as any} onRun={() => {}} onOpenSettings={open} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Atur AI' }));
    expect(open).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: WELCOME_EXAMPLES[0].label })).toBeNull();
  });

  it('can be closed', async () => {
    render(<BoardWelcome canvasRef={fakeCanvas() as any} onRun={() => {}} onOpenSettings={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Tutup sambutan' }));
    expect(screen.queryByRole('heading')).toBeNull();
  });
});
