import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PlanScreen, PLAN_EXAMPLES } from '../components/lesson/PlanScreen';
import { useStore } from '../store';
import { useAiStatusView } from '../services/aiStatus';

const READY = { mode: 'agent', ready: true, action: null, color: '', dot: '', modelLabel: '', text: 'Agen Kelas · AI Trido', detail: '' } as any;
const NOT_READY = { ...READY, mode: 'unavailable', ready: false, text: 'AI belum siap', detail: 'Belum ada AI yang terhubung.' };
const props = () => ({ onRun: vi.fn(), onBoard: vi.fn(), current: null, onResume: vi.fn(), onOpenSettings: vi.fn() });

beforeEach(() => {
  useStore.setState({ sessions: [], currentSessionId: null } as any);
  useAiStatusView.getState().set(READY);
});

describe('Rencanakan', () => {
  it('sends the topic, grade and length as one request', () => {
    const p = props();
    render(<PlanScreen {...p} />);
    fireEvent.change(screen.getByLabelText('Topik pelajaran'), { target: { value: 'siklus air' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kelas 4' }));
    fireEvent.click(screen.getByRole('button', { name: 'Siapkan dengan Trido' }));
    expect(p.onRun.mock.calls[0][0]).toMatch(/siklus air/);
    expect(p.onRun.mock.calls[0][0]).toMatch(/kelas 4/i);
    expect(p.onRun.mock.calls[0][0]).toMatch(/70 menit/);
  });

  it('runs an example in one click, and can go straight to the board', () => {
    const p = props();
    render(<PlanScreen {...p} />);
    fireEvent.click(screen.getByRole('button', { name: PLAN_EXAMPLES[0].label }));
    expect(p.onRun).toHaveBeenCalledWith(PLAN_EXAMPLES[0].prompt);
    fireEvent.click(screen.getByRole('button', { name: 'Langsung ke papan kosong' }));
    expect(p.onBoard).toHaveBeenCalled();
  });

  it('without a working AI, offers Atur AI instead of requests that would fail', () => {
    useAiStatusView.getState().set(NOT_READY);
    const p = props();
    render(<PlanScreen {...p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Atur AI' }));
    expect(p.onOpenSettings).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: PLAN_EXAMPLES[0].label })).toBeNull();
  });
});
