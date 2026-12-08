import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  MousePointer2, Pencil, Eraser, Type, Square, MoveRight,
  PaintBucket, ImageIcon, MoreHorizontal, Undo2, Redo2, Trash2,
  ChevronRight, Star, Diamond, Heart, MessageSquare,
  Minus, Circle, Triangle, Pentagon, Hexagon,
  Calculator, Clock, FileText, HelpCircle, Activity,
  FlaskConical, Users, CheckSquare, Bold, Dices, Trophy, FunctionSquare
} from 'lucide-react';
import { useStore } from '../store';
import { CreatorTool, FontFamily } from '../types';
import { useTranslation } from '../utils/translations';
import { spring } from '../design/motion';
import { isKeyboardOwnedByControl, singleKeyShortcutsEnabled } from './a11y/keyboardTargets';

// ── Palette & sizes ──────────────────────────────────────────────────────────
const PALETTE = [
  '#000000','#ffffff','#ef4444','#f97316','#eab308','#22c55e',
  '#3b82f6','#8b5cf6','#ec4899','#14b8a6','#64748b','#d97706',
  '#6366f1','#84cc16','#f43f5e','#0ea5e9','#a855f7','#10b981',
];
/** Spoken / accessible names for the swatches (colour must never be the only identifier). */
const COLOR_NAMES: Record<string, string> = {
  '#000000': 'Hitam', '#ffffff': 'Putih', '#ef4444': 'Merah', '#f97316': 'Oranye', '#eab308': 'Kuning',
  '#22c55e': 'Hijau', '#3b82f6': 'Biru', '#8b5cf6': 'Ungu', '#ec4899': 'Merah muda', '#14b8a6': 'Tosca',
  '#64748b': 'Abu-abu', '#d97706': 'Cokelat keemasan', '#6366f1': 'Nila', '#84cc16': 'Hijau limau',
  '#f43f5e': 'Mawar', '#0ea5e9': 'Biru langit', '#a855f7': 'Ungu terang', '#10b981': 'Hijau zamrud',
};
const BRUSH_SIZES = [2, 5, 10, 18];
const FONTS: { value: FontFamily; label: string }[] = [
  { value: 'Inter', label: 'Inter' },
  { value: 'Source Serif 4', label: 'Serif' },
  { value: 'JetBrains Mono', label: 'Mono' },
  { value: 'Bricolage Grotesque', label: 'Grotesque' },
  { value: 'Playfair Display', label: 'Playfair' },
];

const ALL_SHAPES: { tool: CreatorTool; icon: any; label: string; tKey: string }[] = [
  { tool: 'RECTANGLE',    icon: Square,        label: 'Kotak', tKey: 'shape_RECTANGLE' },
  { tool: 'CIRCLE',       icon: Circle,        label: 'Lingkaran', tKey: 'shape_CIRCLE' },
  { tool: 'TRIANGLE',     icon: Triangle,      label: 'Segitiga', tKey: 'shape_TRIANGLE' },
  { tool: 'LINE',         icon: Minus,         label: 'Garis', tKey: 'shape_LINE' },
  { tool: 'ARROW',        icon: MoveRight,     label: 'Panah', tKey: 'shape_ARROW' },
  { tool: 'STAR',         icon: Star,          label: 'Bintang', tKey: 'shape_STAR' },
  { tool: 'DIAMOND',      icon: Diamond,       label: 'Berlian', tKey: 'shape_DIAMOND' },
  { tool: 'HEART',        icon: Heart,         label: 'Hati', tKey: 'shape_HEART' },
  { tool: 'PENTAGON',     icon: Pentagon,      label: 'Pentagon', tKey: 'shape_PENTAGON' },
  { tool: 'POLYGON',      icon: Hexagon,       label: 'Heksagon', tKey: 'shape_POLYGON' },
  { tool: 'SPEECH_BUBBLE',icon: MessageSquare, label: 'Balon Kata', tKey: 'shape_SPEECH_BUBBLE' },
];

const APPS = [
  { label: 'Kalkulator', icon: Calculator,  key: 'toggleCalculator' as const, tKey: 'app_Calculator' },
  { label: 'Timer',      icon: Clock,       key: 'toggleTimer' as const, tKey: 'app_Timer' },
  { label: 'Catatan',    icon: FileText,    key: 'toggleNotes' as const, tKey: 'app_Notes' },
  { label: 'Kuis AI',   icon: HelpCircle,  key: 'toggleQuiz' as const, tKey: 'app_Quiz' },
  { label: 'Konversi',   icon: Activity,    key: 'toggleUnitConverter' as const, tKey: 'app_Conversion' },
  { label: 'Periodik',   icon: FlaskConical,key: 'togglePeriodicTable' as const, tKey: 'app_Periodic' },
  { label: 'Presensi',   icon: Users,       key: 'toggleAttendance' as const, tKey: 'app_Attendance' },
  { label: 'To-Do',      icon: CheckSquare, key: 'toggleTodoList' as const, tKey: 'app_Todo' },
  { label: 'Roda Acak',  icon: Dices,       key: 'toggleSpinWheel' as const, tKey: 'app_SpinWheel' },
  { label: 'Papan Skor', icon: Trophy,      key: 'toggleScoreboard' as const, tKey: 'app_Scoreboard' },
  { label: 'Grafik MTK', icon: FunctionSquare, key: 'toggleMathGraph' as const, tKey: 'app_MathGraph' },
];

type PanelId = 'draw' | 'shapes' | 'text' | 'apps';

interface FlyoutProps { open: boolean; label: string; children: React.ReactNode; align?: 'top' | 'bottom' | 'center'; }
const Flyout: React.FC<FlyoutProps> = ({ open, label, children, align = 'top' }) => {
  let positionClass = 'top-0';
  if (align === 'bottom') positionClass = 'bottom-0';
  if (align === 'center') positionClass = 'top-1/2 -translate-y-1/2';

  // When the flyout closes while focus is inside it (Escape / choosing an item), hand focus back to its trigger.
  const markerRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const marker = markerRef.current;
    return () => {
      const holder = marker?.parentElement;
      const active = document.activeElement;
      if (!holder) return;
      if (!active || active === document.body || holder.querySelector('[role="group"]')?.contains(active)) {
        holder.querySelector<HTMLElement>(':scope > button')?.focus({ preventScroll: true });
      }
    };
  }, [open]);

  return (
    <>
    <span ref={markerRef} hidden aria-hidden="true" />
    <AnimatePresence>
      {open && (
        <motion.div
          role="group"
          aria-label={label}
          initial={{ opacity: 0, x: -8, scale: 0.94 }}
          animate={{ opacity: 1, x: 0, scale: 1 }}
          exit={{ opacity: 0, x: -8, scale: 0.94 }}
          transition={spring.snappy}
          className={`absolute left-full ml-3.5 z-50 bg-white/95 backdrop-blur-2xl border-2 border-trido/15 shadow-2xl shadow-slate-900/10 rounded-[1.75rem] p-3.5 w-56 ${positionClass}`}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
    </>
  );
};


const Btn: React.FC<{
  icon: any; active?: boolean; title?: string; expanded?: boolean; shortcut?: string;
  onClick: () => void; children?: React.ReactNode;
}> = ({ icon: Icon, active, title, expanded, shortcut, onClick, children }) => (
  <motion.button
    type="button"
    whileHover={{ scale: 1.08 }}
    whileTap={{ scale: 0.90 }}
    title={title}
    aria-label={title}
    aria-pressed={expanded === undefined ? !!active : undefined}
    aria-expanded={expanded}
    aria-haspopup={expanded === undefined ? undefined : 'true'}
    aria-keyshortcuts={shortcut}
    onClick={onClick}
    className={`relative w-11 h-11 flex items-center justify-center rounded-full transition-all cursor-pointer select-none ${
      active
        ? 'bg-trido text-white shadow-md shadow-trido/30 ring-2 ring-sun'
        : 'text-ink/75 hover:bg-slate-100/90 hover:text-trido'
    }`}
  >
    <Icon size={19} strokeWidth={active ? 2.5 : 2} aria-hidden="true" />
    {children}
  </motion.button>
);

interface DrawingToolbarProps {
  canvasRef: React.MutableRefObject<any>;
  onImageUpload: () => void;
  onDeleteSelection: () => void;
  onZoom: (dir: 'in' | 'out' | 'reset') => void;
}

export const DrawingToolbar: React.FC<DrawingToolbarProps> = ({
  onImageUpload,
}) => {
  const { t } = useTranslation();
  const {
    activeTool, setActiveTool,
    brushColor, setBrushColor, brushWidth, setBrushWidth,
    isShapeFilled, setShapeFilled,
    fontFamily, setFontFamily, fontSize, setFontSize,
    toggleCalculator, toggleTimer, toggleNotes, toggleQuiz,
    toggleUnitConverter, togglePeriodicTable, toggleAttendance, toggleTodoList,
    toggleSpinWheel, toggleScoreboard, toggleMathGraph,
  } = useStore();

  const [openPanel, setOpenPanel] = useState<PanelId | null>(null);
  const toggle = (p: PanelId) => setOpenPanel(prev => prev === p ? null : p);
  const close = () => setOpenPanel(null);

  const activeShape = ALL_SHAPES.find(s => s.tool === activeTool);
  const ShapeIcon = activeShape?.icon ?? Square;

  const appActions: Record<string, () => void> = {
    toggleCalculator, toggleTimer, toggleNotes, toggleQuiz,
    toggleUnitConverter, togglePeriodicTable, toggleAttendance, toggleTodoList,
    toggleSpinWheel, toggleScoreboard, toggleMathGraph,
  };

  const isDrawingMode = activeTool === 'PENCIL' || activeTool === 'ERASER';

  // Keyboard shortcut listener to close flyout and switch tools smoothly
  React.useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (isKeyboardOwnedByControl(e.target) || isKeyboardOwnedByControl(document.activeElement)) return;
      if (e.key === 'Escape') {
        close();
        setActiveTool('SELECT');
        return;
      }
      // Single-character shortcuts: off when disabled in Settings (WCAG 2.1.4) or combined with a modifier
      if (!singleKeyShortcutsEnabled() || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'v' || e.key === 'V') {
        close();
        setActiveTool('SELECT');
      } else if (e.key === 'p' || e.key === 'P') {
        close();
        setActiveTool('PENCIL');
      } else if (e.key === 'e' || e.key === 'E') {
        close();
        setActiveTool('ERASER');
      } else if (e.key === 't' || e.key === 'T') {
        close();
        setActiveTool('TEXT');
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [setActiveTool]);

  return (
    <>
      {/* Click-outside backdrop overlay to auto-dismiss open flyouts smoothly */}
      {openPanel && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-40 bg-transparent pointer-events-auto"
          onClick={close}
        />
      )}

      <div className="absolute left-2 lg:left-4 top-1/2 -translate-y-1/2 origin-left [@media(max-height:520px)]:scale-[0.7] pointer-events-auto z-50">
        {/* ── Vertical Pill (Only 6 Clustered Buttons) ── */}
        <motion.div
          initial={{ opacity: 0, x: -14 }}
          animate={{ opacity: 1, x: 0 }}
          role="toolbar"
          aria-label={t('drawingToolsLabel', 'Alat gambar')}
          aria-orientation="vertical"
          data-a11y-primary=""
          className="relative flex flex-col items-center gap-1.5 bg-white/95 backdrop-blur-2xl border-2 border-trido/15 shadow-xl shadow-slate-900/10 rounded-full p-2"
        >
          {/* 1. SELECT */}
          <Btn icon={MousePointer2} active={activeTool === 'SELECT'} title={`${t('selectElement', 'Pilih Elemen')} (V)`} shortcut="V" onClick={() => { setActiveTool('SELECT'); close(); }} />

          <div className="w-5 h-px bg-ink/10" />

          {/* 2. DRAWING (Pencil, Eraser, Colors, Thickness combined) */}
          <div className="relative">
            <Btn
              icon={activeTool === 'ERASER' ? Eraser : Pencil}
              active={openPanel === 'draw' || isDrawingMode}
              expanded={openPanel === 'draw'}
              title={`${t('scribbleAndEraser', 'Coret & Hapus')} (P)`}
              onClick={() => {
                if (!isDrawingMode) {
                  setActiveTool('PENCIL');
                }
                toggle('draw');
              }}
            >
              <ChevronRight size={7} className="absolute right-0.5 bottom-0.5 opacity-50" />
            </Btn>
          <Flyout open={openPanel === 'draw'} label={t('scribbleAndEraser', 'Coret & Hapus')}>
            <div className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2">{t('scribbleMode', 'Mode Coret')}</div>
            <div className="flex gap-1 mb-3">
              <button
                type="button"
                aria-pressed={activeTool === 'PENCIL'}
                onClick={() => setActiveTool('PENCIL')}
                className={`flex-1 min-h-[36px] py-1.5 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1 ${
                  activeTool === 'PENCIL' ? 'bg-trido text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <Pencil size={12} /> {t('pencil', 'Pensil')}
              </button>
              <button
                type="button"
                aria-pressed={activeTool === 'ERASER'}
                onClick={() => setActiveTool('ERASER')}
                className={`flex-1 min-h-[36px] py-1.5 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1 ${
                  activeTool === 'ERASER' ? 'bg-trido text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <Eraser size={12} /> {t('eraser', 'Penghapus')}
              </button>
            </div>

            <div className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2">{t('colorOptions', 'Pilihan Warna')}</div>
            <div className="grid grid-cols-6 gap-1 mb-2">
              {PALETTE.map(c => (
                <button
                  key={c}
                  type="button"
                  aria-label={COLOR_NAMES[c] ?? c}
                  title={COLOR_NAMES[c] ?? c}
                  aria-pressed={brushColor === c}
                  onClick={() => setBrushColor(c)}
                  className={`w-full min-h-[28px] aspect-square rounded-lg transition-transform hover:scale-110 ${
                    brushColor === c ? 'ring-2 ring-trido/50 ring-offset-1 scale-110' : 'ring-1 ring-slate-200'
                  }`}
                  style={{ background: c }}
                />
              ))}
            </div>
            <input
              type="color"
              aria-label={t('customColor', 'Warna kustom')}
              value={brushColor}
              onChange={e => setBrushColor(e.target.value)}
              className="w-full h-8 rounded-lg cursor-pointer border border-slate-200 mb-3"
            />

            <div className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-1.5">{t('brushThickness', 'Ketebalan Brush')}</div>
            <div className="flex gap-1">
              {BRUSH_SIZES.map(s => (
                <button
                  key={s}
                  type="button"
                  aria-label={`${t('brushThickness', 'Ketebalan Brush')} ${s}px`}
                  title={`${s}px`}
                  aria-pressed={brushWidth === s}
                  onClick={() => setBrushWidth(s)}
                  className={`flex-1 h-9 flex items-center justify-center rounded-lg transition-colors ${
                    brushWidth === s ? 'bg-trido' : 'bg-slate-100 hover:bg-slate-200'
                  }`}
                >
                  <div
                    className={`rounded-full ${brushWidth === s ? 'bg-white' : 'bg-slate-500'}`}
                    style={{ width: Math.min(s + 3, 14), height: Math.min(s + 3, 14) }}
                  />
                </button>
              ))}
            </div>
          </Flyout>
        </div>

        {/* 3. SHAPES (All Shapes + Fill options combined) */}
        <div className="relative">
          <Btn
            icon={ShapeIcon}
            active={openPanel === 'shapes' || !!activeShape}
            expanded={openPanel === 'shapes'}
            title={`${t('shapesAndLines', 'Bentuk & Garis')} (R)`}
            onClick={() => toggle('shapes')}
          >
            <ChevronRight size={7} className="absolute right-0.5 bottom-0.5 opacity-50" />
          </Btn>
          <Flyout open={openPanel === 'shapes'} label={t('shapesAndLines', 'Bentuk & Garis')} align="center">
            <div className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2">{t('selectShape', 'Pilih Bentuk')}</div>
            <div className="grid grid-cols-4 gap-1.5 mb-3">
              {ALL_SHAPES.map(s => (
                <motion.button
                  key={s.tool}
                  type="button"
                  whileTap={{ scale: 0.85 }}
                  title={t(s.tKey, s.label)}
                  aria-label={t(s.tKey, s.label)}
                  aria-pressed={activeTool === s.tool}
                  onClick={() => { setActiveTool(s.tool); close(); }}
                  className={`w-9 h-9 flex items-center justify-center rounded-xl transition-colors ${
                    activeTool === s.tool ? 'bg-trido text-white' : 'hover:bg-slate-100 text-slate-600'
                  }`}
                >
                  <s.icon size={15} aria-hidden="true" />
                </motion.button>
              ))}
            </div>
            <div className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-1.5">{t('fillStyle', 'Gaya Isian')}</div>
            <button
              type="button"
              aria-pressed={isShapeFilled}
              onClick={() => setShapeFilled(!isShapeFilled)}
              className={`w-full min-h-[36px] flex items-center justify-center gap-2 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                isShapeFilled ? 'bg-trido text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              <PaintBucket size={12} />
              {isShapeFilled ? t('fillActive', 'Isian Aktif') : t('outlineOnly', 'Garis Tepi Saja')}
            </button>
          </Flyout>
        </div>

        {/* 4. TEXT (Text Tool + Font & Typography options combined) */}
        <div className="relative">
          <Btn
            icon={Type}
            active={openPanel === 'text' || activeTool === 'TEXT'}
            expanded={openPanel === 'text'}
            title={`${t('textAndTypography', 'Teks & Tipografi')} (T)`}
            onClick={() => {
              if (activeTool !== 'TEXT') {
                setActiveTool('TEXT');
              }
              toggle('text');
            }}
          >
            <ChevronRight size={7} className="absolute right-0.5 bottom-0.5 opacity-50" />
          </Btn>
          <Flyout open={openPanel === 'text'} label={t('textAndTypography', 'Teks & Tipografi')} align="center">
            <div className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2">{t('fontStyle', 'Gaya Huruf')}</div>
            {FONTS.map(f => (
              <button
                key={f.value}
                type="button"
                aria-pressed={fontFamily === f.value}
                onClick={() => setFontFamily(f.value)}
                style={{ fontFamily: f.value }}
                className={`w-full min-h-[32px] text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold mb-0.5 transition-colors ${
                  fontFamily === f.value ? 'bg-trido text-white font-bold' : 'hover:bg-slate-100 text-slate-700'
                }`}
              >
                {f.label}
              </button>
            ))}
            <div className="text-[10px] font-black uppercase tracking-widest text-slate-500 mt-3 mb-1.5">{t('textSize', 'Ukuran Teks')}</div>
            <div className="flex gap-1 flex-wrap">
              {[14, 20, 28, 40, 56].map(s => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={fontSize === s}
                  aria-label={`${t('textSize', 'Ukuran Teks')} ${s}`}
                  onClick={() => setFontSize(s)}
                  className={`min-w-[36px] min-h-[32px] px-2 py-0.5 rounded-md text-xs font-bold transition-colors ${
                    fontSize === s ? 'bg-trido text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </Flyout>
        </div>

        {/* 5. IMAGE */}
        <Btn icon={ImageIcon} title={t('insertImage', 'Sisipkan Gambar')} onClick={onImageUpload} />

        <div className="w-5 h-px bg-slate-200/80" />

        {/* 6. APPS & WIDGETS */}
        <div className="relative">
          <Btn icon={MoreHorizontal} active={openPanel === 'apps'} expanded={openPanel === 'apps'} title={t('toolsAndApps', 'Alat & Aplikasi')} onClick={() => toggle('apps')} />
          <Flyout open={openPanel === 'apps'} label={t('toolsAndApps', 'Alat & Aplikasi')} align="bottom">
            <div className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2">{t('classToolsAndWidgets', 'Alat Kelas & Widget')}</div>
            <div className="grid grid-cols-2 gap-1.5">
              {APPS.map(app => (
                <button
                  key={app.key}
                  type="button"
                  onClick={() => { appActions[app.key](); close(); }}
                  className="flex flex-col items-center justify-center gap-1.5 p-2 min-h-[56px] rounded-xl hover:bg-trido/5 text-slate-600 hover:text-trido transition-colors text-[10px] font-bold touch-manipulation"
                >
                  <app.icon size={16} aria-hidden="true" />
                  {t(app.tKey, app.label)}
                </button>
              ))}
            </div>
          </Flyout>
        </div>

      </motion.div>
    </div>
    </>
  );
};
