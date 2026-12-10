import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { planPrompt } from '../services/lesson';
import { useStore } from '../store';
import { useDensity } from '../services/density';
import { useAiStatusView } from '../services/aiStatus';
import { Button, IconButton } from './ui/Button';

/** Requests that work in one click on an empty board and show what Trido does: sources, a lesson, a quiz. */
export const WELCOME_EXAMPLES = [
  { label: 'Gunung api untuk kelas 5', prompt: 'Jelaskan gunung api untuk kelas 5 di papan, dengan gambar dan sumbernya.' },
  { label: 'Pelajaran pecahan 2 × 40 menit', prompt: 'Rancang pelajaran 2 x 40 menit tentang pecahan untuk kelas 4, lalu pasang di papan.' },
  { label: 'Kuis 5 soal siklus air', prompt: 'Buat kuis 5 soal tentang siklus air untuk kelas 5 di papan.' },
];

interface Props {
  /** Fabric canvas, to know whether anything has been drawn. */
  canvasRef: React.MutableRefObject<any>;
  onRun: (prompt: string) => void;
  onOpenSettings: () => void;
}

/** Whether the board has anything on it: a card, or a drawn object. */
function useBoardIsEmpty(canvasRef: React.MutableRefObject<any>): boolean {
  const cards = useStore((s) => Object.keys(s.domElements).length);
  const [drawn, setDrawn] = useState(0);
  useEffect(() => {
    let c: any = null;
    let tries = 0;
    const update = () => setDrawn(c?.getObjects?.().length ?? 0);
    const attach = () => {
      c = canvasRef.current;
      if (!c) { if (tries++ < 40) timer = setTimeout(attach, 250); return; }
      update();
      c.on('object:added', update);
      c.on('object:removed', update);
    };
    let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(attach, 0);
    return () => {
      if (timer) clearTimeout(timer);
      c?.off?.('object:added', update);
      c?.off?.('object:removed', update);
    };
  }, [canvasRef]);
  return cards === 0 && drawn === 0;
}

const GRADES = ['Kelas 3', 'Kelas 4', 'Kelas 5', 'Kelas 6', 'Kelas 7', 'Kelas 8'];
const DURATIONS = [40, 70, 80, 120];

/** Step 1, Rencanakan: topic, grade and length; Trido's agents do the rest on this board. */
const PlanForm: React.FC<{ onRun: (prompt: string) => void }> = ({ onRun }) => {
  const [topic, setTopic] = useState('');
  const [grade, setGrade] = useState('Kelas 5');
  const [minutes, setMinutes] = useState(70);
  function chips<T extends string | number>(label: string, values: T[], value: T, set: React.Dispatch<React.SetStateAction<any>>, text: (v: T) => string) {
    return (
    <div role="group" aria-label={label} className="mt-3 flex flex-wrap items-center gap-1.5">
      {values.map((v) => (
        <Button key={v} variant={v === value ? 'primary' : 'secondary'} pressed={v === value} onClick={() => set(v)}>{text(v)}</Button>
      ))}
    </div>
    );
  }
  return (
    <form className="mt-5" onSubmit={(e) => { e.preventDefault(); if (topic.trim()) onRun(planPrompt(topic, grade, minutes)); }}>
      <label htmlFor="plan-topic" className="block text-sm font-semibold text-ink/65">Topik pelajaran</label>
      <input
        id="plan-topic"
        value={topic}
        onChange={(e) => setTopic(e.target.value.slice(0, 120))}
        placeholder="Contoh: siklus air"
        autoComplete="off"
        className="mt-1.5 min-h-(--hit) w-full rounded-control border border-ink/20 px-4 text-base text-ink outline-none focus-visible:ring-2 focus-visible:ring-sun"
      />
      {chips('Kelas', GRADES, grade, setGrade, (v) => v)}
      {chips('Lama pelajaran', DURATIONS, minutes, setMinutes, (v) => `${v} menit`)}
      <Button type="submit" variant={topic.trim() ? 'primary' : 'secondary'} disabled={!topic.trim()} className="mt-4 w-full">Siapkan dengan Trido</Button>
    </form>
  );
};

/**
 * The first thing on an empty board: plan a lesson, or run an example in one click.
 * It goes away as soon as anything is on the board, or when closed.
 */
export const BoardWelcome: React.FC<Props> = ({ canvasRef, onRun, onOpenSettings }) => {
  const empty = useBoardIsEmpty(canvasRef);
  const status = useAiStatusView((s) => s.status);
  const thinking = useStore((s) => s.isThinking);
  const drawerOpen = useStore((s) => s.isAiDrawerOpen);
  const kelas = useDensity((s) => s.density === 'kelas');
  const [closed, setClosed] = useState(false);
  // In Kelas mode there is no room for this card beside the Asisten drawer, which greets the teacher itself.
  if (!empty || closed || thinking || (kelas && drawerOpen)) return null;

  return (
    <div
      className={`pointer-events-none absolute inset-0 z-20 flex items-center justify-center pl-24 pr-6 pb-28 pt-20 @4xl:pt-4 ${drawerOpen ? 'sm:pr-[26rem]' : ''}`}
    >
      <section
        aria-labelledby="board-welcome-title"
        className="pointer-events-auto relative w-full max-w-2xl max-h-full overflow-y-auto rounded-sheet bg-white border border-ink/10 shadow-float p-6 sm:p-8"
      >
        <IconButton label="Tutup sambutan" icon={<X className="size-5" />} onClick={() => setClosed(true)} className="absolute right-3 top-3" />
        <h2 id="board-welcome-title" className="font-display text-2xl sm:text-3xl font-bold text-ink leading-tight pr-10">
          Papan siap. <span className="bg-sun px-1.5 rounded-control box-decoration-clone">Mau mengajar apa hari ini?</span>
        </h2>
        <p className="mt-3 text-base text-ink/75 leading-relaxed">
          Tim agen Trido menyusun pelajarannya di papan, dengan sumber yang bisa dicek. Anda periksa, lalu mengajar di papan yang sama.
        </p>

        {status.ready ? (
          <>
            <PlanForm onRun={onRun} />
            <p className="mt-5 text-sm font-semibold text-ink/65">Atau coba salah satu:</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {WELCOME_EXAMPLES.map((ex) => (
                <Button key={ex.label} variant="ghost" onClick={() => onRun(ex.prompt)} className="text-trido">
                  {ex.label}
                </Button>
              ))}
            </div>
            <Button variant="ghost" onClick={() => setClosed(true)} className="mt-1">Langsung ke papan kosong</Button>
          </>
        ) : (
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <p className="text-sm text-ink/75 flex-1 min-w-[12rem]">{status.detail}</p>
            <Button variant="primary" onClick={onOpenSettings}>Atur AI</Button>
          </div>
        )}
      </section>
    </div>
  );
};
