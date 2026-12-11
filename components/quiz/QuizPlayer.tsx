/**
 * The one quiz card. Every QUIZ_* widget on the board is shown by this.
 *
 * A class answers one question at a time. A wrong answer says why and can be tried again; the right
 * one comes with its explanation. Only first tries count in the result. A question without an answer
 * key is never graded.
 *
 * What was answered is kept in `config.progress` (by `itemKey`, so it never moves to a question that
 * has since changed). Essay text is not kept: a board can be shared, and the card says the writing
 * goes nowhere.
 */
import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Check, ChevronLeft, ChevronRight, Copy, Lightbulb, RotateCcw, X } from 'lucide-react';
import { itemKey, readQuiz, shuffled, type QuizItem } from '../../services/quiz';
import { normalizeWidgetConfig } from '../../utils/widgetConfig';
import { toast } from '../../utils/toast';
import { variants } from '../../design/motion';
import { Button, IconButton } from '../ui/Button';

export interface Answered {
  /** The chosen option of a choice question. */
  pick?: number;
  /** For matching: the right-hand pair chosen for each left-hand one, or null. */
  matches?: (number | null)[];
  /** The current pick has been checked and the verdict is showing. */
  checked?: boolean;
  /** Finished: answered right, or the answer was shown. */
  done: boolean;
  shown?: boolean;
  tries: number;
  /** Right on the first try. */
  first?: boolean;
}

export type QuizProgress = Record<string, Answered>;

interface QuizPlayerProps {
  componentType: string;
  config: unknown;
  onProgress?: (progress: QuizProgress) => void;
}

const NEW: Answered = { done: false, tries: 0 };

/** Saved progress is data from a file: keep only entries with the right shape for their question. */
function readProgress(saved: unknown, items: QuizItem[]): QuizProgress {
  const out: QuizProgress = {};
  if (!saved || typeof saved !== 'object') return out;
  for (const item of items) {
    const a = (saved as any)[itemKey(item)];
    if (!a || typeof a !== 'object' || typeof a.done !== 'boolean' || typeof a.tries !== 'number') continue;
    if (item.kind === 'choice' && a.pick !== undefined && !(Number.isInteger(a.pick) && a.pick >= 0 && a.pick < item.options.length)) continue;
    if (item.kind === 'match' && a.matches !== undefined && !(Array.isArray(a.matches) && a.matches.length === item.pairs.length)) continue;
    out[itemKey(item)] = a as Answered;
  }
  return out;
}

const isGraded = (item: QuizItem) => (item.kind === 'choice' && item.correct !== null) || item.kind === 'match';

/** Pairs placed correctly. Compared by text, so two identical partners are interchangeable. */
const rightPairs = (item: Extract<QuizItem, { kind: 'match' }>, matches: (number | null)[]) =>
  item.pairs.filter((p, i) => matches[i] != null && item.pairs[matches[i] as number]?.right === p.right).length;

const asText = (title: string, items: QuizItem[]) =>
  [
    title,
    ...items.map((item, i) => {
      const lines = [`${i + 1}. ${item.question}`];
      if (item.kind === 'choice') item.options.forEach((o, j) => lines.push(`   ${String.fromCharCode(65 + j)}. ${o}`));
      if (item.kind === 'match') {
        item.pairs.forEach((p) => lines.push(`   ${p.left} — ………`));
        lines.push(`   Pilihan: ${shuffled(item.pairs.map((p) => p.right), itemKey(item)).join(', ')}`);
      }
      return lines.join('\n');
    }),
  ].join('\n\n');

/** A long answer wraps inside the button instead of running off the card. */
const OPTION = 'w-full h-auto justify-start gap-3 rounded-(--radius-control) border-2 py-2 text-left text-base font-medium whitespace-normal disabled:opacity-100';

export const QuizPlayer: React.FC<QuizPlayerProps> = ({ componentType, config, onProgress }) => {
  const c = normalizeWidgetConfig(config);
  const items = readQuiz(componentType, c);
  const title = typeof c.title === 'string' && c.title ? c.title : 'Kuis';

  const [progress, setProgress] = useState(() => readProgress(c.progress, items));
  const [seen, setSeen] = useState(c.progress);
  const [at, setAt] = useState(() => Math.max(0, items.reduce((last, item, i) => (progress[itemKey(item)] ? i : last), 0)));
  const [finished, setFinished] = useState(false);
  const [hinted, setHinted] = useState('');
  const [picking, setPicking] = useState<number | null>(null);
  const [essays, setEssays] = useState<Record<string, { text: string; done: boolean }>>({});

  // The board can change under the card (another screen, an undo): follow it.
  if (c.progress !== seen) {
    setSeen(c.progress);
    setProgress(readProgress(c.progress, items));
  }

  if (!items.length) {
    return <div className="flex h-full items-center justify-center bg-white p-6 text-center text-ink/65">Tidak ada soal dalam kuis ini.</div>;
  }

  const index = Math.min(at, items.length - 1);
  const item = items[index];
  const key = itemKey(item);
  const mine = progress[key] || NEW;
  const essay = essays[key] || { text: '', done: false };
  const many = items.length > 1;
  const graded = isGraded(item);

  const keep = (next: QuizProgress) => {
    setProgress(next);
    onProgress?.(next);
  };
  const set = (patch: Partial<Answered>) => keep({ ...progress, [key]: { ...mine, ...patch } });
  const go = (to: number) => {
    setAt(to);
    setFinished(false);
    setPicking(null);
  };
  const restart = () => {
    setEssays({});
    setHinted('');
    go(0);
    keep({});
  };

  const check = () => {
    const right =
      item.kind === 'choice' ? mine.pick === item.correct : item.kind === 'match' && rightPairs(item, mine.matches || []) === item.pairs.length;
    set({ checked: true, tries: mine.tries + 1, done: right, first: mine.tries === 0 ? right : mine.first });
  };
  const reveal = () => {
    const answer: Partial<Answered> =
      item.kind === 'choice' ? { pick: item.correct ?? undefined } : item.kind === 'match' ? { matches: item.pairs.map((_, i) => i) } : {};
    set({ ...answer, done: true, shown: true, first: mine.tries === 0 ? false : mine.first });
  };

  const setMatch = (right: number) => {
    if (item.kind !== 'match' || picking === null) return;
    const matches = item.pairs.map((_, i) => mine.matches?.[i] ?? null).map((m) => (m === right ? null : m));
    matches[picking] = right;
    setPicking(null);
    set({ matches, checked: false });
  };

  const ready =
    item.kind === 'choice' ? mine.pick !== undefined : item.kind === 'match' && item.pairs.every((_, i) => mine.matches?.[i] != null);
  const moveOn = mine.done || essay.done || (!graded && mine.pick !== undefined);

  let verdict: React.ReactNode = null;
  if (item.kind === 'open') {
    verdict = essay.done && (
      <Verdict tone="neutral" head="Selesai ditulis. Tidak dikirim ke mana pun.">
        {item.sample && <>Contoh jawaban: {item.sample}</>}
      </Verdict>
    );
  } else if (mine.shown) {
    verdict = (
      <Verdict tone="neutral" head={item.kind === 'choice' ? `Jawabannya: ${item.options[item.correct ?? 0]}` : 'Ini pasangan yang benar.'}>
        {item.explanation}
      </Verdict>
    );
  } else if (mine.done) {
    verdict = <Verdict tone="right" head="Benar.">{item.explanation}</Verdict>;
  } else if (mine.checked) {
    const reason = item.kind === 'choice' ? item.why[mine.pick ?? -1] : `${rightPairs(item, mine.matches || [])} dari ${item.pairs.length} pasangan benar.`;
    verdict = (
      <Verdict tone="wrong" head="Belum tepat.">
        {reason} Coba lagi.
      </Verdict>
    );
  }

  const scored = items.filter(isGraded);
  const firstTime = scored.filter((q) => progress[itemKey(q)]?.first).length;

  const copy = (
    <IconButton
      label="Salin soal"
      icon={<Copy size={16} />}
      className="mr-auto"
      onClick={() => {
        navigator.clipboard.writeText(asText(title, items));
        toast.success('Soal disalin');
      }}
    />
  );

  return (
    <div className="flex h-full w-full flex-col bg-white font-sans select-none">
      {/* The card's frame already carries the title; this row is only for moving between questions. */}
      {many && !finished && (
        <header className="no-print flex shrink-0 items-center justify-center gap-2 border-b border-ink/10 py-1">
          <IconButton label="Sebelumnya" icon={<ChevronLeft size={18} />} disabled={index === 0} onClick={() => go(index - 1)} />
          <span className="text-sm tabular-nums text-ink/65">{`Soal ${index + 1} dari ${items.length}`}</span>
          <IconButton label="Berikutnya" icon={<ChevronRight size={18} />} disabled={index === items.length - 1} onClick={() => go(index + 1)} />
        </header>
      )}

      {finished ? (
        <motion.div variants={variants.scaleIn} initial="hidden" animate="show" className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          {scored.length ? (
            <>
              <p className="font-display text-5xl font-bold text-trido">{`${firstTime} dari ${scored.length}`}</p>
              <p className="text-ink/75">benar pada percobaan pertama</p>
            </>
          ) : (
            <p className="text-ink/75">Kuis selesai. Tidak ada soal yang dinilai.</p>
          )}
          <Button variant="primary" icon={<RotateCcw size={16} />} onClick={restart} className="no-print mt-3">
            Ulangi kuis
          </Button>
        </motion.div>
      ) : (
        <>
          <motion.div key={key} variants={variants.fadeUp} initial="hidden" animate="show" className="min-h-0 flex-1 overflow-y-auto p-4">
            <p className="mb-3 font-display text-lg font-bold leading-snug text-ink">{item.question}</p>

            {item.kind === 'choice' && (
              <div role="radiogroup" aria-label="Pilihan jawaban" className="space-y-2">
                {!item.options.length && <p className="text-sm text-ink/65">Soal ini belum punya pilihan jawaban.</p>}
                {item.options.map((option, i) => {
                  const chosen = mine.pick === i;
                  const right = mine.done && i === item.correct;
                  const wrong = chosen && mine.checked && !mine.done;
                  return (
                    <Button
                      key={i}
                      role="radio"
                      aria-checked={chosen}
                      disabled={mine.done}
                      onClick={() => set({ pick: i, checked: false })}
                      className={`${OPTION} ${
                        right ? 'border-emerald-600 bg-emerald-50 text-emerald-900' : wrong ? 'border-rose-500 bg-rose-50 text-rose-900' : chosen ? 'border-trido bg-trido/5' : ''
                      }`}
                    >
                      <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-ink/5 text-xs font-bold">
                        {right ? <Check size={14} /> : wrong ? <X size={14} /> : String.fromCharCode(65 + i)}
                      </span>
                      <span className="min-w-0 break-words">{option}</span>
                    </Button>
                  );
                })}
              </div>
            )}

            {item.kind === 'match' && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  {item.pairs.map((pair, i) => {
                    const partner = mine.matches?.[i] != null ? item.pairs[mine.matches[i] as number]?.right : '';
                    return (
                      <Button
                        key={i}
                        disabled={mine.done}
                        pressed={picking === i}
                        onClick={() => setPicking(picking === i ? null : i)}
                        className={`${OPTION} flex-col items-start gap-1 ${picking === i ? 'border-trido bg-trido/5' : ''}`}
                      >
                        <span className="break-words">{pair.left}</span>
                        {partner && <span className="text-sm text-trido">dengan: {partner}</span>}
                      </Button>
                    );
                  })}
                </div>
                <div className="space-y-2">
                  {shuffled(item.pairs.map((_, i) => i), key).map((i) => (
                    <Button
                      key={i}
                      disabled={mine.done || picking === null}
                      onClick={() => setMatch(i)}
                      className={`${OPTION} ${mine.matches?.includes(i) ? 'bg-ink/5 text-ink/65' : ''} ${picking !== null ? 'border-dashed border-trido' : ''}`}
                    >
                      <span className="break-words">{item.pairs[i].right}</span>
                    </Button>
                  ))}
                </div>
              </div>
            )}

            {item.kind === 'open' && (
              <textarea
                aria-label="Jawaban"
                value={essay.text}
                disabled={essay.done}
                onChange={(e) => setEssays({ ...essays, [key]: { text: e.target.value, done: false } })}
                placeholder={item.placeholder || 'Tulis jawabanmu di sini'}
                className="h-32 w-full resize-none rounded-control border-2 border-ink/15 p-3 text-base text-ink outline-none focus:border-trido disabled:bg-ink/3"
              />
            )}

            {hinted === key && item.hint && (
              <p className="mt-3 flex gap-2 rounded-control bg-sun/20 p-3 text-sm text-ink">
                <Lightbulb size={16} className="mt-0.5 shrink-0" />
                {item.hint}
              </p>
            )}

            <div role="status" aria-live="polite">{verdict}</div>
            {item.kind === 'choice' && item.correct === null && item.options.length > 0 && (
              <p className="mt-3 text-sm text-ink/65">Kunci jawaban belum diisi, jadi jawaban tidak dinilai.</p>
            )}
          </motion.div>

          <footer className="no-print flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-ink/10 p-2">
            {copy}
            {!mine.done && !essay.done && item.hint && (
              <Button variant="ghost" icon={<Lightbulb size={16} />} onClick={() => setHinted(key)}>
                Petunjuk
              </Button>
            )}
            {graded && !mine.done && (
              <>
                <Button variant="ghost" onClick={reveal}>Tampilkan jawaban</Button>
                <Button variant="primary" disabled={!ready} onClick={check}>Periksa</Button>
              </>
            )}
            {item.kind === 'open' && !essay.done && (
              <Button variant="primary" disabled={!essay.text.trim()} onClick={() => setEssays({ ...essays, [key]: { ...essay, done: true } })}>
                Selesai menulis
              </Button>
            )}
            {moveOn && (
              <>
                {!many && (
                  <Button variant="ghost" icon={<RotateCcw size={16} />} onClick={restart}>Ulangi kuis</Button>
                )}
                {many && (
                  <Button variant="primary" onClick={() => (index < items.length - 1 ? go(index + 1) : setFinished(true))}>
                    {index < items.length - 1 ? 'Soal berikutnya' : 'Lihat hasil'}
                  </Button>
                )}
              </>
            )}
          </footer>
        </>
      )}
    </div>
  );
};

const TONE = {
  right: 'border-emerald-600 bg-emerald-50 text-emerald-900',
  wrong: 'border-rose-500 bg-rose-50 text-rose-900',
  neutral: 'border-trido bg-trido/5 text-ink',
};

/** What happened and why, in words, so colour is never the only signal. */
function Verdict({ tone, head, children }: { tone: keyof typeof TONE; head: string; children?: React.ReactNode }) {
  return (
    <div className={`mt-3 rounded-control border-l-4 p-3 text-sm leading-relaxed ${TONE[tone]}`}>
      <strong className="block text-base">{head}</strong>
      {children}
    </div>
  );
}
