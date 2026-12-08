import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../store';
import { useQuizResultsStore } from '../../stores/quizResultsStore';
import { emitQuizControl, requestQuizResults } from '../../stores/quizSocketBridge';
import {
  extractCorrectAnswers, extractExplanations, extractQuestions, parseQuizConfig, type QuizQuestionSpec
} from '../../server/quizModel';
import type { QuizQuestionResults } from '../../types';
import { buildQuizResultsCsv, csvFilename, downloadCsv, percent } from './quizResultsUtils';

/**
 * Host-only live results ("Hasil Langsung") for one quiz widget: bars per option, participant count, % correct once
 * revealed, lock/unlock/reveal/reset (emitted as `quiz-control`) and a CSV download. The server only ever sends the
 * data to host sockets, and this UI is only mounted for the host (`hostReady`).
 */

interface PanelProps {
  widgetId: string;
  componentType: string;
  config: unknown;
  onClose: () => void;
}

const EMPTY_Q: QuizQuestionResults = { counts: {}, total: 0 };

const Bar: React.FC<{ label: string; count: number; total: number; tone?: 'correct' | 'neutral' }> = ({ label, count, total, tone = 'neutral' }) => {
  const pct = percent(count, total);
  return (
    <li className="space-y-0.5">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="min-w-0 truncate font-semibold text-slate-700">{label}</span>
        <span className="shrink-0 tabular-nums text-slate-600">{count} ({pct}%)</span>
      </div>
      <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
        <div
          className={`h-full rounded-full transition-[width] duration-300 ${tone === 'correct' ? 'bg-emerald-500' : 'bg-trido'}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </li>
  );
};

const QuestionStats: React.FC<{ spec: QuizQuestionSpec; index: number; many: boolean; stats: QuizQuestionResults; revealed: boolean; correctKey: unknown }> = ({
  spec, index, many, stats, revealed, correctKey,
}) => {
  const { counts, total } = stats;
  let bars: React.ReactNode = null;

  if (spec.kind === 'mc') {
    bars = (spec.options ?? []).map((opt, i) => (
      <Bar key={i} label={`${String.fromCharCode(65 + i)}. ${opt}`} count={counts[String(i)] ?? 0} total={total} tone={revealed && correctKey === String(i) ? 'correct' : 'neutral'} />
    ));
  } else if (spec.kind === 'tf') {
    bars = [
      <Bar key="t" label="Benar" count={counts.true ?? 0} total={total} tone={revealed && correctKey === 'true' ? 'correct' : 'neutral'} />,
      <Bar key="f" label="Salah" count={counts.false ?? 0} total={total} tone={revealed && correctKey === 'false' ? 'correct' : 'neutral'} />,
    ];
  } else if (spec.kind === 'essay') {
    const texts = Object.entries(counts).slice(0, 20);
    bars = (
      <li>
        <details>
          <summary className="cursor-pointer text-xs font-semibold text-trido">{total} jawaban</summary>
          <ul className="mt-1 max-h-32 list-disc space-y-1 overflow-y-auto pl-5 text-xs text-slate-700">
            {texts.map(([text, n]) => (<li key={text}>{text}{n > 1 ? ` (×${n})` : ''}</li>))}
          </ul>
        </details>
      </li>
    );
  } else {
    bars = <li className="text-xs text-slate-600">{total} jawaban{revealed && stats.correct !== undefined ? ` · ${stats.correct} cocok semua` : ''}</li>;
  }

  return (
    <div className="space-y-1.5">
      <p className="text-xs font-bold text-ink">
        {many ? `${index + 1}. ` : ''}{spec.prompt.length > 90 ? `${spec.prompt.slice(0, 90)}…` : spec.prompt}
      </p>
      <ul className="space-y-1.5">{bars}</ul>
      {revealed && stats.correct !== undefined && total > 0 && (
        <p className="text-xs font-extrabold text-emerald-700">{percent(stats.correct, total)}% benar ({stats.correct}/{total})</p>
      )}
    </div>
  );
};

export const QuizResultsPanel: React.FC<PanelProps> = ({ widgetId, componentType, config, onClose }) => {
  const results = useQuizResultsStore((s) => s.results[widgetId]);
  const participants = useQuizResultsStore((s) => s.participants);
  const title = useStore((s) => s.domElements[widgetId]?.config?.title as string | undefined);
  const [confirmReset, setConfirmReset] = useState(false);

  const specs = useMemo(() => extractQuestions(componentType, config), [componentType, config]);
  const correctKeys = useMemo(() => extractCorrectAnswers(componentType, config), [componentType, config]);
  const online = participants.filter((p) => p.online !== false).length;
  const locked = !!results?.locked;
  const revealed = !!results?.revealed;

  useEffect(() => { requestQuizResults(widgetId); }, [widgetId]);
  useEffect(() => {
    if (!confirmReset) return;
    const timer = setTimeout(() => setConfirmReset(false), 4000);
    return () => clearTimeout(timer);
  }, [confirmReset]);

  const reveal = () => emitQuizControl(widgetId, 'reveal', {
    correct: correctKeys,
    explanations: extractExplanations(componentType, config),
  });
  const reset = () => {
    if (!confirmReset) { setConfirmReset(true); return; }
    setConfirmReset(false);
    emitQuizControl(widgetId, 'reset');
  };
  const download = () => {
    const csv = buildQuizResultsCsv(componentType, config, results, participants);
    downloadCsv(csvFilename(title || String(parseQuizConfig(config).title || '')), csv);
  };

  const btn = 'min-h-[36px] rounded-lg border px-2.5 text-xs font-bold transition-colors disabled:opacity-40';

  return (
    <div
      role="region"
      aria-label="Hasil Langsung"
      className="no-print absolute inset-x-0 bottom-0 z-30 flex max-h-[85%] flex-col rounded-t-2xl border-t-2 border-trido/30 bg-white shadow-[0_-8px_24px_rgba(10,26,58,0.15)]"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-2 px-3 pt-2">
        <div className="min-w-0">
          <h4 className="text-sm font-black text-ink">Hasil Langsung</h4>
          <p className="text-[11px] text-slate-500" data-testid="results-meta">
            {online} siswa online · {participants.length} bergabung
            {locked && !revealed ? ' · Dikunci' : ''}{revealed ? ' · Jawaban ditampilkan' : ''}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Tutup hasil" className="min-h-[36px] min-w-[36px] rounded-lg text-lg text-slate-500 hover:bg-slate-100">×</button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-3 py-2">
        {specs.length === 0 ? (
          <p className="text-xs text-slate-500">Belum ada soal.</p>
        ) : (
          specs.map((spec, i) => (
            <QuestionStats
              key={spec.id}
              spec={spec}
              index={i}
              many={specs.length > 1}
              stats={results?.perQuestion?.[spec.id] ?? EMPTY_Q}
              revealed={revealed}
              correctKey={correctKeys[spec.id]}
            />
          ))
        )}
        {results && Object.values(results.perQuestion).every((q) => q.total === 0) && (
          <p className="text-xs text-slate-500">Belum ada jawaban masuk.</p>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5 border-t border-slate-100 px-3 py-2">
        <button type="button" className={`${btn} ${locked ? 'border-amber-400 bg-amber-50 text-amber-800' : 'border-slate-300 text-slate-700 hover:bg-slate-50'}`}
          disabled={revealed}
          onClick={() => emitQuizControl(widgetId, locked ? 'unlock' : 'lock')}>
          {locked ? 'Buka kunci' : 'Kunci'}
        </button>
        <button type="button" className={`${btn} border-emerald-500 bg-emerald-50 text-emerald-800`} disabled={revealed} onClick={reveal}>
          Tampilkan jawaban
        </button>
        <button type="button" className={`${btn} ${confirmReset ? 'border-rose-500 bg-rose-50 text-rose-800' : 'border-slate-300 text-slate-700 hover:bg-slate-50'}`} onClick={reset}>
          {confirmReset ? 'Yakin reset?' : 'Reset'}
        </button>
        <button type="button" className={`${btn} border-trido text-trido hover:bg-trido/5`} onClick={download}>
          Unduh CSV
        </button>
      </div>
    </div>
  );
};

/**
 * Compact "Hasil Langsung" toggle for the 5 quiz widgets. Renders nothing unless this client is the connected host
 * (so offline/standalone and viewer rendering of the widgets is unchanged). The widget id comes from the DOM host
 * element DomOverlay wraps every widget in (`data-widget-host`). The parent widget root must be `relative`.
 */
export const QuizResultsToggle: React.FC<{ componentType: string; config: unknown }> = ({ componentType, config }) => {
  const hostReady = useQuizResultsStore((s) => s.hostReady);
  const isViewerUrl = useStore((s) => s.isViewerUrl);
  const anchor = useRef<HTMLSpanElement>(null);
  const [widgetId, setWidgetId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    setWidgetId(anchor.current?.closest('[data-widget-host]')?.getAttribute('data-widget-host') ?? null);
  }, []);

  const active = hostReady && !isViewerUrl && !!widgetId;
  const total = useQuizResultsStore((s) => (widgetId ? Object.values(s.results[widgetId]?.perQuestion ?? {}).reduce((m, q) => Math.max(m, q.total), 0) : 0));

  return (
    <>
      <span ref={anchor} hidden />
      {active && (
        <>
          <div className="no-print mt-2 flex shrink-0 justify-center">
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((v) => !v)}
              className="min-h-[32px] rounded-full border border-trido/30 bg-trido/5 px-3 text-[11px] font-bold text-trido hover:bg-trido/10"
            >
              Hasil Langsung{total > 0 ? ` (${total})` : ''}
            </button>
          </div>
          {open && widgetId && (
            <QuizResultsPanel widgetId={widgetId} componentType={componentType} config={config} onClose={() => setOpen(false)} />
          )}
        </>
      )}
    </>
  );
};
