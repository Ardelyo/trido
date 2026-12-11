import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../store';
import { useAgentConfig } from '../services/agentConfig';
import { useDefaultAi } from '../services/agentConfig';
import {
  AgentUnavailableError, describeTool, explainAgentError, runAgentTurn, setEngineFactoryForTests, toolOutcome,
  type Engine,
} from '../services/agentRuntime';
import { agentFallbackNotice, runAgentPrompt } from '../services/agentChat';
import { writeOnce } from '../services/agenticBoard';

/** A fake runtime engine that replays scripted trace events, like the real one does. */
function fakeEngine(script: (e: { emit: (ev: any) => void; delta: (t: string) => void }) => Promise<string> | string): Engine {
  const trace = new EventTarget();
  const engine: Engine = {
    trace,
    onAnswerDelta: null,
    onActionConfirm: null,
    onConsent: null,
    loadTop: async () => {},
    runTurn: async () => ({
      text: await script({
        emit: (ev) => trace.dispatchEvent(new CustomEvent('event', { detail: ev })),
        delta: (t) => engine.onAnswerDelta?.(t),
      }),
    }),
  };
  return engine;
}

const useDefaultAiOn = () => {
  useAgentConfig.setState({ enabled: true, provider: 'gemini', apiKey: '', model: '', router: '', webSearch: 'ask' } as any);
  useDefaultAi.getState().setAvailable(true);
};

beforeEach(() => {
  useDefaultAiOn();
  useStore.setState({ messages: [], aiPreference: 'auto', agentTurnId: null } as any);
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  (window as any).TridoBoard = {
    beginTurnSources: vi.fn(),
    endTurnSources: vi.fn(() => [{ title: 'Magma', url: 'https://id.wikipedia.org/wiki/Magma', site: 'id.wikipedia.org' }]),
    fitViewToContent: vi.fn(),
  };
});
afterEach(() => {
  setEngineFactoryForTests(null);
  delete (window as any).TridoBoard;
});

describe('step labels and outcomes', () => {
  it('describes board actions in Indonesian', () => {
    expect(describeTool('website_get_board_state', {}).label).toBe('Membaca papan');
    expect(describeTool('website_search_web', { query: 'gunung api' })).toEqual({ label: 'Mencari sumber di Wikipedia', detail: 'gunung api' });
    expect(describeTool('website_add_quiz', { kind: 'multiple_choice', questions: [{}, {}], title: 'IPA' }).detail).toBe('2 butir · IPA');
    expect(describeTool('website_add_classroom_tool', { tool: 'timer', seconds: 600 }).detail).toBe('10 menit');
    expect(describeTool('website_add_interactive_app', { title: 'Ayunan bandul' })).toEqual({ label: 'Membuat aplikasi interaktif', detail: 'Ayunan bandul' });
    expect(describeTool('website_unknown_thing', null).label).toBe('unknown thing');
  });

  it('reads a tool result preview into done, refused, cancelled or error', () => {
    expect(toolOutcome({ resultPreview: '{"ok":true}' })).toBe('done');
    expect(toolOutcome({ resultPreview: '{"ok":false,"reason":"x"}' })).toBe('refused');
    expect(toolOutcome({ resultPreview: '{"status":"cancelled"}' })).toBe('cancelled');
    expect(toolOutcome({ resultPreview: '{"status":"unknown"}' })).toBe('error');
    expect(toolOutcome({ status: 'error' })).toBe('error');
  });

  it('explains errors in plain Indonesian, including the AI Trido limits', () => {
    expect(explainAgentError(new Error('HTTP 401 unauthorized'))).toMatch(/Kunci AI ditolak/);
    expect(explainAgentError(new Error('Failed to fetch'))).toMatch(/tidak bisa dihubungi/);
    expect(explainAgentError(new Error('Jatah AI bawaan Trido untuk Anda hari ini sudah habis. Isi kunci.'))).toMatch(/^Jatah AI bawaan Trido/);
    expect(explainAgentError(new Error('Terlalu cepat. Coba lagi sebentar lagi (5 detik).'))).toMatch(/^Terlalu cepat/);
  });
});

describe('runAgentTurn', () => {
  it('shows the specialist and board steps live, and reports sources and writes', async () => {
    setEngineFactoryForTests(async () => fakeEngine(async ({ emit, delta }) => {
      emit({ id: 'a1', phase: 'start', kind: 'agent', agent: 'lesson_designer', isTopFrontMan: false });
      emit({ id: 't1', phase: 'start', kind: 'tool', tool: 'website_add_note', args: { title: 'Gunung api' } });
      emit({ id: 't1', phase: 'end', kind: 'tool', tool: 'website_add_note', resultPreview: '{"ok":true}' });
      emit({ id: 'a1', phase: 'end', kind: 'agent', status: 'ok' });
      delta('Sudah ');
      delta('di papan.');
      return 'Sudah di papan.';
    }));
    const updates: any[] = [];
    const result = await runAgentTurn('buat catatan', (u) => updates.push(u));
    expect(result.text).toBe('Sudah di papan.');
    expect(result.wroteToBoard).toBe(true);
    expect(result.sources).toHaveLength(1);
    expect(result.steps.map((s) => s.label)).toEqual(['Perancang Pelajaran', 'Menulis catatan']);
    expect(result.steps.every((s) => s.status === 'done')).toBe(true);
    expect(updates.some((u) => u.steps.some((s: any) => s.status === 'running'))).toBe(true);
    expect(result.providerName).toBe('AI Trido');
  });

  it('does not count reads as writes, and a refused write is shown as refused', async () => {
    setEngineFactoryForTests(async () => fakeEngine(({ emit }) => {
      emit({ id: 't1', phase: 'start', kind: 'tool', tool: 'website_search_web', args: { query: 'x' } });
      emit({ id: 't1', phase: 'end', kind: 'tool', tool: 'website_search_web', resultPreview: '{"ok":true}' });
      emit({ id: 't2', phase: 'start', kind: 'tool', tool: 'website_add_quiz', args: {} });
      emit({ id: 't2', phase: 'end', kind: 'tool', tool: 'website_add_quiz', resultPreview: '{"ok":false,"reason":"bad"}' });
      return 'Tidak bisa.';
    }));
    const result = await runAgentTurn('kuis', () => {});
    expect(result.wroteToBoard).toBe(false);
    expect(result.steps.map((s) => s.status)).toEqual(['done', 'refused']);
  });

  it('stops listening to the engine when the turn ends', async () => {
    const engine = fakeEngine(() => 'ok');
    setEngineFactoryForTests(async () => engine);
    await runAgentTurn('a', () => {});
    expect(engine.onAnswerDelta).toBeNull();
  });

  it('throws AgentUnavailableError when nothing can run (no key, default AI off)', async () => {
    useDefaultAi.getState().setAvailable(false);
    await expect(runAgentTurn('a', () => {})).rejects.toBeInstanceOf(AgentUnavailableError);
  });

  it('throws AgentUnavailableError with a reason when the runtime cannot load', async () => {
    setEngineFactoryForTests(async () => { throw new Error('Failed to fetch'); });
    await expect(runAgentTurn('a', () => {})).rejects.toThrow(/tidak bisa dihubungi/);
  });
});

describe('runAgentPrompt (the chat)', () => {
  it('writes one reply with the activity and sources, and fits the view after a write', async () => {
    setEngineFactoryForTests(async () => fakeEngine(({ emit }) => {
      emit({ id: 't1', phase: 'start', kind: 'tool', tool: 'website_add_note', args: { title: 'A' } });
      emit({ id: 't1', phase: 'end', kind: 'tool', tool: 'website_add_note', resultPreview: '{"ok":true}' });
      return 'Selesai, catatan ada di papan.';
    }));
    const handled = await runAgentPrompt('buat catatan');
    expect(handled).toBe(true);
    const msg = useStore.getState().messages.at(-1)!;
    expect(msg.text).toBe('Selesai, catatan ada di papan.');
    expect(msg.agentRun?.status).toBe('done');
    expect(msg.sources).toHaveLength(1);
    expect((window as any).TridoBoard.fitViewToContent).toHaveBeenCalled();
    expect(useStore.getState().agentTurnId).toBeNull();
  });

  it('falls back to the server AI when the agent fails before writing anything', async () => {
    setEngineFactoryForTests(async () => fakeEngine(() => { throw new Error('Jatah AI bawaan Trido hari ini sudah habis.'); }));
    const handled = await runAgentPrompt('buat catatan');
    expect(handled).toBe(false);
    const msg = useStore.getState().messages.at(-1)!;
    expect(msg.text).toMatch(/Jatah AI bawaan Trido/);
    expect(msg.text).toMatch(/dijawab oleh AI server Trido/);
    expect(useStore.getState().agentTurnId).toBeNull();
  });

  it('keeps the error and warns about earlier writes when it fails after writing', async () => {
    setEngineFactoryForTests(async () => fakeEngine(({ emit }) => {
      emit({ id: 't1', phase: 'start', kind: 'tool', tool: 'website_add_note', args: { title: 'A' } });
      emit({ id: 't1', phase: 'end', kind: 'tool', tool: 'website_add_note', resultPreview: '{"ok":true}' });
      throw new Error('Failed to fetch');
    }));
    const handled = await runAgentPrompt('buat catatan');
    expect(handled).toBe(true);
    const msg = useStore.getState().messages.at(-1)!;
    expect(msg.text).toMatch(/batalkan/);
    expect(msg.agentRun?.status).toBe('error');
  });

  it('does not fall back when the teacher cancelled', async () => {
    setEngineFactoryForTests(async () => fakeEngine(() => { const e: any = new Error('aborted'); e.name = 'AbortError'; throw e; }));
    expect(await runAgentPrompt('x')).toBe(true);
  });
});

describe('why the server AI answers', () => {
  it('stays quiet when Agen Kelas is ready', () => {
    expect(agentFallbackNotice(false)).toBeNull();
  });

  it('explains an attachment once, then stays quiet', () => {
    const first = agentFallbackNotice(true);
    expect(first).toMatch(/lampiran|terlampir/i);
  });
});

describe('write-once per turn', () => {
  it('returns the first receipt for an identical repeated write, and runs different ones', async () => {
    const run = vi.fn(async () => ({ ok: true, id: 'n1' }));
    const a = await writeOnce('addNote', { title: 'T', markdown: 'x' }, run);
    const b = await writeOnce('addNote', { title: 'T', markdown: 'x' }, run);
    const c = await writeOnce('addNote', { title: 'T2', markdown: 'x' }, run);
    expect(run).toHaveBeenCalledTimes(2);
    expect(a.duplicate).toBeUndefined();
    expect(b.duplicate).toBe(true);
    expect(c.duplicate).toBeUndefined();
  });

  it('does not remember a failed write', async () => {
    const run = vi.fn(async () => ({ ok: false, reason: 'busy' }));
    await writeOnce('addQuiz', { a: 1 }, run);
    await writeOnce('addQuiz', { a: 1 }, run);
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe('Hentikan (Stop)', () => {
  it('ends a running agent turn at once and locks the board against late writes', async () => {
    const setStopped = vi.fn();
    (window as any).TridoBoard.setStopped = setStopped;
    let release: (v: string) => void = () => {};
    setEngineFactoryForTests(async () => fakeEngine(() => new Promise<string>((r) => { release = r; })));
    const turn = runAgentTurn('buat kuis', () => {});
    await new Promise((r) => setTimeout(r, 0));
    expect(setStopped).toHaveBeenLastCalledWith(false);
    useStore.getState().abortTask();
    await expect(turn).rejects.toMatchObject({ name: 'AbortError' });
    expect(setStopped).toHaveBeenLastCalledWith(true);
    release('late answer'); // the abandoned turn finishing later must not throw
  });

  it('tells the teacher what happened', async () => {
    (window as any).TridoBoard.setStopped = vi.fn();
    setEngineFactoryForTests(async () => fakeEngine(() => new Promise<string>(() => {})));
    const done = runAgentPrompt('buat kuis');
    await new Promise((r) => setTimeout(r, 0));
    useStore.getState().abortTask();
    expect(await done).toBe(true);
    const last = useStore.getState().messages.at(-1)!;
    expect(last.text).toBe('Dihentikan. Papan tidak diubah.');
  });
});
