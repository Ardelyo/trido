import { create } from 'zustand';
import type { ResolvedAgentSetup } from './agentConfig';

/**
 * One place that decides what Trido tells the teacher about its AI.
 * The header badge and the chat drawer both read the result, so they can never disagree.
 */
export type AiStatusMode = 'agent' | 'gemini' | 'vertex' | 'ollama' | 'unavailable';

export interface AiStatusView {
  mode: AiStatusMode;
  /** Short label for the header badge. */
  text: string;
  /** One line explaining it (tooltip, drawer sub-line). */
  detail: string;
  /** Model name for the drawer ("Memproses dengan AI (model)"). */
  modelLabel: string;
  /** True when the teacher can send a request now and expect an answer. */
  ready: boolean;
  /** Tailwind classes for the badge (brand tokens, and amber/emerald for warning/offline). */
  color: string;
  dot: string;
  action: 'OPEN_SETTINGS' | 'PULL_MODEL' | null;
}

export interface AiStatusInput {
  /** What /api/ai/status said about the server AI. */
  server: {
    mode: 'gemini' | 'vertex' | 'ollama' | 'unavailable' | string;
    model?: string;
    reason?: string;
    ollamaOnline?: boolean;
    ollamaHasModel?: boolean;
  };
  aiPreference: string;
  isOnline: boolean;
  selectedGeminiModel?: string;
  selectedVertexModel?: string;
  selectedOllamaModel?: string;
  /** The agent team's AI (the teacher's key, or Trido's own), or null. */
  agent: ResolvedAgentSetup | null;
}

const LEGACY_GEMINI = 'gemini-3.7-flash';
const DEFAULT_GEMINI = 'gemini-3.8-flash';
const fixLegacy = (m?: string) => (m === LEGACY_GEMINI ? DEFAULT_GEMINI : m);

const READY = 'text-trido-deep bg-trido/8 border-trido/10';
const READY_DOT = 'bg-trido';
const WARN = 'text-amber-800 bg-amber-100/90 border-amber-300';
const WARN_DOT = 'bg-amber-500';
const OFFLINE = 'text-emerald-800 bg-emerald-100/90 border-emerald-300';
const OFFLINE_DOT = 'bg-emerald-500';

/**
 * Whether the agent team handles requests right now.
 * It needs the internet, and steps aside when the teacher chose Ollama (offline mode).
 */
export function agentIsActive(agent: ResolvedAgentSetup | null, aiPreference: string, isOnline: boolean): boolean {
  return !!agent && isOnline && aiPreference !== 'ollama';
}

/**
 * Work out the single status the app shows.
 *
 * :param input: Server AI status, the teacher's preference, connectivity and the agent setup.
 * :return: The label, detail and colours for every place that shows AI status.
 */
export function deriveAiStatus(input: AiStatusInput): AiStatusView {
  const { server, aiPreference, isOnline, agent } = input;
  const usingOllama = server.mode === 'ollama' || aiPreference === 'ollama';

  if (usingOllama || (!isOnline && server.ollamaOnline && server.ollamaHasModel)) {
    const model = input.selectedOllamaModel || server.model || 'trido-model:latest';
    return {
      mode: 'ollama', ready: true, action: null, color: OFFLINE, dot: OFFLINE_DOT, modelLabel: model,
      text: isOnline ? 'Mode luring (Ollama)' : 'Luring · Ollama aktif',
      detail: `Ollama: ${model} · tanpa internet, data tetap di perangkat`,
    };
  }

  if (!isOnline) {
    return {
      mode: 'unavailable', ready: false, action: 'OPEN_SETTINGS', color: WARN, dot: WARN_DOT, modelLabel: '',
      text: 'Tidak ada internet',
      detail: 'Internet terputus. Papan tetap bisa dipakai. Untuk AI tanpa internet, aktifkan Ollama di Pengaturan.',
    };
  }

  if (agent) {
    return {
      mode: 'agent', ready: true, action: null, color: READY, dot: READY_DOT,
      modelLabel: agent.providerName,
      text: `Agen Kelas · ${agent.providerName}`,
      detail: agent.isDefault
        ? 'Tim agen memakai AI Trido, tanpa kunci. Ada batas pemakaian harian.'
        : `Tim agen memakai kunci Anda di ${agent.providerName}.`,
    };
  }

  if (server.mode === 'gemini') {
    const model = input.selectedGeminiModel || fixLegacy(server.model) || DEFAULT_GEMINI;
    return {
      mode: 'gemini', ready: true, action: null, color: READY, dot: READY_DOT, modelLabel: model,
      text: 'AI siap · Gemini', detail: `Gemini: ${model}`,
    };
  }
  if (server.mode === 'vertex') {
    const model = input.selectedVertexModel || fixLegacy(server.model) || DEFAULT_GEMINI;
    return {
      mode: 'vertex', ready: true, action: null, color: READY, dot: READY_DOT, modelLabel: model,
      text: 'AI siap · Vertex', detail: `Vertex AI: ${model}`,
    };
  }

  if (server.ollamaOnline && !server.ollamaHasModel) {
    return {
      mode: 'unavailable', ready: false, action: 'PULL_MODEL', color: WARN, dot: WARN_DOT, modelLabel: '',
      text: 'Model lokal belum ada', detail: 'AI lokal aktif, tapi modelnya belum diunduh.',
    };
  }

  const why = server.reason === 'invalid_key'
    ? 'Kunci API perlu diperiksa.'
    : server.reason === 'missing_project'
      ? 'AI Trido di server ini belum dihubungkan.'
      : 'Belum ada AI yang terhubung.';
  return {
    mode: 'unavailable', ready: false, action: 'OPEN_SETTINGS', color: WARN, dot: WARN_DOT, modelLabel: '',
    text: 'AI belum siap',
    detail: `${why} Isi kunci AI Anda sendiri di Pengaturan.`,
  };
}

/** The status the app currently shows. App.tsx writes it; the chat drawer reads it. */
interface AiStatusStore {
  status: AiStatusView;
  set: (s: AiStatusView) => void;
}

export const useAiStatusView = create<AiStatusStore>((set) => ({
  status: {
    mode: 'unavailable', ready: false, action: null, color: WARN, dot: WARN_DOT, modelLabel: '',
    text: 'Memeriksa AI…', detail: 'Memeriksa koneksi AI.',
  },
  set: (status) => set({ status }),
}));
