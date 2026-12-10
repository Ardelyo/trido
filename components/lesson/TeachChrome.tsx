import React, { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  Calculator, Check, ChevronLeft, ChevronRight, Dices, Ear, Eraser, FileText, Files, Hand, Highlighter,
  LayoutGrid, List, Menu, Pencil, Redo2, Send, Timer, Trophy, Undo2, Users, X, ArrowLeftRight, HelpCircle, Lightbulb, Wand2, Circle,
} from 'lucide-react';
import { useStore } from '../../store';
import { useScreens } from '../../services/screens';
import { useAiStatusView } from '../../services/aiStatus';
import { dockToolOf, patchCard, PEN_COLORS, PEN_WIDTHS, showSection, useTeaching, type DockTool } from '../../services/teaching';
import { announce, useVoice } from '../../services/voice';
import { Button, IconButton } from '../ui/Button';
import { SectionRow, useOutline } from './LessonOutline';

type Pop = 'pens' | 'ask' | 'tools' | 'menu' | 'pages' | 'notes' | null;

const CHIP = 'pointer-events-auto bg-white shadow-float';
const POD = `${CHIP} flex items-center gap-1 rounded-sheet p-2`;
const TOOL = 'h-18 w-18 flex-col gap-1 rounded-surface px-0 text-xs max-sm:h-14 max-sm:w-12';
const POPOVER = `${CHIP} absolute rounded-sheet border border-ink/10 p-3`;
const ROW = 'w-full justify-start rounded-control';

/** Counts a section's planned minutes down. Tap to pause. */
const SectionTimer: React.FC<{ sectionKey: string; minutes: number | null }> = ({ sectionKey, minutes }) => {
  const [left, setLeft] = useState<Record<string, number>>({});
  const [paused, setPaused] = useState(false);
  const seconds = left[sectionKey] ?? (minutes ?? 0) * 60;
  useEffect(() => {
    if (!minutes || paused) return;
    const id = setInterval(() => {
      setLeft((all) => ({ ...all, [sectionKey]: Math.max(0, (all[sectionKey] ?? minutes * 60) - 1) }));
    }, 1000);
    return () => clearInterval(id);
  }, [sectionKey, minutes, paused]);
  if (!minutes) return null;
  const text = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  return (
    <Button
      onClick={() => setPaused(!paused)}
      aria-label={`${paused ? 'Lanjutkan' : 'Jeda'} timer, sisa ${text}`}
      className={`${CHIP} absolute right-4 top-4 gap-3 border-0 px-5 font-display text-xl font-bold tabular-nums`}
    >
      <span className={`size-3 rounded-full ${paused ? 'bg-ink/25' : seconds === 0 ? 'bg-rose-600' : 'bg-sun'}`} />
      {text}
    </Button>
  );
};

interface Props {
  title: string;
  /** Send a request to the Asisten (opens its drawer). */
  onAsk: (prompt: string) => void;
}

/**
 * Everything on screen while teaching. The board stays the same board; only the controls change.
 * The dock is three pods so the board shows between them, reachable from either side.
 */
export const TeachChrome: React.FC<Props> = ({ title, onAsk }) => {
  const sections = useOutline();
  const { at, swapped, pen, goTo, step, pause, finish, setDockTool, setPen, swap } = useTeaching();
  const activeTool = useStore((s) => s.activeTool);
  const brushColor = useStore((s) => s.brushColor);
  const drawerOpen = useStore((s) => s.isAiDrawerOpen);
  const ai = useAiStatusView((s) => s.status);
  const listening = useVoice((s) => s.active);
  const toggleVoice = useVoice((s) => s.toggle);
  const [pop, setPop] = useState<Pop>(null);
  const [asked, setAsked] = useState('');

  const index = Math.max(0, sections.findIndex((s) => s.key === at));
  const section = sections[index];
  const tool = dockToolOf(activeTool, brushColor);
  const quiz = sections.find((s) => s.phase === 'kuis');
  const toggle = (p: Pop) => setPop((now) => (now === p ? null : p));

  // A presentation remote and the keyboard turn the sections.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable="true"]')) return;
      if (useScreens.getState().screen) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); step('next'); }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); step('prev'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step]);

  // A card added during class (an answer from Tanya Trido) comes straight to the front.
  const page = useStore((s) => s.currentPageIndex);
  const cardIds = useStore(useShallow((s) => Object.keys(s.domElements)));
  const seen = useRef({ page, cardIds });
  useEffect(() => {
    const before = seen.current;
    seen.current = { page, cardIds };
    if (before.page !== page) return;
    const added = cardIds.find((id) => !before.cardIds.includes(id));
    if (added) goTo(added);
  }, [page, cardIds, goTo]);

  // Keep the section centred when the window or the drawer changes size.
  useEffect(() => {
    const fit = () => { if (section) showSection(section); };
    const later = setTimeout(fit, 350);
    window.addEventListener('resize', fit);
    return () => { clearTimeout(later); window.removeEventListener('resize', fit); };
  }, [drawerOpen, section?.key]);

  if (!section) return null;

  const ask = (prompt: string) => { setPop(null); setAsked(''); onAsk(prompt); };
  const open = (toggleWidget: () => void) => () => { setPop(null); toggleWidget(); };
  const store = useStore.getState;

  const toolButton = (id: DockTool, label: string, icon: React.ReactNode) => (
    <Button
      variant={tool === id ? 'primary' : 'ghost'}
      pressed={tool === id}
      aria-label={label}
      icon={icon}
      className={TOOL}
      onClick={() => {
        if (id === 'pen' && tool === 'pen') return toggle('pens');
        setPop(null);
        setDockTool(id);
      }}
    >
      <span className="max-sm:sr-only">{label}</span>
    </Button>
  );

  return (
    <div className="pointer-events-none absolute inset-0 z-40" data-teach-chrome>
      {/* One section on the board at a time, like a slide. */}
      {section.cardId && <style>{`[data-board-root][data-teaching] [data-widget-root]:not([data-card="${section.cardId}"]) { visibility: hidden; }`}</style>}
      <div className={`${CHIP} absolute left-4 top-4 flex min-h-(--hit) max-w-[45%] items-center gap-3 rounded-full px-5`}>
        <b className="truncate font-display text-base text-ink">{title}</b>
        {sections.length > 1 && sections.length <= 10 && (
          <span className="hidden items-center gap-1.5 sm:flex" aria-hidden>
            {sections.map((s, i) => <i key={s.key} className={`h-1.5 w-6 rounded-full ${i <= index ? 'bg-trido' : 'bg-ink/15'}`} />)}
          </span>
        )}
        <span className="shrink-0 text-sm font-semibold text-ink/65">{index + 1}/{sections.length}</span>
      </div>

      <SectionTimer sectionKey={section.key} minutes={section.minutes} />

      <Button onClick={() => toggle('pages')} aria-label="Semua bagian" aria-expanded={pop === 'pages'} className={`${CHIP} absolute left-0 top-1/2 h-28 w-12 -translate-y-1/2 rounded-l-none rounded-r-surface border-0 px-0 text-trido`}>
        <Files size={20} />
      </Button>
      {!drawerOpen && (
        <Button onClick={() => toggle('notes')} aria-label={`Catatan guru${section.teacherNote ? ', ada catatan' : ''}`} aria-expanded={pop === 'notes'} className={`${CHIP} absolute right-0 top-1/2 h-28 w-12 -translate-y-1/2 flex-col rounded-l-surface rounded-r-none border-0 px-0 text-trido`}>
          <FileText size={20} />
          {section.teacherNote && <span className="size-2 rounded-full bg-sun" />}
        </Button>
      )}

      <nav aria-label="Alat mengajar" className={`absolute inset-x-2 bottom-[max(1rem,env(safe-area-inset-bottom))] flex flex-wrap-reverse items-end justify-center gap-2 lg:inset-x-4 lg:justify-between ${swapped ? 'lg:flex-row-reverse' : ''}`}>
        <div className={POD}>
          {toolButton('pen', 'Pena', <Pencil size={24} />)}
          {toolButton('highlight', 'Stabilo', <Highlighter size={24} />)}
          {toolButton('erase', 'Hapus', <Eraser size={24} />)}
          {toolButton('select', 'Pilih', <Hand size={24} />)}
        </div>

        <div className={`${POD} gap-2`}>
          <IconButton label="Bagian sebelumnya" disabled={index === 0} icon={<ChevronLeft size={28} />} onClick={() => step('prev')} className="h-18 w-14 rounded-surface text-ink max-sm:h-14" />
          <Button variant="primary" aria-expanded={pop === 'ask'} onClick={() => toggle('ask')} className="h-18 rounded-surface px-6 text-base max-sm:h-14 max-sm:px-4">
            Tanya Trido
          </Button>
          {index === sections.length - 1 ? (
            <Button onClick={finish} icon={<Check size={20} />} className="h-18 rounded-surface border-0 bg-emerald-700/10 text-emerald-900 hover:bg-emerald-700/15 max-sm:h-14">Selesai</Button>
          ) : (
            <IconButton label="Bagian berikutnya" icon={<ChevronRight size={28} />} onClick={() => step('next')} className="h-18 w-14 rounded-surface text-ink max-sm:h-14" />
          )}
        </div>

        <div className={POD}>
          <Button variant="ghost" aria-label="Urungkan" icon={<Undo2 size={24} />} className={TOOL} onClick={() => store().undoCanvas()}><span className="max-sm:sr-only">Urungkan</span></Button>
          <Button variant="ghost" aria-label="Alat kelas" aria-expanded={pop === 'tools'} icon={<LayoutGrid size={24} />} className={TOOL} onClick={() => toggle('tools')}><span className="max-sm:sr-only">Alat</span></Button>
          <Button
            variant={listening ? 'primary' : 'ghost'}
            pressed={listening}
            aria-label="Hey Trido: perintah suara"
            icon={<Ear size={24} />}
            className={TOOL}
            // One microphone at a time: dictation first, then "Hey Trido".
            onClick={() => (!listening && store().isVoiceListening ? announce('Selesaikan dikte dulu, lalu tekan Hey Trido lagi.') : toggleVoice())}
          >
            <span className="max-sm:sr-only">Hey Trido</span>
          </Button>
          <Button variant="ghost" aria-label="Menu mengajar" aria-expanded={pop === 'menu'} icon={<Menu size={24} />} className={TOOL} onClick={() => toggle('menu')}><span className="max-sm:sr-only">Menu</span></Button>
        </div>
      </nav>

      {pop === 'pens' && (
        <div role="dialog" aria-label="Warna dan tebal pena" className={`${POPOVER} bottom-28 flex items-center gap-1 ${swapped ? 'right-4' : 'left-4'}`}>
          {PEN_COLORS.map((c) => (
            <IconButton key={c.value} label={c.name} pressed={pen.color === c.value} onClick={() => setPen({ color: c.value })}
              icon={<span className={`block size-7 rounded-full ${pen.color === c.value ? 'ring-4 ring-sun' : ''}`} style={{ background: c.value }} />} />
          ))}
          <span className="mx-1 h-8 w-px bg-ink/15" />
          {PEN_WIDTHS.map((w) => (
            <IconButton key={w.value} label={w.name} pressed={pen.width === w.value} onClick={() => setPen({ width: w.value })}
              className={pen.width === w.value ? 'bg-ink/10' : ''}
              icon={<span className="block w-6 rounded-full bg-ink" style={{ height: w.value }} />} />
          ))}
        </div>
      )}

      {pop === 'ask' && (
        <div role="dialog" aria-label="Tanya Trido" className={`${POPOVER} bottom-28 left-1/2 w-[min(36rem,calc(100%-1rem))] -translate-x-1/2`}>
          <div className="flex items-center justify-between pl-2">
            <h2 className="font-display text-lg font-bold text-ink">Tanya Trido</h2>
            <IconButton label="Tutup" icon={<X size={20} />} onClick={() => setPop(null)} />
          </div>
          {!ai.ready && <p role="status" className="px-2 pb-2 text-sm text-ink/75">{ai.detail}</p>}
          <div className="grid gap-2 sm:grid-cols-2">
            <Button className={ROW} disabled={!ai.ready} icon={<Circle size={18} />} onClick={() => ask(`Lingkari kata kunci utama di kartu "${section.title}".`)}>Lingkari kata kunci</Button>
            <Button className={ROW} disabled={!ai.ready} icon={<Wand2 size={18} />} onClick={() => ask(`Jelaskan isi kartu "${section.title}" dengan bahasa yang lebih sederhana dalam satu kartu pendek di dekatnya.`)}>Jelaskan lebih sederhana</Button>
            <Button className={ROW} disabled={!ai.ready} icon={<Lightbulb size={18} />} onClick={() => ask(`Beri satu contoh lain dari kehidupan sehari-hari tentang "${section.title}" dalam satu kartu pendek di dekatnya.`)}>Beri contoh lain</Button>
            <Button className={ROW} disabled={!quiz} icon={<List size={18} />} onClick={() => { setPop(null); if (quiz) goTo(quiz.key); }}>Langsung ke kuis</Button>
          </div>
          <form
            className="mt-2 flex items-center gap-1 rounded-full border border-ink/15 p-1 focus-within:ring-2 focus-within:ring-sun"
            onSubmit={(e) => { e.preventDefault(); if (asked.trim() && ai.ready) ask(asked.trim()); }}
          >
            <input value={asked} onChange={(e) => setAsked(e.target.value)} aria-label="Permintaan untuk Trido" placeholder="Atau ketik permintaan…" className="min-w-0 flex-1 bg-transparent px-3 text-base text-ink outline-none" />
            <IconButton type="submit" variant="primary" label="Kirim" disabled={!asked.trim() || !ai.ready} icon={<Send size={18} />} />
          </form>
        </div>
      )}

      {pop === 'tools' && (
        <div role="dialog" aria-label="Alat kelas" className={`${POPOVER} bottom-28 grid w-72 gap-1 ${swapped ? 'left-4' : 'right-4'}`}>
          <Button className={ROW} icon={<Dices size={18} />} onClick={open(() => store().toggleSpinWheel())}>Pilih siswa acak</Button>
          <Button className={ROW} icon={<Timer size={18} />} onClick={open(() => store().toggleTimer())}>Timer</Button>
          <Button className={ROW} icon={<Trophy size={18} />} onClick={open(() => store().toggleScoreboard())}>Papan skor</Button>
          <Button className={ROW} icon={<Users size={18} />} onClick={open(() => store().toggleAttendance())}>Presensi</Button>
          <Button className={ROW} icon={<Calculator size={18} />} onClick={open(() => store().toggleCalculator())}>Kalkulator</Button>
          <Button className={ROW} icon={<Redo2 size={18} />} onClick={() => store().redoCanvas()}>Ulangi coretan</Button>
        </div>
      )}

      {pop === 'menu' && (
        <div role="dialog" aria-label="Menu mengajar" className={`${POPOVER} bottom-28 grid w-72 gap-1 ${swapped ? 'left-4' : 'right-4'}`}>
          <Button className={ROW} icon={<Files size={18} />} onClick={() => setPop('pages')}>Semua bagian</Button>
          <Button className={ROW} icon={<FileText size={18} />} onClick={() => setPop('notes')}>Catatan guru</Button>
          <Button className={ROW} icon={<ArrowLeftRight size={18} />} onClick={() => { swap(); setPop(null); }}>Tukar sisi alat</Button>
          <Button className={ROW} icon={<HelpCircle size={18} />} onClick={() => { setPop(null); useScreens.getState().openScreen('guide'); }}>Perintah suara dan panduan</Button>
          <Button className={ROW} icon={<ChevronLeft size={18} />} onClick={pause}>Kembali ke Siapkan</Button>
          <Button className={`${ROW} border-0 bg-emerald-700/10 text-emerald-900`} icon={<Check size={18} />} onClick={finish}>Selesai mengajar</Button>
        </div>
      )}

      {pop === 'pages' && (
        <aside aria-label="Semua bagian" className={`${POPOVER} bottom-28 left-4 top-20 w-80 max-w-[calc(100%-2rem)] overflow-y-auto`}>
          <div className="mb-2 flex items-center justify-between pl-1">
            <h2 className="font-display text-base font-bold text-ink">Semua bagian</h2>
            <IconButton label="Tutup" icon={<X size={20} />} onClick={() => setPop(null)} />
          </div>
          <ol className="space-y-1">
            {sections.map((s, i) => (
              <li key={s.key}><SectionRow section={s} index={i} current={s.key === section.key} onSelect={() => { setPop(null); goTo(s.key); }} /></li>
            ))}
          </ol>
        </aside>
      )}

      {pop === 'notes' && (
        <aside aria-label="Catatan guru" className={`${POPOVER} right-4 top-20 w-80 max-w-[calc(100%-2rem)]`}>
          <div className="flex items-center justify-between pl-1">
            <h2 className="font-display text-base font-bold text-ink">Catatan guru</h2>
            <IconButton label="Tutup" icon={<X size={20} />} onClick={() => setPop(null)} />
          </div>
          {section.cardId ? (
            <textarea
              aria-label="Catatan untuk bagian ini"
              rows={7}
              value={section.teacherNote}
              onChange={(e) => patchCard(section.cardId!, { teacherNote: e.target.value.slice(0, 600) })}
              placeholder="Belum ada catatan untuk bagian ini."
              className="mt-1 w-full resize-y rounded-control border border-ink/15 p-3 text-base leading-relaxed text-ink outline-none focus-visible:ring-2 focus-visible:ring-sun"
            />
          ) : <p className="px-1 pb-1 text-sm text-ink/65">Halaman ini belum berisi kartu.</p>}
        </aside>
      )}
    </div>
  );
};
