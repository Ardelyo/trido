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
    // Streaming (POST /api/ai/generate-stream) and the board self-correction loop.
    stream: {
      /** SSE comment sent while an upstream call is quiet, so proxies keep the connection open. */
      heartbeatMs: 15000,
      /** The browser gives up when no bytes (heartbeats included) arrive for this long. */
      clientIdleTimeoutMs: 60000,
    },
    selfCorrect: {
      /** Corrective requests allowed per user prompt. */
      maxIterations: 2,
      /** Upper bound for waiting until the queued actions finished before measuring the board. */
      waitMaxMs: 20000,
      /** Pause after the queue drains so Mermaid / Markmap widgets can paint. */
      settleMs: 900,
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
