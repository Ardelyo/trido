
export interface Point {
  x: number;
  y: number;
}

export enum ShapeType {
  RECTANGLE = 'RECTANGLE',
  CIRCLE = 'CIRCLE',
  TRIANGLE = 'TRIANGLE',
  STAR = 'STAR',
  POLYGON = 'POLYGON',
  TEXT = 'TEXT',
}

export type FontFamily = 'Inter' | 'Source Serif 4' | 'JetBrains Mono' | 'Bricolage Grotesque' | 'Playfair Display';
export type SmartboardLayoutMode = 'classic' | 'dock' | 'radial';

export type CreatorTool = 'SELECT' | 'PENCIL' | 'ERASER' | 'TEXT' | 'RECTANGLE' | 'CIRCLE' | 'TRIANGLE' | 'STAR' | 'POLYGON' | 'LINE' | 'ARROW' | 'DIAMOND' | 'SPEECH_BUBBLE' | 'HEART' | 'PENTAGON';

export type AiPreference = 'auto' | 'gemini' | 'ollama' | 'vertex';
export type AiRuntimeMode = 'gemini' | 'ollama' | 'vertex' | 'unavailable';
export type TranscribeMode = 'faster_whisper' | 'webspeech' | 'record_gemini' | 'gemini_live' | 'upload_audio';

export type DocumentCategory = 'pdf' | 'document' | 'spreadsheet' | 'presentation' | 'text' | 'code' | 'image' | 'other';

export interface AttachedDocument {
  name: string;
  type: string;
  size: number;
  category: DocumentCategory;
  text: string;
  pageCount?: number;
  dataUrl?: string | null;
  previewSnippet?: string;
  wordCount?: number;
}

export type SupportedLanguage = 
  | 'id' // Indonesian (Bahasa Indonesia)
  | 'en' // English (UN)
  | 'ar' // Arabic (UN - العربية)
  | 'zh' // Chinese (UN - 中文)
  | 'fr' // French (UN - Français)
  | 'ru' // Russian (UN - Русский)
  | 'es' // Spanish (UN - Español)
  | 'ja' // Japanese (日本語)
  | 'ko' // Korean (한국어)
  | 'de' // German (Deutsch)
  | 'pt'; // Portuguese (Português)

export interface VoiceConfig {
  autoStopSeconds: number; // 0 = manual, 5, 10, 15, 20, 30, 60
  autoSubmit: boolean; // true = auto send to AI, false = paste to input box for review
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoGainControl: boolean;
  audioQuality: 'standard' | 'high'; // standard: 16kHz, high: 48kHz Opus
  language: string;
  silenceDetectionTimeout: number; // 0 = off, 1.5, 2, 3, 5 seconds
}

export interface ExperimentalConfig {
  enabled: boolean;
  markmapEnabled: boolean;
  mermaidEnabled: boolean;
  smoothInkingEnabled: boolean;
  visualTimerEnabled: boolean;
  smartShapesEnabled: boolean;
  attendanceEnabled: boolean;
  breakTheLimitAi: boolean;
  autoTaskAutomation: boolean;
  jevModeEnabled: boolean;
}

export type CanvasJson = Record<string, unknown> | unknown[];
export type ViewportTransform = number[];

export interface CanvasObjectData {
  id: string;
  type: string;
  left: number;
  top: number;
  width?: number;
  height?: number;
  radius?: number;
  fill: string;
  angle?: number;
  // Metadata for AI context
  htmlContent?: string; 
  svgContent?: string;
  imageUrl?: string; // For images on canvas
  textContent?: string; // For reading text on canvas
  zIndex?: number;
}

export interface DomElementState {
  id: string;
  html: string;
  componentType?: string;
  config?: any;
  x: number;
  y: number;
  width: number;
  height: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  zIndex: number;
}

export interface PageState {
  canvas: object;
  dom: Record<string, DomElementState>;
  previewDataUrl?: string;
  mindmapNodes?: MindmapNodeRecord[];
}

export interface BoardSession {
  id: string;
  title: string;
  updatedAt: number;
  createdAt: number;
  thumbnail: string;
  sizeBytes: number;
  pages: PageState[];
  messages?: ChatMessage[];
  lessonPlan?: LessonPlan | null;
  /** Number of pages (always set on list items; derivable from `pages` on full sessions). */
  pageCount?: number;
  /**
   * True for lightweight list items built from the `session_index` (no real page/message data).
   * `pages` on such items is a preview-only stub array of length `pageCount`.
   * Never export/duplicate these directly: load the full session with `getSessionFromDb(id)`.
   */
  isMeta?: boolean;
  /** For list items: the id of the stored full session this meta item was derived from. */
  metaSourceId?: string;
}

/** Lightweight per-session record persisted under the `session_index` idb key. */
export interface SessionMeta {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  thumbnail: string;
  sizeBytes: number;
  pageCount: number;
}

export interface AgentAction {
  id: string;
  type: 'MOVE_CURSOR' | 'CLICK_ELEMENT' | 'DRAG_OBJECT' | 'DRAG_ALL_ELEMENTS' | 'CREATE_SHAPE' | 'CREATE_SVG' | 'EDIT_SVG' | 'RENDER_HTML' | 'EDIT_HTML' | 'CREATE_IMAGE' | 'WRITE_TEXT' | 'DRAW_PATH' | 'RESIZE_OBJECT' | 'MODIFY_PROPERTY' | 'DELETE_OBJECT' | 'REORDER_OBJECT' | 'SELECT_OBJECTS' | 'PAN_CAMERA' | 'RELAYOUT_MINDMAP' | 'REORGANIZE_CANVAS' | 'EDIT_COMPONENT';
  payload: any;
  status: 'PENDING' | 'EXECUTING' | 'COMPLETED' | 'FAILED';
}

/** One AI turn = one undoable transaction (snapshot taken before its first action ran). */
export interface AiTransaction {
  id: string;
  at: number;
  /** Board identity this snapshot belongs to; revert is refused when it no longer matches. */
  sessionId?: string | null;
  pageIndex?: number;
  generation?: number;
  actionCount: number;
  notes: string[];
  failures: string[];
  snapshot: { canvas: any; dom: Record<string, DomElementState> };
}

export interface AgentState {
  cursorPosition: Point;
  spatialTarget: Point | null;
  accuracy: number; // 0-100
  isThinking: boolean;
  isActing: boolean;
  isClicking: boolean;
  currentAction: string | null;
  logs: string[];
  agentMessage: string | null; // What the agent is currently "saying"
}

export interface ChatMessage {
  /** Stable id (assigned by `addMessage`) so lists can use stable React keys. */
  id?: string;
  role: 'user' | 'model';
  text: string;
  telemetryId?: string;
  tokens?: number;
  latencyMs?: number;
  costIdr?: number;
  model?: string;
  provider?: string;
  /** Board changes this reply caused (shown as chips). */
  edits?: string[];
}

export interface RoomState {
  state: CanvasJson;
  viewports: Record<string, ViewportTransform>;
  lastViewport?: ViewportTransform | null;
  domElements: Record<string, DomElementState>;
}

// ── Student mode / live quiz payloads ─────────────────────────────────────────
/** A quiz answer: option index / "true" / "false" / free text, a list of strings, or left->right pairs (drag-match). */
export type QuizAnswerValue = string | string[] | Record<string, string>;

export interface QuizParticipant {
  id: string;
  nickname: string;
  joinedAt: number;
  /** False while the student's socket is disconnected (answers are kept). */
  online?: boolean;
}

export interface QuizQuestionResults {
  /** Canonical answer key -> number of students. */
  counts: Record<string, number>;
  total: number;
  /** Number of correct answers (only after the host revealed the answers; essay is never graded). */
  correct?: number;
}

export interface QuizStudentResult {
  nickname: string;
  answers: Record<string, QuizAnswerValue>;
  /** Correct answers so far (only after reveal). */
  score?: number;
  /** Number of auto-gradable questions (only after reveal). */
  graded?: number;
}

export interface QuizResultsPayload {
  widgetId: string;
  perQuestion: Record<string, QuizQuestionResults>;
  /** Host-only: every student's answers. */
  perStudent?: Record<string, QuizStudentResult>;
  participants: number;
  locked: boolean;
  revealed: boolean;
  epoch: number;
}

export type QuizControlAction = 'lock' | 'unlock' | 'reset' | 'reveal';

export type QuizAnswerRejectReason =
  | 'not_joined' | 'unknown_widget' | 'unknown_question' | 'invalid_answer'
  | 'locked' | 'rate_limited' | 'limit';

// Socket.IO contract for board collaboration. Hosts emit updates; viewers receive
// current canvas, viewport, and DOM overlay state for the joined room.
// Students are viewers that additionally emit `student-join` and `quiz-answer`; they can never write board state.
export interface ClientToServerEvents {
  // Join or create a collaboration room. `hostToken` proves host identity when re-joining a room.
  'join-room': (payload: { roomId: string; hostToken?: string }) => void;
  // Replace the room canvas snapshot after a host-side canvas mutation.
  'canvas-update': (payload: { roomId: string; data: CanvasJson }) => void;
  // Send a delta update for a specific object on the canvas.
  'canvas-delta': (payload: { roomId: string; delta: any }) => void;
  // Broadcast camera movement from the host to viewers.
  'viewport-update': (payload: { roomId: string; viewport: ViewportTransform }) => void;
  // Broadcast interactive DOM overlay state from the host to viewers.
  'dom-elements-update': (payload: { roomId: string; domElements: Record<string, DomElementState> }) => void;
  // Viewer -> server: register as a student. `studentId` (from a previous `student-ack`) resumes an identity after reconnect.
  'student-join': (payload: { roomId: string; nickname: string; studentId?: string }) => void;
  // Student -> server: answer one question of a quiz widget.
  'quiz-answer': (payload: { roomId: string; widgetId: string; questionId: string; answer: QuizAnswerValue }) => void;
  // Host -> server: lock / unlock / reset / reveal a quiz widget. `correct`/`explanations` (reveal) come from the host's widget config.
  'quiz-control': (payload: {
    roomId: string; widgetId: string; action: QuizControlAction;
    correct?: Record<string, QuizAnswerValue>; explanations?: Record<string, string>;
  }) => void;
  // Host -> server: ask for the aggregated results of one widget (or all widgets when `widgetId` is omitted).
  'quiz-results-request': (payload: { roomId: string; widgetId?: string }) => void;
  // CRDT transport (only when the server announced `crdt: true` in `room-role`): state-vector handshake / host update.
  'y-sync': (payload: { roomId: string; stateVector: Uint8Array; epoch?: string }) => void;
  'y-update': (payload: { roomId: string; update: Uint8Array }) => void;
}

export interface ServerToClientEvents {
  // Initial room canvas snapshot sent after joining.
  'canvas-init': (data: CanvasJson) => void;
  // Incremental canvas snapshot broadcast to viewers.
  'canvas-update': (data: CanvasJson) => void;
  // Delta canvas update sent to viewers.
  'canvas-delta': (delta: any) => void;
  // Camera transform broadcast; socketId identifies the emitting host/client.
  'viewport-update': (payload: { socketId: string; viewport: ViewportTransform }) => void;
  // Initial DOM overlay state sent after joining (quiz answers are redacted for non-host sockets).
  'dom-elements-init': (data: Record<string, DomElementState>) => void;
  // DOM overlay updates broadcast to viewers (quiz answers are redacted for non-host sockets).
  'dom-elements-update': (data: Record<string, DomElementState>) => void;
  // Role assignment after joining. The first joiner becomes host and receives a `hostToken`.
  'room-role': (payload: { roomId: string; role: 'host' | 'viewer'; hostToken?: string; crdt?: boolean }) => void;
  // CRDT transport: binary Yjs updates (see docs/CRDT.md). Binary payloads arrive as ArrayBuffer/Uint8Array.
  'y-update': (payload: { roomId: string; update: unknown; reason?: 'sync' | 'remote'; epoch?: string; reset?: boolean }) => void;
  'y-sync-reply': (payload: { roomId: string; stateVector: unknown; epoch?: string }) => void;
  // Server-side sync validation/reporting failures. `code` is a stable machine-readable reason when available.
  'sync-error': (payload: { message: string; code?: string }) => void;
  // Host only: current roster of students.
  'participants-update': (payload: { participants: QuizParticipant[] }) => void;
  // Student only: join accepted (nickname may have been made unique).
  'student-ack': (payload: { studentId: string; nickname: string }) => void;
  // Student only: result of one `quiz-answer`.
  'quiz-answer-ack': (payload: { widgetId: string; questionId: string; accepted: boolean; reason?: QuizAnswerRejectReason }) => void;
  // Host only: aggregated results for one widget.
  'quiz-results': (payload: QuizResultsPayload) => void;
  // Everyone: the host revealed the answers of a widget.
  'quiz-reveal': (payload: { widgetId: string; correct: Record<string, QuizAnswerValue>; explanations?: Record<string, string> }) => void;
  // Everyone: lock / reveal state of a widget (`epoch` increments on reset so clients can drop stale local answers).
  'quiz-state': (payload: { widgetId: string; locked: boolean; revealed: boolean; epoch: number }) => void;
}

export interface SocketInterServerEvents {}
export interface SocketData {}

// Global window extension for Fabric
declare global {
  interface Window {
    SpeechRecognition: any;
    webkitSpeechRecognition: any;
    mermaid: any;
  }
}

export type LessonPhase = 
  | 'planning'
  | 'intro' 
  | 'core'
  | 'practice'
  | 'closing'
  | 'freeform';

export interface LessonPlan {
  id: string;
  subject: string;
  topic: string;
  gradeLevel: string;
  phase: LessonPhase;
  plannedSteps: LessonStep[];
  completedSteps: string[];
  createdAt: number;
}

export interface LessonStep {
  id: string;
  phase: LessonPhase;
  title: string;
  contentType: 'mindmap' | 'flowchart' | 'timeline' | 'comparison' | 'text' | 'quiz' | 'document';
  status: 'planned' | 'created' | 'skipped';
  canvasObjectIds: string[];
  suggestion: string;
}

export interface MindmapNodeRecord {
  text: string;
  style: 'MAIN_TOPIC' | 'SUBTOPIC' | 'DETAIL' | 'HIGHLIGHT';
  parentNodeText: string | null;
  canvasObjectId: string;
  x: number;
  y: number;
}

export interface TelemetryRecord {
  id: string;
  timestamp: string;
  timestampLocal: string;
  sessionId: string;
  endpoint: string;
  provider: 'vertex' | 'gemini' | 'ollama' | 'unknown';
  model: string;
  prompt: string;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  thinkingTokens: number;
  costUsd: number;
  costIdr: number;
  latencyMs: number;
  status: 'success' | 'error';
  errorCode?: string;
  errorMessage?: string;
  actionsCount: number;
  actionsSummary: string;
  responseTextSnippet: string;
  userRating?: 'good' | 'bad' | 'neutral' | null;
  userFeedback?: string | null;
  canvasObjectsCount?: number;
  domElementsCount?: number;
  sheetSyncStatus: 'synced' | 'pending' | 'failed' | 'disabled';
}

export interface TelemetrySummary {
  totalRequests: number;
  totalPromptTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  totalCostUsd: number;
  totalCostIdr: number;
  avgLatencyMs: number;
  successRate: number;
  providerCounts: Record<string, number>;
  modelCounts: Record<string, number>;
  syncedToSheetCount: number;
  pendingSheetCount: number;
}

export interface TelemetryConfig {
  googleSheetId?: string;
  googleSheetName?: string;
  googleSheetWebhookUrl?: string;
  autoSync: boolean;
}

