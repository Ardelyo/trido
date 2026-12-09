import { create } from 'zustand';
import { useStore } from '../store';

/**
 * Which LLM the open agentic web network runs on, chosen by the teacher (bring your own key).
 * The key stays in this browser and is sent only to the chosen provider, never to Trido's server.
 */
export type AgentProviderId = 'gemini' | 'otari' | 'openrouter' | 'groq' | 'openai' | 'custom';

export interface AgentProvider {
  id: AgentProviderId;
  name: string;
  router: string;
  model: string;
  keyUrl: string;
  keyHint: string;
  note: string;
}

/** Presets match the providers the runtime knows (public/runtime/ui.js API_KEY_PROVIDERS). */
export const AGENT_PROVIDERS: AgentProvider[] = [
  { id: 'gemini', name: 'Google Gemini', router: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'models/gemini-3.8-flash', keyUrl: 'https://aistudio.google.com/apikey', keyHint: 'AIza…', note: 'Ada kuota gratis. Kunci Gemini di pengaturan AI di atas juga bisa dipakai.' },
  { id: 'otari', name: 'Mozilla Otari', router: 'https://api.otari.ai/api/v1', model: 'alibaba/qwen3.8-flash', keyUrl: 'https://otari.ai/keys', keyHint: 'otk_…', note: 'Penyedia bawaan kompetisi Open Agentic Web.' },
  { id: 'openrouter', name: 'OpenRouter', router: 'https://openrouter.ai/api/v1', model: 'google/gemma-4-31b-it:free', keyUrl: 'https://openrouter.ai/keys', keyHint: 'sk-or-…', note: 'Banyak model, termasuk model gratis.' },
  { id: 'groq', name: 'Groq', router: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b', keyUrl: 'https://console.groq.com/keys', keyHint: 'gsk_…', note: 'Sangat cepat, ada kuota gratis.' },
  { id: 'openai', name: 'OpenAI', router: 'https://api.openai.com/v1', model: 'gpt-5.5', keyUrl: 'https://platform.openai.com/api-keys', keyHint: 'sk-proj-…', note: 'Berbayar.' },
  { id: 'custom', name: 'Lainnya (kompatibel OpenAI)', router: '', model: '', keyUrl: '', keyHint: '', note: 'Penyedia harus mengizinkan permintaan dari browser (CORS).' },
];

export interface AgentConfig {
  /** Use the agent network whenever a key is available; otherwise Trido's server AI answers. */
  enabled: boolean;
  provider: AgentProviderId;
  apiKey: string;
  /** Empty = the provider preset. */
  model: string;
  router: string;
  /** Web sources (Wikipedia) for grounding: ask each time, always allowed, or off. */
  webSearch: 'ask' | 'always' | 'off';
}

interface AgentConfigState extends AgentConfig {
  setConfig: (patch: Partial<AgentConfig>) => void;
}

const STORAGE_KEY = 'trido_agent_config';
const DEFAULTS: AgentConfig = { enabled: true, provider: 'gemini', apiKey: '', model: '', router: '', webSearch: 'ask' };

function load(): AgentConfig {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw);
    return { ...DEFAULTS, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
  } catch {
    return DEFAULTS;
  }
}

export const useAgentConfig = create<AgentConfigState>((set, get) => ({
  ...load(),
  setConfig: (patch) => {
    set(patch);
    const { enabled, provider, apiKey, model, router, webSearch } = get();
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ enabled, provider, apiKey, model, router, webSearch })); } catch { /* private mode */ }
  },
}));

export interface ResolvedAgentSetup {
  key: string;
  router: string;
  model: string;
  providerName: string;
}

/** The key, router and model the runtime should use, or null when the agents cannot run. */
export function resolveAgentSetup(config: AgentConfig = useAgentConfig.getState()): ResolvedAgentSetup | null {
  if (!config.enabled) return null;
  const preset = AGENT_PROVIDERS.find((p) => p.id === config.provider) || AGENT_PROVIDERS[0];
  let key = config.apiKey.trim();
  // The teacher may already have a Gemini key in Trido's AI settings: reuse it.
  if (!key && config.provider === 'gemini') key = (useStore.getState().geminiApiKey || '').trim();
  const router = (config.router || preset.router).trim().replace(/\/$/, '');
  const model = (config.model || preset.model).trim();
  if (!key || !router || !model) return null;
  return { key, router, model, providerName: preset.name };
}

/** Check a key against the provider's model list (no model call, no cost). */
export async function testAgentConnection(setup: ResolvedAgentSetup): Promise<{ ok: boolean; message: string }> {
  if (/anthropic\.com/.test(setup.router)) return { ok: true, message: 'Penyedia ini tidak bisa diuji dari sini. Coba langsung di Asisten.' };
  try {
    const res = await fetch(`${setup.router}/models`, { headers: { Authorization: `Bearer ${setup.key}` } });
    if (res.ok) return { ok: true, message: `Terhubung ke ${setup.providerName}. Agen siap dipakai.` };
    if (res.status === 401 || res.status === 403) return { ok: false, message: 'Kunci ditolak penyedia. Periksa lagi kuncinya.' };
    if (res.status === 404) return { ok: true, message: 'Penyedia menjawab, tapi tidak punya daftar model. Coba langsung di Asisten.' };
    return { ok: false, message: `Penyedia menjawab dengan kode ${res.status}.` };
  } catch {
    return { ok: false, message: 'Penyedia tidak bisa dihubungi dari browser (jaringan atau CORS).' };
  }
}
