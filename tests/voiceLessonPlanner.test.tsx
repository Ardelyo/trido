import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, within, act, waitFor } from '@testing-library/react';
import React from 'react';
import { LessonPlanner, submitLessonPromptToBoard, OPEN_LESSON_PLANNER_EVENT } from '../components/LessonPlanner';
import { AssistiveDock } from '../components/AssistiveDock';
import { useStore } from '../store';

const select = (label: RegExp | string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

function fillValid() {
  select(/^Fase/, 'B');
  select(/^Mata pelajaran/, 'matematika');
  select(/^Elemen/, 'Bilangan');
  fireEvent.change(screen.getByLabelText(/^Topik/), { target: { value: 'Pecahan senilai' } });
}

beforeEach(() => {
  useStore.setState({ isThinking: false, isAiDrawerOpen: false, chatInputText: '', language: 'id', isAssistiveMode: false } as any);
});
afterEach(() => vi.restoreAllMocks());

describe('LessonPlanner dialog', () => {
  it('renders nothing when closed and an accessible, labelled modal dialog when open', () => {
    const { rerender } = render(<LessonPlanner open={false} onClose={vi.fn()} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<LessonPlanner open onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Rencana Pelajaran' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    for (const l of [/^Fase/, /^Mata pelajaran/, /^Topik/, /^Durasi/, /^Gaya belajar/, /^Tujuan tambahan/]) {
      expect(screen.getByLabelText(l)).toBeInTheDocument();
    }
    // the first field gets focus
    expect(screen.getByLabelText(/^Fase/)).toHaveFocus();
    // one-line disclaimer about verifying with official documents
    expect(within(dialog).getByText(/verifikasi dengan dokumen resmi Kemendikdasmen/i)).toBeInTheDocument();
  });

  it('keeps every interactive control at least 44px tall', () => {
    render(<LessonPlanner open onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog');
    const controls = dialog.querySelectorAll<HTMLElement>('select, input, button');
    expect(controls.length).toBeGreaterThan(5);
    controls.forEach((c) => {
      expect(c.className, c.outerHTML.slice(0, 80)).toMatch(/min-h-\[44px\]/);
    });
  });

  it('Escape closes it', () => {
    const onClose = vi.fn();
    render(<LessonPlanner open onClose={onClose} />);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('traps focus: Tab from the last control wraps to the first and Shift+Tab from the first wraps to the last', () => {
    render(<LessonPlanner open onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog');
    const nodes = Array.from(dialog.querySelectorAll<HTMLElement>('button, select, input, textarea')).filter((n) => !(n as any).disabled);
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(first).toHaveFocus();
    first.focus();
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
  });

  it('restores focus to the opener when it closes', () => {
    const Host = () => {
      const [open, setOpen] = React.useState(false);
      return (<><button onClick={() => setOpen(true)}>opener</button><LessonPlanner open={open} onClose={() => setOpen(false)} /></>);
    };
    render(<Host />);
    const opener = screen.getByText('opener');
    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it('cascades fase -> mapel -> elemen', () => {
    render(<LessonPlanner open onClose={vi.fn()} />);
    const mapel = screen.getByLabelText(/^Mata pelajaran/) as HTMLSelectElement;
    expect(mapel).toBeDisabled();
    select(/^Fase/, 'A');
    expect(mapel).not.toBeDisabled();
    expect(within(mapel).queryByRole('option', { name: /Fisika/ })).toBeNull();
    select(/^Mata pelajaran/, 'matematika');
    const elemen = screen.getByLabelText(/^Elemen/) as HTMLSelectElement;
    expect(within(elemen).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Pilih elemen', 'Bilangan', 'Aljabar', 'Pengukuran', 'Geometri', 'Analisis Data dan Peluang'
    ]);
    select(/^Elemen/, 'Geometri');
    // switching to a phase that does not teach the subject resets the dependent fields
    select(/^Fase/, 'E');
    expect((screen.getByLabelText(/^Mata pelajaran/) as HTMLSelectElement).value).toBe('matematika'); // still taught in E
    select(/^Fase/, 'D');
    select(/^Mata pelajaran/, 'ipa');
    select(/^Fase/, 'A');
    expect((screen.getByLabelText(/^Mata pelajaran/) as HTMLSelectElement).value).toBe('');
    expect(screen.queryByLabelText(/^Elemen/)).toBeNull();
  });

  it('validates required fields, shows accessible errors, focuses the first one and does not submit', () => {
    const onSubmit = vi.fn();
    render(<LessonPlanner open onClose={vi.fn()} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Buat Rencana' }));
    expect(onSubmit).not.toHaveBeenCalled();
    const fase = screen.getByLabelText(/^Fase/);
    expect(fase).toHaveAttribute('aria-invalid', 'true');
    expect(fase).toHaveFocus();
    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual(expect.arrayContaining(['Pilih fase.', 'Pilih mata pelajaran.']));
    expect(screen.getByText(/Isi topik/)).toBeInTheDocument();
  });

  it('requires the element once a subject with strands is chosen, and a sane duration', () => {
    const onSubmit = vi.fn();
    render(<LessonPlanner open onClose={vi.fn()} onSubmit={onSubmit} />);
    select(/^Fase/, 'B');
    select(/^Mata pelajaran/, 'matematika');
    fireEvent.change(screen.getByLabelText(/^Topik/), { target: { value: 'Pecahan' } });
    fireEvent.change(screen.getByLabelText(/^Durasi/), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Buat Rencana' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('Pilih elemen.')).toBeInTheDocument();
    expect(screen.getByText(/Durasi 10-180 menit/)).toBeInTheDocument();
  });

  it('builds the prompt from the form and hands it to onSubmit, then closes', async () => {
    const onSubmit = vi.fn();
    const onClose = vi.fn();
    render(<LessonPlanner open onClose={onClose} onSubmit={onSubmit} />);
    fillValid();
    fireEvent.change(screen.getByLabelText(/^Durasi/), { target: { value: '60' } });
    select(/^Gaya belajar/, 'kinestetik');
    fireEvent.change(screen.getByLabelText(/^Tujuan tambahan/), { target: { value: 'Siswa dapat membandingkan pecahan' } });
    fireEvent.click(screen.getByRole('button', { name: 'Buat Rencana' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const prompt: string = onSubmit.mock.calls[0][0];
    expect(prompt.split('\n')[0]).toBe('Materi Matematika "Pecahan senilai" fase B kelas 3-4');
    expect(prompt).toContain('Bilangan');
    expect(prompt).toContain('TEPAT 60 menit');
    const json = JSON.parse(prompt.split('\n')[prompt.split('\n').indexOf('<<DATA_BEGIN>>') + 1]);
    expect(json).toMatchObject({ fase: 'B', mata_pelajaran: 'Matematika', elemen: 'Bilangan', topik: 'Pecahan senilai', durasi_menit: 60 });
    expect(json.gaya_belajar).toBe('kinestetik');
    expect(json.tujuan_tambahan).toBe('Siswa dapat membandingkan pecahan');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('builds an English prompt when the interface language is English', async () => {
    useStore.setState({ language: 'en' } as any);
    const onSubmit = vi.fn();
    render(<LessonPlanner open onClose={vi.fn()} onSubmit={onSubmit} />);
    fillValid();
    fireEvent.click(screen.getByRole('button', { name: 'Buat Rencana' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0]).toContain('LESSON PLAN');
  });

  it('stays open and shows an error when submitting fails', async () => {
    const onClose = vi.fn();
    render(<LessonPlanner open onClose={onClose} onSubmit={() => { throw new Error('boom'); }} />);
    fillValid();
    fireEvent.click(screen.getByRole('button', { name: 'Buat Rencana' }));
    expect(await screen.findByText(/Gagal mengirim rencana pelajaran/)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('by default submits through the same path as hands-free voice (drawer + execute-voice-prompt)', async () => {
    const seen: string[] = [];
    const on = (e: Event) => seen.push((e as CustomEvent).detail.prompt);
    window.addEventListener('execute-voice-prompt', on);
    render(<LessonPlanner open onClose={vi.fn()} />);
    fillValid();
    fireEvent.click(screen.getByRole('button', { name: 'Buat Rencana' }));
    await waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toContain('Pecahan senilai');
    expect(useStore.getState().isAiDrawerOpen).toBe(true);
    expect(useStore.getState().chatInputText).toBe(seen[0]);
    window.removeEventListener('execute-voice-prompt', on);
  });

  it('does not queue behind a running AI turn: it says so and keeps the form', async () => {
    useStore.setState({ isThinking: true } as any);
    const seen = vi.fn();
    window.addEventListener('execute-voice-prompt', seen);
    const onClose = vi.fn();
    render(<LessonPlanner open onClose={onClose} />);
    fillValid();
    fireEvent.click(screen.getByRole('button', { name: 'Buat Rencana' }));
    expect(await screen.findByText(/masih mengerjakan permintaan sebelumnya/)).toBeInTheDocument();
    expect(seen).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    window.removeEventListener('execute-voice-prompt', seen);
    expect(() => submitLessonPromptToBoard('x')).toThrow('busy');
  });
});

describe('AssistiveDock integration', () => {
  it('has a "Rencana Pelajaran" button that opens the planner', () => {
    useStore.setState({ isAssistiveMode: true } as any);
    render(<AssistiveDock />);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Rencana Pelajaran' }));
    expect(screen.getByRole('dialog', { name: 'Rencana Pelajaran' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tutup' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens on the trido:open-lesson-planner event, even while the dock is hidden, and removes its listener on unmount', () => {
    useStore.setState({ isAssistiveMode: false } as any);
    const { unmount } = render(<AssistiveDock />);
    expect(screen.queryByRole('button', { name: 'Rencana Pelajaran' })).toBeNull();
    act(() => { window.dispatchEvent(new CustomEvent(OPEN_LESSON_PLANNER_EVENT)); });
    expect(screen.getByRole('dialog', { name: 'Rencana Pelajaran' })).toBeInTheDocument();
    unmount();
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => { window.dispatchEvent(new CustomEvent(OPEN_LESSON_PLANNER_EVENT)); });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows an honest speech engine caption', () => {
    delete (window as any).SpeechRecognition;
    (window as any).SpeechRecognition = class { start() {} stop() {} abort() {} };
    localStorage.removeItem('trido_voice_engine');
    useStore.setState({ isAssistiveMode: true, aiPreference: 'vertex' } as any);
    const { unmount } = render(<AssistiveDock />);
    expect(screen.getByText('Suara: Browser (cloud)')).toBeInTheDocument();
    unmount();
    useStore.setState({ aiPreference: 'ollama' } as any);
    render(<AssistiveDock />);
    expect(screen.getByText('Suara: Offline (di perangkat)')).toBeInTheDocument();
    delete (window as any).SpeechRecognition;
  });
});
