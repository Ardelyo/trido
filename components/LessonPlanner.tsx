import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { BookOpen, X, Sparkles, Info } from 'lucide-react';
import { useStore } from '../store';
import { toast } from '../utils/toast';
import {
  FASE_LIST, CURRICULUM_SOURCE, getElemen, getMapel, getMapelForFase
} from '../services/curriculum';
import {
  buildLessonPrompt, validateLessonInput, LIMITS, GAYA_BELAJAR,
  type GayaBelajar, type LessonInputErrors
} from '../utils/lessonPrompt';

export const OPEN_LESSON_PLANNER_EVENT = 'trido:open-lesson-planner';

const GAYA_OPTIONS: Record<GayaBelajar, string> = {
  campuran: 'Campuran',
  visual: 'Visual',
  auditori: 'Auditori',
  kinestetik: 'Kinestetik'
};

/**
 * Default submit path: the same one hands-free voice uses. ChatInterface listens for `execute-voice-prompt`
 * and runs the prompt through `useGeminiBrain().processUserPrompt` with its own canvas reference, so the plan is
 * generated exactly like a typed message (history, abort, lesson context and all).
 */
export function submitLessonPromptToBoard(prompt: string): void {
  const st = useStore.getState();
  if (st.isThinking) throw new Error('busy');
  st.setChatInputText(prompt);
  if (!st.isAiDrawerOpen) st.toggleAiDrawer();
  window.dispatchEvent(new CustomEvent('execute-voice-prompt', { detail: { prompt } }));
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const fieldCls =
  'w-full min-h-[44px] bg-slate-50 border border-slate-300 rounded-xl py-2 px-3 text-sm font-semibold text-ink placeholder:text-slate-400 focus:outline-none focus:border-trido focus:ring-4 focus:ring-trido/15 aria-[invalid=true]:border-rose-500';
const labelCls = 'block text-[11px] font-extrabold text-slate-600 uppercase tracking-widest mb-1';

export interface LessonPlannerProps {
  open: boolean;
  onClose: () => void;
  /** Receives the finished prompt. Defaults to `submitLessonPromptToBoard`. May throw/reject to show an error. */
  onSubmit?: (prompt: string) => void | Promise<void>;
}

export const LessonPlanner: React.FC<LessonPlannerProps> = ({ open, onClose, onSubmit }) => {
  const language = useStore((s) => s.language);
  const uid = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<Element | null>(null);

  const [fase, setFase] = useState('');
  const [mapel, setMapel] = useState('');
  const [elemen, setElemen] = useState('');
  const [topik, setTopik] = useState('');
  const [durasi, setDurasi] = useState('40');
  const [tujuan, setTujuan] = useState('');
  const [gaya, setGaya] = useState<GayaBelajar>('campuran');
  const [errors, setErrors] = useState<LessonInputErrors>({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const mapelOptions = useMemo(() => (fase ? getMapelForFase(fase) : []), [fase]);
  const elemenOptions = useMemo(() => (fase && mapel ? getElemen(fase, mapel) : []), [fase, mapel]);
  const mapelCatatan = mapel ? getMapel(mapel)?.catatan : undefined;

  const id = (name: string) => `${uid}-${name}`;

  // Keep dependent selects consistent when their parent changes.
  const onFaseChange = (value: string) => {
    setFase(value);
    if (mapel && !getMapelForFase(value).some((m) => m.id === mapel)) {
      setMapel('');
      setElemen('');
    } else if (mapel && elemen && !getElemen(value, mapel).includes(elemen)) {
      setElemen('');
    }
  };
  const onMapelChange = (value: string) => {
    setMapel(value);
    setElemen('');
  };

  // Focus management: remember the opener, focus the first field, restore on close.
  useEffect(() => {
    if (!open) return;
    previouslyFocused.current = document.activeElement;
    const first = dialogRef.current?.querySelector<HTMLElement>('form select, form input, form textarea') ?? dialogRef.current?.querySelector<HTMLElement>('button');
    first?.focus();
    return () => {
      const el = previouslyFocused.current as HTMLElement | null;
      if (el && typeof el.focus === 'function' && document.contains(el)) el.focus();
    };
  }, [open]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key !== 'Tab') return;
    const nodes = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter(
      (n) => !n.hasAttribute('disabled') && n.getAttribute('aria-hidden') !== 'true'
    );
    if (nodes.length === 0) return;
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !dialogRef.current?.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || !dialogRef.current?.contains(active))) {
      e.preventDefault();
      first.focus();
    }
  }, [onClose]);

  if (!open) return null;

  const focusField = (name: keyof LessonInputErrors) => {
    const map: Record<string, string> = { fase: 'fase', mapel: 'mapel', elemen: 'elemen', topik: 'topik', durasiMenit: 'durasi' };
    document.getElementById(id(map[name]))?.focus();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const input = { fase, mapel, elemen: elemen || undefined, topik, durasiMenit: Number(durasi), tujuanTambahan: tujuan, gayaBelajar: gaya };
    const found = validateLessonInput(input);
    setErrors(found);
    setSubmitError('');
    const firstBad = (['fase', 'mapel', 'elemen', 'topik', 'durasiMenit'] as const).find((k) => found[k]);
    if (firstBad) {
      focusField(firstBad);
      return;
    }
    const prompt = buildLessonPrompt({ ...input, lang: language === 'en' ? 'en' : 'id' });
    setSubmitting(true);
    try {
      await (onSubmit ?? submitLessonPromptToBoard)(prompt);
      toast.success('Rencana pelajaran dikirim ke AI Smartboard.');
      onClose();
    } catch (err: any) {
      setSubmitError(
        err?.message === 'busy'
          ? 'AI Smartboard masih mengerjakan permintaan sebelumnya. Coba lagi sebentar lagi.'
          : 'Gagal mengirim rencana pelajaran. Coba lagi.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const err = (key: keyof LessonInputErrors) =>
    errors[key] ? (
      <p id={id(`${key}-err`)} role="alert" className="mt-1 text-xs font-semibold text-rose-600">{errors[key]}</p>
    ) : null;
  const describe = (key: keyof LessonInputErrors, extra?: string) =>
    [errors[key] ? id(`${key}-err`) : '', extra ?? ''].filter(Boolean).join(' ') || undefined;

  return (
    <div className="fixed inset-0 z-[160] flex items-center justify-center p-4 bg-ink/40 backdrop-blur-sm" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id('title')}
        aria-describedby={id('disclaimer')}
        onKeyDown={handleKeyDown}
        className="w-full max-w-xl max-h-[92vh] overflow-y-auto bg-white rounded-sheet shadow-2xl border border-slate-200 font-sans"
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-2xl bg-trido/10 text-trido flex items-center justify-center shrink-0"><BookOpen size={20} aria-hidden="true" /></span>
            <div>
              <h2 id={id('title')} className="font-display font-black text-ink text-lg leading-tight">Rencana Pelajaran</h2>
              <p className="text-xs text-slate-500 font-medium">Berdasarkan struktur Kurikulum Merdeka</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="min-w-[44px] min-h-[44px] rounded-xl text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="px-5 py-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor={id('fase')} className={labelCls}>Fase *</label>
              <select
                id={id('fase')}
                value={fase}
                onChange={(e) => onFaseChange(e.target.value)}
                aria-required="true"
                aria-invalid={!!errors.fase}
                aria-describedby={describe('fase')}
                className={fieldCls}
              >
                <option value="">Pilih fase</option>
                {FASE_LIST.map((f) => (
                  <option key={f.id} value={f.id}>{f.label} - {f.kelasLabel}</option>
                ))}
              </select>
              {err('fase')}
            </div>

            <div>
              <label htmlFor={id('mapel')} className={labelCls}>Mata pelajaran *</label>
              <select
                id={id('mapel')}
                value={mapel}
                onChange={(e) => onMapelChange(e.target.value)}
                disabled={!fase}
                aria-required="true"
                aria-invalid={!!errors.mapel}
                aria-describedby={describe('mapel')}
                className={fieldCls}
              >
                <option value="">{fase ? 'Pilih mata pelajaran' : 'Pilih fase dahulu'}</option>
                {mapelOptions.map((m) => (
                  <option key={m.id} value={m.id}>{m.nama}</option>
                ))}
              </select>
              {err('mapel')}
            </div>
          </div>

          {mapel && (
            <div>
              <label htmlFor={id('elemen')} className={labelCls}>Elemen{elemenOptions.length > 0 ? ' *' : ' (opsional)'}</label>
              {elemenOptions.length > 0 ? (
                <select
                  id={id('elemen')}
                  value={elemen}
                  onChange={(e) => setElemen(e.target.value)}
                  aria-required="true"
                  aria-invalid={!!errors.elemen}
                  aria-describedby={describe('elemen', mapelCatatan ? id('catatan') : undefined)}
                  className={fieldCls}
                >
                  <option value="">Pilih elemen</option>
                  {elemenOptions.map((el) => (
                    <option key={el} value={el}>{el}</option>
                  ))}
                </select>
              ) : (
                <p id={id('elemen')} tabIndex={-1} className="text-xs text-slate-500 font-medium py-2">Tidak ada daftar elemen untuk mata pelajaran ini.</p>
              )}
              {err('elemen')}
              {mapelCatatan && <p id={id('catatan')} className="mt-1 text-[11px] text-slate-500 font-medium">{mapelCatatan}</p>}
            </div>
          )}

          <div>
            <label htmlFor={id('topik')} className={labelCls}>Topik *</label>
            <input
              id={id('topik')}
              type="text"
              value={topik}
              maxLength={LIMITS.topik}
              onChange={(e) => setTopik(e.target.value)}
              placeholder="mis. Pecahan senilai"
              aria-required="true"
              aria-invalid={!!errors.topik}
              aria-describedby={describe('topik')}
              className={fieldCls}
            />
            {err('topik')}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor={id('durasi')} className={labelCls}>Durasi (menit) *</label>
              <input
                id={id('durasi')}
                type="number"
                inputMode="numeric"
                min={LIMITS.durasiMin}
                max={LIMITS.durasiMax}
                step={5}
                value={durasi}
                onChange={(e) => setDurasi(e.target.value)}
                aria-required="true"
                aria-invalid={!!errors.durasiMenit}
                aria-describedby={describe('durasiMenit')}
                className={fieldCls}
              />
              {err('durasiMenit')}
            </div>
            <div>
              <label htmlFor={id('gaya')} className={labelCls}>Gaya belajar</label>
              <select id={id('gaya')} value={gaya} onChange={(e) => setGaya(e.target.value as GayaBelajar)} className={fieldCls}>
                {GAYA_BELAJAR.map((g) => (
                  <option key={g} value={g}>{GAYA_OPTIONS[g]}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor={id('tujuan')} className={labelCls}>Tujuan tambahan (opsional)</label>
            <textarea
              id={id('tujuan')}
              value={tujuan}
              maxLength={LIMITS.tujuanTambahan}
              onChange={(e) => setTujuan(e.target.value)}
              rows={3}
              placeholder="mis. siswa dapat menyebutkan contoh dalam kehidupan sehari-hari"
              className={`${fieldCls} resize-y`}
            />
          </div>

          <p id={id('disclaimer')} className="flex items-start gap-2 text-[11px] leading-relaxed text-slate-600 font-medium bg-slate-50 border border-slate-200 rounded-xl p-3">
            <Info size={14} className="shrink-0 mt-0.5 text-trido" aria-hidden="true" />
            <span>Rancangan dibuat AI dan hanya draf; verifikasi dengan dokumen resmi Kemendikdasmen (CP/ATP). {CURRICULUM_SOURCE}.</span>
          </p>

          {submitError && <p role="alert" className="text-sm font-semibold text-rose-600">{submitError}</p>}

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-xl border border-slate-300 text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] px-5 rounded-xl bg-trido hover:bg-trido-deep text-white text-sm font-black flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              <Sparkles size={16} aria-hidden="true" />
              Buat Rencana
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default LessonPlanner;
