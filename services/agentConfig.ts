import { create } from 'zustand';
import { SERVER_AI_COOKIE, SERVER_AI_MODELS } from '../constants';
import { useStore } from '../store';

/**
 * Which LLM the open agentic web network runs on, chosen by the teacher (bring your own key).
 * The key stays in this browser and is sent only to the chosen provider, never to Trido's server.
 */
export type AgentProviderId = 'trido' | 'claude' | 'gemini' | 'otari' | 'openrouter' | 'groq' | 'openai' | 'custom';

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
  { id: 'trido', name: 'AI Trido (tanpa kunci)', router: '', model: '', keyUrl: '', keyHint: '', note: 'Sudah termasuk di situs ini, dengan batas harian.' },
  { id: 'claude', name: 'Claude (Anthropic)', router: 'https://api.anthropic.com/v1', model: 'claude-haiku-5-5', keyUrl: 'https://platform.claude.com/settings/keys', keyHint: 'sk-ant-…', note: 'Berbayar, memakai kredit API Anda.' },
  { id: 'gemini', name: 'Google Gemini', router: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'models/gemini-3.8-flash', keyUrl: 'https://aistudio.google.com/apikey', keyHint: 'AIza…', note: 'Ada kuota gratis.' },
  { id: 'otari', name: 'Mozilla Otari', router: 'https://api.otari.ai/api/v1', model: 'alibaba/qwen3.8-flash', keyUrl: 'https://otari.ai/keys', keyHint: 'otk_…', note: 'Penyedia bawaan kompetisi Open Agentic Web.' },
  { id: 'openrouter', name: 'OpenRouter', router: 'https://openrouter.ai/api/v1', model: 'google/gemma-4-31b-it:free', keyUrl: 'https://openrouter.ai/keys', keyHint: 'sk-or-…', note: 'Banyak model, termasuk model gratis.' },
  { id: 'groq', name: 'Groq', router: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b', keyUrl: 'https://console.groq.com/keys', keyHint: 'gsk_…', note: 'Sangat cepat, ada kuota gratis.' },
  { id: 'openai', name: 'OpenAI', router: 'https://api.openai.com/v1', model: 'gpt-5.5', keyUrl: 'https://platform.openai.com/api-keys', keyHint: 'sk-proj-…', note: 'Berbayar.' },
  { id: 'custom', name: 'Lainnya (kompatibel OpenAI)', router: '', model: '', keyUrl: '', keyHint: '', note: 'Penyedia harus mengizinkan permintaan dari browser.' },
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
  /** Show the teacher a preview of a generated lesson before it goes on the board. */
  lessonPreview: 'ask' | 'always';
  /** Trido's own AI only: which model and how long it thinks. Empty = the site's default. */
  serverModel: string;
  serverEffort: '' | 'low' | 'medium' | 'high';
}

interface AgentConfigState extends AgentConfig {
  setConfig: (patch: Partial<AgentConfig>) => void;
}

const STORAGE_KEY = 'trido_agent_config';
const DEFAULTS: AgentConfig = { enabled: true, provider: 'trido', apiKey: '', model: '', router: '', webSearch: 'ask', lessonPreview: 'ask', serverModel: '', serverEffort: '' };

/** "Gemini with no key at all" is how the site's own AI used to be stored. */
function withProvider(config: AgentConfig, saved: boolean): AgentConfig {
  const geminiKey = typeof localStorage !== 'undefined' ? (localStorage.getItem('gemini_api_key') || '').trim() : '';
  if (geminiKey && !saved) return { ...config, provider: 'gemini' };
  if (config.provider === 'gemini' && !config.apiKey.trim() && !geminiKey) return { ...config, provider: 'trido' };
  return config;
}

function load(): AgentConfig {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return withProvider(DEFAULTS, false);
    const parsed = JSON.parse(raw);
    const config: AgentConfig = { ...DEFAULTS, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
    // A model the site no longer offers goes back to automatic.
    if (!SERVER_AI_MODELS.some((m) => m.id === config.serverModel)) config.serverModel = '';
    return withProvider(config, true);
  } catch {
    return DEFAULTS;
  }
}

/** Tell Trido's AI gateway about the trial choice (a same-origin cookie, no personal data). */
function sendTrialChoice({ serverModel, serverEffort }: AgentConfig): void {
  if (typeof document === 'undefined') return;
  const value = serverModel || serverEffort ? `${serverModel}:${serverEffort}` : '';
  const secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${SERVER_AI_COOKIE}=${value}; Path=/api/agent; SameSite=Strict; Max-Age=${value ? 31536000 : 0}${secure}`;
}

const initial = load();
sendTrialChoice(initial);

export const useAgentConfig = create<AgentConfigState>((set, get) => ({
  ...initial,
  setConfig: (patch) => {
    set(patch);
    const { enabled, provider, apiKey, model, router, webSearch, lessonPreview, serverModel, serverEffort } = get();
    sendTrialChoice(get());
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ enabled, provider, apiKey, model, router, webSearch, lessonPreview, serverModel, serverEffort })); } catch { /* private mode */ }
  },
}));

export interface ResolvedAgentSetup {
  key: string;
  router: string;
  model: string;
  providerName: string;
  /** True when Trido's own AI answers (no key of the teacher's): the site pays, the teacher's key is not used. */
  isDefault: boolean;
}

/** Name shown for Trido's own AI. */
export const DEFAULT_AI_NAME = 'AI Trido';

/** Path of Trido's default AI gateway (OpenAI-compatible), on the site's own origin. */
export const DEFAULT_AI_PATH = '/api/agent/v1';

interface GatewayState {
  /** null until the first probe answers. */
  available: boolean | null;
  setAvailable: (v: boolean) => void;
}

/** Whether Trido's default AI is available on this server (probed once, see probeDefaultAi). */
export const useDefaultAi = create<GatewayState>((set) => ({ available: null, setAvailable: (v) => set({ available: v }) }));

let probing: Promise<void> | null = null;

/** Ask the server whether the default AI is available. Safe to call repeatedly. */
export function probeDefaultAi(force = false): Promise<void> {
  if (probing && !force && useDefaultAi.getState().available === true) return probing;
  if (probing && !force && useDefaultAi.getState().available === null) return probing;
  probing = (async () => {
    try {
      const res = await fetch(`${DEFAULT_AI_PATH}/status`, { cache: 'no-store' });
      const data = res.ok ? await res.json() : null;
      useDefaultAi.getState().setAvailable(!!data?.available);
    } catch {
      useDefaultAi.getState().setAvailable(false);
    }
  })();
  return probing;
}

/** The Trido site whose manifest declares the default AI (must match public/agent-manifest.json). */
const MANIFEST_SITE = 'trido.vercel.app';

/**
 * The key, router and model the runtime should use, or null when the agents cannot run.
 * The teacher's own key wins; otherwise Trido's default AI is used when the server offers it.
 */
export function resolveAgentSetup(config: AgentConfig = useAgentConfig.getState()): ResolvedAgentSetup | null {
  if (!config.enabled) return null;
  const preset = AGENT_PROVIDERS.find((p) => p.id === config.provider) || AGENT_PROVIDERS[0];
  let key = config.apiKey.trim();
  // The teacher may already have a Gemini key in Trido's AI settings: reuse it.
  if (!key && config.provider === 'gemini') key = (useStore.getState().geminiApiKey || '').trim();
  const router = (config.router || preset.router).trim().replace(/\/$/, '');
  const model = (config.model || preset.model).trim();
  if (key && router && model) return { key, router, model, providerName: preset.name, isDefault: false };

  if (useDefaultAi.getState().available === true && typeof window !== 'undefined') {
    // On the published site the runtime recognises the manifest's funded router and sends no key.
    // Elsewhere (local, previews) the same-origin gateway ignores this placeholder.
    const onPublishedSite = window.location.host === MANIFEST_SITE;
    return {
      key: onPublishedSite ? '' : 'trido-default-ai',
      router: `${window.location.origin}${DEFAULT_AI_PATH}`,
      model: '',
      providerName: DEFAULT_AI_NAME,
      isDefault: true,
    };
  }
  return null;
}

/** Check a key against the provider's model list (no model call, no cost). */
export async function testAgentConnection(setup: ResolvedAgentSetup): Promise<{ ok: boolean; message: string }> {
  if (setup.isDefault) {
    try {
      const res = await fetch(`${DEFAULT_AI_PATH}/status`, { cache: 'no-store' });
      const data = res.ok ? await res.json() : null;
      useDefaultAi.getState().setAvailable(!!data?.available);
      return data?.available
        ? { ok: true, message: 'AI Trido siap dipakai tanpa kunci. Ada batas pemakaian harian.' }
        : { ok: false, message: 'AI Trido belum tersedia di server ini. Isi kunci AI sendiri.' };
    } catch {
      return { ok: false, message: 'Server Trido tidak bisa dihubungi.' };
    }
  }
  try {
    // Claude takes its key in its own header, and needs to be told the call comes from a browser.
    const headers: Record<string, string> = /\/\/api\.anthropic\.com/.test(setup.router)
      ? { 'x-api-key': setup.key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }
      : { Authorization: `Bearer ${setup.key}` };
    const res = await fetch(`${setup.router}/models`, { headers });
    if (res.ok) return { ok: true, message: `Terhubung ke ${setup.providerName}. Agen siap dipakai.` };
    if (res.status === 401 || res.status === 403) return { ok: false, message: 'Kunci ditolak penyedia. Periksa lagi kuncinya.' };
    if (res.status === 404) return { ok: true, message: 'Penyedia menjawab, tapi tidak punya daftar model. Coba langsung di Asisten.' };
    return { ok: false, message: `Penyedia menjawab dengan kode ${res.status}.` };
  } catch {
    return { ok: false, message: 'Penyedia tidak bisa dihubungi dari browser (jaringan atau CORS).' };
  }
}
