import React, { useEffect, useState } from 'react';
import { Mic, X } from 'lucide-react';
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

/**
 * The first thing on an empty board: what Trido is, three requests that run in one click, and the
 * microphone. It goes away as soon as anything is on the board, or when closed.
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
        className="pointer-events-auto relative w-full max-w-xl max-h-full overflow-y-auto rounded-sheet bg-white border border-ink/10 shadow-float p-6 sm:p-8"
      >
        <IconButton label="Tutup sambutan" icon={<X className="size-5" />} onClick={() => setClosed(true)} className="absolute right-3 top-3" />
        <h2 id="board-welcome-title" className="font-display text-2xl sm:text-3xl font-bold text-ink leading-tight pr-10">
          Papan siap. <span className="bg-sun px-1.5 rounded-control box-decoration-clone">Mau mengajar apa hari ini?</span>
        </h2>
        <p className="mt-3 text-base text-ink/75 leading-relaxed">
          Ketik atau ucapkan permintaan Anda. Tim agen Trido menyusun materinya di papan, dengan sumber yang bisa dicek,
          dan setiap perubahan bisa dibatalkan.
        </p>
        <p className="mt-2 text-sm text-ink/75">
          Tanpa mengetik: tekan <strong>Hey Trido</strong> di bawah, lalu ucapkan “Trido, lingkari …”, “Trido, lanjut”, atau “Trido, buka pengaturan”.
        </p>

        {status.ready ? (
          <>
            <p className="mt-6 text-sm font-semibold text-ink/65">Coba salah satu:</p>
            <div className="mt-2 flex flex-col gap-2">
              {WELCOME_EXAMPLES.map((ex) => (
                <Button key={ex.label} variant="secondary" onClick={() => onRun(ex.prompt)} className="justify-start text-left w-full rounded-surface">
                  {ex.label}
                </Button>
              ))}
            </div>
            <p className="mt-5 flex items-center gap-2 text-sm text-ink/65">
              <Mic className="size-4 text-trido shrink-0" aria-hidden />
              Atau tekan tombol mikrofon di bawah dan bicara.
            </p>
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
