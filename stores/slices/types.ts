import type { AgentState, AiTransaction, AgentAction, Point, ChatMessage, DomElementState, CreatorTool, FontFamily, BoardSession, PageState, AiPreference, LessonPlan, MindmapNodeRecord, TranscribeMode, VoiceConfig, AttachedDocument, ExperimentalConfig, SupportedLanguage, SmartboardLayoutMode } from '../../types';

export interface AgentSlice extends AgentState {
  actionQueue: AgentAction[];
  setCursorPosition: (pos: Point) => void;
  setSpatialTarget: (pos: Point | null) => void;
  setAccuracy: (val: number) => void;
  setThinking: (thinking: boolean) => void;
  setActing: (acting: boolean) => void;
  aiTransaction: AiTransaction | null;
  setAiTransaction: (tx: AiTransaction | null) => void;
  revertAiTransaction: () => void;
  setRevertAiTransaction: (fn: () => void) => void;
  setClicking: (clicking: boolean) => void;
  setCurrentAction: (action: string | null) => void;
  setAgentMessage: (msg: string | null) => void;
  addAction: (action: AgentAction) => void;
  popAction: () => AgentAction | undefined;
  addLog: (log: string) => void;
  clearQueue: () => void;
  abortTask: () => void;
  currentTaskAbortController: AbortController | null;
  setTaskAbortController: (controller: AbortController | null) => void;
}

export interface ChatSlice {
  messages: ChatMessage[];
  lastUploadedImage: string | null; // Base64
  attachedDocument: AttachedDocument | null;
  setAttachedDocument: (doc: AttachedDocument | null) => void;
  setLastUploadedImage: (img: string | null) => void;
  addMessage: (msg: ChatMessage) => void;
  clearMessages: () => void;
}

export interface CanvasSlice {
  zoom: number;
  viewportTransform: number[];
  // Creator Mode State
  isCreatorMode: boolean;
  activeTool: CreatorTool;
  isShapeFilled: boolean;
  brushColor: string;
  brushWidth: number;
  fontFamily: FontFamily;
  fontSize: number;
  setShapeFilled: (filled: boolean) => void;
  setFontFamily: (font: FontFamily) => void;
  setFontSize: (size: number) => void;
  // Creator Actions
  toggleCreatorMode: () => void;
  setActiveTool: (tool: CreatorTool) => void;
  setBrushColor: (color: string) => void;
  setBrushWidth: (width: number) => void;
  setViewport: (zoom: number, transform: number[]) => void;
  undoCanvas: () => void;
  redoCanvas: () => void;
  setUndoRedoFunctions: (undo: () => void, redo: () => void) => void;
  /** Records an undo entry for the current scene (e.g. at the end of a DOM drag). Registered by the canvas. */
  commitHistory: () => void;
  setCommitHistory: (fn: () => void) => void;
}

export interface WidgetsSlice {
  domElements: Record<string, DomElementState>;
  toggleSpinWheel: () => void;
  toggleScoreboard: () => void;
  toggleMathGraph: () => void;
  // DOM Element Management
  updateDomElement: (id: string, state: Partial<DomElementState>) => void;
  /** The ONE way to delete a widget (close button, Delete key, fabric delete control, AI, undo). The reconciler removes the placeholder. */
  deleteWidget: (id: string) => void;
  /** Alias of `deleteWidget` kept for compatibility. */
  removeDomElement: (id: string) => void;
  /** Geometry update from a user gesture on a placeholder / widget. No-op for unknown ids (never resurrects a widget). */
  moveWidget: (id: string, geometry: Partial<Pick<DomElementState, 'x' | 'y' | 'width' | 'height' | 'scaleX' | 'scaleY' | 'rotation'>>) => void;
  setDomElements: (elements: Record<string, DomElementState>) => void;
}

export interface UiSlice {
  theme: 'dark' | 'light';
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
  isHandsFreeListening: boolean;
  setHandsFreeListening: (active: boolean) => void;
  lastVoiceCommand: string | null;
  setLastVoiceCommand: (cmd: string | null) => void;
  isBoardSettingsOpen: boolean;
  toggleBoardSettings: () => void;

  isHistoryOpen: boolean;
  toggleHistory: () => void;
  isViewerUrl: boolean;
  setIsViewerUrl: (v: boolean) => void;
  chatInputText: string;
  setChatInputText: (txt: string) => void;
  interimInputText: string;
  setInterimInputText: (txt: string) => void;
  isVoiceListening: boolean;
  setVoiceListening: (listening: boolean) => void;
  toggleTheme: () => void;
}

export interface SettingsSlice {
  smartboardLayoutMode: SmartboardLayoutMode;
  setSmartboardLayoutMode: (mode: SmartboardLayoutMode) => void;
  isAssistiveMode: boolean;
  toggleAssistiveMode: (enabled?: boolean) => void;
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
  // Voice & Text Input
  inputMode: 'voice' | 'text';
  transcribeMode: TranscribeMode;
  setTranscribeMode: (mode: TranscribeMode) => void;
  voiceConfig: VoiceConfig;
  setVoiceConfig: (config: Partial<VoiceConfig>) => void;
  experimentalConfig: ExperimentalConfig;
  setExperimentalConfig: (config: Partial<ExperimentalConfig>) => void;
  setInputMode: (mode: 'voice' | 'text') => void;
}

export interface PagesSlice {
  pages: PageState[];
  currentPageIndex: number;
  addPage: (emptyState?: object, previewDataUrl?: string) => void;
  switchPage: (index: number) => void;
  updatePageData: (index: number, canvasData: object, domData: Record<string, DomElementState>, previewDataUrl?: string, mindmapNodes?: MindmapNodeRecord[]) => void;
  removePage: (index: number) => void;
}

export interface SessionSlice {
  /** Incremented whenever the visible board changes identity (page switch/add/remove, session load/new/import). */
  boardGeneration: number;
  /** Last persistent save failure (autosave retries are in progress or exhausted); null when healthy. */
  lastSaveError: string | null;
  currentSessionId: string | null;
  sessionLoadTimestamp: number;
  sessions: BoardSession[];
  
  loadSessions: () => Promise<void>;
  saveCurrentSession: (title?: string) => Promise<void>;
  createNewSession: () => void;
  loadSessionData: (id: string) => Promise<void>;
  deleteSession: (id: string) => Promise<void>;
  importProjectSession: (data: any) => Promise<boolean>;
}

export interface LessonSlice {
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

/** Full store shape: the intersection of every slice. */
export interface AppStore extends AgentSlice, ChatSlice, CanvasSlice, WidgetsSlice, UiSlice, SettingsSlice, PagesSlice, SessionSlice, LessonSlice {}
