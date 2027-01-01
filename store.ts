
import { isLocalApp } from './utils/electron';
import { create } from 'zustand';
import { CONFIG } from './constants';
import { AgentState, AiTransaction, AgentAction, Point, ChatMessage, DomElementState, CreatorTool, FontFamily, BoardSession, PageState, AiPreference, LessonPlan, MindmapNodeRecord, LessonPhase, LessonStep, TranscribeMode, VoiceConfig, AttachedDocument, ExperimentalConfig, SupportedLanguage, SmartboardLayoutMode } from './types';
import { saveSessionToDb, getSessionFromDb, deleteSessionFromDb } from './services/db';
import { getSessionIndex, metaFromSession, metaToListItem } from './services/sessionIndex';
import { toast } from './utils/toast';
import { findMatchingMindmapNode } from './utils/mindmapLayout';

interface AppStore extends AgentState {
  actionQueue: AgentAction[];
  messages: ChatMessage[];
  zoom: number;
  viewportTransform: number[];
  domElements: Record<string, DomElementState>;
  lastUploadedImage: string | null; // Base64
  attachedDocument: AttachedDocument | null;
  setAttachedDocument: (doc: AttachedDocument | null) => void;
  theme: 'dark' | 'light';
  smartboardLayoutMode: SmartboardLayoutMode;
  setSmartboardLayoutMode: (mode: SmartboardLayoutMode) => void;
  
  // App UI State
  isAiDrawerOpen: boolean;
  toggleAiDrawer: () => void;
  
  isTimerOpen: boolean;
  toggleTimer: () => void;
  
  isCalculatorOpen: boolean;
  toggleCalculator: () => void;
  
  isNotesOpen: boolean;
  toggleNotes: () => void;
  
  isQuizOpen: boolean;
  toggleQuiz: () => void;

  isUnitConverterOpen: boolean;
  toggleUnitConverter: () => void;
  
  isPeriodicTableOpen: boolean;
  togglePeriodicTable: () => void;
  
  isAttendanceOpen: boolean;
  toggleAttendance: () => void;
  
  isTodoListOpen: boolean;
  toggleTodoList: () => void;
  
  toggleSpinWheel: () => void;
  toggleScoreboard: () => void;
  toggleMathGraph: () => void;
  
  isAssistiveMode: boolean;
  toggleAssistiveMode: (enabled?: boolean) => void;
  isHandsFreeListening: boolean;
  setHandsFreeListening: (active: boolean) => void;
  lastVoiceCommand: string | null;
  setLastVoiceCommand: (cmd: string | null) => void;
  
  isBoardSettingsOpen: boolean;
  toggleBoardSettings: () => void;


  userName: string;
  setUserName: (name: string) => void;

  language: SupportedLanguage;
  setLanguage: (lang: SupportedLanguage) => void;

  aiPreference: AiPreference;
  setAiPreference: (pref: AiPreference) => void;

  geminiApiKey: string;
  setGeminiApiKey: (key: string) => void;

  ollamaBaseUrl: string;
  setOllamaBaseUrl: (url: string) => void;

  selectedGeminiModel: string;
  setSelectedGeminiModel: (model: string) => void;

  selectedOllamaModel: string;
  setSelectedOllamaModel: (model: string) => void;

  selectedVertexModel: string;
  setSelectedVertexModel: (model: string) => void;
  
  isViewerUrl: boolean;
  setIsViewerUrl: (v: boolean) => void;
  
  // Voice & Text Input
  inputMode: 'voice' | 'text';
  transcribeMode: TranscribeMode;
  setTranscribeMode: (mode: TranscribeMode) => void;
  voiceConfig: VoiceConfig;
  setVoiceConfig: (config: Partial<VoiceConfig>) => void;
  experimentalConfig: ExperimentalConfig;
  setExperimentalConfig: (config: Partial<ExperimentalConfig>) => void;
  chatInputText: string;
  setChatInputText: (txt: string) => void;
  interimInputText: string;
  setInterimInputText: (txt: string) => void;
  isVoiceListening: boolean;
  setVoiceListening: (listening: boolean) => void;
  
  // Creator Mode State
  isCreatorMode: boolean;
  activeTool: CreatorTool;
  isShapeFilled: boolean;
  brushColor: string;
  brushWidth: number;
  fontFamily: FontFamily;
  fontSize: number;
  
  // Actions
  setInputMode: (mode: 'voice' | 'text') => void;
  setShapeFilled: (filled: boolean) => void;
  setFontFamily: (font: FontFamily) => void;
  setFontSize: (size: number) => void;
  setCursorPosition: (pos: Point) => void;
  setSpatialTarget: (pos: Point | null) => void;
  setAccuracy: (val: number) => void;
  setThinking: (thinking: boolean) => void;
  setActing: (acting: boolean) => void;
  aiTransaction: AiTransaction | null;
  /** Set while an open agentic web turn runs, so its board actions form one undoable change. */
  agentTurnId: string | null;
  setAgentTurnId: (id: string | null) => void;
  setAiTransaction: (tx: AiTransaction | null) => void;
  revertAiTransaction: () => void;
  setRevertAiTransaction: (fn: () => void) => void;
  setClicking: (clicking: boolean) => void;
  setCurrentAction: (action: string | null) => void;
  setAgentMessage: (msg: string | null) => void;
  setLastUploadedImage: (img: string | null) => void;
  toggleTheme: () => void;
  
  // Creator Actions
  toggleCreatorMode: () => void;
  setActiveTool: (tool: CreatorTool) => void;
  setBrushColor: (color: string) => void;
  setBrushWidth: (width: number) => void;
  
  // Pages
  pages: PageState[];
  currentPageIndex: number;
  addPage: (emptyState?: object, previewDataUrl?: string) => void;
  switchPage: (index: number) => void;
  updatePageData: (index: number, canvasData: object, domData: Record<string, DomElementState>, previewDataUrl?: string, mindmapNodes?: MindmapNodeRecord[]) => void;
  removePage: (index: number) => void;
  /** Incremented whenever the visible board changes identity (page switch/add/remove, session load/new/import). */
  boardGeneration: number;
  /** Last persistent save failure (autosave retries are in progress or exhausted); null when healthy. */
  lastSaveError: string | null;
  
  addAction: (action: AgentAction) => void;
  addMessage: (msg: ChatMessage) => void;
  /** Patch one message in place (live agent activity, streamed text). */
  updateMessage: (id: string, patch: Partial<ChatMessage>) => void;
  clearMessages: () => void;
  popAction: () => AgentAction | undefined;
  addLog: (log: string) => void;
  clearQueue: () => void;
  abortTask: () => void;
  /** Cards changed outside the drawing canvas (marks, moves): arm autosave. */
  touchBoard: () => void;
  currentTaskAbortController: AbortController | null;
  setTaskAbortController: (controller: AbortController | null) => void;
  setViewport: (zoom: number, transform: number[]) => void;
  
  // DOM Element Management
  updateDomElement: (id: string, state: Partial<DomElementState>) => void;
  removeDomElement: (id: string) => void;
  setDomElements: (elements: Record<string, DomElementState>) => void;

  undoCanvas: () => void;
  redoCanvas: () => void;
  setUndoRedoFunctions: (undo: () => void, redo: () => void) => void;

  currentSessionId: string | null;
  sessionLoadTimestamp: number;
  sessions: BoardSession[];
  
  loadSessions: () => Promise<void>;
  /** After a reload, open the board that was being worked on. */
  restoreLastBoard: () => Promise<void>;
  saveCurrentSession: (title?: string) => Promise<void>;
  createNewSession: () => void;
  loadSessionData: (id: string) => Promise<void>;
  deleteSession: (id: string) => Promise<void>;
  importProjectSession: (data: any) => Promise<boolean>;

  // ── Lesson Engine ──────────────────────────────────────────────────────
  lessonPlan: LessonPlan | null;
  activeMindmapNodes: MindmapNodeRecord[];
  
  // Lesson Actions
  startLesson: (subject: string, topic: string, gradeLevel: string) => void;
  advanceLessonPhase: () => void;
  completeLessonStep: (stepId: string, objectIds: string[]) => void;
  clearLesson: () => void;
  
  // Mindmap tracking
  registerMindmapNode: (node: MindmapNodeRecord) => void;
  /** Renames a registered mindmap node (matched case-insensitively by old text) and re-parents its children. */
  renameMindmapNode: (oldText: string, newText: string) => void;
  clearMindmapNodes: () => void;
  getMindmapNodeByText: (text: string) => MindmapNodeRecord | undefined;
}

// ============================================================================
// SESSION PERSISTENCE MACHINERY (serialized saves, autosave retry, message caps)
// ============================================================================
const MAX_STORED_MESSAGES = 100;
const MAX_LIVE_MESSAGES = 300;
export const GREETING_TEXT = 'Ceritakan pelajaran hari ini, nanti saya siapkan papannya. Misalnya: "Jelaskan gunung api untuk kelas 5, dengan gambar dan sumbernya."';

let msgCounter = 0;
const newMessageId = (): string => {
  const c: any = typeof globalThis !== 'undefined' ? (globalThis as any).crypto : undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  msgCounter += 1;
  return `msg_${Date.now().toString(36)}_${msgCounter.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
};

const withMessageIds = (msgs: ChatMessage[]): ChatMessage[] =>
  msgs.map(m => (m.id ? m : { ...m, id: newMessageId() }));

/** Drops the oldest messages beyond `max` while keeping a leading model greeting. */
const capMessages = (msgs: ChatMessage[], max = MAX_LIVE_MESSAGES): ChatMessage[] => {
  if (msgs.length <= max) return msgs;
  if (msgs[0]?.role === 'model') return [msgs[0], ...msgs.slice(-(max - 1))];
  return msgs.slice(-max);
};

const prepareMessages = (msgs: ChatMessage[]): ChatMessage[] => capMessages(withMessageIds(msgs));

let autoSaveTimeout: ReturnType<typeof setTimeout> | undefined;
let autoSaveFailures = 0;
const LAST_BOARD_KEY = 'trido_last_board';
let saveChain: Promise<void> = Promise.resolve();
/** True while saveCurrentSession is asking the canvas to snapshot itself (must not re-arm autosave). */
let snapshotInProgress = false;
let loadToken = 0;

const clearPendingAutoSave = () => {
  if (autoSaveTimeout !== undefined) {
    clearTimeout(autoSaveTimeout);
    autoSaveTimeout = undefined;
  }
};

const describeError = (err: unknown): string =>
  err instanceof Error ? `${err.name}: ${err.message}` : String(err);

const handleAutoSaveFailure = (err: unknown) => {
  autoSaveFailures += 1;
  const quota = err instanceof Error && /quota/i.test(`${err.name} ${err.message}`);
  const msg = quota ? 'Penyimpanan peramban penuh' : 'Gagal menyimpan otomatis';
  console.error('[autosave] save failed:', describeError(err));
  useStore.setState({ lastSaveError: msg });
  if (autoSaveFailures === 1) {
    toast.error(`${msg}. Trido akan mencoba lagi; unduh cadangan (.trido) agar karya aman.`);
  }
  // Keep retry state: back off 5s, 10s, 20s, 40s, 60s and then wait for the next edit to re-arm.
  if (autoSaveFailures <= 5) {
    scheduleAutoSave(Math.min(60000, 5000 * Math.pow(2, autoSaveFailures - 1)));
  }
};

function scheduleAutoSave(delayMs: number = CONFIG.ui.autoSaveDebounceMs) {
  clearPendingAutoSave();
  autoSaveTimeout = setTimeout(() => {
    autoSaveTimeout = undefined;
    autoSave();
  }, delayMs);
}

/** A board someone else is sharing is not ours to keep. */
const viewingSharedBoard = () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('room');

/** Save without being asked. A board nobody has touched is not kept (see prepareSave). */
function autoSave() {
  if (viewingSharedBoard()) return;
  useStore.getState().saveCurrentSession().catch(handleAutoSaveFailure);
}

/** Persist unsaved edits of the board we are about to leave (synchronous snapshot, async write). */
const flushPendingAutoSave = () => {
  if (autoSaveTimeout === undefined) return;
  clearPendingAutoSave();
  autoSave();
};

const isBlankBoard = (pages: PageState[], currentPageIndex: number, domElements: Record<string, DomElementState>, messages: ChatMessage[]): boolean => {
  if (messages.some(m => m.role === 'user')) return false;
  return pages.every((page, i) => {
    const objs = (page.canvas as any)?.objects;
    const hasObjects = Array.isArray(objs) && objs.length > 0;
    const dom = i === currentPageIndex ? domElements : page.dom;
    return !hasObjects && Object.keys(dom || {}).length === 0;
  });
};

interface SaveJob {
  session: BoardSession;
  needsStoredMeta: boolean;
}

/**
 * Synchronous half of a save: snapshot the canvas and capture exactly what will be written, so edits made
 * (or a board switch) while the DB write is queued/in flight can never leak into this record.
 */
function prepareSave(title: string | undefined, skipSnapshot: boolean): SaveJob | null {
  if (!skipSnapshot && typeof window !== 'undefined' && typeof (window as any).__snapshotCanvas === 'function') {
    snapshotInProgress = true;
    try {
      (window as any).__snapshotCanvas();
    } catch (err) {
      console.warn('Canvas snapshot before save failed:', describeError(err));
    } finally {
      snapshotInProgress = false;
    }
  }

  const state = useStore.getState();
  const startedWith = state.currentSessionId;
  const { pages, messages, lessonPlan, sessions, currentPageIndex, domElements } = state;

  // Never persist an empty board as a brand-new "Papan Tanpa Judul" (stray autosave / double click).
  if (startedWith === null && title === undefined && isBlankBoard(pages, currentPageIndex, domElements, messages)) {
    return null;
  }

  const now = Date.now();
  const id = startedWith || `${now}${Math.floor(Math.random() * 1000)}`.slice(0, 16);
  const existing = startedWith ? sessions.find(s => s.id === startedWith) : undefined;

  // The new id becomes current immediately (synchronously), so a second save or a board switch can never
  // observe "no session" and create a duplicate / overwrite another record (B3).
  if (startedWith === null) useStore.setState({ currentSessionId: id });

  const session: BoardSession = {
    id,
    title: title || existing?.title || 'Papan Tanpa Judul',
    updatedAt: now,
    createdAt: existing?.createdAt || now,
    thumbnail: pages[0]?.previewDataUrl || 'https://images.unsplash.com/photo-1517245386807-bb43f82c33c4?w=500&q=80',
    sizeBytes: estimateSessionSize(pages),
    pages,
    messages: messages.slice(-MAX_STORED_MESSAGES),
    lessonPlan,
  };
  return { session, needsStoredMeta: Boolean(startedWith && !existing && !title) };
}

async function commitSave(job: SaveJob): Promise<void> {
  const session = { ...job.session };
  if (job.needsStoredMeta) {
    // The list was not loaded yet: keep the stored title/createdAt rather than resetting them.
    const stored = await getSessionFromDb(session.id);
    if (stored) {
      session.title = stored.title || session.title;
      session.createdAt = stored.createdAt || session.createdAt;
    }
  }
  await saveSessionToDb(session);
  autoSaveFailures = 0;
  // Update only this entry in the list instead of re-reading every session.
  const item = metaToListItem(metaFromSession(session));
  useStore.setState(state => ({
    lastSaveError: null,
    sessions: [item, ...state.sessions.filter(s => s.id !== item.id)].sort((a, b) => b.updatedAt - a.updatedAt),
  }));
}

const getInitialAiPreference = (): AiPreference => {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return 'vertex';
  const saved = localStorage.getItem('ai_preference');
  return (saved === 'gemini' || saved === 'ollama' || saved === 'vertex' || saved === 'auto') 
    ? (saved as AiPreference) 
    : 'vertex';
};

const getInitialGeminiApiKey = (): string => {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return '';
  return localStorage.getItem('gemini_api_key') || '';
};

const getInitialOllamaBaseUrl = (): string => {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return '';
  return localStorage.getItem('ollama_base_url') || '';
};

const getInitialSelectedGeminiModel = (): string => {
  if (typeof window === 'undefined') return 'gemini-3.8-flash';
  const saved = localStorage.getItem('selected_gemini_model');
  if (!saved || saved === 'gemini-3.7-flash') return 'gemini-3.8-flash';
  return saved;
};

const getInitialSelectedOllamaModel = (): string => {
  if (typeof window === 'undefined') return 'trido-model:latest';
  const saved = localStorage.getItem('selected_ollama_model');
  if (!saved || saved === 'gemma:2b' || saved === 'gemma2:2b' || saved === 'gemma4:e2b' || saved === 'qwen2.5:7b') {
    return 'trido-model:latest';
  }
  return saved;
};

const getInitialSelectedVertexModel = (): string => {
  if (typeof window === 'undefined') return 'gemini-3.8-flash';
  const saved = localStorage.getItem('selected_vertex_model');
  if (!saved || saved === 'gemini-3.7-flash') return 'gemini-3.8-flash';
  return saved;
};

const getInitialLanguage = (): SupportedLanguage => {
  if (typeof window === 'undefined') return 'id';
  const saved = localStorage.getItem('trido_language') as SupportedLanguage;
  const validLanguages: SupportedLanguage[] = ['id', 'en', 'ar', 'zh', 'fr', 'ru', 'es', 'ja', 'ko', 'de', 'pt'];
  return (saved && validLanguages.includes(saved)) ? saved : 'id';
};

const getInitialUserName = (): string => {
  if (typeof window === 'undefined') return 'Guru';
  return localStorage.getItem('trido_user_name') || 'Guru';
};

export const getInitialTranscribeMode = (): TranscribeMode => {
  if (typeof window === 'undefined') return 'faster_whisper';
  const saved = localStorage.getItem('trido_transcribe_mode') as TranscribeMode;
  const recognises = !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  // The public website cannot run Whisper, so a saved "on this device" choice moves to the browser.
  const stale = saved === 'faster_whisper' && recognises && !isLocalApp();
  if (!stale && (saved === 'faster_whisper' || saved === 'record_gemini' || saved === 'gemini_live' || saved === 'upload_audio' || saved === 'webspeech')) return saved;
  // The browser's own speech recognition needs no server. Recording is for browsers without it.
  return recognises ? 'webspeech' : 'faster_whisper';
};

const defaultVoiceConfig: VoiceConfig = {
  autoStopSeconds: 0, // 0 = manual continuous recording (no arbitrary 10s deadline cutoff)
  autoSubmit: true,
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: true,
  audioQuality: 'high',
  language: 'id-ID',
  silenceDetectionTimeout: 2.5
};

const getInitialVoiceConfig = (): VoiceConfig => {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return defaultVoiceConfig;
  try {
    const saved = localStorage.getItem('trido_voice_config');
    if (saved) {
      const parsed = JSON.parse(saved);
      // Hard enforce continuous manual recording (0) - eliminate legacy 10s cutoff
      return { ...defaultVoiceConfig, ...parsed, autoStopSeconds: 0 };
    }
  } catch {}
  return defaultVoiceConfig;
};

export const defaultExperimentalConfig: ExperimentalConfig = {
  enabled: true,
  markmapEnabled: true,
  mermaidEnabled: true,
  smoothInkingEnabled: true,
  visualTimerEnabled: true,
  smartShapesEnabled: true,
  attendanceEnabled: true,
  breakTheLimitAi: true,
  autoTaskAutomation: true,
  jevModeEnabled: true
};

const getInitialExperimentalConfig = (): ExperimentalConfig => {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return defaultExperimentalConfig;
  try {
    const saved = localStorage.getItem('trido_experimental_config');
    if (saved) return { ...defaultExperimentalConfig, ...JSON.parse(saved) };
  } catch {}
  return defaultExperimentalConfig;
};

// ============================================================================
// ZERO-COST SIZE ESTIMATOR (Replaces JSON.stringify)
// ============================================================================
const estimateSessionSize = (pages: AppStore['pages']): number => {
  let bytes = 0;
  
  for (const page of pages) {
    // Canvas objects estimation
    const canvasObj = page.canvas as any;
    if (canvasObj && canvasObj.objects) {
      bytes += canvasObj.objects.length * 180; // avg 180 bytes/object
    }
    
    // DOM elements estimation
    if (page.dom) {
      bytes += Object.keys(page.dom).length * 420;
    }
    
    // Preview image (base64 overhead ~33%)
    if (page.previewDataUrl) {
      bytes += page.previewDataUrl.length * 0.75;
    }
    
    // Viewport transform (negligible)
    bytes += 48;
  }
  
  return Math.max(bytes, 512); // Minimum 512 bytes
};

export const useStore = create<AppStore>((set, get) => ({
  currentSessionId: null,
  sessionLoadTimestamp: 0,
  sessions: [],
  boardGeneration: 0,
  lastSaveError: null,
  
  loadSessions: async () => {
    const index = await getSessionIndex();
    set({ sessions: index.map(metaToListItem) });
  },
  
  saveCurrentSession: (title) => {
    const job = prepareSave(title, false);
    if (!job) return Promise.resolve();
    // Serialize writes so two saves can never interleave.
    const run = saveChain.then(() => commitSave(job));
    saveChain = run.catch(() => undefined);
    return run;
  },
  
  createNewSession: () => {
    flushPendingAutoSave();
    loadToken++;
    set((state) => ({
      currentSessionId: null,
      sessionLoadTimestamp: Date.now(),
      pages: [{ canvas: {}, dom: {}, previewDataUrl: '', mindmapNodes: [] }],
      currentPageIndex: 0,
      domElements: {},
      messages: prepareMessages([{ role: 'model', text: 'Halo! Papan tulis baru telah disiapkan.' }]),
      lessonPlan: null,
      activeMindmapNodes: [],
      aiTransaction: null,
      boardGeneration: state.boardGeneration + 1,
    }));
  },
  
  loadSessionData: async (id) => {
    flushPendingAutoSave();
    const token = ++loadToken;
    const session = await getSessionFromDb(id);
    if (token !== loadToken) return; // user opened/created another board meanwhile
    if (session && Array.isArray(session.pages) && session.pages.length > 0) {
      clearPendingAutoSave();
      const initialPage = session.pages[0];
      set((state) => ({
        currentSessionId: session.id,
        sessionLoadTimestamp: Date.now(),
        pages: session.pages,
        currentPageIndex: 0,
        domElements: initialPage?.dom || {},
              lessonPlan: session.lessonPlan || null,
        activeMindmapNodes: initialPage?.mindmapNodes || [],
        aiTransaction: null,
        boardGeneration: state.boardGeneration + 1,
        messages: session.messages && session.messages.length > 0 
          ? prepareMessages(session.messages)
          : prepareMessages([{ role: 'model', text: `Memuat sesi "${session.title}". Ada yang bisa saya bantu?` }])
      }));
    }
  },
  
  deleteSession: async (id) => {
    if (get().currentSessionId === id) {
      // Otherwise a pending autosave would immediately resurrect the deleted board.
      clearPendingAutoSave();
    }
    // Let any in-flight save finish first so it cannot re-create the record after deletion.
    await saveChain.catch(() => undefined);
    await deleteSessionFromDb(id);
    set((state) => ({ sessions: state.sessions.filter(s => s.id !== id) }));
    if (get().currentSessionId === id) {
      get().createNewSession();
    }
  },

  importProjectSession: async (data: any) => {
    try {
      let pages: PageState[] = [];
      let initialDom: Record<string, DomElementState> = {};
      let initialMindmap: MindmapNodeRecord[] = [];

      if (data.pages && Array.isArray(data.pages) && data.pages.length > 0) {
        pages = data.pages.map((p: any) => ({
          canvas: p.canvas || {},
          dom: p.dom || {},
          previewDataUrl: p.previewDataUrl || '',
          mindmapNodes: p.mindmapNodes || []
        }));
        initialDom = pages[0].dom || {};
        initialMindmap = pages[0].mindmapNodes || [];
      } else if (data.canvas) {
        initialDom = data.dom || {};
        initialMindmap = data.mindmapNodes || [];
        pages = [{
          canvas: data.canvas,
          dom: initialDom,
          previewDataUrl: data.previewDataUrl || '',
          mindmapNodes: initialMindmap
        }];
      } else if (data.objects || data.version) {
        pages = [{
          canvas: data,
          dom: {},
          previewDataUrl: '',
          mindmapNodes: []
        }];
      } else {
        throw new Error('Format file proyek tidak dikenali.');
      }

      flushPendingAutoSave();
      loadToken++;
      const newId = `imported_${Date.now()}`;
      set((state) => ({
        currentSessionId: newId,
        sessionLoadTimestamp: Date.now(),
        pages,
        currentPageIndex: 0,
        domElements: initialDom,
        activeMindmapNodes: initialMindmap,
        lessonPlan: data.lessonPlan || null,
        aiTransaction: null,
        boardGeneration: state.boardGeneration + 1,
        messages: Array.isArray(data.messages) && data.messages.length > 0
          ? prepareMessages(data.messages)
          : prepareMessages([{ role: 'model', text: 'Sesi papan berhasil diimpor.' }])
      }));

      const title = data.title || `Papan Impor ${new Date().toLocaleDateString('id-ID')}`;
      // The visible canvas still shows the previous board until React re-renders; snapshotting it now would
      // overwrite the imported first page, so persist the imported pages as-is.
      const job = prepareSave(title, true);
      if (job) {
        const run = saveChain.then(() => commitSave(job));
        saveChain = run.catch(() => undefined);
        await run;
      }
      return true;
    } catch (err) {
      console.error('Failed to import project', err);
      throw err;
    }
  },

  // ── Lesson Engine State ────────────────────────────────────────────────
  lessonPlan: null,
  activeMindmapNodes: [],

  startLesson: (subject, topic, gradeLevel) => {
    const plan: LessonPlan = {
      id: `lesson_${Date.now()}`,
      subject,
      topic,
      gradeLevel,
      phase: 'planning',
      plannedSteps: [],
      completedSteps: [],
      createdAt: Date.now()
    };
    set({ lessonPlan: plan });
  },

  advanceLessonPhase: () => {
    const { lessonPlan } = get();
    if (!lessonPlan) return;
    
    const phases: LessonPhase[] = ['planning', 'intro', 'core', 'practice', 'closing'];
    const currentIdx = phases.indexOf(lessonPlan.phase);
    const nextPhase = phases[currentIdx + 1] || 'closing';
    
    set({ 
      lessonPlan: { ...lessonPlan, phase: nextPhase }
    });
  },

  completeLessonStep: (stepId, objectIds) => {
    const { lessonPlan } = get();
    if (!lessonPlan) return;
    
    const updatedSteps = lessonPlan.plannedSteps.map(step =>
      step.id === stepId 
        ? { ...step, status: 'created' as const, canvasObjectIds: objectIds }
        : step
    );
    
    set({
      lessonPlan: {
        ...lessonPlan,
        plannedSteps: updatedSteps,
        completedSteps: [...lessonPlan.completedSteps, stepId]
      }
    });
  },

  clearLesson: () => set({ 
    lessonPlan: null, 
    activeMindmapNodes: [] 
  }),

  // Mindmap node registry
  registerMindmapNode: (node) => set((state) => {
    const updatedNodes = [
      // Replace if same text exists
      ...state.activeMindmapNodes.filter(n => n.text !== node.text),
      node
    ];
    const newPages = [...state.pages];
    if (newPages[state.currentPageIndex]) {
      newPages[state.currentPageIndex] = {
        ...newPages[state.currentPageIndex],
        mindmapNodes: updatedNodes
      };
    }
    return { activeMindmapNodes: updatedNodes, pages: newPages };
  }),

  renameMindmapNode: (oldText, newText) => set((state) => {
    const oldKey = (oldText || '').toLowerCase().trim();
    const nextText = (newText || '').trim();
    if (!oldKey || !nextText) return {};
    const target = state.activeMindmapNodes.find(n => n.text.toLowerCase().trim() === oldKey);
    if (!target) return {};
    const prevName = target.text;
    const updatedNodes = state.activeMindmapNodes
      // drop any other node already using the new name (replace-by-text semantics) except the renamed one
      .filter(n => n === target || n.text.toLowerCase().trim() !== nextText.toLowerCase())
      .map(n => {
        if (n === target) return { ...n, text: nextText };
        if (n.parentNodeText && n.parentNodeText.toLowerCase().trim() === prevName.toLowerCase().trim()) {
          return { ...n, parentNodeText: nextText };
        }
        return n;
      });
    const newPages = [...state.pages];
    if (newPages[state.currentPageIndex]) {
      newPages[state.currentPageIndex] = { ...newPages[state.currentPageIndex], mindmapNodes: updatedNodes };
    }
    return { activeMindmapNodes: updatedNodes, pages: newPages };
  }),

  clearMindmapNodes: () => set((state) => {
    const newPages = [...state.pages];
    if (newPages[state.currentPageIndex]) {
      newPages[state.currentPageIndex] = {
        ...newPages[state.currentPageIndex],
        mindmapNodes: []
      };
    }
    return { activeMindmapNodes: [], pages: newPages };
  }),

  getMindmapNodeByText: (text) => {
    const { activeMindmapNodes } = get();
    return findMatchingMindmapNode(text, activeMindmapNodes);
  },

  cursorPosition: { x: 0, y: 0 },
  spatialTarget: null,
  accuracy: 100,
  isThinking: false,
  isActing: false,
  aiTransaction: null,
  setAiTransaction: (tx) => set({ aiTransaction: tx }),
  agentTurnId: null,
  setAgentTurnId: (id) => set({ agentTurnId: id }),
  revertAiTransaction: () => {},
  setRevertAiTransaction: (fn) => set({ revertAiTransaction: fn }),
  isClicking: false,
  currentAction: null,
  agentMessage: null,
  actionQueue: [],
  messages: [{ id: 'greeting', role: 'model', text: GREETING_TEXT }],
  logs: [],
  inputMode: 'voice',
  transcribeMode: getInitialTranscribeMode(),
  setTranscribeMode: (mode) => {
    localStorage.setItem('trido_transcribe_mode', mode);
    set({ transcribeMode: mode });
  },
  voiceConfig: getInitialVoiceConfig(),
  setVoiceConfig: (partial) => {
    const updated = { ...get().voiceConfig, ...partial, autoStopSeconds: 0 };
    localStorage.setItem('trido_voice_config', JSON.stringify(updated));
    set({ voiceConfig: updated });
  },
  experimentalConfig: getInitialExperimentalConfig(),
  setExperimentalConfig: (partial) => {
    const updated = { ...get().experimentalConfig, ...partial };
    localStorage.setItem('trido_experimental_config', JSON.stringify(updated));
    set({ experimentalConfig: updated });
  },
  zoom: 1,
  viewportTransform: [1, 0, 0, 1, 0, 0],
  domElements: {},
  lastUploadedImage: null,
  attachedDocument: null,
  setAttachedDocument: (doc) => set({
    attachedDocument: doc,
    lastUploadedImage: doc?.dataUrl || null
  }),
  theme: 'light',
  smartboardLayoutMode: (typeof window !== 'undefined' && (localStorage.getItem('trido_layout_mode') as SmartboardLayoutMode)) || 'dock',
  setSmartboardLayoutMode: (mode) => {
    if (typeof window !== 'undefined') {
      try { localStorage.setItem('trido_layout_mode', mode); } catch {}
    }
    set({ smartboardLayoutMode: mode });
  },
  
  isAiDrawerOpen: false,
  toggleAiDrawer: () => set((state) => ({ isAiDrawerOpen: !state.isAiDrawerOpen })),
  
  isTimerOpen: false,
  toggleTimer: () => set((state) => ({ isTimerOpen: !state.isTimerOpen })),
  
  isCalculatorOpen: false,
  toggleCalculator: () => set((state) => ({ isCalculatorOpen: !state.isCalculatorOpen })),
  
  isNotesOpen: false,
  toggleNotes: () => set((state) => ({ isNotesOpen: !state.isNotesOpen })),
  
  isQuizOpen: false,
  toggleQuiz: () => set((state) => ({ isQuizOpen: !state.isQuizOpen })),
  
  isUnitConverterOpen: false,
  toggleUnitConverter: () => set((state) => ({ isUnitConverterOpen: !state.isUnitConverterOpen })),
  
  isPeriodicTableOpen: false,
  togglePeriodicTable: () => set((state) => ({ isPeriodicTableOpen: !state.isPeriodicTableOpen })),
  
  isAttendanceOpen: false,
  toggleAttendance: () => set((state) => ({ isAttendanceOpen: !state.isAttendanceOpen })),
  
  isTodoListOpen: false,
  toggleTodoList: () => set((state) => ({ isTodoListOpen: !state.isTodoListOpen })),
  
  toggleSpinWheel: () => {
    const id = `wheel_${Date.now()}`;
    get().updateDomElement(id, {
      id,
      html: '<div>Roda</div>',
      componentType: 'SPIN_WHEEL',
      config: { title: 'Roda Acak Siswa' },
      x: 960,
      y: 540,
      width: 440,
      height: 480,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      zIndex: 10
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('addCanvasPlaceholder', {
        detail: { id, x: 960, y: 540, width: 440, height: 480 }
      }));
    }
  },

  toggleScoreboard: () => {
    const id = `score_${Date.now()}`;
    get().updateDomElement(id, {
      id,
      html: '<div>Skor</div>',
      componentType: 'SCOREBOARD',
      config: { title: 'Papan Skor Kelompok' },
      x: 960,
      y: 540,
      width: 420,
      height: 380,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      zIndex: 10
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('addCanvasPlaceholder', {
        detail: { id, x: 960, y: 540, width: 420, height: 380 }
      }));
    }
  },

  toggleMathGraph: () => {
    const id = `math_${Date.now()}`;
    get().updateDomElement(id, {
      id,
      html: '<div>Grafik</div>',
      componentType: 'MATH_GRAPH',
      config: { title: 'Grafik Matematika Interaktif', type: 'QUADRATIC', a: 1, b: -2, c: -3 },
      x: 960,
      y: 540,
      width: 460,
      height: 440,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      zIndex: 10
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('addCanvasPlaceholder', {
        detail: { id, x: 960, y: 540, width: 460, height: 440 }
      }));
    }
  },
  
  isAssistiveMode: typeof window !== 'undefined' && localStorage.getItem('trido_assistive_mode') === 'true',
  toggleAssistiveMode: (enabled) => set((state) => {
    const nextVal = enabled !== undefined ? enabled : !state.isAssistiveMode;
    if (typeof window !== 'undefined') localStorage.setItem('trido_assistive_mode', String(nextVal));
    return { isAssistiveMode: nextVal };
  }),
  isHandsFreeListening: false,
  setHandsFreeListening: (active) => set({ isHandsFreeListening: active }),
  lastVoiceCommand: null,
  setLastVoiceCommand: (cmd) => set({ lastVoiceCommand: cmd }),
  
  isBoardSettingsOpen: false,
  toggleBoardSettings: () => set((state) => ({ isBoardSettingsOpen: !state.isBoardSettingsOpen })),
  
  userName: getInitialUserName(),
  setUserName: (name) => {
    const trimmed = name.trim() || 'Guru';
    localStorage.setItem('trido_user_name', trimmed);
    set({ userName: trimmed });
  },

  language: getInitialLanguage(),
  setLanguage: (lang) => {
    localStorage.setItem('trido_language', lang);
    set({ language: lang });
  },

  aiPreference: getInitialAiPreference(),
  setAiPreference: (pref) => {
    localStorage.setItem('ai_preference', pref);
    set({ aiPreference: pref });
  },

  geminiApiKey: getInitialGeminiApiKey(),
  setGeminiApiKey: (key) => {
    localStorage.setItem('gemini_api_key', key);
    set({ geminiApiKey: key });
  },

  ollamaBaseUrl: getInitialOllamaBaseUrl(),
  setOllamaBaseUrl: (url) => {
    localStorage.setItem('ollama_base_url', url);
    set({ ollamaBaseUrl: url });
  },

  selectedGeminiModel: getInitialSelectedGeminiModel(),
  setSelectedGeminiModel: (model) => {
    localStorage.setItem('selected_gemini_model', model);
    set({ selectedGeminiModel: model });
  },

  selectedOllamaModel: getInitialSelectedOllamaModel(),
  setSelectedOllamaModel: (model) => {
    localStorage.setItem('selected_ollama_model', model);
    set({ selectedOllamaModel: model });
  },

  selectedVertexModel: getInitialSelectedVertexModel(),
  setSelectedVertexModel: (model) => {
    localStorage.setItem('selected_vertex_model', model);
    set({ selectedVertexModel: model });
  },

  isViewerUrl: false,

  setIsViewerUrl: (v) => set({ isViewerUrl: v }),
  
  chatInputText: '',
  setChatInputText: (txt: string) => set({ chatInputText: txt }),
  interimInputText: '',
  setInterimInputText: (txt: string) => set({ interimInputText: txt }),
  isVoiceListening: false,
  setVoiceListening: (listening: boolean) => set({ isVoiceListening: listening }),
  
  // Creator Defaults
  isCreatorMode: false,
  activeTool: 'SELECT',
  isShapeFilled: false,
  brushColor: '#3b82f6',
  brushWidth: 3,
  fontFamily: 'Inter',
  fontSize: 24,
  
  pages: [{ canvas: {}, dom: {}, previewDataUrl: '', mindmapNodes: [] }],
  currentPageIndex: 0,
  
  addPage: (emptyState, previewDataUrl) => {
    clearPendingAutoSave();
    set((state) => {
      const updatedPages = [...state.pages];
      if (updatedPages[state.currentPageIndex]) {
        updatedPages[state.currentPageIndex] = {
          ...updatedPages[state.currentPageIndex],
          dom: state.domElements,
          mindmapNodes: state.activeMindmapNodes
        };
      }
      const newPages = [...updatedPages, { canvas: emptyState || {}, dom: {}, previewDataUrl: previewDataUrl || '', mindmapNodes: [] }];
      return {
        pages: newPages,
        currentPageIndex: newPages.length - 1,
        activeMindmapNodes: [],
        domElements: {},
        aiTransaction: null,
        boardGeneration: state.boardGeneration + 1
      };
    });
  },
  switchPage: (index) => {
    const before = get();
    if (!(index >= 0 && index < before.pages.length && index !== before.currentPageIndex)) return;
    // A save firing mid-switch would snapshot the old canvas under the new page index; the canvas manager
    // re-arms autosave (updatePageData) once the previous page has been captured.
    clearPendingAutoSave();
    set((state) => {
      const updatedPages = [...state.pages];
      if (updatedPages[state.currentPageIndex]) {
        updatedPages[state.currentPageIndex] = {
          ...updatedPages[state.currentPageIndex],
          dom: state.domElements,
          mindmapNodes: state.activeMindmapNodes
        };
      }
      const targetPage = updatedPages[index];
      return { 
        pages: updatedPages,
        currentPageIndex: index,
        activeMindmapNodes: targetPage?.mindmapNodes || [],
        domElements: targetPage?.dom || {},
        aiTransaction: null,
        boardGeneration: state.boardGeneration + 1
      };
    });
  },
  updatePageData: (index, canvasData, domData, previewDataUrl, mindmapNodes) => {
    set((state) => {
      const newPages = [...state.pages];
      const oldUrl = newPages[index]?.previewDataUrl;
      const currentNodes = mindmapNodes !== undefined ? mindmapNodes : (newPages[index]?.mindmapNodes || state.activeMindmapNodes);
      newPages[index] = { 
        canvas: canvasData, 
        dom: domData, 
        previewDataUrl: previewDataUrl !== undefined ? previewDataUrl : oldUrl,
        mindmapNodes: currentNodes
      };
      return { pages: newPages };
    });
    // Auto-save logic (a snapshot requested by the save itself must not re-arm the timer: endless save loop)
    if (!snapshotInProgress) {
      scheduleAutoSave();
    }
  },
  removePage: (index) => {
    const before = get();
    if (before.pages.length <= 1 || index < 0 || index >= before.pages.length) return;
    clearPendingAutoSave();
    set((state) => {
      const newPages = [...state.pages];
      newPages.splice(index, 1);
      let newIndex = state.currentPageIndex;
      // Removing a page before the current one shifts the current page down by one.
      if (index < newIndex) newIndex -= 1;
      newIndex = Math.max(0, Math.min(newIndex, newPages.length - 1));
      return { 
        pages: newPages, 
        currentPageIndex: newIndex,
        activeMindmapNodes: newPages[newIndex]?.mindmapNodes || [],
        domElements: newPages[newIndex]?.dom || {},
        aiTransaction: null,
        boardGeneration: state.boardGeneration + 1
      };
    });
  },

  setInputMode: (mode) => set({ inputMode: mode }),
  setCursorPosition: (pos) => set({ cursorPosition: pos }),
  setSpatialTarget: (pos) => set({ spatialTarget: pos }),
  setAccuracy: (val) => set({ accuracy: val }),
  setThinking: (thinking) => set({ isThinking: thinking }),
  setActing: (acting) => set({ isActing: acting }),
  setClicking: (clicking) => set({ isClicking: clicking }),
  setCurrentAction: (action) => set({ currentAction: action }),
  setAgentMessage: (msg) => set({ agentMessage: msg }),
  setLastUploadedImage: (img) => set((state) => ({
    lastUploadedImage: img,
    attachedDocument: img ? state.attachedDocument : null
  })),
  toggleTheme: () => set((state) => {
    const newTheme = state.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.className = newTheme;
    return { theme: newTheme };
  }),

  
  toggleCreatorMode: () => set((state) => ({ isCreatorMode: !state.isCreatorMode })),
  setActiveTool: (tool) => set({ activeTool: tool }),
  setShapeFilled: (filled) => set({ isShapeFilled: filled }),
  setFontFamily: (font) => set({ fontFamily: font }),
  setFontSize: (size) => set({ fontSize: size }),
  setBrushColor: (color) => set({ brushColor: color }),
  setBrushWidth: (width) => set({ brushWidth: width }),
  
  addAction: (action) => set((state) => ({ actionQueue: [...state.actionQueue, action] })),
  
  popAction: () => {
    const state = get();
    if (state.actionQueue.length === 0) return undefined;
    const [next, ...rest] = state.actionQueue;
    set({ actionQueue: rest });
    return next;
  },

  addMessage: (msg) => set((state) => ({
    messages: capMessages([...state.messages, msg.id ? msg : { ...msg, id: newMessageId() }])
  })),
  
  updateMessage: (id, patch) => set((state) => ({
    messages: state.messages.map((m) => (m.id === id ? { ...m, ...patch } : m)),
  })),

  clearMessages: () => set({ messages: [{ id: newMessageId(), role: 'model', text: GREETING_TEXT }] }),
  
  addLog: (log) => set((state) => {
    const newLogs = [log, ...state.logs].slice(0, 50);
    return { logs: newLogs };
  }),

  clearQueue: () => set({ actionQueue: [] }),
  
  currentTaskAbortController: null,
  setTaskAbortController: (controller) => set({ currentTaskAbortController: controller }),

  abortTask: () => {
    const state = get();
    if (state.currentTaskAbortController) {
      try {
        state.currentTaskAbortController.abort();
      } catch {}
    }
    try {
      if (typeof window !== 'undefined') window.speechSynthesis?.cancel();
    } catch {}
    set({ 
      currentTaskAbortController: null,
      actionQueue: [], 
      isThinking: false, 
      isActing: false, 
      currentAction: null,
      // The open drawer already says it was stopped; a bubble on the board would only cover cards.
      agentMessage: state.isAiDrawerOpen ? null : 'Dihentikan.',
    });
  },

  setViewport: (zoom, transform) => set({ zoom, viewportTransform: transform }),

  touchBoard: () => { scheduleAutoSave(); },

  restoreLastBoard: async () => {
    void navigator.storage?.persist?.().catch(() => {}); // ask the browser not to clear boards
    const { pages, currentPageIndex, domElements, messages, currentSessionId } = get();
    if (viewingSharedBoard() || currentSessionId || !isBlankBoard(pages, currentPageIndex, domElements, messages)) return;
    let id: string | null = null;
    try { id = localStorage.getItem(LAST_BOARD_KEY); } catch { /* storage blocked */ }
    if (id) await get().loadSessionData(id);
  },

  updateDomElement: (id, newState) => set((state) => {
    if ('config' in newState) scheduleAutoSave();
    const existing = state.domElements[id] || {};
    const newDomElements = {
      ...state.domElements,
      [id]: { ...existing, ...newState } as DomElementState
    };
    const newPages = [...state.pages];
    if (newPages[state.currentPageIndex]) {
       newPages[state.currentPageIndex] = {
         ...newPages[state.currentPageIndex],
         dom: newDomElements
       };
    }
    return {
      domElements: newDomElements,
      pages: newPages
    };
  }),

  removeDomElement: (id) => set((state) => {
    scheduleAutoSave();
    const newElements = { ...state.domElements };
    delete newElements[id];
    const newPages = [...state.pages];
    if (newPages[state.currentPageIndex]) {
       newPages[state.currentPageIndex] = {
         ...newPages[state.currentPageIndex],
         dom: newElements
       };
    }
    return { domElements: newElements, pages: newPages };
  }),

  setDomElements: (elements) => set({ domElements: elements }),
  undoCanvas: () => {},
  redoCanvas: () => {},
  setUndoRedoFunctions: (undo, redo) => set({ undoCanvas: undo, redoCanvas: redo }),
}));

// Which board was open, so a reload (or a crashed tab) can come back to it.
useStore.subscribe((state, prev) => {
  if (state.currentSessionId === prev.currentSessionId) return;
  try {
    if (state.currentSessionId) localStorage.setItem(LAST_BOARD_KEY, state.currentSessionId);
    else localStorage.removeItem(LAST_BOARD_KEY);
  } catch { /* storage blocked */ }
});

// Closing or leaving the tab must not lose what was just drawn.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', autoSave);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') autoSave(); });
}
