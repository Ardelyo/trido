import React, { useCallback } from 'react';
import { useStore } from '../store';
import { getFabric } from '../utils/fabricRuntime';
import { AiServiceError, buildHistory, generateActions, generateStream, isStreamingEnabled } from '../services/aiService';
import type { GenerateParams } from '../services/aiService';
import { Point, CanvasObjectData, AgentAction, LessonPlan, AiTransaction } from '../types';
import { observeBoard, collectWidgetProbes, buildObservationPayload } from '../utils/boardObserver';
import {
  SELF_CORRECT_INTENT,
  SELF_CORRECT_MAX_ITERATIONS,
  SELF_CORRECT_SETTLE_MS,
  SELF_CORRECT_STATUS_TEXT,
  SELF_CORRECT_WAIT_MAX_MS,
  buildSelfCorrectPrompt,
  decideSelfCorrect,
  isSelfCorrectEnabled,
  waitForIdle
} from '../utils/selfCorrectPolicy';
import { CALCULATOR_TEMPLATE, TIMER_TEMPLATE } from '../services/componentTemplates';
import { createLogger } from '../utils/logger';
import { sounds } from '../utils/sounds';
import { layoutMindmap, expandMindmapNodes, findMatchingMindmapNode, NODE_STYLE_CONFIG, MindmapInputNode, MindmapLayoutNode } from '../utils/mindmapLayout';
import { sanitizeMermaidCode, cleanMermaidNodeLabel } from '../utils/mermaidSanitizer';
import { describeComponentForAI } from '../utils/boardEdit';

const logger = createLogger('gemini-brain');

// Global request lock to prevent overlapping calls across instances
let isProcessingGlobal = false;

// The board-repair run that is waiting for / sending its corrective request (at most one at a time).
let activeSelfCorrect: { ctl: AbortController; stop: () => void } | null = null;
const cancelActiveSelfCorrect = () => {
  const run = activeSelfCorrect;
  activeSelfCorrect = null;
  if (!run) return;
  run.ctl.abort();
  run.stop();
  if (useStore.getState().currentTaskAbortController === run.ctl) useStore.getState().setTaskAbortController(null);
};

// ============================================================================
// SYNTHESIZED FALLBACK TEXT (tidak bergantung pada model)
// ============================================================================
const synthesizeFallbackResponse = (
  functionCalls: any[],
  lessonPlan: LessonPlan | null
): string => {
  if (functionCalls.length === 0) {
    return 'Baik, ada yang bisa saya bantu?';
  }

  const toolNames = functionCalls.map(c => c.name);
  const mindmapCount = functionCalls.filter(c => c.name === 'add_mindmap_node').length;
  const hasQuiz = functionCalls.some(c => 
    c.name === 'add_component' && 
    String(c.args?.componentType || '').startsWith('QUIZ')
  );
  const hasDocument = functionCalls.some(c => 
    c.name === 'add_component' && 
    ['DOCUMENT_PAGE', 'MARKDOWN_NOTE'].includes(c.args?.componentType)
  );
  const hasApp = toolNames.includes('add_interactive_app');
  const topic = lessonPlan?.topic || '';

  if (mindmapCount > 0) {
    return `Peta konsep${topic ? ` ${topic}` : ''} sudah ${mindmapCount > 3 ? 'dibuat' : 'diperbarui'} dengan ${mindmapCount} elemen. Ketik "lanjut" untuk materi berikutnya, atau minta detail tambahan pada bagian tertentu.`;
  }
  if (hasQuiz) {
    return `Soal latihan${topic ? ` tentang ${topic}` : ''} sudah siap di papan! Beri waktu murid mengerjakan, lalu kita bahas bersama.`;
  }
  if (hasDocument) {
    return `Materi${topic ? ` ${topic}` : ''} sudah saya siapkan di papan. Mau saya tambahkan quiz untuk latihan?`;
  }
  if (hasApp) {
    return 'Aplikasi interaktif sudah ditambahkan ke papan. Coba klik dan jelajahi bersama murid.';
  }
  return 'Sudah selesai dikerjakan di papan!';
};

// ============================================================================
// JEV SYSTEM 1 REFLEX CLASSIFIER (<15ms INSTANT DECISION ENGINE)
// ============================================================================
export interface JevReflexResult {
  handled: boolean;
  message?: string;
  actionTaken?: string;
  lockIntent?: 'modification' | 'creation' | 'question';
  targetObjectId?: string;
}

/**
 * Normalizes Indonesian and English spoken number words into digits
 * so Voice Mode transcripts ("sepuluh menit", "lima belas soal") match numeric rules.
 */
export function normalizeSpokenNumbers(input: string): string {
  const multiWordMap: Array<[RegExp, string]> = [
    [/\bdua\s+puluh\s+lima\b/gi, '25'],
    [/\btiga\s+puluh\s+lima\b/gi, '35'],
    [/\bempat\s+puluh\s+lima\b/gi, '45'],
    [/\blima\s+belas\b/gi, '15'],
    [/\bdua\s+belas\b/gi, '12'],
    [/\btiga\s+belas\b/gi, '13'],
    [/\bempat\s+belas\b/gi, '14'],
    [/\benam\s+belas\b/gi, '16'],
    [/\btujuh\s+belas\b/gi, '17'],
    [/\bdelapan\s+belas\b/gi, '18'],
    [/\bsembilan\s+belas\b/gi, '19'],
    [/\bdua\s+puluh\b/gi, '20'],
    [/\btiga\s+puluh\b/gi, '30'],
    [/\bempat\s+puluh\b/gi, '40'],
    [/\blima\s+puluh\b/gi, '50'],
    [/\benam\s+puluh\b/gi, '60'],
    [/\btwenty[\s-]+five\b/gi, '25'],
  ];
  const singleWordMap: Array<[RegExp, string]> = [
    [/\bsebelas\b/gi, '11'],
    [/\bsepuluh\b/gi, '10'],
    [/\bsembilan\b/gi, '9'],
    [/\bdelapan\b/gi, '8'],
    [/\btujuh\b/gi, '7'],
    [/\benam\b/gi, '6'],
    [/\blima\b/gi, '5'],
    [/\bempat\b/gi, '4'],
    [/\btiga\b/gi, '3'],
    [/\bdua\b/gi, '2'],
    [/\bsatu\b/gi, '1'],
    [/\bthirty\b/gi, '30'],
    [/\btwenty\b/gi, '20'],
    [/\bfifteen\b/gi, '15'],
    [/\bten\b/gi, '10'],
    [/\bfive\b/gi, '5'],
    [/\bfour\b/gi, '4'],
    [/\bthree\b/gi, '3'],
    [/\btwo\b/gi, '2'],
    [/\bone\b/gi, '1'],
  ];
  let out = input;
  for (const [pattern, replacement] of multiWordMap) {
    out = out.replace(pattern, replacement);
  }
  for (const [pattern, replacement] of singleWordMap) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

/**
 * Strips polite/conversational prefixes and wake words so both Voice Mode and Chat Mode
 * match reflex and intent rules accurately.
 */
export function stripConversationalPrefix(input: string): string {
  return input
    .trim()
    .replace(/^(?:(?:hai|halo|hey|ok|oke|permisi|pak|bu)\s+)?(?:trido[,.!?\s]+)?(?:(?:tolong|coba|bisa|mohon|please|can\s+you|could\s+you|bantu(?:\s+saya)?)\s+)+/i, '')
    .replace(/^(?:hai|halo|hey|ok|oke)\s+trido[,.!?\s]*/i, '')
    .replace(/^trido[,.!?\s]+/i, '')
    .trim();
}

export function evaluateJevSystemOne(
  prompt: string,
  storeState: any,
  canvas: any
): JevReflexResult {
  const rawNorm = normalizeSpokenNumbers(prompt.toLowerCase().trim());
  const norm = stripConversationalPrefix(rawNorm);

  // 1. Instant Reflex Handlers (<15ms, zero LLM roundtrip)
  const timerOpenMatch = norm.match(/^(buka|tampilkan|nyalakan|pasang|mulai|start|show|open|set)\s+(timer|penghitung waktu|stopwatch)(?:\s+(\d+)\s*(menit|mnt|min|minutes?|detik|sec|seconds?))?/i);
  if (timerOpenMatch) {
    const amount = timerOpenMatch[3] ? parseInt(timerOpenMatch[3], 10) : null;
    const unit = (timerOpenMatch[4] || 'menit').toLowerCase();
    if (amount && amount > 0 && typeof storeState.updateDomElement === 'function') {
      const seconds = unit.startsWith('det') || unit.startsWith('sec') ? amount : amount * 60;
      const existingTimers = Object.values(storeState.domElements || {}).filter((el: any) => el.componentType === 'TIMER') as any[];
      if (existingTimers.length > 0) {
        const lastTimer = existingTimers[existingTimers.length - 1];
        storeState.updateDomElement(lastTimer.id, { config: { ...lastTimer.config, seconds, mode: 'TIMER' } });
      } else {
        const id = `timer_${Date.now()}`;
        storeState.updateDomElement(id, {
          id,
          html: '<div>Timer</div>',
          componentType: 'TIMER',
          config: { seconds, mode: 'TIMER' },
          x: 960,
          y: 540,
          width: 320,
          height: 380,
          scaleX: 1,
          scaleY: 1,
          rotation: 0,
          zIndex: 15
        });
      }
    }
    if (!storeState.isTimerOpen && typeof storeState.toggleTimer === 'function') storeState.toggleTimer();
    return { handled: true, actionTaken: 'TOGGLE_TIMER', message: '⏱️ Timer telah dibuka seketika oleh Jev-1.' };
  }
  if (/^(tutup|close|sembunyikan|hide)\s+(timer|stopwatch)/i.test(norm)) {
    if (storeState.isTimerOpen) storeState.toggleTimer();
    return { handled: true, actionTaken: 'CLOSE_TIMER', message: '⏱️ Timer telah ditutup.' };
  }
  if (/^(buka|tampilkan|hitung|open)\s+(kalkulator|calculator)/i.test(norm)) {
    if (!storeState.isCalculatorOpen) storeState.toggleCalculator();
    return { handled: true, actionTaken: 'TOGGLE_CALCULATOR', message: '🧮 Kalkulator telah dibuka oleh Jev-1.' };
  }
  if (/^(tutup|close)\s+(kalkulator|calculator)/i.test(norm)) {
    if (storeState.isCalculatorOpen) storeState.toggleCalculator();
    return { handled: true, actionTaken: 'CLOSE_CALCULATOR', message: '🧮 Kalkulator ditutup.' };
  }
  if (/^(buka|tampilkan|open)\s+(catatan|notes|note)$/i.test(norm)) {
    if (!storeState.isNotesOpen) storeState.toggleNotes();
    return { handled: true, actionTaken: 'TOGGLE_NOTES', message: '📝 Catatan dibuka seketika.' };
  }
  if (/^(buka|tampilkan|open)\s+(absensi|presensi|kehadiran|roster)/i.test(norm)) {
    if (!storeState.isAttendanceOpen) storeState.toggleAttendance();
    return { handled: true, actionTaken: 'TOGGLE_ATTENDANCE', message: '📋 Daftar presensi dibuka oleh Jev-1.' };
  }
  if (/^(buka|tampilkan|open)\s+(todo|daftar tugas|agenda)/i.test(norm)) {
    if (!storeState.isTodoListOpen) storeState.toggleTodoList();
    return { handled: true, actionTaken: 'TOGGLE_TODOLIST', message: '✅ Agenda kelas dibuka.' };
  }
  if (/^(buka|putar|spin|roll|acak)\s+(roda|spin wheel|wheel|roda keberuntungan|giliran)/i.test(norm)) {
    storeState.toggleSpinWheel();
    return { handled: true, actionTaken: 'TOGGLE_SPIN_WHEEL', message: '🎡 Roda acak siswa dibuka oleh Jev-1.' };
  }
  if (/^(buka|tampilkan|open)\s+(papan skor|scoreboard|skor)/i.test(norm)) {
    storeState.toggleScoreboard();
    return { handled: true, actionTaken: 'TOGGLE_SCOREBOARD', message: '🏆 Papan skor dibuka.' };
  }
  if (/^(buka|tampilkan|open)\s+(tabel periodik|periodic table)/i.test(norm)) {
    if (typeof storeState.togglePeriodicTable === 'function' && !storeState.isPeriodicTableOpen) {
      storeState.togglePeriodicTable();
    }
    return { handled: true, actionTaken: 'TOGGLE_PERIODIC_TABLE', message: '🧪 Tabel Periodik dibuka oleh Jev-1.' };
  }
  if (/^(buka|tampilkan|open)\s+(konversi satuan|unit converter)/i.test(norm)) {
    if (typeof storeState.toggleUnitConverter === 'function' && !storeState.isUnitConverterOpen) {
      storeState.toggleUnitConverter();
    }
    return { handled: true, actionTaken: 'TOGGLE_UNIT_CONVERTER', message: '📏 Konversi Satuan dibuka oleh Jev-1.' };
  }
  if (/^(tambah halaman|halaman baru|buat halaman baru|add page|new page)$/i.test(norm)) {
    if (typeof storeState.addPage === 'function') storeState.addPage();
    return { handled: true, actionTaken: 'ADD_PAGE', message: '📄 Halaman baru telah ditambahkan.' };
  }
  if (/^(undo|batalkan|kembali)(?:\s+aksi(?:\s+terakhir|\s+tadi)?)?$/i.test(norm)) {
    if (typeof storeState.undoCanvas === 'function') storeState.undoCanvas();
    else if (typeof (window as any).__tridoUndo === 'function') (window as any).__tridoUndo();
    return { handled: true, actionTaken: 'UNDO', message: '↩️ Aksi terakhir dibatalkan oleh Jev-1.' };
  }
  if (/^(redo|ulangi)(?:\s+aksi(?:\s+terakhir|\s+tadi)?)?$/i.test(norm)) {
    if (typeof storeState.redoCanvas === 'function') storeState.redoCanvas();
    else if (typeof (window as any).__tridoRedo === 'function') (window as any).__tridoRedo();
    return { handled: true, actionTaken: 'REDO', message: '↪️ Aksi diulangi oleh Jev-1.' };
  }
  if (/^(zoom in|perbesar|zoom dekat)(?:\s+kanvas|\s+layar|\s+tampilan)?$/i.test(norm)) {
    if (canvas) {
      canvas.setZoom(Math.min(canvas.getZoom() * 1.25, 4));
      canvas.requestRenderAll();
    }
    return { handled: true, actionTaken: 'ZOOM_IN', message: '🔍 Zoom diperbesar oleh Jev-1.' };
  }
  if (/^(zoom out|perkecil|zoom jauh)(?:\s+kanvas|\s+layar|\s+tampilan)?$/i.test(norm)) {
    if (canvas) {
      canvas.setZoom(Math.max(canvas.getZoom() * 0.8, 0.2));
      canvas.requestRenderAll();
    }
    return { handled: true, actionTaken: 'ZOOM_OUT', message: '🔍 Zoom diperkecil oleh Jev-1.' };
  }
  if (/^(reset zoom|fit view|pusatkan|reset kanvas|pusatkan layar|reset kamera)$/i.test(norm)) {
    if (canvas) {
      canvas.setViewportTransform([1, 0, 0, 1, 0, 0]);
      canvas.requestRenderAll();
    }
    if (typeof storeState.setViewport === 'function') {
      storeState.setViewport(1, [1, 0, 0, 1, 0, 0]);
    }
    return { handled: true, actionTaken: 'RESET_ZOOM', message: '🎯 Tampilan kanvas dipusatkan oleh Jev-1.' };
  }

  // 2. In-Place Target Element Locking for System 2
  const isModification = /ubah|ganti|edit|tambah(?:kan)?\s+cabang|subtopik|perbarui|update|revisi|expand|modifikasi/i.test(norm);
  if (isModification) {
    const doms = storeState.domElements || {};
    const diagrams = Object.entries(doms).filter(([_, el]: any) => {
      const ct = (el.componentType || '').toLowerCase();
      return ct.includes('mermaid') || ct.includes('markmap');
    });
    const targetId = diagrams.length > 0 ? diagrams[diagrams.length - 1][0] : undefined;
    return {
      handled: false,
      lockIntent: 'modification',
      targetObjectId: targetId
    };
  }

  return { handled: false };
}

// ============================================================================
// TOOL CALL VALIDATION & AUTO-CORRECTION
// ============================================================================
interface ToolCallError {
  tool: string;
  error: string;
  suggestedFix?: any;
}

const validateAndFixToolCall = (call: any): { valid: boolean; fixed?: any; error?: string } => {
  const args = call.args || {};
  switch (call.name) {
    case 'render_mermaid':
      if (!args.code) {
        return {
          valid: false,
          error: 'Missing required code for render_mermaid',
          fixed: { ...args, code: 'mindmap\n  root((Peta Konsep))\n    Cabang 1\n    Cabang 2' }
        };
      }
      args.code = sanitizeMermaidCode(args.code, args.title || 'Peta Konsep');
      return { valid: true };

    case 'add_mindmap_node':
      if (!args.text) {
        return {
          valid: false,
          error: 'Missing required field: text',
          fixed: { ...args, text: 'Node baru' }
        };
      }
      // ✅ FIX: Match exactly what aiTools.ts defines
      const validStyles = ['MAIN_TOPIC', 'SUBTOPIC', 'DETAIL', 'HIGHLIGHT'];
      if (args.style && !validStyles.includes(args.style)) {
        return {
          valid: false,
          error: `Invalid style: ${args.style}`,
          fixed: { 
            ...args, 
            // Smart fallback based on whether it has a parent
            style: args.parentNodeText ? 'SUBTOPIC' : 'MAIN_TOPIC'
          }
        };
      }
      return { valid: true };

    case 'add_component':
      if (!args.componentType) {
        return {
          valid: false,
          error: 'Missing componentType',
          fixed: { ...args, componentType: 'MARKDOWN_NOTE' }
        };
      }
      if (args.configJson) {
        try {
          JSON.parse(args.configJson);
        } catch (_) {
          return {
            valid: false,
            error: 'Invalid configJson string',
            fixed: { ...args, configJson: '{}' }
          };
        }
      }
      return { valid: true };

    case 'modify_object':
      if (!args.objectId && !args.elementText) {
        return {
          valid: false,
          error: 'Missing objectId or elementText for modify_object',
          fixed: null
        };
      }
      const validActions = ['MOVE_TO_GRID', 'DELETE', 'UPDATE_TEXT', 'RESIZE', 'RESIZE_OBJECT', 'CHANGE_COLOR', 'CHANGE_STROKE'];
      if (!args.action || !validActions.includes(args.action)) {
        return {
          valid: false,
          error: `Invalid action: ${args.action}`,
          fixed: { ...args, action: 'MOVE_TO_GRID', value: 'CENTER' }
        };
      }
      return { valid: true };

    case 'add_interactive_app':
      if (!args.html && !args.js) {
        return {
          valid: false,
          error: 'Empty interactive app code',
          fixed: { ...args, html: '<h3>Aplikasi Kustom</h3>' }
        };
      }
      return { valid: true };

    case 'add_text_label':
      if (!args.text) {
        return {
          valid: false,
          error: 'Missing text in add_text_label',
          fixed: { ...args, text: 'Label' }
        };
      }
      return { valid: true };

    default:
      return { valid: true };
  }
};

export const classifyIntent = (prompt: string): 'question' | 'creation' | 'modification' | 'navigation' => {
  const cleaned = stripConversationalPrefix(normalizeSpokenNumbers(prompt));
  const navigationWords = /\b(pergi\s+ke|zoom|pan|navigasi|navigate|ke\s+halaman|pindah\s+(?:ke\s+)?halaman|halaman\s+baru|tambah\s+halaman|pusatkan\s+layar|reset\s+kamera|geser\s+(?:layar|kanvas))\b/i;
  const modificationWords = /\b(ubah|edit|hapus|delete|remove|pindah|move|update|perbarui|revisi|modifikasi|ganti|change|geser|drag|geserkan|pindahkan|reposition|align|expand)\b|tambah(?:kan)?\s+(?:cabang|subtopik|simpul|node)|lanjutkan\s+(?:peta\s+konsep|mindmap|diagram)/i;
  const creationWords = /\b(buat|buatkan|create|gambar|gambarkan|draw|tambah|tambahkan|add|tulis|tuliskan|write|bikin|generate|tarik|garis|panah|arrow|line|hubungkan|connect|shape|kotak|lingkaran|segitiga|mindmap|diagram|peta\s+konsep|tabel|rangkum|ringkas|susun|visual|kuis|quiz|simulasi)\b/i;
  const questionWords = /^(apa|apakah|bagaimana|mengapa|kenapa|kapan|siapa|dimana|berapa|what|how|why|when|who|where|jelaskan|terangkan|explain)\b/i;

  // 1. Prioritize explicit board/camera/page navigation commands (e.g. 'pindah halaman', 'geser layar')
  if (navigationWords.test(cleaned)) return 'navigation';
  // 2. Prioritize in-place modification when modification verbs are present (even if target nouns like 'mindmap' or 'kotak' are mentioned)
  if (modificationWords.test(cleaned)) return 'modification';
  // 3. Pure conceptual questions without explicit board artifact creation keywords
  if (questionWords.test(cleaned) && !creationWords.test(cleaned)) return 'question';
  // 4. Default / explicit artifact creation
  if (creationWords.test(cleaned)) return 'creation';
  if (questionWords.test(cleaned)) return 'question';
  return 'creation';
};

interface ParsedLesson {
  isLessonStart: boolean;
  subject?: string;
  topic?: string;
  gradeLevel?: string;
}

const detectLessonStart = (prompt: string): ParsedLesson => {
  const subjectMap: Record<string, string> = {
    'ipa': 'IPA', 'biologi': 'IPA Biologi', 'fisika': 'IPA Fisika',
    'kimia': 'IPA Kimia', 'matematika': 'Matematika', 'mtk': 'Matematika',
    'ips': 'IPS', 'sejarah': 'IPS Sejarah', 'geografi': 'IPS Geografi',
    'bahasa indonesia': 'Bahasa Indonesia', 'b.indo': 'Bahasa Indonesia',
    'bahasa inggris': 'Bahasa Inggris', 'english': 'Bahasa Inggris',
    'pkn': 'PKN', 'agama': 'Pendidikan Agama', 'seni': 'Seni Budaya',
    'penjaskes': 'PJOK', 'olahraga': 'PJOK'
  };
  
  // Unicode-aware word boundaries: "ipa" must not match inside "pipa", "ips" not inside "tips".
  const WB_BEFORE = '(?<![\\p{L}\\p{N}])';
  const WB_AFTER = '(?![\\p{L}\\p{N}])';
  const escapeRe = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const keyPattern = (key: string) => new RegExp(`${WB_BEFORE}${escapeRe(key)}${WB_AFTER}`, 'iu');
  const gradePattern = new RegExp(`kelas\\s*(\\d+[a-zA-Z]?)|grade\\s*(\\d+)|${WB_BEFORE}(?:sd|smp|sma)${WB_AFTER}`, 'iu');
  const lessonStartWords = /^(hari ini|materi|topik|belajar|ajar|teach|today|lesson about)/i;
  const subjectPattern = new RegExp(
    `${WB_BEFORE}(?:${Object.keys(subjectMap).map(escapeRe).join('|')})${WB_AFTER}`,
    'iu'
  );
  
  const hasLessonStart = lessonStartWords.test(prompt.trim());
  const hasSubject = subjectPattern.test(prompt);
  const gradeMatch = prompt.match(gradePattern);
  
  if (!hasLessonStart && !hasSubject) {
    return { isLessonStart: false };
  }
  
  // Extract subject
  let detectedSubject = 'Umum';
  for (const [key, value] of Object.entries(subjectMap)) {
    if (keyPattern(key).test(prompt)) {
      detectedSubject = value;
      break;
    }
  }
  
  // Extract grade
  let detectedGrade = '';
  if (gradeMatch) {
    detectedGrade = `Kelas ${gradeMatch[1] || gradeMatch[2] || ''}`.trim();
    if (keyPattern('sd').test(prompt)) detectedGrade += ' SD';
    if (keyPattern('smp').test(prompt)) detectedGrade += ' SMP';
    if (keyPattern('sma').test(prompt)) detectedGrade += ' SMA';
  }
  
  // Extract topic cleanly from the first line or sentence to prevent bloated topic strings
  const firstLineOrSentence = prompt.split(/[\n.?!]/)[0];
  let topic = firstLineOrSentence
    .replace(subjectPattern, '')
    .replace(gradePattern, '')
    .replace(lessonStartWords, '')
    .replace(/kelas|hari ini|materi|topik|untuk/gi, '')
    .trim();
  
  if (!topic || topic.length < 3) {
    topic = prompt.split('\n')[0].slice(0, 60).trim();
  } else if (topic.length > 70) {
    topic = topic.slice(0, 70).trim() + '...';
  }
  
  return {
    isLessonStart: true,
    subject: detectedSubject,
    topic: topic || 'Materi Pembelajaran',
    gradeLevel: detectedGrade || 'Tidak ditentukan'
  };
};


// ============================================================================
// TOOL CALL -> AGENT ACTION CONVERSION
// Incremental: works for one streamed call at a time and for a whole batch (same code path as before).
// ============================================================================
interface CallConverterOptions {
  tl: Point;
  br: Point;
  /** Hard cap on accepted calls per AI turn. */
  maxCalls: number;
}

interface CallConverter {
  /** Validates, caps, de-duplicates and converts ONE tool call; returns the actions that can run right away. */
  push(call: any): AgentAction[];
  /** Whole-turn actions (mindmap node groups, free connectors). Call once after the last `push`. */
  flush(): { paths: AgentAction[]; mindmap: AgentAction[] };
  /** Number of calls whose arguments had to be auto-corrected. */
  readonly correctedCount: number;
}

const createCallConverter = ({ tl, br, maxCalls }: CallConverterOptions): CallConverter => {
  // ── Viewport center (world coords) ─────────────────────────────────────
  const centerX = (tl.x + br.x) / 2;
  const centerY = (tl.y + br.y) / 2;
  let lastWorldPos = { x: centerX, y: centerY };

  const getGridPos = (gridPos?: string) => {
    if (!gridPos) return lastWorldPos;
    const vWidth = br.x - tl.x;
    const vHeight = br.y - tl.y;
    const gw = vWidth / 3, gh = vHeight / 3;
    let pt = { x: tl.x + vWidth / 2, y: tl.y + vHeight / 2 };
    if (gridPos.includes('TOP')) pt.y = tl.y + gh / 2;
    if (gridPos.includes('BOTTOM')) pt.y = tl.y + vHeight - gh / 2;
    if (gridPos.includes('LEFT')) pt.x = tl.x + gw / 2;
    if (gridPos.includes('RIGHT')) pt.x = tl.x + vWidth - gw / 2;
    lastWorldPos = pt;
    return pt;
  };

  const errors: ToolCallError[] = [];
  const seenSigs = new Set<string>();
  const mindmapCalls: any[] = [];
  const connectBuffer: any[] = [];
  let accepted = 0;
  let seq = 0;

  const convertOther = (call: any, index: number): AgentAction | null => {
        const args = (call.args || {}) as Record<string, any>;
        let actionType: AgentAction['type'] | null = null;
        let payload: any = {};

        if (call.name === 'draw_arrow_or_line') {
          actionType = 'DRAW_PATH';
          payload = {
            fromNodeText: args.fromText || args.fromNodeText,
            toNodeText: args.toText || args.toNodeText,
            fromX: args.fromX,
            fromY: args.fromY,
            toX: args.toX,
            toY: args.toY,
            direction: args.direction,
            lineStyle: args.lineStyle || 'ARROW_STRAIGHT',
            strokeColor: args.color || args.strokeColor || '#1550aa',
            isArrow: args.isArrow !== false
          };

        } else if (call.name === 'add_text_label') {
          actionType = 'WRITE_TEXT';
          const pos = getGridPos(args.gridPosition);
          let fontSize = 24;
          if (args.size === 'TITLE') fontSize = 48;
          if (args.size === 'SUBTITLE') fontSize = 32;
          payload = { text: args.text, x: pos.x, y: pos.y, fontSize, color: '#000000' };

        } else if (call.name === 'update_component') {
          actionType = 'EDIT_HTML';
          let parsedUpdateConfig: any = {};
          if (args.configJson) {
            try {
              parsedUpdateConfig = typeof args.configJson === 'string' ? JSON.parse(args.configJson) : args.configJson;
            } catch (_) {
              parsedUpdateConfig = {};
            }
          }
          if (parsedUpdateConfig?.code && typeof parsedUpdateConfig.code === 'string') {
            parsedUpdateConfig.code = sanitizeMermaidCode(parsedUpdateConfig.code, parsedUpdateConfig.title || args.componentTitle || 'Peta Konsep');
          }
          payload = {
            objectId: args.objectId || args.componentId,
            componentTitle: args.componentTitle,
            action: args.action || 'REPLACE',
            config: parsedUpdateConfig
          };

        } else if (call.name === 'edit_component') {
          actionType = 'EDIT_COMPONENT';
          payload = {
            objectId: args.objectId || args.componentId,
            componentTitle: args.componentTitle,
            operation: args.operation,
            blockId: args.blockId,
            afterBlockId: args.afterBlockId,
            target: args.target,
            parent: args.parent,
            text: args.text,
            index: args.index,
            itemIndex: args.itemIndex,
            value: args.value
          };

        } else if (call.name === 'update_mindmap_node') {
          actionType = 'MODIFY_PROPERTY';
          payload = {
            elementText: args.targetText,
            newText: args.newText,
            newStyle: args.newStyle,
            newParentNodeText: args.newParentNodeText,
            property: 'mindmap_node'
          };

        } else if (call.name === 'add_component') {
          actionType = 'RENDER_HTML';
          const pos = getGridPos(args.gridPosition);
          let html = `<div>${args.componentType}</div>`;
          let configObj: any = undefined;
          let pWidth = 450, pHeight = 400;
          let cType = args.componentType;

          if (args.configJson) {
            try {
              configObj = typeof args.configJson === 'string' ? JSON.parse(args.configJson) : args.configJson;
            } catch (e) {
              configObj = {};
            }
          }
          if (!configObj) {
            configObj = {
              title: args.title || 'Catatan Pelajaran',
              markdown: args.markdown || args.content || args.text || '',
              ...(args.questions ? { questions: args.questions } : {}),
              ...(args.seconds ? { seconds: args.seconds } : {})
            };
          }

          if (cType === 'DOCUMENT_PAGE' || cType === 'MARKDOWN_NOTE') {
            pWidth = 600; pHeight = 700;
          } else if (cType === 'QUIZ_MULTIPLE_CHOICE') {
            pWidth = 480; pHeight = 520;
            if (configObj?.questions && Array.isArray(configObj.questions) && configObj.questions.length > 1) {
              cType = 'QUIZ_APP';
              pWidth = 540; pHeight = 620;
            }
          } else if (cType === 'QUIZ_TRUE_FALSE') {
            pWidth = 440; pHeight = 380;
          } else if (cType === 'QUIZ_APP') {
            pWidth = 540; pHeight = 620;
          } else if (cType === 'CALCULATOR') {
            html = CALCULATOR_TEMPLATE; pWidth = 350; pHeight = 500;
          } else if (cType === 'TIMER') {
            html = TIMER_TEMPLATE(configObj?.seconds || 300); pWidth = 300; pHeight = 250;
          } else if (cType === 'ATTENDANCE' || cType === 'PRESENSI') {
            pWidth = 440; pHeight = 520;
          } else if (cType === 'TODOLIST') {
            pWidth = 380; pHeight = 480;
          } else if (cType === 'MARKMAP_MINDMAP' || cType === 'MERMAID_DIAGRAM') {
            pWidth = 680; pHeight = 540;
          }

          payload = { html, x: pos.x, y: pos.y, width: pWidth, height: pHeight, componentType: cType, config: configObj };

        } else if (call.name === 'render_markmap') {
          actionType = 'RENDER_HTML';
          const pos = getGridPos(args.gridPosition || 'CENTER');
          payload = {
            html: '<div>MARKMAP</div>',
            x: pos.x,
            y: pos.y,
            width: 720,
            height: 560,
            componentType: 'MARKMAP_MINDMAP',
            config: {
              title: args.title || 'Peta Konsep Markmap',
              markdown: args.markdown
            }
          };

        } else if (call.name === 'render_mermaid') {
          actionType = 'RENDER_HTML';
          const pos = getGridPos(args.gridPosition || 'CENTER');
          const safeMermaidCode = sanitizeMermaidCode(args.code, args.title || 'Diagram Mermaid');
          payload = {
            html: '<div>MERMAID</div>',
            x: pos.x,
            y: pos.y,
            width: 720,
            height: 560,
            componentType: 'MERMAID_DIAGRAM',
            config: { title: args.title || 'Diagram Mermaid', code: safeMermaidCode }
          };

        } else if (call.name === 'mark_attendance') {
          const doms = useStore.getState().domElements;
          const attendEntry = Object.entries(doms).find(([_, el]) => el.componentType === 'ATTENDANCE' || el.componentType === 'PRESENSI');
          if (attendEntry) {
            actionType = 'EDIT_HTML';
            const [id, el] = attendEntry;
            const students = Array.isArray(el.config?.students) ? [...el.config.students] : [];
            const idx = students.findIndex((s: any) => s.name?.toLowerCase().includes((args.studentName || '').toLowerCase()));
            if (idx >= 0) {
              students[idx] = { ...students[idx], status: args.status, note: args.note };
            } else {
              students.push({ id: `std_${Date.now()}`, name: args.studentName, status: args.status, note: args.note });
            }
            payload = { objectId: id, config: { ...el.config, students } };
          } else {
            actionType = 'RENDER_HTML';
            payload = {
              html: '<div>Presensi</div>',
              x: 960,
              y: 540,
              width: 380,
              height: 480,
              componentType: 'ATTENDANCE',
              config: {
                title: 'Presensi Kelas',
                students: [{ id: `std_${Date.now()}`, name: args.studentName, status: args.status, note: args.note }]
              }
            };
          }

        } else if (call.name === 'spin_wheel') {
          actionType = 'RENDER_HTML';
          payload = {
            html: '<div>Roda</div>',
            x: 960,
            y: 540,
            width: 440,
            height: 480,
            componentType: 'SPIN_WHEEL',
            config: { title: args.title || 'Roda Acak Siswa', items: args.items }
          };

        } else if (call.name === 'plot_math_function') {
          actionType = 'RENDER_HTML';
          payload = {
            html: '<div>Grafik</div>',
            x: 960,
            y: 540,
            width: 460,
            height: 440,
            componentType: 'MATH_GRAPH',
            config: { title: args.title || 'Grafik Matematika', type: args.type, a: args.a, b: args.b, c: args.c }
          };

        } else if (call.name === 'update_scoreboard') {
          const doms = useStore.getState().domElements;
          const scoreEntry = Object.entries(doms).find(([_, el]) => el.componentType === 'SCOREBOARD' || el.componentType === 'PAPAN_SKOR');
          if (scoreEntry) {
            actionType = 'EDIT_HTML';
            const [id, el] = scoreEntry;
            const teams = Array.isArray(el.config?.teams) ? [...el.config.teams] : [];
            const teamKey = String(args.teamName || '').toLowerCase().trim();
            const delta = Number(args.deltaScore) || 0;
            const idx = teams.findIndex((t: any) => teamKey && String(t.name || '').toLowerCase().includes(teamKey));
            if (idx >= 0) {
              teams[idx] = { ...teams[idx], score: (Number(teams[idx].score) || 0) + delta };
            } else if (teamKey) {
              // Unknown team: add it instead of silently dropping the update.
              teams.push({ name: String(args.teamName).trim(), score: Math.max(0, delta) });
            }
            payload = { objectId: id, config: { ...el.config, teams } };
          } else {
            actionType = 'RENDER_HTML';
            payload = {
              html: '<div>Skor</div>',
              x: 960,
              y: 540,
              width: 420,
              height: 380,
              componentType: 'SCOREBOARD',
              config: {
                title: 'Papan Skor Kelompok',
                teams: [{ name: args.teamName, score: Math.max(0, Number(args.deltaScore) || 0) }]
              }
            };
          }

        } else if (call.name === 'pan_camera') {
          actionType = 'PAN_CAMERA';
          payload = { objectId: args.targetObjectId, direction: args.direction };

        } else if (call.name === 'modify_object') {
          if (args.action === 'MOVE_TO_GRID') {
            actionType = 'DRAG_OBJECT';
            const pos = getGridPos(args.value);
            payload = { objectId: args.objectId, elementText: args.elementText, toX: pos.x, toY: pos.y };
          } else if (args.action === 'DELETE') {
            actionType = 'DELETE_OBJECT';
            payload = { objectId: args.objectId, elementText: args.elementText };
          } else if (args.action === 'UPDATE_TEXT') {
            actionType = 'MODIFY_PROPERTY';
            payload = { objectId: args.objectId, elementText: args.elementText, property: 'text', value: args.value };
          } else if (args.action === 'CHANGE_COLOR') {
            actionType = 'MODIFY_PROPERTY';
            payload = { objectId: args.objectId, elementText: args.elementText, property: 'fill', value: args.value };
          } else if (args.action === 'CHANGE_STROKE') {
            actionType = 'MODIFY_PROPERTY';
            payload = { objectId: args.objectId, elementText: args.elementText, property: 'stroke', value: args.value };
          } else if (args.action === 'RESIZE') {
            actionType = 'RESIZE_OBJECT';
            const parts = (args.value || '').split('x');
            payload = { objectId: args.objectId, elementText: args.elementText, width: Number(parts[0]) || 400, height: Number(parts[1]) || 300 };
          } else {
            actionType = 'MODIFY_PROPERTY';
            payload = { objectId: args.objectId, elementText: args.elementText, property: 'style', value: args.value };
          }

        } else if (call.name === 'relayout_mindmap') {
          actionType = 'RELAYOUT_MINDMAP';
          payload = {
            layoutType: args.layoutType || 'RADIAL',
            centerX: args.centerX || centerX,
            centerY: args.centerY || centerY
          };

        } else if (call.name === 'reorganize_canvas') {
          actionType = 'REORGANIZE_CANVAS';
          payload = { style: args.style || 'AUTO_UNTANGLE' };

        } else if (call.name === 'drag_element') {
          actionType = 'DRAG_OBJECT';
          payload = { objectId: args.objectId, elementText: args.elementText, toX: args.toX, toY: args.toY };

        } else if (call.name === 'drag_all_elements') {
          actionType = 'DRAG_ALL_ELEMENTS';
          payload = { deltaX: args.deltaX, deltaY: args.deltaY };

        } else if (call.name === 'click_element') {
          actionType = 'CLICK_ELEMENT';
          payload = { objectId: args.objectId, elementText: args.elementText, x: args.x, y: args.y };

        } else if (call.name === 'create_shape') {
          actionType = 'CREATE_SHAPE';
          payload = {
            shapeType: args.shapeType,
            x: args.x,
            y: args.y,
            width: args.width,
            height: args.height,
            fill: args.fill,
            stroke: args.stroke || args.strokeColor,
            strokeWidth: args.strokeWidth,
            text: args.text
          };

        } else if (call.name === 'add_interactive_app') {
          actionType = 'RENDER_HTML';
          const pos = getGridPos(args.gridPosition);
          payload = {
            html: '', x: pos.x, y: pos.y, width: 800, height: 600,
            componentType: 'INTERACTIVE_APP',
            config: { html: args.html || '', css: args.css || '', js: args.js || '', title: args.title || 'Interactive App' }
          };
        }


        if (!actionType) return null;
        return { id: `action_${Date.now()}_${index}`, type: actionType, payload, status: 'PENDING' };
  };

  return {
    push(rawCall: any): AgentAction[] {
      if (!rawCall) return [];
      let call = rawCall;

      // Stage 0: Validation & Auto-Correction
      const validation = validateAndFixToolCall(call);
      if (!validation.valid) {
        errors.push({ tool: call.name, error: validation.error!, suggestedFix: validation.fixed });
        logger.warn(`⚠️ AI tool call auto-corrected: ${call.name}`, {
          original: call.args,
          fixed: validation.fixed,
          reason: validation.error
        });
        if (validation.fixed) call = { ...call, args: validation.fixed };
      }

      // Stage 1: Hard cap on total calls (Break-The-Limit: 60 in experimental, 18 standard)
      if (accepted >= maxCalls) {
        logger.warn(`[Cap] Dropping call beyond ${maxCalls}: ${call.name}`);
        return [];
      }
      accepted++;

      // Stage 2: Deduplication
      const args = call.args || {};
      // Only byte-identical calls are duplicates. A coarser signature (name/text/gridPosition…) used to
      // collapse legitimate calls, e.g. two text-less create_shape calls at different x/y.
      let sig: string;
      try { sig = `${call.name}:${JSON.stringify(args)}`; } catch { sig = `${call.name}:${seq}`; }
      if (seenSigs.has(sig)) { logger.warn(`[Dedup] Skipped: ${sig}`); return []; }
      seenSigs.add(sig);

      // Stage 3: mindmap nodes / free connectors depend on the whole turn: buffer them
      if (call.name === 'add_mindmap_node') { mindmapCalls.push(call); return []; }
      if (call.name === 'connect_nodes') { connectBuffer.push(call); return []; }

      const action = convertOther(call, seq++);
      return action ? [action] : [];
    },

    flush() {
      const pathActions: AgentAction[] = [];
      const mindmapActions: AgentAction[] = [];

      // 🛑 HARD RULE: Jika ada mindmap, buang SEMUA connect_nodes
      // (koneksi mindmap sudah auto-generate dari parentNodeText)
      let connectCalls = connectBuffer.splice(0);
      if (mindmapCalls.length > 0 && connectCalls.length > 0) {
        logger.warn(`[Safety] Dropped ${connectCalls.length} connect_nodes calls (mindmap present, connections auto-generated)`);
        connectCalls = [];
      }

      // Validasi connect_nodes
      connectCalls = connectCalls.filter(c => {
        const from = (c.args?.fromNodeText || '').trim();
        const to = (c.args?.toNodeText || '').trim();
        const direction = c.args?.direction;
        const hasCoords = typeof c.args?.fromX === 'number' || typeof c.args?.toX === 'number';

        if (hasCoords || direction) return true;

        const garbageValues = ['MAIN_TOPIC', 'SUBTOPIC', 'DETAIL', 'HIGHLIGHT', 'root', '//root//'];
        if (garbageValues.includes(from.toUpperCase()) || garbageValues.includes(to.toUpperCase())) {
          logger.warn(`[Safety] Rejected placeholder connect_nodes call: "${from}" -> "${to}"`);
          return false;
        }
        return Boolean(from || to);
      });

      // ── Mind map via Mermaid Engine (Pure Interactive Diagram) ─────────────
      if (mindmapCalls.length > 0) {
        const rootCall = mindmapCalls.find(c => c.args.style === 'MAIN_TOPIC' || !c.args.parentNodeText) || mindmapCalls[0];
        const rootTitle = cleanMermaidNodeLabel(rootCall.args.text || 'Peta Konsep', 'Peta Konsep');

        let rawMermaid = `mindmap\n  root((${rootTitle}))\n`;
        const otherNodes = mindmapCalls.filter(c => c !== rootCall);

        for (const node of otherNodes) {
          const cleanText = cleanMermaidNodeLabel(node.args.text || 'Cabang', 'Cabang');
          const isDetail = node.args.style === 'DETAIL';
          rawMermaid += `${isDetail ? '      ' : '    '}${cleanText}\n`;
        }
        const mermaidCode = sanitizeMermaidCode(rawMermaid, rootTitle);
        mindmapCalls.length = 0;

        mindmapActions.push({
          id: `action_mermaid_mindmap_${Date.now()}`,
          type: 'RENDER_HTML',
          payload: {
            html: '<div>MERMAID</div>',
            x: centerX,
            y: centerY,
            width: 760,
            height: 580,
            componentType: 'MERMAID_DIAGRAM',
            config: {
              title: `Peta Konsep ${rootTitle}`,
              code: mermaidCode
            }
          },
          status: 'PENDING'
        });
      }

      // ── Freeform connect_nodes (non-mindmap) ───────────────────────────────
      connectCalls.forEach((call, idx) => {
        pathActions.push({
          id: `action_conn_free_${Date.now()}_${idx}`,
          type: 'DRAW_PATH',
          payload: {
            fromNodeText: call.args.fromNodeText,
            toNodeText: call.args.toNodeText,
            fromX: call.args.fromX,
            fromY: call.args.fromY,
            toX: call.args.toX,
            toY: call.args.toY,
            direction: call.args.direction,
            lineStyle: call.args.lineStyle || 'ARROW_STRAIGHT',
            strokeColor: call.args.strokeColor || '#1550aa',
            isArrow: call.args.isArrow !== false
          },
          status: 'PENDING'
        });
      });

      return { paths: pathActions, mindmap: mindmapActions };
    },

    get correctedCount() { return errors.length; }
  };
};


// ============================================================================
// BOARD CONTEXT / TURN HELPERS
// ============================================================================
interface BoardContext {
  tl: Point;
  br: Point;
  dataUrl: string;
  objectsJson: CanvasObjectData[];
}

/** Visible world rectangle + a compact description of the objects near it (and, optionally, a small PNG). */
const captureBoardContext = (canvas: any, domElements: Record<string, any>, withImage: boolean): BoardContext => {
  const vpt = [...canvas.viewportTransform];
  const width = canvas.width;
  const height = canvas.height;

  const fab = getFabric();
  const invVpt = fab.util.invertTransform(vpt);
  const tl = fab.util.transformPoint(new fab.Point(0, 0), invVpt);
  const br = fab.util.transformPoint(new fab.Point(width, height), invVpt);

  // 0.3x resolution — 40% fewer image tokens vs 0.5x, still sufficient for shape/text
  const dataUrl = withImage
    ? canvas.toDataURL({
        format: 'png',
        multiplier: 0.3,
        left: tl.x, top: tl.y,
        width: br.x - tl.x, height: br.y - tl.y
      })
    : '';

  const rawObjects = canvas.getObjects();
  const objectsJson: CanvasObjectData[] = rawObjects
    .map((obj: any) => {
      const inView = obj.left > tl.x - 500 && obj.left < br.x + 500 && obj.top > tl.y - 500 && obj.top < br.y + 500;
      if (!inView && rawObjects.length > 20) return null;

      const baseData: CanvasObjectData = {
        id: obj.id || `obj_${Math.random().toString(36).substr(2, 9)}`,
        type: obj.type,
        left: Math.round(obj.left || 0),
        top: Math.round(obj.top || 0),
        fill: typeof obj.fill === 'string' ? obj.fill : 'mixed',
        angle: Math.round(obj.angle || 0),
        width: Math.round(obj.width * (obj.scaleX || 1)),
        height: Math.round(obj.height * (obj.scaleY || 1)),
      };

      if (obj.isDomPlaceholder) {
        baseData.htmlContent = domElements[obj.id]?.html;
      } else if (obj.svgSource) {
        baseData.svgContent = obj.svgSource;
      } else if (obj.type === 'i-text' || obj.type === 'text' || obj.type === 'textbox') {
        baseData.textContent = obj.text;
      } else if (obj.type === 'group' && typeof obj.getObjects === 'function') {
        for (const inner of obj.getObjects()) {
          if ((inner.type === 'i-text' || inner.type === 'text' || inner.type === 'textbox') && inner.text) {
            baseData.textContent = inner.text;
            break;
          }
        }
      }
      return baseData;
    })
    .filter(Boolean);

  return { tl, br, dataUrl, objectsJson };
};

/** Defense-in-depth: if raw JSON or markdown JSON blocks leak into the model's text, strip them. */
const cleanModelText = (text: string | undefined): string => {
  let cleanMsg = text?.trim() || '';
  if (cleanMsg.startsWith('{') || cleanMsg.startsWith('```json') || cleanMsg.includes('"functionCalls"') || cleanMsg.includes('"textResponse"') || cleanMsg.includes('json\n') || cleanMsg.includes('Salin\n{')) {
    try {
      const jsonMatch = cleanMsg.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const innerMatch = jsonMatch[0].match(/"textResponse"\s*:\s*"([\s\S]*?)(?<!\\)"/);
        if (innerMatch && innerMatch[1]) {
          cleanMsg = innerMatch[1].replace(/\\n/g, '\n').replace(/\\"/g, '"');
        } else {
          cleanMsg = cleanMsg.replace(/```(?:json)?[\s\S]*?```/gi, '').replace(/\{[\s\S]*\}/g, '').replace(/json\s+Salin\s*/gi, '').trim();
        }
      }
    } catch (_) {}
  }
  return cleanMsg.trim();
};

/**
 * One user prompt = one undoable AI transaction, even though the action processor closes a transaction every time
 * its queue drains (which happens between streamed calls and during the self-correction turn). This keeps the
 * snapshot of the FIRST segment and folds later segments into it, so a single "Undo" reverts the whole prompt.
 */
const trackAiTurnTransaction = () => {
  let base: AiTransaction | null = null;
  let merging = false;
  const unsubscribe = useStore.subscribe((state: any, prev: any) => {
    if (merging) return;
    const tx: AiTransaction | null = state.aiTransaction;
    if (tx === prev?.aiTransaction) return;
    if (!tx) { base = null; return; }
    if (base && tx.generation === base.generation && tx.sessionId === base.sessionId && tx.pageIndex === base.pageIndex) {
      const merged: AiTransaction = {
        ...tx,
        id: base.id,
        actionCount: base.actionCount + tx.actionCount,
        notes: [...base.notes, ...tx.notes],
        failures: [...base.failures, ...tx.failures],
        snapshot: base.snapshot
      };
      merging = true;
      try { useStore.getState().setAiTransaction(merged); } finally { merging = false; }
      base = merged;
    } else {
      base = tx;
    }
  });
  return { notes: (): string[] => base?.notes ?? [], stop: unsubscribe };
};

const sleepUnlessAborted = (ms: number, signal: AbortSignal) =>
  new Promise<void>(resolve => {
    if (signal.aborted) return resolve();
    const t = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); resolve(); };
    signal.addEventListener('abort', onAbort, { once: true });
  });

const newStreamMessageId = () => `msg_stream_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

/** Attach an addressable outline (block ids / node names / item numbers) so the model can target edits precisely. */
const withComponentOutlines = (doms: Record<string, any>): Record<string, any> =>
  Object.fromEntries(Object.entries(doms || {}).map(([id, el]) => [id, { ...el, outline: describeComponentForAI(el) }]));

export const useGeminiBrain = () => {
  const setThinking = useStore((s) => s.setThinking);
  const addAction = useStore((s) => s.addAction);
  const addLog = useStore((s) => s.addLog);
  const addMessage = useStore((s) => s.addMessage);
  const setAgentMessage = useStore((s) => s.setAgentMessage);
  const isProcessingRef = React.useRef(false); // Ref Lock

  const processUserPrompt = useCallback(async (
    prompt: string,
    canvasRef: React.MutableRefObject<any>
  ) => {
    // Lock guard to prevent concurrent requests
    if (isProcessingGlobal || isProcessingRef.current) {
      addLog('Permintaan sebelumnya masih diproses, mohon tunggu.');
      addMessage({ 
        role: 'model', 
        text: 'Tunggu sebentar, saya masih menyelesaikan permintaan sebelumnya...' 
      });
      return;
    }

    isProcessingGlobal = true;
    isProcessingRef.current = true;
    // A new prompt supersedes a pending board repair of the previous one (and must not merge into its undo).
    cancelActiveSelfCorrect();
    let thinkingStarted = false;
    let txTracker: ReturnType<typeof trackAiTurnTransaction> | null = null;
    let startSelfCorrection: (() => void) | null = null;

    // Everything after the lock is taken lives in this try so the lock ALWAYS releases (B39).
    try {
    if (!canvasRef.current) {
      return;
    }
    const canvas = canvasRef.current;
    const storeState = useStore.getState();

    // ── JEV SYSTEM 1 REFLEX GATE (Instant Classifier <15ms) ───────────
    const isJevActive = storeState.experimentalConfig?.enabled && storeState.experimentalConfig?.jevModeEnabled !== false;
    let jevLockedTargetId: string | undefined = undefined;

    if (isJevActive) {
      const jevResult = evaluateJevSystemOne(prompt, storeState, canvas);
      if (jevResult.handled) {
        sounds.play('pop');
        const reply = jevResult.message || 'Perintah instan telah dijalankan.';
        addMessage({
          role: 'model',
          text: reply
        });
        setAgentMessage(reply);
        addLog(`⚡ Jev System 1 Reflex: ${jevResult.actionTaken} (<15ms)`);
        return;
      }
      if (jevResult.lockIntent === 'modification') {
        jevLockedTargetId = jevResult.targetObjectId;
      }
    }

    setThinking(true);
    thinkingStarted = true;
    sounds.play('thinking');
    addLog(`Pemindaian neural dimulai...`);

    const abortController = new AbortController();
    useStore.getState().setTaskAbortController(abortController);

    const lessonDetection = detectLessonStart(prompt);
    if (lessonDetection.isLessonStart) {
      // Do not restart (and wipe the progress of) a lesson that is already running for the same subject.
      const existingPlan = useStore.getState().lessonPlan;
      if (existingPlan && existingPlan.subject === lessonDetection.subject) {
        addLog(`📚 Lesson already active (${existingPlan.subject}); continuing.`);
      } else {
        storeState.startLesson(
          lessonDetection.subject!,
          lessonDetection.topic!,
          lessonDetection.gradeLevel!
        );
        addLog(`📚 Lesson started: ${lessonDetection.subject} - ${lessonDetection.topic}`);
      }
    }

      // --- 1/2. VIEWPORT + CONTEXT CAPTURE ---
      const { tl, br, dataUrl, objectsJson } = captureBoardContext(canvas, storeState.domElements, true);

      // --- 3. AI REQUEST ---
      const intent = classifyIntent(prompt);
      const currentStoreState = useStore.getState();
      const { lessonPlan, activeMindmapNodes, attachedDocument } = currentStoreState;

      // Build document context if user attached a document/PDF/file
      const docContextStr = attachedDocument ? `
[ATTACHED FILE/DOCUMENT: ${attachedDocument.name}]
[TYPE: ${attachedDocument.category.toUpperCase()} | SIZE: ${(attachedDocument.size / 1024).toFixed(1)} KB${attachedDocument.pageCount ? ` | PAGES: ${attachedDocument.pageCount}` : ''}${attachedDocument.wordCount ? ` | WORDS: ${attachedDocument.wordCount}` : ''}]
--- DOCUMENT CONTENT START ---
${attachedDocument.text.slice(0, 120000)}
--- DOCUMENT CONTENT END ---
NOTE: The user has attached this document. Use its factual details, structure, and text to fulfill their request (such as answering questions, generating whiteboard mindmaps, summaries, diagrams, or explanations).
` : '';

      // Build lesson context string
      const lessonContextStr = lessonPlan 
        ? `
LESSON CONTEXT:
- Subject: ${lessonPlan.subject}
- Topic: ${lessonPlan.topic}  
- Grade: ${lessonPlan.gradeLevel}
- Current Phase: ${lessonPlan.phase}
- Completed: ${lessonPlan.completedSteps.length} steps done
`
        : '';

      // Build existing mindmap context
      const mindmapContextStr = activeMindmapNodes.length > 0
        ? `
EXISTING MINDMAP NODES (DO NOT RECREATE THESE):
${activeMindmapNodes.map(n => 
  `- "${n.text}" (${n.style})${n.parentNodeText ? ` → child of "${n.parentNodeText}"` : ' → ROOT'}`
).join('\n')}

INSTRUCTIONS FOR CONTINUING / EXPANDING / MODIFYING MINDMAP:
- To EXPAND / CONTINUE this mindmap: call add_mindmap_node with text and parentNodeText set to the exact branch/node to extend.
- To MODIFY a node: call modify_object with elementText (e.g. UPDATE_TEXT, CHANGE_COLOR) or drag_element.
- To TIDY UP or REDESIGN layout: call relayout_mindmap.
- To CREATE NEW mindmap: previous mindmap nodes will be cleared first.
`
        : '';

      const isLongPrompt = prompt.length > 200 || prompt.includes('\n') || prompt.split(/\s+/).length > 30;
      const longPromptDirective = isLongPrompt ? `
[MULTI-STEP / LONG PROMPT DIRECTIVE]
The user provided a detailed, multi-step, or structured request.
1. Fulfill EVERY item, question, and visual requirement specified in the user message.
2. Do not stop after the first step or truncate output; deliver both complete textual explanation and all required visual tool calls.
3. Use clear markdown formatting with headings and bullet points.
` : '';

      const jevDirective = jevLockedTargetId ? `
[JEV SYSTEM 1 DECISION: IN-PLACE MUTATION ONLY]
Target Component ID: "${jevLockedTargetId}".
DO NOT create a new widget. Call update_component targeting "${jevLockedTargetId}" with the updated code.
` : '';

      const enrichedPrompt = `
${docContextStr}
${longPromptDirective}
${lessonContextStr}
${mindmapContextStr}
${jevDirective}
[USER INTENT: ${intent.toUpperCase()}]
[USER MESSAGE]: ${prompt}
`.trim();

      const forceTools = intent === 'creation' || intent === 'modification';

      const lessonContextObj = lessonPlan ? {
        subject: lessonPlan.subject,
        topic: lessonPlan.topic,
        gradeLevel: lessonPlan.gradeLevel,
        phase: lessonPlan.phase,
        existingMindmapNodes: activeMindmapNodes.map(n => n.text),
        completedSteps: lessonPlan.completedSteps
      } : undefined;

      const inputDocMedia = storeState.attachedDocument?.dataUrl || storeState.lastUploadedImage;

      const expConfig = storeState.experimentalConfig;
      const historyDepth = (expConfig?.enabled && expConfig?.breakTheLimitAi !== false) ? 20 : 8;
      // The user's current message is already in the store but is sent as `prompt`: exclude it from history
      // and start history on a user turn (no duplicated prompt / leading model turn).
      const history = buildHistory(storeState.messages, { currentPrompt: prompt, depth: historyDepth });

      const maxCalls = (expConfig?.enabled && expConfig?.breakTheLimitAi !== false) ? 60 : 18;
      const useStreaming = isStreamingEnabled();
      const selfCorrectOn = isSelfCorrectEnabled();

      // Ids that already existed: anything else on the board after the turn was made by this prompt.
      const startIds = new Set<string>([
        ...canvas.getObjects().map((o: any) => o?.id).filter(Boolean),
        ...Object.keys(storeState.domElements || {})
      ]);

      // One undo for the whole prompt (streamed segments + corrective turn).
      txTracker = trackAiTurnTransaction();

      // ── Streamed model message: created on first text/call, updated as deltas arrive ──────────
      let streamMsgId: string | null = null;
      let pendingText = '';
      let flushTimer: ReturnType<typeof setTimeout> | null = null;
      const writeStreamText = (text: string) => {
        if (!streamMsgId) {
          streamMsgId = newStreamMessageId();
          addMessage({ id: streamMsgId, role: 'model', text });
          return;
        }
        const id = streamMsgId;
        useStore.setState((state) => ({
          messages: state.messages.map(m => (m.id === id ? { ...m, text } : m))
        }));
      };
      const onStreamText = (fullText: string) => {
        pendingText = fullText;
        if (!streamMsgId) { writeStreamText(fullText); return; }
        // Coalesce token-sized deltas so the chat list re-renders at most ~25x/s.
        if (!flushTimer) {
          flushTimer = setTimeout(() => { flushTimer = null; writeStreamText(pendingText); }, 40);
        }
      };
      const cancelPendingFlush = () => { if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; } };

      let enqueuedCount = 0;
      const enqueue = (actions: AgentAction[]) => {
        for (const a of actions) { addAction(a); enqueuedCount++; }
      };

      interface ModelTurnResult {
        textResponse: string;
        functionCalls: any[];
        thought: string;
        telemetry?: any;
        model?: string;
        provider?: string;
        error?: AiServiceError;
        correctedCount: number;
      }

      /**
       * One request/response round trip. Streaming: each completed call is converted and enqueued immediately
       * (same conversion path as the batch mode). Non-streaming: everything is converted after the response.
       */
      const runModelTurn = async (
        params: GenerateParams,
        view: { tl: Point; br: Point },
        showMessage: boolean,
        ctl: AbortController = abortController
      ): Promise<ModelTurnResult> => {
        const converter = createCallConverter({ tl: view.tl, br: view.br, maxCalls });
        const isLive = () => !ctl.signal.aborted && useStore.getState().isThinking;
        const collected: any[] = [];
        let result: ModelTurnResult;

        if (useStreaming) {
          const res = await generateStream(params, {
            onText: (_delta, full) => { if (showMessage && isLive()) onStreamText(full); },
            onFunctionCall: (call) => {
              if (!isLive()) return;
              collected.push(call);
              if (showMessage && !streamMsgId) writeStreamText('Mengerjakan di papan…');
              enqueue(converter.push(call));
            }
          }, ctl.signal);
          if (isLive()) {
            const tail = converter.flush();
            enqueue([...tail.paths, ...tail.mindmap]);
          }
          result = {
            textResponse: res.textResponse, functionCalls: collected, thought: res.thought, telemetry: res.telemetry,
            model: res.model, provider: res.provider, error: res.error, correctedCount: converter.correctedCount
          };
        } else {
          const data = await generateActions(params, ctl.signal);
          const calls: any[] = Array.isArray(data?.functionCalls) ? data.functionCalls : [];
          result = {
            textResponse: data?.textResponse || '', functionCalls: calls, thought: data?.thought || '', telemetry: data?.telemetry,
            model: data?.model, provider: data?.provider, correctedCount: 0
          };
          if (isLive()) {
            if (showMessage) {
              // The message is published before the actions run (same order as before streaming existed).
              const msg = cleanModelText(result.textResponse) || synthesizeFallbackResponse(calls, storeState.lessonPlan);
              const tele = result.telemetry;
              streamMsgId = newStreamMessageId();
              addMessage({
                id: streamMsgId,
                role: 'model',
                text: msg,
                telemetryId: tele?.id,
                tokens: tele?.totalTokens,
                latencyMs: tele?.latencyMs,
                costIdr: tele?.costIdr,
                model: tele?.model || data?.model || storeState.selectedOllamaModel || storeState.selectedGeminiModel || storeState.selectedVertexModel,
                provider: tele?.provider || data?.provider || storeState.aiPreference
              });
              setAgentMessage(msg);
            }
            const others: AgentAction[] = [];
            for (const call of calls) others.push(...converter.push(call));
            const tail = converter.flush();
            // Same order as before: connectors, then the mindmap, then everything else.
            enqueue([...tail.paths, ...tail.mindmap, ...others]);
            result.correctedCount = converter.correctedCount;
          }
        }
        return result;
      };

      const wasAborted = () => abortController.signal.aborted || !useStore.getState().isThinking;

      // --- 3b. PRIMARY TURN ---
      const primary = await runModelTurn(
        {
          prompt: enrichedPrompt,
          canvasImageBase64: dataUrl,
          canvasObjects: objectsJson,
          viewport: { width: br.x - tl.x, height: br.y - tl.y },
          highResInputImage: inputDocMedia,
          history,
          pageContext: { current: storeState.currentPageIndex, total: storeState.pages.length },
          domElements: withComponentOutlines(storeState.domElements),
          intent,
          forceTools,
          lessonContext: lessonContextObj
        },
        { tl, br },
        true
      );
      cancelPendingFlush();

      // Check if user clicked cancel during network generation
      if (wasAborted()) {
        logger.info('[GeminiBrain] Task was aborted by user during AI generation. Halting pipeline.');
        return;
      }

      if (primary.thought) addLog(`AI Thoughts: ${primary.thought}`);
      useStore.getState().setAttachedDocument(null);
      useStore.getState().setLastUploadedImage(null);
      if (primary.correctedCount > 0) addLog(`Auto-corrected ${primary.correctedCount} AI argument errors.`);
      if (primary.error) addLog(`Respons AI terputus sebagian: ${primary.error.message}`);

      const finalMsg = cleanModelText(primary.textResponse) || synthesizeFallbackResponse(primary.functionCalls, storeState.lessonPlan);
      if (useStreaming) {
        // Replace the streamed text with the server's cleaned final text and attach usage metadata.
        const tele = primary.telemetry;
        const meta = {
          text: finalMsg,
          telemetryId: tele?.id,
          tokens: tele?.totalTokens,
          latencyMs: tele?.latencyMs,
          costIdr: tele?.costIdr,
          model: tele?.model || primary.model || storeState.selectedOllamaModel || storeState.selectedGeminiModel || storeState.selectedVertexModel,
          provider: tele?.provider || primary.provider || storeState.aiPreference
        };
        if (streamMsgId) {
          const id = streamMsgId;
          useStore.setState((state) => ({
            messages: state.messages.map(m => (m.id === id ? { ...m, ...meta } : m))
          }));
        } else {
          streamMsgId = newStreamMessageId();
          addMessage({ id: streamMsgId, role: 'model', ...meta });
        }
        setAgentMessage(finalMsg);
      }
      const answerMsgId = streamMsgId as string | null;

      // --- 4. SELF-CORRECTION (board feedback) ---
      // Runs AFTER this prompt released the AI lock (so the chat is not blocked while the actions play): it waits
      // for the actions to finish, measures the board and, if the AI left overlapping / clipped / off-screen content,
      // sends up to SELF_CORRECT_MAX_ITERATIONS short layout-only requests. See startSelfCorrection below.
      if (selfCorrectOn && enqueuedCount > 0 && intent !== 'question') {
        const boardGeneration = useStore.getState().boardGeneration;
        const pageIndex = useStore.getState().currentPageIndex;
        const tracker = txTracker;
        txTracker = null; // ownership moves to the self-correction run (it stops the tracker when done)

        startSelfCorrection = () => {
          const ctl = new AbortController();
          cancelActiveSelfCorrect();
          activeSelfCorrect = { ctl, stop: () => tracker?.stop() };
          // The Cancel button aborts whatever controller is registered: this one while we wait / repair.
          useStore.getState().setTaskAbortController(ctl);

          const sameBoard = () => {
            const st = useStore.getState();
            return st.boardGeneration === boardGeneration && st.currentPageIndex === pageIndex;
          };
          const stopped = () => ctl.signal.aborted || !sameBoard();

          void (async () => {
            let iteration = 0;
            let previousSignature: string | null = null;
            try {
              while (iteration < SELF_CORRECT_MAX_ITERATIONS && !stopped()) {
                const settled = await waitForIdle(
                  () => { const s = useStore.getState(); return s.actionQueue.length === 0 && !s.isActing; },
                  (listener) => useStore.subscribe(listener as any),
                  { maxMs: SELF_CORRECT_WAIT_MAX_MS, signal: ctl.signal }
                );
                if (settled !== 'idle') { if (settled === 'timeout') addLog('Self-correct dilewati (papan masih bekerja).'); break; }
                // Let async widgets (Mermaid / Markmap) paint before we look at them.
                await sleepUnlessAborted(SELF_CORRECT_SETTLE_MS, ctl.signal);
                if (stopped()) break;

                const st = useStore.getState();
                const fresh = captureBoardContext(canvas, st.domElements, false);
                const newIds = new Set<string>();
                for (const o of canvas.getObjects()) if (o?.id && !startIds.has(o.id)) newIds.add(o.id);
                for (const id of Object.keys(st.domElements || {})) if (!startIds.has(id)) newIds.add(id);

                const viewRect = { left: fresh.tl.x, top: fresh.tl.y, width: fresh.br.x - fresh.tl.x, height: fresh.br.y - fresh.tl.y };
                const observation = observeBoard(canvas, st.domElements, viewRect, {
                  focusIds: newIds,
                  probes: collectWidgetProbes(Object.keys(st.domElements || {}))
                });
                const decision = decideSelfCorrect({
                  enabled: isSelfCorrectEnabled(),
                  aborted: stopped(),
                  iteration,
                  newItemCount: newIds.size,
                  issues: observation.issues,
                  previousSignature,
                  userIntent: intent
                });
                if (!decision.run) {
                  if (decision.reason !== 'no_actionable_issues' && decision.reason !== 'no_new_content') {
                    addLog(`Self-correct berhenti: ${decision.reason}`);
                  }
                  break;
                }

                // Another request (a new user prompt) owns the AI: never run two at once.
                if (isProcessingGlobal || isProcessingRef.current) break;
                isProcessingGlobal = true;
                previousSignature = decision.signature;
                iteration++;
                addLog(`Self-correct ${iteration}/${SELF_CORRECT_MAX_ITERATIONS}: ${decision.actionable.map(i => `${i.kind}(${i.ids.join(',')})`).join('; ')}`);
                setThinking(true);
                setAgentMessage(SELF_CORRECT_STATUS_TEXT);
                try {
                  await runModelTurn(
                    {
                      prompt: buildSelfCorrectPrompt(),
                      canvasImageBase64: '',
                      canvasObjects: fresh.objectsJson,
                      viewport: { width: viewRect.width, height: viewRect.height },
                      highResInputImage: null,
                      history: [],
                      pageContext: { current: st.currentPageIndex, total: st.pages.length },
                      domElements: withComponentOutlines(st.domElements),
                      intent: SELF_CORRECT_INTENT,
                      forceTools: true,
                      boardObservation: buildObservationPayload(observation, viewRect, decision.actionable)
                    },
                    { tl: fresh.tl, br: fresh.br },
                    false,
                    ctl
                  );
                } finally {
                  cancelPendingFlush();
                  isProcessingGlobal = false;
                  if (!ctl.signal.aborted) setThinking(false);
                }
              }
            } catch (e: any) {
              // A failed repair must never turn a successful answer into an error.
              if (e?.name !== 'AbortError' && !ctl.signal.aborted) logger.warn('[GeminiBrain] Self-correct request failed', e);
            } finally {
              if (!ctl.signal.aborted) {
                // Everything the prompt did, as one list of chips on the answer.
                const allNotes = tracker?.notes() ?? [];
                if (answerMsgId && allNotes.length > 0) {
                  useStore.setState((state) => ({
                    messages: state.messages.map(m => (m.id === answerMsgId ? { ...m, edits: allNotes } : m))
                  }));
                }
                if (useStore.getState().agentMessage === SELF_CORRECT_STATUS_TEXT) setAgentMessage(finalMsg);
              }
              tracker?.stop();
              if (activeSelfCorrect?.ctl === ctl) activeSelfCorrect = null;
              if (useStore.getState().currentTaskAbortController === ctl) useStore.getState().setTaskAbortController(null);
            }
          })();
        };
      }
    } catch (error: any) {
      if (error?.name === 'AbortError' || error?.message?.includes('dibatalkan') || (thinkingStarted && !useStore.getState().isThinking)) {
        logger.info('[GeminiBrain] Task was aborted cleanly by user. Suppressing error alerts.');
        return;
      }

      logger.error('Failed to process prompt', error);

      let errorMsg = 'Sinkronisasi kognitif gagal. Coba lagi atau periksa koneksi AI.';
      if (error instanceof AiServiceError) {
        errorMsg = error.message;
      } else if (error.message?.includes('Ollama Error')) {
        errorMsg = `Kesalahan AI Lokal: ${error.message.replace('Ollama Error: ', '')}`;
        if (error.message.includes('memory')) errorMsg += ' (Sistem kehabisan RAM)';
      }

      addMessage({ role: 'model', text: errorMsg });
      addLog(`AI error: ${errorMsg}`);
      setAgentMessage(errorMsg);
    } finally {
      txTracker?.stop();
      useStore.getState().setTaskAbortController(null);
      setThinking(false);
      sounds.stop('thinking');
      isProcessingGlobal = false;
      isProcessingRef.current = false;
      // Board feedback loop: starts only once the lock is free, and only for a prompt that completed normally.
      if (startSelfCorrection) startSelfCorrection();
    }
  }, [setThinking, addAction, addLog, addMessage, setAgentMessage]);

  return { processUserPrompt, isProcessing: () => isProcessingGlobal || isProcessingRef.current };
};
