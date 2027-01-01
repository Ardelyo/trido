import React, { useState } from 'react';
import { ArrowRight, Ear, FileText } from 'lucide-react';
import { useStore } from '../../store';
import { useAiStatusView } from '../../services/aiStatus';
import { useVoice } from '../../services/voice';
import { planPrompt } from '../../services/lesson';
import { Logo } from '../landing/shared';
import { Button } from '../ui/Button';
import { AppMenu } from './AppMenu';
import { Stepper } from './Stepper';

/** Requests that work in one click and show what Trido does: sources, a lesson, a quiz. */
export const PLAN_EXAMPLES = [
  { label: 'Gunung api untuk kelas 5', prompt: 'Jelaskan gunung api untuk kelas 5 di papan, dengan gambar dan sumbernya.' },
  { label: 'Pelajaran pecahan 2 × 40 menit', prompt: 'Rancang pelajaran 2 x 40 menit tentang pecahan untuk kelas 4, lalu pasang di papan.' },
  { label: 'Kuis 5 soal siklus air', prompt: 'Buat kuis 5 soal tentang siklus air untuk kelas 5 di papan.' },
];

const GRADES = ['Kelas 3', 'Kelas 4', 'Kelas 5', 'Kelas 6', 'Kelas 7', 'Kelas 8'];
const DURATIONS = [40, 70, 80, 120];

const HOW = [
  ['Rencanakan', 'Tulis topik, kelas, dan lama pelajaran.'],
  ['Siapkan', 'Trido menyusun materi dan kuis. Anda periksa.'],
  ['Mengajar', 'Layar penuh, satu bagian tiap kali, alat di bawah.'],
  ['Ringkasan', 'Lihat waktu terpakai, simpan, bagikan.'],
];

interface Props {
  /** Send the plan to the Asisten. */
  onRun: (prompt: string) => void;
  /** Go to the board without asking for anything. */
  onBoard: () => void;
  /** The board already holds work that can be continued. */
  current: { title: string } | null;
  onResume: (sessionId: string) => void;
  onOpenSettings: () => void;
  onLanding?: () => void;
}

/** Step 1, Rencanakan: its own page, so nothing else competes with the one question. */
export const PlanScreen: React.FC<Props> = ({ onRun, onBoard, current, onResume, onOpenSettings, onLanding }) => {
  const ai = useAiStatusView((s) => s.status);
  const sessions = useStore((s) => s.sessions);
  const currentSessionId = useStore((s) => s.currentSessionId);
  const micOn = useVoice((s) => s.active);
  const toggleMic = useVoice((s) => s.toggle);
  const [topic, setTopic] = useState('');
  const [grade, setGrade] = useState('Kelas 5');
  const [minutes, setMinutes] = useState(70);
  const recent = sessions.filter((s) => s.id !== currentSessionId).slice(0, 3);

  const chips = (label: string, options: Array<[string, boolean, () => void]>) => (
    <fieldset className="mt-4">
      <legend className="mb-1.5 text-sm font-semibold text-ink">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map(([text, on, pick]) => (
          <Button key={text} variant="secondary" pressed={on} onClick={pick} className={on ? 'border-trido bg-trido/10 text-trido hover:bg-trido/10' : ''}>{text}</Button>
        ))}
      </div>
    </fieldset>
  );

  return (
    <div className="fixed inset-0 z-[60] flex flex-col overflow-y-auto bg-paper font-sans text-ink">
      <header className="flex h-16 shrink-0 items-center gap-3 border-b border-ink/10 bg-white px-4 lg:px-6">
        <Logo />
        <div className="hidden flex-1 justify-center lg:flex"><Stepper current={0} /></div>
        <div className="ml-auto"><AppMenu onLanding={onLanding} /></div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 content-start gap-4 p-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:p-6">
        <section className="rounded-sheet bg-white p-5 sm:p-7">
          <h1 className="font-display text-3xl font-bold leading-tight sm:text-4xl">
            Mau mengajar <span className="rounded-control bg-sun px-2 box-decoration-clone">apa hari ini?</span>
          </h1>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button variant="secondary" pressed={micOn} onClick={() => toggleMic()} icon={<Ear size={20} />} className="min-h-14 px-5 text-base">
              {micOn ? 'Mikrofon menyala' : 'Nyalakan “Hey Trido”'}
            </Button>
            <span className="text-sm text-ink/65">Lalu ucapkan “Trido, buat pelajaran siklus air untuk kelas 5”.</span>
          </div>
          <form onSubmit={(e) => { e.preventDefault(); if (topic.trim() && ai.ready) onRun(planPrompt(topic, grade, minutes)); }}>
            <label htmlFor="plan-topic" className="mt-5 block text-sm font-semibold">Topik pelajaran</label>
            <input
              id="plan-topic"
              autoFocus
              value={topic}
              onChange={(e) => setTopic(e.target.value.slice(0, 120))}
              placeholder="Contoh: siklus air"
              autoComplete="off"
              className="mt-1.5 h-14 w-full rounded-surface border border-ink/20 px-4 text-lg outline-none focus-visible:ring-2 focus-visible:ring-sun"
            />
            {chips('Kelas', GRADES.map((g) => [g, g === grade, () => setGrade(g)]))}
            {chips('Lama pelajaran', DURATIONS.map((d) => [`${d} menit`, d === minutes, () => setMinutes(d)]))}
            {!ai.ready && <p role="status" className="mt-4 text-sm text-ink/75">{ai.detail}</p>}
            <div className="mt-5 flex flex-wrap items-center gap-2">
              {ai.ready
                ? <Button type="submit" variant="primary" disabled={!topic.trim()} className="px-6 text-base">Siapkan dengan Trido</Button>
                : <Button variant="primary" onClick={onOpenSettings}>Atur AI</Button>}
              <Button variant="ghost" onClick={onBoard}>{current ? 'Kembali ke papan' : 'Langsung ke papan kosong'}</Button>
            </div>
          </form>
          {ai.ready && (
            <div className="mt-4 flex flex-wrap items-center gap-x-1 border-t border-ink/10 pt-3">
              <span className="text-sm text-ink/65">Atau coba:</span>
              {PLAN_EXAMPLES.map((ex) => <Button key={ex.label} variant="ghost" className="text-trido" onClick={() => onRun(ex.prompt)}>{ex.label}</Button>)}
            </div>
          )}
        </section>

        <div className="flex flex-col gap-4">
          {(current || recent.length > 0) && (
            <section aria-labelledby="resume-title" className="rounded-sheet bg-white p-5">
              <h2 id="resume-title" className="font-display text-base font-bold">Lanjutkan</h2>
              <ul className="mt-2 space-y-1">
                {current && (
                  <li>
                    <Button variant="secondary" onClick={onBoard} icon={<FileText size={18} className="shrink-0 text-trido" />} className="w-full justify-start rounded-control">
                      <span className="min-w-0 flex-1 truncate text-left">{current.title}</span>
                      <ArrowRight size={16} className="shrink-0" />
                    </Button>
                  </li>
                )}
                {recent.map((s) => (
                  <li key={s.id}>
                    <Button variant="ghost" onClick={() => onResume(s.id)} icon={<FileText size={18} className="shrink-0 text-ink/50" />} className="w-full justify-start rounded-control">
                      <span className="min-w-0 flex-1 truncate text-left">{s.title}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section aria-labelledby="how-title" className="rounded-sheet bg-white p-5">
            <h2 id="how-title" className="font-display text-base font-bold">Begini alurnya</h2>
            <ol className="mt-3 space-y-3">
              {HOW.map(([name, text], i) => (
                <li key={name} className="flex gap-3">
                  <span className="grid size-7 shrink-0 place-items-center rounded-full border border-ink/20 text-xs font-bold">{i + 1}</span>
                  <span className="text-sm leading-snug"><b className="block">{name}</b><span className="text-ink/65">{text}</span></span>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </main>
    </div>
  );
};
