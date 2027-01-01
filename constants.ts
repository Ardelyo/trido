export const GEMINI_MODEL = 'gemini-3.8-flash';
export const OLLAMA_MODEL = 'trido-model:latest';
export const OLLAMA_THINKING_MODE = 'nothink';
export const DEFAULT_CANVAS_COLOR = 'transparent';
export const AGENT_THINKING_BUDGET = 0;

export const CONFIG = {
  ai: {
    gemini: {
      model: GEMINI_MODEL,
      apiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      probeTimeoutMs: 3000,
      generateTimeoutMs: 120000,
      generation: {
        temperature: 0.2,
        maxOutputTokens: 8192,
        thinkingBudget: 0,
      },
      transcription: {
        temperature: 0.1,
      },
    },
    ollama: {
      model: OLLAMA_MODEL,
      thinkingMode: OLLAMA_THINKING_MODE,
      defaultBaseUrl: 'http://localhost:11434',
      probeTimeoutMs: 1500,
      numCtx: 16384,
      generateTimeoutMs: 300000,
    },
    vertex: {
      model: 'gemini-3.8-flash',
      location: 'global',
      projectId: 'gemma4good-494311',
      probeTimeoutMs: 3000,
      generateTimeoutMs: 120000,
      generation: {
        temperature: 0.2,
        maxOutputTokens: 8192,
        thinkingBudget: 0,
      },
    },
    request: {
      retryCount: 2,
      retryBaseDelayMs: 400,
      // Upper bound for media-carrying routes (/generate, /transcribe). Hard-capped at 25 MB in the router.
      bodyLimit: '25mb',
      // Every other /api/ai route (status, tool-content, telemetry, ...).
      defaultBodyLimit: '2mb',
    },
  },
  server: {
    defaultPort: 3000,
    host: '0.0.0.0',
    roomsPersistenceFile: 'rooms_persistence.json',
    // Socket.IO collaboration limits
    maxRooms: 500,
    roomTtlMs: 24 * 60 * 60 * 1000,
    roomSweepIntervalMs: 10 * 60 * 1000,
    maxCanvasPayloadChars: 5_000_000,
    maxDeltaPayloadChars: 1_000_000,
    maxViewportPayloadChars: 2_000,
  },
  ui: {
    mobileBreakpointPx: 1024,
    aiStatusPollIntervalMs: 30000,
    socketSyncDebounceMs: 300,
    autoSaveDebounceMs: 3000,
  },
} as const;

/**
 * Gemini models Trido's own AI (Vertex) offers. The server accepts nothing outside this list.
 * Prices are Google's global list price in USD per million tokens (checked 2027-01-01) and are what
 * the daily budget is counted with. `retires` is Google's announced shutdown date.
 */
export interface ServerAiModel {
  id: string;
  label: string;
  tier: 'hemat' | 'seimbang' | 'pintar';
  input: number;
  output: number;
  retires?: string;
}
export const SERVER_AI_MODELS: ReadonlyArray<ServerAiModel> = [
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', tier: 'hemat', input: 0.3, output: 2.5 },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite', tier: 'hemat', input: 0.25, output: 1.5 },
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite (lama)', tier: 'hemat', input: 0.1, output: 0.4 },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (lama)', tier: 'hemat', input: 0.3, output: 2.5 },
  { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash (pratinjau)', tier: 'hemat', input: 0.5, output: 3 },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', tier: 'seimbang', input: 1.5, output: 7.5 },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', tier: 'seimbang', input: 1.5, output: 7.5 },
  { id: 'gemini-helium', label: 'Gemini Helium', tier: 'seimbang', input: 1.5, output: 7.5 },
  { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash', tier: 'seimbang', input: 1.5, output: 9 },
  { id: 'gemini-3.7-flash', label: 'Gemini 3.7 Flash (pensiun 28 Jan)', tier: 'seimbang', input: 1.5, output: 7.5, retires: '2027-01-28' },
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash (pensiun 28 Jan)', tier: 'seimbang', input: 1.5, output: 7.5, retires: '2027-01-28' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (lama)', tier: 'seimbang', input: 1.25, output: 10 },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', tier: 'pintar', input: 3, output: 15 },
  { id: 'gemini-4-argon', label: 'Gemini 4 Argon', tier: 'pintar', input: 4, output: 20 },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', tier: 'pintar', input: 4, output: 20 },
  { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro (pratinjau)', tier: 'pintar', input: 2, output: 12 },
];
export const SERVER_AI_EFFORTS = ['low', 'medium', 'high'] as const;
/** The trial choice travels as a cookie, so the agent runtime stays unchanged. */
export const SERVER_AI_COOKIE = 'trido_ai';
