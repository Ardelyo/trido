import React from 'react';
import { ArrowRight, Check, Image as ImageIcon, Save, Share2 } from 'lucide-react';
import { useStore } from '../../store';
import { useScreens, type ScreenName } from '../../services/screens';
import { patchCard, useTeaching } from '../../services/teaching';
import { toast } from '../../utils/toast';
import { Button } from '../ui/Button';
import { Screen } from '../ui/Screen';
import { useOutline } from './LessonOutline';

const minutesOf = (ms: number): string => (ms < 60_000 ? '< 1 mnt' : `${Math.round(ms / 60_000)} mnt`);

/** After the lesson: what the plan said, what really happened, and what to remember next time. */
export const LessonSummary: React.FC<{ title: string; onAsk: (prompt: string) => void }> = ({ title, onAsk }) => {
  const sections = useOutline();
  const { spent, visited, startedAt, endedAt, closeSummary } = useTeaching();
  const first = sections.find((s) => s.cardId);
  const reflection = useStore((s) => String((first?.cardId && s.domElements[first.cardId]?.config?.reflection) || ''));
  const [draft, setDraft] = React.useState(reflection);
  const planned = sections.reduce((sum, s) => sum + (s.minutes || 0), 0);

  const remember = (text: string) => {
    setDraft(text);
    if (first?.cardId) patchCard(first.cardId, { reflection: text.slice(0, 600) });
  };
  const goTo = (screen: ScreenName) => { closeSummary(); useScreens.getState().openScreen(screen); };

  return (
    <Screen title="Pelajaran selesai" subtitle={title} icon={<Check size={20} />} onClose={closeSummary}>
      <p className="text-base text-ink/75">
        {minutesOf(endedAt - startedAt)} mengajar{planned ? ` dari rencana ${planned} menit` : ''}. Papan dan coretan Anda ada di perangkat ini.
      </p>

      <section aria-labelledby="plan-title" className="mt-5 rounded-surface border border-ink/10 bg-white p-5">
        <h3 id="plan-title" className="font-display text-base font-bold">Rencana dan kenyataan</h3>
        <table className="mt-3 w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-ink/65">
              <th className="pb-2 font-semibold">Bagian</th>
              <th className="w-24 pb-2 font-semibold">Rencana</th>
              <th className="w-24 pb-2 font-semibold">Terpakai</th>
            </tr>
          </thead>
          <tbody>
            {sections.map((s) => (
              <tr key={s.key} className="border-t border-ink/10">
                <td className="py-2.5 pr-3">{s.title}{!visited[s.key] && <span className="text-ink/65"> · belum dibuka</span>}</td>
                <td className="tabular-nums">{s.minutes ? `${s.minutes} mnt` : '–'}</td>
                <td className={`tabular-nums ${s.minutes && (spent[s.key] || 0) > s.minutes * 60_000 ? 'font-semibold text-rose-700' : ''}`}>
                  {visited[s.key] ? minutesOf(spent[s.key] || 0) : '–'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="mt-4 rounded-surface border border-ink/10 bg-white p-5">
        <label htmlFor="reflection" className="block font-display text-base font-bold">Catatan untuk pertemuan berikutnya</label>
        <textarea
          id="reflection"
          rows={4}
          value={draft}
          onChange={(e) => remember(e.target.value)}
          placeholder="Contoh: kelompok 3 belum paham pengembunan, ulangi di awal pertemuan."
          className="mt-3 w-full resize-y rounded-control border border-ink/15 p-3 text-base leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-sun"
        />
        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="primary" icon={<Save size={16} />} onClick={async () => { await useStore.getState().saveCurrentSession(); toast.success('Tersimpan di Riwayat.'); }}>Simpan ke Riwayat</Button>
          <Button icon={<Share2 size={16} />} onClick={() => goTo('share')}>Bagikan</Button>
          <Button icon={<ImageIcon size={16} />} onClick={() => goTo('export')}>Unduh gambar papan</Button>
          <Button
            icon={<ArrowRight size={16} />}
            onClick={() => {
              closeSummary();
              onAsk(`Usulkan pelajaran lanjutan dari "${title}"${draft.trim() ? `, dengan memperhatikan catatan saya: "${draft.trim()}"` : ''}. Jelaskan usulannya dulu, jangan pasang di papan.`);
            }}
          >
            Rancang pertemuan berikutnya
          </Button>
        </div>
      </section>
    </Screen>
  );
};
