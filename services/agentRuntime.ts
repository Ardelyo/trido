import type { AgentStep, SourceRef } from '../types';
import { resolveAgentSetup, type ResolvedAgentSetup } from './agentConfig';
import { agentIsActive } from './aiStatus';
import { askAgentConfirm } from './agentConfirm';
import { useStore } from '../store';

/**
 * Runs Trido's open agentic web network (public/trido_classroom.network.json) inside Trido's own
 * chat. The challenge's reference runtime (public/runtime/, unchanged) does the work: it loads the
 * published manifest and network, runs every agent in this browser and calls the board through
 * public/site-actions.js. Its own chat widget is not mounted; Trido's Asisten is the interface.
 */

/** The parts of the browser runtime's Engine (public/runtime/engine.js) that Trido uses. */
export interface Engine {
  trace: EventTarget;
  onAnswerDelta: ((delta: string) => void) | null;
  onActionConfirm: ((items: any[]) => Promise<boolean>) | null;
  onConsent: ((info: any) => Promise<'allow' | 'always' | 'decline'>) | null;
  loadTop(): Promise<void>;
  runTurn(prompt: string): Promise<{ text?: string } | undefined>;
  resetHistory?(): void;
}

let enginePromise: Promise<Engine> | null = null;
let engineSignature = '';

/** Readable names for the specialist agents. */
export const AGENT_LABELS: Record<string, string> = {
  trido_assistant: 'Asisten Trido',
  lesson_designer: 'Perancang Pelajaran',
  assessment_designer: 'Perancang Asesmen',
  inclusion_coach: 'Pendamping Inklusi',
};

/** What each website_* action is called in the activity list, given its arguments. */
export function describeTool(name: string, args: any): { label: string; detail?: string } {
  const a = args && typeof args === 'object' ? args : {};
  const short = (v: unknown, n = 60) => {
    const s = String(v ?? '').replace(/\s+/g, ' ').trim();
    return s.length > n ? `${s.slice(0, n - 1)}…` : s;
  };
  switch (name.replace(/^website_/, '')) {
    case 'get_board_state': return { label: 'Membaca papan' };
    case 'search_knowledge': return { label: 'Mencari di basis pengetahuan', detail: short(a.query) };
    case 'search_web': return { label: 'Mencari sumber di Wikipedia', detail: short(a.query) };
    case 'add_note': return { label: a.style === 'document' ? 'Menulis dokumen' : 'Menulis catatan', detail: short(a.title) };
    case 'add_diagram': return { label: a.kind === 'mind_map' ? 'Membuat peta konsep' : 'Membuat diagram', detail: short(a.title) };
    case 'add_quiz': {
      const n = Array.isArray(a.questions) ? a.questions.length : Array.isArray(a.cards) ? a.cards.length : Array.isArray(a.pairs) ? a.pairs.length : 0;
      const kinds: Record<string, string> = { multiple_choice: 'kuis pilihan ganda', true_false: 'kuis benar/salah', essay: 'soal esai', matching: 'kuis menjodohkan', flashcards: 'kartu belajar' };
      return { label: `Membuat ${kinds[a.kind] || 'kuis'}`, detail: n ? `${n} butir${a.title ? ` · ${short(a.title, 40)}` : ''}` : short(a.title) };
    }
    case 'add_image': return { label: 'Menampilkan gambar', detail: short(a.caption) };
    case 'add_classroom_tool': {
      const tools: Record<string, string> = { timer: 'timer', stopwatch: 'stopwatch', spin_wheel: 'roda acak', scoreboard: 'papan skor', calculator: 'kalkulator', periodic_table: 'tabel periodik', unit_converter: 'konversi satuan', math_graph: 'grafik fungsi', todo_list: 'daftar tugas', attendance: 'presensi' };
      const detail = a.tool === 'timer' && a.seconds ? `${Math.round(a.seconds / 60) || 1} menit` : short(a.title);
      return { label: `Memasang ${tools[a.tool] || 'alat kelas'}`, detail };
    }
    case 'add_interactive_app': return { label: 'Membuat aplikasi interaktif', detail: short(a.title) };
    case 'edit_board_item': {
      const ops: Record<string, string> = { update_content: 'Mengubah isi', move: 'Memindahkan', resize: 'Mengubah ukuran', delete: 'Menghapus' };
      return { label: `${ops[a.operation] || 'Mengubah'} objek` };
    }
    case 'update_classroom':
      return a.kind === 'score'
        ? { label: 'Memperbarui skor', detail: `${short(a.teamName, 30)} ${a.points > 0 ? '+' : ''}${a.points ?? ''}` }
        : { label: 'Mencatat presensi', detail: `${short(a.studentName, 30)}: ${a.status ?? ''}` };
    case 'manage_pages': return { label: a.operation === 'add' ? 'Menambah halaman' : `Pindah ke halaman ${a.page ?? ''}` };
    case 'read_aloud': return { label: 'Membacakan teks', detail: short(a.text, 50) };
    case 'point_at_board': return { label: 'Menunjuk dan merapikan papan', detail: short(a.target, 40) };
    case 'undo_last_ai_change': return { label: 'Membatalkan perubahan AI terakhir' };
    case 'start_new_board': return { label: 'Membuka papan baru' };
    default: return { label: name.replace(/^website_/, '').replace(/_/g, ' ') };
  }
}

/** Status of a finished tool span, from the runtime's result preview. */
export function toolOutcome(ev: any): AgentStep['status'] {
  if (ev.status === 'error') return 'error';
  const preview = String(ev.resultPreview || '');
  if (/"status"\s*:\s*"cancelled"/.test(preview)) return 'cancelled';
  if (/"status"\s*:\s*"unknown"/.test(preview)) return 'error';
  if (/"ok"\s*:\s*false/.test(preview)) return 'refused';
  return 'done';
}

/** Load (or reuse) a runtime engine for this key, router and model. */
let engineOverride: ((setup: ResolvedAgentSetup) => Promise<Engine>) | null = null;

/** Tests only: replace the browser runtime with a fake engine. Pass null to restore. */
export function setEngineFactoryForTests(factory: ((setup: ResolvedAgentSetup) => Promise<Engine>) | null): void {
  engineOverride = factory;
  enginePromise = null;
  engineSignature = '';
}

async function getEngine(setup: ResolvedAgentSetup): Promise<Engine> {
  if (engineOverride) return engineOverride(setup);
  const signature = `${setup.router}|${setup.model}|${setup.isDefault ? 'default' : setup.key.slice(-6)}`;
  if (enginePromise && engineSignature === signature) return enginePromise;
  engineSignature = signature;
  enginePromise = (async () => {
    // A full URL: Vite's dev server would otherwise add ?import and refuse a /public file.
    const runtimeUrl = `${window.location.origin}/runtime/engine.js`;
    const mod = await import(/* @vite-ignore */ runtimeUrl);
    const engine: Engine = new mod.Engine({
      originUrl: window.location.origin,
      sandboxWorkerUrl: '/runtime/sandbox-worker.js',
      byokKey: setup.key,
      routerOverride: setup.router,
      modelOverride: setup.model,
    });
    await engine.loadTop();
    // Irreversible board actions (and, later, partner sites) ask the teacher in Trido's own dialog.
    engine.onActionConfirm = (items: any[]) => confirmActions(items);
    engine.onConsent = async (info: any) => {
      const ok = await askAgentConfirm(consentRequest(info));
      return ok ? 'allow' : 'decline';
    };
    return engine;
  })();
  enginePromise.catch(() => { enginePromise = null; engineSignature = ''; });
  return enginePromise;
}

/** The card shown before anything goes to another site: who, where, and the exact words sent. */
export function consentRequest(info: { peerLabel?: string; peerOrigin?: string; requestText?: string }) {
  const who = info?.peerLabel || 'situs lain';
  const where = info?.peerOrigin || 'alamat tidak dikenal';
  const sent = String(info?.requestText || '').trim();
  return {
    title: 'Hubungi situs lain?',
    message: `Asisten ingin bertanya ke ${who}. Hanya teks di bawah yang dikirim; papan dan daftar siswa tidak ikut.`,
    details: [
      ['Situs', where],
      // Every word that will be sent is shown (the dialog scrolls).
      ['Yang dikirim', sent || '(tidak ada teks)'],
    ] as Array<[string, string]>,
    confirmLabel: 'Izinkan sekali',
    cancelLabel: 'Jangan',
    variant: 'primary' as const,
  };
}

async function confirmActions(items: any[]): Promise<boolean> {
  if (items.length !== 1 || items[0].action !== 'start_new_board') {
    // Only start_new_board is irreversible on this site; anything else gets a plain review.
    return askAgentConfirm({
      title: 'Jalankan tindakan ini?',
      message: items.map((i) => `${i.action} di ${i.origin}`).join('\n'),
      confirmLabel: 'Jalankan',
      cancelLabel: 'Batal',
    });
  }
  const board = (window as any).TridoBoard;
  const check = board?.checkNewBoard?.(items[0].arguments || {});
  if (!check?.ok) throw new Error(check?.reason || 'The board is not open in this tab.');
  return askAgentConfirm({
    title: 'Mulai papan baru?',
    message: check.saved
      ? 'Papan ini sudah tersimpan di Riwayat. Papan baru yang kosong akan dibuka.'
      : 'Papan ini belum tersimpan, jadi isinya akan hilang. Papan baru yang kosong akan dibuka.',
    details: [
      ['Halaman', String(check.pages)],
      ['Objek di halaman ini', String(check.itemsOnThisPage)],
      ['Tersimpan di Riwayat', check.saved ? 'Ya' : 'Belum'],
    ],
    confirmLabel: 'Buka papan baru',
    cancelLabel: 'Tetap di papan ini',
  });
}

export interface AgentTurnUpdate {
  steps: AgentStep[];
  text: string;
}

export interface AgentTurnResult {
  text: string;
  steps: AgentStep[];
  sources: SourceRef[];
  providerName: string;
  model: string;
  wroteToBoard: boolean;
}

/** Thrown before the network did anything, so the caller may fall back to Trido's server AI. */
export class AgentUnavailableError extends Error {}

/** True when the teacher has set up a key, so prompts go to the agent network. */
export function agentModeReady(): boolean {
  const online = typeof navigator === 'undefined' ? true : navigator.onLine;
  return agentIsActive(resolveAgentSetup(), useStore.getState().aiPreference, online);
}

// When the chat is cleared (or a new board starts), the agents forget the old conversation too.
useStore.subscribe((state, prev) => {
  if (state.messages !== prev.messages && state.messages.length <= 1 && prev.messages.length > 1) {
    void resetAgentConversation();
  }
});

/** Forget the conversation (the teacher started a new chat). */
export async function resetAgentConversation(): Promise<void> {
  if (!enginePromise) return;
  try { (await enginePromise).resetHistory(); } catch { /* engine failed to load; nothing to reset */ }
}

/** Plain-language reason for a runtime or provider failure. */
export function explainAgentError(err: unknown): string {
  const msg = String((err as any)?.message || err || '');
  // Trido's own AI answers in plain Indonesian (rate or daily limit, origin, unavailable): show that as is.
  if (/AI (bawaan )?Trido|Jatah AI|Terlalu cepat|Penyedia AI Trido/i.test(msg)) {
    const sentence = msg.match(/(AI bawaan Trido|Jatah AI|Terlalu cepat|Penyedia AI Trido)[^]*?[.!]/i);
    return sentence ? sentence[0].trim() : msg.slice(0, 200);
  }
  if (/401|unauthori[sz]ed|invalid.*key|API key not valid|PERMISSION_DENIED/i.test(msg)) return 'Kunci AI ditolak penyedia. Periksa kunci di Pengaturan → Asisten AI.';
  if (/429|quota|rate.?limit|RESOURCE_EXHAUSTED/i.test(msg)) return 'Kuota penyedia AI habis atau terlalu banyak permintaan. Coba lagi sebentar lagi, atau ganti penyedia di Pengaturan.';
  if (/Failed to fetch|NetworkError|CORS|Load failed/i.test(msg)) return 'Penyedia AI tidak bisa dihubungi dari browser (jaringan atau CORS). Periksa koneksi, atau pilih penyedia lain di Pengaturan.';
  if (/model/i.test(msg) && /not found|does not exist|404/i.test(msg)) return 'Model AI tidak ditemukan di penyedia ini. Kosongkan kolom model di Pengaturan untuk memakai model bawaan.';
  if (/deadline|timed? ?out|timeout/i.test(msg)) return 'Agen kehabisan waktu. Coba permintaan yang lebih kecil.';
  return `Agen berhenti karena kesalahan: ${msg.slice(0, 160)}`;
}

/**
 * Run one teacher request through the agent network.
 *
 * :param prompt: The teacher's words.
 * :param onUpdate: Called with the live activity list and streamed answer.
 * :return: The final answer, activity, and the sources the agents read.
 * :raises AgentUnavailableError: No key, or the network could not load (nothing ran).
 */
export async function runAgentTurn(prompt: string, onUpdate: (u: AgentTurnUpdate) => void): Promise<AgentTurnResult> {
  const setup = resolveAgentSetup();
  if (!setup) throw new AgentUnavailableError('Agen Kelas belum punya AI untuk dipakai (belum ada kunci, dan AI Trido tidak tersedia).');
  let engine: Engine;
  try {
    engine = await getEngine(setup);
  } catch (err) {
    throw new AgentUnavailableError(explainAgentError(err));
  }

  const steps: AgentStep[] = [];
  const bySpan = new Map<string, AgentStep>();
  let text = '';
  let wroteToBoard = false;
  const emit = () => onUpdate({ steps: steps.map((s) => ({ ...s })), text });

  const board = (window as any).TridoBoard;
  board?.beginTurnSources?.();

  const onTrace = (e: Event) => {
    const ev = (e as CustomEvent).detail;
    if (!ev || !ev.id) return;
    if (ev.phase === 'start' && ev.kind === 'agent' && !ev.isTopFrontMan && AGENT_LABELS[ev.agent]) {
      const step: AgentStep = { id: ev.id, kind: 'agent', agent: ev.agent, label: `${AGENT_LABELS[ev.agent]} bekerja`, status: 'running' };
      bySpan.set(ev.id, step); steps.push(step); emit();
    } else if (ev.phase === 'start' && ev.kind === 'remote_call') {
      const step: AgentStep = { id: ev.id, kind: 'agent', label: `Bertanya ke ${ev.brand || ev.network || 'situs lain'}`, detail: ev.peerOrigin, status: 'running' };
      bySpan.set(ev.id, step); steps.push(step); emit();
    } else if (ev.phase === 'start' && ev.kind === 'tool' && String(ev.tool || '').startsWith('website_')) {
      const { label, detail } = describeTool(ev.tool, ev.args);
      const step: AgentStep = { id: ev.id, kind: 'tool', label, detail, status: 'running' };
      bySpan.set(ev.id, step); steps.push(step); emit();
    } else if (ev.phase === 'end') {
      const step = bySpan.get(ev.id);
      if (!step) return;
      step.status = step.kind === 'tool' ? toolOutcome(ev) : (ev.status === 'error' ? 'error' : 'done');
      if (step.kind === 'agent' && step.agent) step.label = AGENT_LABELS[step.agent];
      const tool = String(ev.tool || '');
      if (step.kind === 'tool' && step.status === 'done' && !/get_board_state|search_knowledge|search_web/.test(tool)) wroteToBoard = true;
      emit();
    }
  };
  engine.trace.addEventListener('event', onTrace);
  engine.onAnswerDelta = (delta: string) => { text += delta; emit(); };

  // Hentikan: the reference runtime cannot cancel a turn, so Stop ends the turn here at once and the
  // board refuses every write the agents may still try (see TridoBoard.setStopped).
  const stop = new AbortController();
  useStore.getState().setTaskAbortController(stop);
  board?.setStopped?.(false);
  const stopped = new Promise<never>((_, reject) => {
    stop.signal.addEventListener('abort', () => {
      board?.setStopped?.(true);
      reject(new DOMException('Dihentikan oleh guru.', 'AbortError'));
    }, { once: true });
  });
  const turn = engine.runTurn(prompt);
  turn.catch(() => { /* after a Stop, a late failure of the abandoned turn is expected */ });

  try {
    const result = await Promise.race([turn, stopped]);
    const finalText = String(result?.text || text || '').trim();
    text = finalText;
    for (const s of steps) if (s.status === 'running') s.status = 'done';
    emit();
    return {
      text: finalText,
      steps: steps.map((s) => ({ ...s })),
      sources: board?.endTurnSources?.() || [],
      providerName: setup.providerName,
      model: setup.model,
      wroteToBoard,
    };
  } finally {
    engine.trace.removeEventListener('event', onTrace);
    engine.onAnswerDelta = null;
    if (useStore.getState().currentTaskAbortController === stop) useStore.getState().setTaskAbortController(null);
  }
}
