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

/** Models a visitor may try on Trido's own AI. The server accepts nothing outside these lists. */
export const SERVER_AI_MODELS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite' },
];
export const SERVER_AI_EFFORTS = ['low', 'medium'] as const;
/** The trial choice travels as a cookie, so the agent runtime stays unchanged. */
export const SERVER_AI_COOKIE = 'trido_ai';
