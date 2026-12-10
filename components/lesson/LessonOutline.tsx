import React, { useMemo } from 'react';
import { Check, Play, Wand2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../../store';
import { hasCards, outlineOf, type Section } from '../../services/lesson';
import { patchCard, useTeaching } from '../../services/teaching';
import { Button } from '../ui/Button';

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

/**
 * Siapkan: the lesson in order, with the teacher's check and private note for the chosen section.
 * Shown only once there is a card on the board.
 */
export const LessonOutline: React.FC<{ onAsk: (prompt: string) => void; onTeach: () => void }> = ({ onAsk, onTeach }) => {
  const sections = useOutline();
  const at = useTeaching((s) => s.at);
  const goTo = useTeaching((s) => s.goTo);
  const running = useTeaching((s) => s.running);
  const busy = useStore((s) => s.isThinking || s.isActing);
  if (!hasCards(sections)) return null;

  const cards = sections.filter((s) => s.cardId);
  const reviewed = cards.filter((s) => s.reviewed).length;
  const minutes = cards.reduce((sum, s) => sum + (s.minutes || 0), 0);
  const selected = sections.find((s) => s.key === at);

  return (
    <section aria-label="Alur pelajaran" className="border-b border-ink/10 px-3 pt-5 pb-4">
      <h2 className="flex items-baseline justify-between px-1 font-display text-base font-bold text-ink">
        Alur pelajaran
        {minutes > 0 && <span className="font-sans text-xs font-medium text-ink/65">{minutes} menit</span>}
      </h2>
      <ol className="mt-3 space-y-1.5">
        {sections.map((s, i) => (
          <li key={s.key}>
            <SectionRow section={s} index={i} current={s.key === at} onSelect={() => goTo(s.key)} />
            {selected?.key === s.key && s.cardId && (
              <div className="mt-2 mb-1 space-y-2 px-1">
                <label className="block text-xs font-semibold text-ink/65" htmlFor="teacher-note">Catatan guru, tidak tampil ke siswa</label>
                <textarea
                  id="teacher-note"
                  rows={3}
                  value={s.teacherNote}
                  onChange={(e) => patchCard(s.cardId!, { teacherNote: e.target.value.slice(0, 600) })}
                  placeholder="Pertanyaan pembuka, hal yang perlu diingat…"
                  className="w-full resize-y rounded-control border border-ink/15 bg-white p-2.5 text-sm leading-relaxed text-ink outline-none focus-visible:ring-2 focus-visible:ring-sun"
                />
                {s.unverified && <p className="text-xs font-semibold text-amber-800">Belum ada sumber. Periksa isinya.</p>}
                <Button pressed={s.reviewed} onClick={() => patchCard(s.cardId!, { reviewed: !s.reviewed })} icon={<Check size={16} />} className={`w-full ${s.reviewed ? 'text-emerald-800' : ''}`}>
                  {s.reviewed ? 'Sudah diperiksa' : 'Tandai sudah diperiksa'}
                </Button>
                {s.phase !== 'kuis' && (
                  <Button
                    variant="ghost"
                    disabled={busy}
                    icon={<Wand2 size={16} />}
                    className="w-full"
                    onClick={() => onAsk(`Buat isi kartu "${s.title}" lebih mudah dibaca siswa: kalimat pendek dan kata sederhana. Ubah kartu itu langsung.`)}
                  >
                    Buat lebih mudah dibaca
                  </Button>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>
      <div className="mt-3 px-1">
        <div className="h-1.5 overflow-hidden rounded-full bg-ink/10" aria-hidden>
          <div className="h-full rounded-full bg-emerald-700 transition-[width]" style={{ width: `${(reviewed / cards.length) * 100}%` }} />
        </div>
        <p className="mt-2 text-xs text-ink/65">Diperiksa {reviewed} dari {cards.length} bagian</p>
      </div>
      {/* Phones hide the header button, so the lesson can be started from here too. */}
      <Button variant="primary" icon={<Play size={16} />} onClick={onTeach} className="mt-3 w-full sm:hidden">
        {running ? 'Lanjut mengajar' : 'Mulai mengajar'}
      </Button>
    </section>
  );
};
