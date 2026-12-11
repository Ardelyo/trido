import React, { useMemo } from 'react';
import { Check, LayoutGrid, Plus, Wand2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../../store';
import { hasCards, isLessonPage, outlineOf, type Section } from '../../services/lesson';
import { patchCard, useTeaching } from '../../services/teaching';
import { Button, IconButton } from '../ui/Button';

/** The sections of the board, live. */
export function useOutline(): Section[] {
  const { pages, currentPageIndex, domElements } = useStore(useShallow((s) => ({
    pages: s.pages, currentPageIndex: s.currentPageIndex, domElements: s.domElements,
  })));
  return useMemo(() => outlineOf(pages, currentPageIndex, domElements), [pages, currentPageIndex, domElements]);
}

export const phaseDot = (phase: string | null): string =>
  phase === 'mengaplikasi' ? 'bg-sun text-ink'
    : phase === 'merefleksi' ? 'bg-ink text-white'
      : phase === 'memahami' ? 'bg-trido text-white'
        : 'bg-ink/10 text-ink';

/** One row of the lesson, used here and in the teaching "Halaman" panel. */
export const SectionRow: React.FC<{ section: Section; index: number; current: boolean; onSelect: () => void }> = ({ section, index, current, onSelect }) => (
  <Button
    variant="ghost"
    aria-current={current ? 'true' : undefined}
    onClick={onSelect}
    className={`w-full justify-start gap-3 rounded-surface px-2.5 py-2 text-left whitespace-normal ${current ? 'bg-white text-ink ring-2 ring-trido hover:bg-white' : ''}`}
  >
    <span className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold ${phaseDot(section.phase)}`}>{index + 1}</span>
    <span className="min-w-0 flex-1">
      <span className="block text-xs font-medium text-ink/65">{section.label}{section.minutes ? ` · ${section.minutes} mnt` : ''}</span>
      <span className="block truncate text-sm font-semibold">{section.title}</span>
    </span>
    {section.reviewed && <Check size={16} strokeWidth={3} className="shrink-0 text-emerald-700" aria-label="sudah diperiksa" />}
  </Button>
);

/** Siapkan, left column: the lesson in order, and the pages of the board underneath. */
export const LessonPanel: React.FC<{ onPick?: () => void }> = ({ onPick }) => {
  const sections = useOutline();
  const at = useTeaching((s) => s.at);
  const goTo = useTeaching((s) => s.goTo);
  const showAll = useTeaching((s) => s.showAll);
  const { pages, currentPageIndex, switchPage, addPage, busy } = useStore(useShallow((s) => ({
    pages: s.pages, currentPageIndex: s.currentPageIndex, switchPage: s.switchPage, addPage: s.addPage, busy: s.isThinking || s.isActing,
  })));
  const listed = hasCards(sections);
  const lesson = isLessonPage(sections, currentPageIndex);
  const cards = sections.filter((s) => s.cardId);
  const reviewed = cards.filter((s) => s.reviewed).length;
  const minutes = cards.reduce((sum, s) => sum + (s.minutes || 0), 0);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <h2 className="flex items-baseline justify-between px-4 pt-4 font-display text-base font-bold text-ink">
        {lesson || !listed ? 'Alur pelajaran' : 'Isi papan'}
        {minutes > 0 && <span className="font-sans text-xs font-medium text-ink/65">{minutes} menit</span>}
      </h2>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 custom-scrollbar">
        {listed ? (
          <>
            <ol className="space-y-1.5">
              {sections.map((s, i) => (
                <li key={s.key}><SectionRow section={s} index={i} current={s.key === at} onSelect={() => { onPick?.(); goTo(s.key); }} /></li>
              ))}
            </ol>
            <Button variant="ghost" pressed={at === null} icon={<LayoutGrid size={16} />} onClick={() => { onPick?.(); showAll(); }} className={`mt-2 w-full justify-start rounded-surface ${at === null ? 'bg-ink/5' : ''}`}>
              Lihat seluruh papan
            </Button>
          </>
        ) : (
          <p className="px-1 text-sm leading-relaxed text-ink/65">Belum ada pelajaran di halaman ini. Minta lewat Asisten, atau tulis bebas di papan.</p>
        )}
      </div>

      {lesson && cards.length > 0 && (
        <div className="px-4 pb-3">
          <div className="h-1.5 overflow-hidden rounded-full bg-ink/10" aria-hidden>
            <div className="h-full rounded-full bg-emerald-700 transition-[width]" style={{ width: `${(reviewed / cards.length) * 100}%` }} />
          </div>
          <p className="mt-1.5 text-xs text-ink/65">Diperiksa {reviewed} dari {cards.length} bagian</p>
        </div>
      )}

      <div className="border-t border-ink/10 px-3 py-2.5">
        <p className="px-1 pb-1.5 text-xs font-semibold text-ink/65">Halaman</p>
        <div className="flex max-h-28 flex-wrap items-center gap-1 overflow-y-auto">
          {pages.map((_, i) => (
            <IconButton key={i} label={`Halaman ${i + 1}`} disabled={busy} variant={i === currentPageIndex ? 'primary' : 'ghost'} icon={<span className="text-sm font-bold">{i + 1}</span>} onClick={() => { onPick?.(); switchPage(i); }} />
          ))}
          <IconButton label="Tambah halaman" disabled={busy} variant="secondary" icon={<Plus size={18} />} onClick={() => addPage()} />
        </div>
      </div>
    </div>
  );
};

/** Under the board: the teacher's check and private note for the section being looked at. */
export const SectionBar: React.FC<{ onAsk: (prompt: string) => void }> = ({ onAsk }) => {
  const sections = useOutline();
  const at = useTeaching((s) => s.at);
  const busy = useStore((s) => s.isThinking || s.isActing);
  const page = useStore((x) => x.currentPageIndex);
  const s = sections.find((x) => x.key === at);
  if (!s?.cardId || !isLessonPage(sections, page)) return null;
  const id = s.cardId;

  return (
    <section aria-label={`Bagian ${s.title}`} className="flex shrink-0 flex-wrap items-center gap-2 rounded-surface bg-white p-2.5">
      <label className="min-w-[11rem] flex-1">
        <span className="block px-1 text-xs font-semibold text-ink/65">Catatan guru (siswa tidak melihat)</span>
        <textarea
          rows={1}
          value={s.teacherNote}
          onChange={(e) => patchCard(id, { teacherNote: e.target.value.slice(0, 600) })}
          placeholder="Pengingat Anda…"
          className="mt-0.5 block w-full resize-none rounded-control px-1 text-sm leading-relaxed text-ink outline-none focus-visible:ring-2 focus-visible:ring-sun"
        />
      </label>
      <div className="flex flex-wrap items-center gap-1.5">
        {s.unverified && <p className="text-xs font-semibold text-amber-800">Belum ada sumber, periksa isinya</p>}
        {s.phase !== 'kuis' && (
          <Button variant="ghost" disabled={busy} icon={<Wand2 size={16} />} onClick={() => onAsk(`Buat isi kartu "${s.title}" lebih mudah dibaca siswa: kalimat pendek dan kata sederhana. Ubah kartu itu langsung.`)}>
            Permudah bahasanya
          </Button>
        )}
        <Button pressed={s.reviewed} onClick={() => patchCard(id, { reviewed: !s.reviewed })} icon={<Check size={16} />} className={s.reviewed ? 'border-emerald-700/40 text-emerald-800' : ''}>
          {s.reviewed ? 'Sudah diperiksa' : 'Tandai diperiksa'}
        </Button>
      </div>
    </section>
  );
};
