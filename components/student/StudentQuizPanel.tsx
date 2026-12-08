import React, { useEffect, useId, useMemo, useState } from 'react';
import { useStore } from '../../store';
import { useStudentQuizStore, type LocalAnswer } from '../../stores/studentQuizStore';
import { submitStudentAnswer } from '../../stores/quizSocketBridge';
import { describeAnswer, isAnswerCorrect, type QuizQuestionSpec } from '../../server/quizModel';
import type { QuizAnswerValue } from '../../types';
import { fmt, getStudentStrings, type StudentStrings } from './strings';
import { selectQuizWidgets, type StudentQuizWidget } from './quizWidgets';

/**
 * Student mode quiz panel (viewer role): a mobile-friendly bottom sheet listing the quiz widgets on the board.
 * Native inputs + labels, >= 44px touch targets, one aria-live status line. Students only ever see their OWN answers;
 * correctness is shown after the host reveals the answers (`quiz-reveal`).
 */

const MAX_ESSAY = 500;
const TOUCH = 'min-h-[44px]';

interface QuestionProps {
  widget: StudentQuizWidget;
  spec: QuizQuestionSpec;
  index: number;
  total: number;
  local: LocalAnswer | undefined;
  locked: boolean;
  revealed: boolean;
  correct: QuizAnswerValue | undefined;
  explanation: string | undefined;
  t: StudentStrings;
}

const AnswerStatus: React.FC<{ local: LocalAnswer | undefined; t: StudentStrings }> = ({ local, t }) => {
  if (!local) return null;
  if (local.status === 'sending') return <span className="text-xs font-semibold text-slate-500">{t.sending}</span>;
  if (local.status === 'accepted') return <span className="text-xs font-bold text-emerald-700">✓ {t.sent}</span>;
  return (
    <span className="text-xs font-bold text-rose-700">
      {t.failed}: {t.rejectReasons[local.reason ?? ''] ?? local.reason ?? ''}
    </span>
  );
};

const Verdict: React.FC<{ spec: QuizQuestionSpec; local: LocalAnswer | undefined; correct: QuizAnswerValue | undefined; explanation?: string; t: StudentStrings }> = ({
  spec, local, correct, explanation, t,
}) => {
  const verdict = local ? isAnswerCorrect(spec.kind, local.answer, correct) : null;
  let label = t.verdictUngraded;
  let tone = 'border-slate-300 bg-slate-50 text-slate-700';
  if (!local) {
    label = t.verdictNoAnswer;
  } else if (verdict === true) {
    label = `✓ ${t.verdictCorrect}`;
    tone = 'border-emerald-500 bg-emerald-50 text-emerald-900';
  } else if (verdict === false) {
    label = `✗ ${t.verdictWrong}`;
    tone = 'border-rose-400 bg-rose-50 text-rose-900';
  }
  const labels = { true: t.trueLabel, false: t.falseLabel };
  return (
    <div className={`mt-3 rounded-xl border-2 p-3 text-sm ${tone}`} data-testid={`verdict-${spec.id}`}>
      <p className="font-extrabold">{label}</p>
      {correct !== undefined && (verdict !== true || spec.kind === 'essay') && (
        <p className="mt-1">
          <span className="font-semibold">{t.correctAnswerIs}</span> {describeAnswer(spec, correct, labels)}
        </p>
      )}
      {explanation && (
        <p className="mt-1">
          <span className="font-semibold">{t.explanation}</span> {explanation}
        </p>
      )}
    </div>
  );
};

const optionClass = (checked: boolean, disabled: boolean, mark: 'correct' | 'wrong' | null) => {
  const base = `${TOUCH} flex w-full cursor-pointer items-center gap-3 rounded-xl border-2 px-3 py-2 text-left text-[15px] leading-snug transition-colors`;
  if (mark === 'correct') return `${base} border-emerald-500 bg-emerald-50 text-emerald-900`;
  if (mark === 'wrong') return `${base} border-rose-400 bg-rose-50 text-rose-900`;
  if (checked) return `${base} border-trido bg-trido/5 text-ink font-semibold`;
  return `${base} border-slate-200 bg-white text-slate-800 ${disabled ? 'opacity-70' : 'hover:border-trido/60'}`;
};

const ChoiceQuestion: React.FC<QuestionProps> = (p) => {
  const { widget, spec, local, locked, revealed, correct, t } = p;
  const group = `${widget.id}-${spec.id}`;
  const choices = spec.kind === 'tf'
    ? [{ value: 'true', label: t.trueLabel }, { value: 'false', label: t.falseLabel }]
    : (spec.options ?? []).map((label, i) => ({ value: String(i), label: `${String.fromCharCode(65 + i)}. ${label}` }));
  const selected = typeof local?.answer === 'string' ? local.answer : '';
  const correctValue = typeof correct === 'string' ? correct : undefined;

  return (
    <div className="space-y-2">
      {choices.map((c) => {
        const checked = selected === c.value;
        const mark = revealed ? (c.value === correctValue ? 'correct' : checked ? 'wrong' : null) : null;
        return (
          <label key={c.value} className={optionClass(checked, locked, mark)}>
            <input
              type="radio"
              name={group}
              value={c.value}
              checked={checked}
              disabled={locked}
              onChange={() => submitStudentAnswer(widget.id, spec.id, c.value)}
              className="h-5 w-5 shrink-0 accent-[var(--color-trido,#2563eb)]"
            />
            <span className="flex-1">{c.label}</span>
            {revealed && c.value === correctValue && <span className="text-xs font-bold">✓ {t.verdictCorrect}</span>}
            {revealed && checked && c.value !== correctValue && <span className="text-xs font-bold">{t.yourChoice}</span>}
          </label>
        );
      })}
    </div>
  );
};

const EssayQuestion: React.FC<QuestionProps> = ({ widget, spec, local, locked, t }) => {
  const [text, setText] = useState(typeof local?.answer === 'string' ? local.answer : '');
  const fieldId = useId();
  // Teacher reset -> the local answer disappears -> clear the draft too.
  useEffect(() => { if (!local) setText(''); }, [local]);
  const unchanged = local?.status === 'accepted' && local.answer === text;
  return (
    <form
      onSubmit={(e) => { e.preventDefault(); if (!locked && text.trim()) submitStudentAnswer(widget.id, spec.id, text); }}
      className="space-y-2"
    >
      <label htmlFor={fieldId} className="sr-only">{spec.prompt}</label>
      <textarea
        id={fieldId}
        value={text}
        maxLength={MAX_ESSAY}
        disabled={locked}
        placeholder={spec.placeholder || t.essayPlaceholder}
        onChange={(e) => setText(e.target.value)}
        className="min-h-[96px] w-full resize-y rounded-xl border-2 border-slate-300 bg-white p-3 text-[15px] text-slate-900 outline-none focus:border-trido disabled:bg-slate-100"
      />
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-slate-500">{fmt(t.charsLeft, { n: MAX_ESSAY - text.length })}</span>
        <button
          type="submit"
          disabled={locked || !text.trim() || unchanged}
          className={`${TOUCH} rounded-xl bg-trido px-4 text-sm font-bold text-white disabled:opacity-40`}
        >
          {local ? t.resubmit : t.submit}
        </button>
      </div>
    </form>
  );
};

const MatchQuestion: React.FC<QuestionProps> = ({ widget, spec, local, locked, t }) => {
  const lefts = spec.lefts ?? [];
  const rights = spec.rights ?? [];
  const initial = local && typeof local.answer === 'object' && !Array.isArray(local.answer) ? { ...local.answer } : {};
  const [pairs, setPairs] = useState<Record<string, string>>(initial);
  const baseId = useId();
  useEffect(() => { if (!local) setPairs({}); }, [local]);
  const complete = lefts.length > 0 && lefts.every(l => pairs[l]);
  const unchanged = local?.status === 'accepted' && JSON.stringify(local.answer) === JSON.stringify(pairs);
  return (
    <form
      onSubmit={(e) => { e.preventDefault(); if (!locked && complete) submitStudentAnswer(widget.id, spec.id, pairs); }}
      className="space-y-3"
    >
      <p className="text-xs text-slate-600">{t.matchHint}</p>
      {lefts.map((left, i) => {
        const selectId = `${baseId}-${i}`;
        return (
          <div key={`${left}-${i}`} className="space-y-1">
            <label htmlFor={selectId} className="block text-sm font-semibold text-slate-800">{left}</label>
            <select
              id={selectId}
              value={pairs[left] ?? ''}
              disabled={locked}
              onChange={(e) => {
                const value = e.target.value;
                setPairs((prev) => {
                  const next = { ...prev };
                  if (value) next[left] = value; else delete next[left];
                  return next;
                });
              }}
              className={`${TOUCH} w-full rounded-xl border-2 border-slate-300 bg-white px-3 text-[15px] text-slate-900 focus:border-trido disabled:bg-slate-100`}
            >
              <option value="">{t.matchChoose}</option>
              {rights.map((r, j) => (<option key={`${r}-${j}`} value={r}>{r}</option>))}
            </select>
          </div>
        );
      })}
      <button
        type="submit"
        disabled={locked || !complete || unchanged}
        className={`${TOUCH} w-full rounded-xl bg-trido px-4 text-sm font-bold text-white disabled:opacity-40`}
      >
        {local ? t.resubmit : t.submit}
      </button>
    </form>
  );
};

const QuestionBlock: React.FC<QuestionProps> = (p) => {
  const { spec, index, total, local, locked, revealed, t } = p;
  const headingId = useId();
  const body = spec.kind === 'essay' ? <EssayQuestion {...p} /> : spec.kind === 'match' ? <MatchQuestion {...p} /> : <ChoiceQuestion {...p} />;
  const content = (
    <>
      <div className="mb-2 flex items-start justify-between gap-2">
        <p id={headingId} className="text-[15px] font-bold leading-snug text-ink">
          {total > 1 && <span className="mr-1 text-trido">{fmt(t.question, { n: index + 1 })}.</span>}
          {spec.prompt}
        </p>
        <AnswerStatus local={local} t={t} />
      </div>
      {body}
      {locked && !revealed && <p className="mt-2 text-xs font-semibold text-amber-700">{t.lockedNote}</p>}
      {revealed && <Verdict spec={spec} local={local} correct={p.correct} explanation={p.explanation} t={t} />}
    </>
  );
  // Radio groups need a fieldset/legend for assistive tech; other kinds are labelled by their own controls.
  return spec.kind === 'mc' || spec.kind === 'tf' ? (
    <fieldset aria-labelledby={headingId} className="m-0 border-0 p-0">{content}</fieldset>
  ) : (
    <div role="group" aria-labelledby={headingId}>{content}</div>
  );
};

const WidgetCard: React.FC<{ widget: StudentQuizWidget; index: number; t: StudentStrings }> = ({ widget, index, t }) => {
  const answers = useStudentQuizStore((s) => s.answers[widget.id]);
  const state = useStudentQuizStore((s) => s.widgets[widget.id]);
  const reveal = useStudentQuizStore((s) => s.reveals[widget.id]);
  const locked = !!state?.locked || !!state?.revealed;
  const revealed = !!state?.revealed && !!reveal;
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" data-testid={`quiz-${widget.id}`}>
      <h3 id={headingId} className="mb-3 text-xs font-black uppercase tracking-wider text-slate-500">
        {widget.title || `${t.generalQuiz} ${index + 1}`}
      </h3>
      <div className="space-y-5">
        {widget.questions.map((spec, i) => (
          <QuestionBlock
            key={spec.id}
            widget={widget}
            spec={spec}
            index={i}
            total={widget.questions.length}
            local={answers?.[spec.id]}
            locked={locked}
            revealed={revealed}
            correct={reveal?.correct?.[spec.id]}
            explanation={reveal?.explanations?.[spec.id]}
            t={t}
          />
        ))}
      </div>
    </section>
  );
};

const statusLine = (t: StudentStrings, event: ReturnType<typeof useStudentQuizStore.getState>['lastEvent']): string => {
  if (!event) return '';
  switch (event.type) {
    case 'accepted': return t.sent;
    case 'rejected': return `${t.failed}: ${t.rejectReasons[event.reason ?? ''] ?? event.reason ?? ''}`;
    case 'locked': return t.eventLocked;
    case 'unlocked': return t.eventUnlocked;
    case 'revealed': return t.eventRevealed;
    case 'reset': return t.eventReset;
    default: return '';
  }
};

export const StudentQuizPanel: React.FC = () => {
  const language = useStore((s) => s.language);
  const domElements = useStore((s) => s.domElements);
  const joinStatus = useStudentQuizStore((s) => s.joinStatus);
  const nickname = useStudentQuizStore((s) => s.nickname);
  const lastEvent = useStudentQuizStore((s) => s.lastEvent);
  const [open, setOpen] = useState(true);
  const regionId = useId();

  const t = getStudentStrings(language);
  const widgets = useMemo(() => selectQuizWidgets(domElements), [domElements]);

  if (joinStatus !== 'joined') return null;

  return (
    <aside
      aria-label={t.panelTitle}
      className="fixed inset-x-0 bottom-0 z-[70] mx-auto flex w-full max-w-xl flex-col rounded-t-3xl border border-b-0 border-slate-200 bg-slate-50 shadow-[0_-12px_40px_rgba(10,26,58,0.18)]"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={regionId}
        onClick={() => setOpen((v) => !v)}
        className={`${TOUCH} flex w-full items-center justify-between gap-3 rounded-t-3xl px-4 py-2 text-left`}
      >
        <span className="flex min-w-0 flex-col">
          <span className="text-sm font-black text-ink">
            {t.panelTitle} <span className="font-semibold text-slate-500">({widgets.length})</span>
          </span>
          <span className="truncate text-xs text-slate-600">{fmt(t.joinedAs, { name: nickname })}</span>
        </span>
        <span className="shrink-0 text-xs font-bold text-trido" aria-hidden="true">{open ? '▼' : '▲'}</span>
        <span className="sr-only">{open ? t.panelClose : t.panelOpen}</span>
      </button>

      <p role="status" aria-live="polite" aria-atomic="true" className="min-h-4 px-4 pb-1 text-xs font-bold text-emerald-800" data-testid="student-status">
        {statusLine(t, lastEvent)}
      </p>

      <div
        id={regionId}
        hidden={!open}
        className="max-h-[65dvh] space-y-4 overflow-y-auto overscroll-contain px-3 pb-4 pt-1"
      >
        {widgets.length === 0 ? (
          <p className="rounded-xl bg-white p-4 text-sm text-slate-600">{t.noQuizzes}</p>
        ) : (
          widgets.map((w, i) => <WidgetCard key={w.id} widget={w} index={i} t={t} />)
        )}
      </div>
    </aside>
  );
};

export default StudentQuizPanel;
