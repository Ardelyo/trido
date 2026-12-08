import crypto from 'crypto';
import type { QuizParticipant, QuizResultsPayload } from '../types';
import { canonicalAnswerKey, isAnswerCorrect, type QuizAnswerValue, type QuizQuestionSpec } from './quizModel';

/** In-memory quiz state of ONE room (participants, answers, lock/reveal flags). Never persisted to disk. */

export const MAX_STUDENTS_PER_ROOM = 200;
export const MAX_NICKNAME_LENGTH = 24;
const MAX_WIDGETS_WITH_ANSWERS = 100;

// C0/C1 controls, zero-width + bidi override/isolate characters, line/paragraph separators, BOM.
const isInvisibleCodePoint = (cp: number): boolean =>
  cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f) || (cp >= 0x200b && cp <= 0x200f) || cp === 0x2028 || cp === 0x2029 ||
  (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2060 && cp <= 0x2069) || cp === 0xfeff;

const replaceInvisible = (s: string): string =>
  Array.from(s, ch => (isInvisibleCodePoint(ch.codePointAt(0) as number) ? ' ' : ch)).join('');

/** Trim, strip HTML + control characters, collapse whitespace, cap at 24 code points. Null when nothing is left. */
export const sanitizeNickname = (raw: unknown): string | null => {
  if (typeof raw !== 'string' || raw.length > 200) return null;
  const cleaned = replaceInvisible(raw)
    .replace(/<[^>]*>/g, '')
    .replace(/[<>&"`\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const capped = Array.from(cleaned).slice(0, MAX_NICKNAME_LENGTH).join('').trim();
  return capped.length > 0 ? capped : null;
};

export interface StudentRecord {
  id: string;
  nickname: string;
  joinedAt: number;
  /** Current socket (null while disconnected). */
  socketId: string | null;
}

export interface RevealRecord {
  correct: Record<string, QuizAnswerValue>;
  explanations?: Record<string, string>;
}

export type SubmitResult = { ok: true } | { ok: false; reason: 'locked' | 'limit' };

export class QuizRoomState {
  readonly students = new Map<string, StudentRecord>();
  /** widgetId -> questionId -> studentId -> answer */
  private readonly answers = new Map<string, Map<string, Map<string, QuizAnswerValue>>>();
  private readonly locked = new Set<string>();
  private readonly revealed = new Map<string, RevealRecord>();
  private readonly epochs = new Map<string, number>();

  constructor(private readonly maxStudents = MAX_STUDENTS_PER_ROOM) {}

  // ── participants ───────────────────────────────────────────────────────────

  private nicknameTaken(nick: string, exceptId?: string): boolean {
    const lower = nick.toLowerCase();
    for (const s of this.students.values()) {
      if (s.id !== exceptId && s.nickname.toLowerCase() === lower) return true;
    }
    return false;
  }

  /** `Budi` -> `Budi#2` -> `Budi#3` ... (case-insensitive, always <= 24 chars). */
  uniqueNickname(base: string): string {
    if (!this.nicknameTaken(base)) return base;
    for (let n = 2; n < 10_000; n++) {
      const suffix = `#${n}`;
      const candidate = Array.from(base).slice(0, MAX_NICKNAME_LENGTH - suffix.length).join('').trimEnd() + suffix;
      if (!this.nicknameTaken(candidate)) return candidate;
    }
    return `${base.slice(0, 10)}#${crypto.randomBytes(3).toString('hex')}`;
  }

  /** Offline students that never answered anything can be dropped to make room for new ones. */
  private evictIdleOffline(): boolean {
    for (const s of this.students.values()) {
      if (s.socketId === null && !this.hasAnyAnswer(s.id)) {
        this.students.delete(s.id);
        return true;
      }
    }
    return false;
  }

  private hasAnyAnswer(studentId: string): boolean {
    for (const byQuestion of this.answers.values()) {
      for (const byStudent of byQuestion.values()) if (byStudent.has(studentId)) return true;
    }
    return false;
  }

  /**
   * Registers a student, or resumes `resumeId` (taking over its socket). Returns null when the room is full.
   * A resumed student keeps the nickname it was given the first time.
   */
  join(socketId: string, nickname: string, resumeId?: string, now = Date.now()): StudentRecord | null {
    if (resumeId) {
      const existing = this.students.get(resumeId);
      if (existing) {
        existing.socketId = socketId;
        return existing;
      }
    }
    if (this.students.size >= this.maxStudents && !this.evictIdleOffline()) return null;
    const record: StudentRecord = {
      id: crypto.randomBytes(12).toString('hex'),
      nickname: this.uniqueNickname(nickname),
      joinedAt: now,
      socketId
    };
    this.students.set(record.id, record);
    return record;
  }

  /** Marks the student bound to `socketId` offline (answers are kept so they can resume). */
  disconnect(socketId: string): StudentRecord | null {
    for (const s of this.students.values()) {
      if (s.socketId === socketId) {
        s.socketId = null;
        return s;
      }
    }
    return null;
  }

  participants(): QuizParticipant[] {
    return Array.from(this.students.values())
      .sort((a, b) => a.joinedAt - b.joinedAt)
      .map(s => ({ id: s.id, nickname: s.nickname, joinedAt: s.joinedAt, online: s.socketId !== null }));
  }

  // ── lock / reveal / reset ──────────────────────────────────────────────────

  isLocked(widgetId: string): boolean { return this.locked.has(widgetId) || this.revealed.has(widgetId); }
  isRevealed(widgetId: string): boolean { return this.revealed.has(widgetId); }
  getReveal(widgetId: string): RevealRecord | undefined { return this.revealed.get(widgetId); }
  epoch(widgetId: string): number { return this.epochs.get(widgetId) ?? 0; }

  lock(widgetId: string): void { this.locked.add(widgetId); }
  /** Unlocking a revealed widget is not possible (reset it first). */
  unlock(widgetId: string): boolean {
    if (this.revealed.has(widgetId)) return false;
    this.locked.delete(widgetId);
    return true;
  }
  reveal(widgetId: string, record: RevealRecord): void {
    this.locked.add(widgetId);
    this.revealed.set(widgetId, record);
  }
  /** Clears answers, lock and reveal of a widget; bumps its epoch so clients drop their stale local answers. */
  reset(widgetId: string): void {
    this.answers.delete(widgetId);
    this.locked.delete(widgetId);
    this.revealed.delete(widgetId);
    this.epochs.set(widgetId, this.epoch(widgetId) + 1);
  }

  /** Widgets with a non-default state, for late joiners. */
  stateful(): string[] {
    return Array.from(new Set([...this.locked, ...this.revealed.keys(), ...this.epochs.keys()]));
  }

  // ── answers ────────────────────────────────────────────────────────────────

  /** One answer per (student, widget, question); later answers overwrite while the widget is not locked. */
  submit(widgetId: string, questionId: string, studentId: string, answer: QuizAnswerValue): SubmitResult {
    if (this.isLocked(widgetId)) return { ok: false, reason: 'locked' };
    let byQuestion = this.answers.get(widgetId);
    if (!byQuestion) {
      if (this.answers.size >= MAX_WIDGETS_WITH_ANSWERS) return { ok: false, reason: 'limit' };
      byQuestion = new Map();
      this.answers.set(widgetId, byQuestion);
    }
    let byStudent = byQuestion.get(questionId);
    if (!byStudent) {
      byStudent = new Map();
      byQuestion.set(questionId, byStudent);
    }
    byStudent.set(studentId, answer);
    return { ok: true };
  }

  getAnswer(widgetId: string, questionId: string, studentId: string): QuizAnswerValue | undefined {
    return this.answers.get(widgetId)?.get(questionId)?.get(studentId);
  }

  hasResults(widgetId: string): boolean { return this.answers.has(widgetId); }
  answeredWidgets(): string[] { return Array.from(this.answers.keys()); }

  /**
   * Aggregates one widget. `correct` is only used once the widget has been revealed; before that the payload carries
   * counts and raw answers only (host-only anyway).
   */
  buildResults(widgetId: string, specs: QuizQuestionSpec[]): QuizResultsPayload {
    const byQuestion = this.answers.get(widgetId);
    const reveal = this.revealed.get(widgetId);
    const perQuestion: QuizResultsPayload['perQuestion'] = Object.create(null);
    const perStudent: NonNullable<QuizResultsPayload['perStudent']> = Object.create(null);

    const studentEntry = (id: string) => {
      const s = this.students.get(id);
      if (!perStudent[id]) {
        perStudent[id] = { nickname: s?.nickname ?? '?', answers: Object.create(null) };
        if (reveal) { perStudent[id].score = 0; perStudent[id].graded = 0; }
      }
      return perStudent[id];
    };

    for (const spec of specs) {
      const byStudent = byQuestion?.get(spec.id);
      const counts: Record<string, number> = Object.create(null);
      let total = 0;
      let correctCount = 0;
      const key = reveal?.correct?.[spec.id];
      if (byStudent) {
        for (const [studentId, answer] of byStudent) {
          if (!this.students.has(studentId)) continue;
          const k = canonicalAnswerKey(answer);
          counts[k] = (counts[k] ?? 0) + 1;
          total++;
          const entry = studentEntry(studentId);
          entry.answers[spec.id] = answer;
          const verdict = reveal ? isAnswerCorrect(spec.kind, answer, key) : null;
          if (verdict !== null) {
            if (verdict) { correctCount++; entry.score = (entry.score ?? 0) + 1; }
          }
        }
      }
      perQuestion[spec.id] = { counts, total, ...(reveal && key !== undefined && spec.kind !== 'essay' ? { correct: correctCount } : {}) };
    }

    if (reveal) {
      // `graded` = number of auto-gradable questions with an answer key (same for everyone).
      const graded = specs.filter(sp => sp.kind !== 'essay' && reveal.correct?.[sp.id] !== undefined).length;
      for (const entry of Object.values(perStudent)) entry.graded = graded;
    }

    return {
      widgetId,
      perQuestion,
      perStudent,
      participants: this.students.size,
      locked: this.isLocked(widgetId),
      revealed: !!reveal,
      epoch: this.epoch(widgetId)
    };
  }
}
