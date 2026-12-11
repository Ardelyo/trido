import { useStore } from '../store';
import { sounds } from '../utils/sounds';
import { AgentUnavailableError, agentModeReady, explainAgentError, runAgentTurn } from './agentRuntime';
import { resolveAgentSetup, useAgentConfig } from './agentConfig';
import { isLocalApp } from '../utils/electron';

export { agentModeReady };

let noticeShown = false;

/** What the website says when the agents cannot take a request: it has no other AI behind them. */
export function noServerAiReply(hasAttachment: boolean): string {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 'Tidak ada internet. Papan tetap bisa dipakai.';
  if (hasAttachment && agentModeReady()) return 'Gambar dan dokumen terlampir belum bisa dibaca AI di situs ini. Hapus lampirannya, lalu kirim lagi.';
  return 'AI belum siap. Buka Pengaturan → Asisten AI, pilih AI, lalu tempel kuncinya.';
}

/**
 * Why the server AI (not the agent team) is answering, as a one-time chat note.
 * Null when the teacher turned Agen Kelas off on purpose, or the note was already shown.
 */
export function agentFallbackNotice(hasAttachment: boolean): string | null {
  const cfg = useAgentConfig.getState();
  if (!cfg.enabled || noticeShown) return null;
  // Offline mode (Ollama) is a deliberate choice: the server AI answering is expected, not a problem.
  if (useStore.getState().aiPreference === 'ollama') return null;
  if (hasAttachment && resolveAgentSetup()) {
    noticeShown = true;
    return 'Ada gambar atau dokumen terlampir, jadi permintaan ini dijawab AI server Trido, bukan tim Agen Kelas. Hapus lampirannya untuk memakai Agen Kelas (dengan sumber Wikipedia dan gambar).';
  }
  if (!resolveAgentSetup()) {
    noticeShown = true;
    return 'Agen Kelas belum aktif: AI bawaan Trido tidak tersedia di server ini dan belum ada kunci AI, jadi permintaan ini dijawab AI server Trido (tanpa tim agen, sumber Wikipedia, dan gambar). Isi kunci di **Pengaturan → Asisten AI** untuk mengaktifkannya.';
  }
  return null;
}

function newId(prefix: string): string {
  const c: any = (globalThis as any).crypto;
  return c?.randomUUID ? `${prefix}_${c.randomUUID()}` : `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** First sentence of the answer, for the agent cursor's speech bubble. */
function bubbleText(text: string): string {
  const plain = text.replace(/[#*_`>[\]]/g, '').replace(/\s+/g, ' ').trim();
  const first = plain.split(/(?<=[.!?])\s/)[0] || plain;
  return first.length > 140 ? `${first.slice(0, 139)}…` : first;
}

/**
 * Answer one teacher request with the agent network, showing its work live in the chat.
 *
 * :param prompt: The teacher's words (already added to the chat by the caller).
 * :return: True when the agent layer answered; false when it could not start and Trido's
 *   server AI should answer instead.
 */
export async function runAgentPrompt(prompt: string): Promise<boolean> {
  const store = useStore.getState();
  const setup = resolveAgentSetup();
  const provider = setup ? `${setup.providerName}` : undefined;
  const messageId = newId('msg');
  const turnId = newId('turn');

  store.addMessage({ id: messageId, role: 'model', text: '', agentRun: { status: 'running', steps: [], provider, model: setup?.model } });
  store.setAgentTurnId(turnId);
  sounds.play('thinking');
  const started = performance.now();

  try {
    const result = await runAgentTurn(prompt, ({ steps, text }) => {
      useStore.getState().updateMessage(messageId, { text, agentRun: { status: 'running', steps, provider, model: setup?.model } });
    });
    const text = result.text || (result.wroteToBoard ? 'Selesai. Lihat papan.' : 'Maaf, saya belum punya jawaban untuk itu.');
    useStore.getState().updateMessage(messageId, {
      text,
      agentRun: { status: 'done', steps: result.steps, provider: result.providerName, model: result.model },
      sources: result.sources.length ? result.sources : undefined,
      provider: result.providerName,
      model: result.model,
      latencyMs: Math.round(performance.now() - started),
    });
    if (result.wroteToBoard) (window as any).TridoBoard?.fitViewToContent?.();
    // The Asisten drawer already shows the reply; a second copy floating over the board only
    // gets in the way. Speak it over the board only when the drawer is closed (voice use).
    if (!useStore.getState().isAiDrawerOpen) useStore.getState().setAgentMessage(bubbleText(text));
    sounds.play(result.wroteToBoard ? 'success' : 'pop');
    return true;
  } catch (err) {
    if (err instanceof AgentUnavailableError) {
      // Nothing ran: say why, then let the server AI answer this request.
      const backup = isLocalApp();
      useStore.getState().updateMessage(messageId, {
        text: `${err.message} ${backup ? 'Permintaan ini dijawab oleh AI server Trido.' : 'Periksa Pengaturan → Asisten AI.'}`,
        agentRun: { status: 'error', steps: [], provider },
      });
      return !backup;
    }
    const current = useStore.getState().messages.find((m) => m.id === messageId);
    const steps = (current?.agentRun?.steps || []).map((s) => (s.status === 'running' ? { ...s, status: 'error' as const } : s));
    const wrote = steps.some((s) => s.kind === 'tool' && s.status === 'done' && !/^(Membaca|Mencari)/.test(s.label));
    const reason = explainAgentError(err);
    const aborted = (err as any)?.name === 'AbortError' || /abort/i.test(String((err as any)?.message || ''));
    if (!wrote && !aborted && isLocalApp()) {
      // Nothing was written, so it is safe to try again somewhere else: let the server AI answer.
      useStore.getState().updateMessage(messageId, {
        text: `${reason} Permintaan ini dijawab oleh AI server Trido.`,
        agentRun: { status: 'error', steps, provider },
      });
      return false;
    }
    if (aborted) {
      useStore.getState().updateMessage(messageId, {
        text: wrote ? 'Dihentikan. Yang sudah masuk ke papan tetap ada; tekan Batalkan untuk menariknya.' : 'Dihentikan. Papan tidak diubah.',
        agentRun: { status: 'error', steps, provider },
      });
      return true;
    }
    useStore.getState().updateMessage(messageId, {
      text: wrote ? `${reason}\n\nSebagian perubahan mungkin sudah ada di papan. Periksa papan, atau ucapkan "batalkan".` : reason,
      agentRun: { status: 'error', steps, provider },
    });
    if (!useStore.getState().isAiDrawerOpen) useStore.getState().setAgentMessage(reason);
    return true;
  } finally {
    useStore.getState().setAgentTurnId(null);
    sounds.stop('thinking');
  }
}
