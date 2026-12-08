import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Mic, Clock, Users, Dices, RotateCcw, Compass, Sparkles,
  ChevronUp, ChevronDown, Check, Volume2, ShieldCheck, HeartHandshake, Radio, BookOpen
} from 'lucide-react';
import { useStore } from '../store';
import { toast } from '../utils/toast';
import { useAmbientListener } from '../hooks/useAmbientListener';
import { LessonPlanner, OPEN_LESSON_PLANNER_EVENT } from './LessonPlanner';

export const AssistiveDock: React.FC = () => {
  const isAssistiveMode = useStore((s) => s.isAssistiveMode);
  const toggleAssistiveMode = useStore((s) => s.toggleAssistiveMode);
  const toggleAttendance = useStore((s) => s.toggleAttendance);
  const setViewport = useStore((s) => s.setViewport);
  const updateDomElement = useStore((s) => s.updateDomElement);

  const { isAmbientActive, interimCaption, toggleAmbient, stopAmbient, voiceEngineLabel, voiceEngineIsLocal } = useAmbientListener();

  const [isExpanded, setIsExpanded] = useState(true);
  const [isLessonOpen, setIsLessonOpen] = useState(false);

  // Other parts of the app (menus, shortcuts) can open the lesson planner without a direct reference.
  useEffect(() => {
    const open = () => setIsLessonOpen(true);
    window.addEventListener(OPEN_LESSON_PLANNER_EVENT, open);
    return () => window.removeEventListener(OPEN_LESSON_PLANNER_EVENT, open);
  }, []);

  // Privacy (L1): leaving assistive mode must switch the hands-free microphone off - the dock UI that
  // controls it disappears, so nothing else could stop it.
  useEffect(() => {
    if (!isAssistiveMode && isAmbientActive) {
      stopAmbient();
    }
  }, [isAssistiveMode, isAmbientActive, stopAmbient]);

  // The planner can be opened by event even while the dock itself is hidden.
  const planner = <LessonPlanner open={isLessonOpen} onClose={() => setIsLessonOpen(false)} />;

  if (!isAssistiveMode) return planner;

  const handleLaunchQuickTimer = () => {
    const id = `timer_${Date.now()}`;
    updateDomElement(id, {
      id,
      html: '<div>Timer</div>',
      componentType: 'TIMER',
      config: { seconds: 300, mode: 'TIMER' },
      x: 960,
      y: 540,
      width: 320,
      height: 380,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      zIndex: 10
    });
    window.dispatchEvent(new CustomEvent('addCanvasPlaceholder', {
      detail: { id, x: 960, y: 540, width: 320, height: 380 }
    }));
    toast.success('⏱️ Timer 5 menit aktif di papan!');
  };

  const handleLaunchRandomWheel = () => {
    const id = `wheel_${Date.now()}`;
    updateDomElement(id, {
      id,
      html: '<div>Roda</div>',
      componentType: 'SPIN_WHEEL',
      config: { title: 'Giliran Menjawab Siswa' },
      x: 960,
      y: 540,
      width: 440,
      height: 480,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      zIndex: 10
    });
    window.dispatchEvent(new CustomEvent('addCanvasPlaceholder', {
      detail: { id, x: 960, y: 540, width: 440, height: 480 }
    }));
    toast.success('🎲 Roda acak giliran siswa aktif!');
  };

  const handleResetCamera = () => {
    setViewport(1, [1, 0, 0, 1, 0, 0]);
    toast.success('🧭 Tampilan kanvas dipusatkan');
  };

  return (
    <>
    <div className="fixed bottom-6 right-6 z-50 flex flex-col items-end gap-2 font-sans select-none pointer-events-auto">
      {/* Assistive Mode Indicator Badge */}
      <div className="flex items-center gap-2 px-3 py-1 bg-amber-500 text-slate-950 rounded-full font-black text-[11px] shadow-lg shadow-amber-500/20">
        <HeartHandshake size={14} />
        <span>MODE INKLUSIF (PAK DAMAR)</span>
        <button
          onClick={() => toggleAssistiveMode(false)}
          className="ml-1 text-[10px] bg-slate-950/20 hover:bg-slate-950/40 text-slate-950 px-1.5 py-0.5 rounded-full cursor-pointer"
          title="Tutup Mode Inklusif"
        >
          ✕
        </button>
      </div>

      {/* Honest speech-engine label: "Offline" only when audio never leaves the device */}
      <div
        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
          voiceEngineIsLocal
            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
            : 'bg-slate-800/90 text-slate-300 border-slate-600'
        }`}
        title={voiceEngineIsLocal
          ? 'Suara diproses di perangkat ini (VAD lokal + Whisper lokal).'
          : 'Audio dapat dikirim ke layanan cloud untuk dikenali. Pilih Ollama + mesin Offline di Pengaturan untuk 100% lokal.'}
      >
        {voiceEngineLabel}
      </div>

      {/* Live Voice Caption Bubble */}
      <AnimatePresence>
        {isAmbientActive && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.95 }}
            className="flex items-center gap-2 px-4 py-2 rounded-2xl bg-ink/95 text-white border border-white/20 shadow-xl backdrop-blur-md text-xs font-semibold max-w-xs truncate"
          >
            <span className="flex items-center gap-1 shrink-0">
              {[0, 1, 2, 3].map((b) => (
                <span
                  key={b}
                  className="w-1 bg-sun rounded-full animate-pulse"
                  style={{ height: `${8 + ((b * 6) % 12)}px`, animationDelay: `${b * 0.15}s` }}
                />
              ))}
            </span>
            <span className="truncate">{interimCaption ? `“${interimCaption}”` : 'Bebas Genggam: "Trido, ..."'}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Large-Target Assistive Dock (56px touch buttons) */}
      <div className="bg-slate-900/95 backdrop-blur-xl border-2 border-slate-700/80 p-2.5 rounded-sheet shadow-2xl flex items-center gap-2.5">
        {/* 0. Hands-Free Ambient Voice Assistant (Pak Damar Special) */}
        <button
          onClick={toggleAmbient}
          className={`relative w-14 h-14 rounded-2xl flex flex-col items-center justify-center gap-0.5 shadow-md transition cursor-pointer active:scale-90 select-none ${
            isAmbientActive 
              ? 'bg-sun text-ink ring-4 ring-sun/30 font-black' 
              : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
          }`}
          title={isAmbientActive ? 'Mode Bebas Genggam Aktif (Klik untuk Matikan)' : 'Aktifkan Mode Bebas Genggam (Bicara Tanpa Sentuh)'}
        >
          {isAmbientActive && (
            <motion.span
              animate={{ scale: [1, 1.25, 1], opacity: [0.4, 0.8, 0.4] }}
              transition={{ duration: 1.6, repeat: Infinity }}
              className="absolute -inset-1 rounded-2xl border-2 border-sun pointer-events-none"
            />
          )}
          <Mic size={22} className={isAmbientActive ? 'text-ink' : 'text-slate-300'} />
          <span className="text-[9px] font-black uppercase tracking-tight">{isAmbientActive ? 'Dengar' : 'Suara'}</span>
        </button>

        {/* 1. Quick Attendance */}
        <button
          onClick={() => {
            toggleAttendance();
            toast.info('Daftar presensi dibuka');
          }}
          className="w-14 h-14 rounded-2xl bg-blue-600 hover:bg-blue-500 active:scale-90 text-white flex flex-col items-center justify-center gap-0.5 shadow-md transition cursor-pointer"
          title="Presensi Siswa Cepat"
        >
          <Users size={22} />
          <span className="text-[9px] font-black uppercase">Absen</span>
        </button>

        {/* 2. Quick Timer 5m */}
        <button
          onClick={handleLaunchQuickTimer}
          className="w-14 h-14 rounded-2xl bg-emerald-600 hover:bg-emerald-500 active:scale-90 text-white flex flex-col items-center justify-center gap-0.5 shadow-md transition cursor-pointer"
          title="Mulai Timer 5 Menit"
        >
          <Clock size={22} />
          <span className="text-[9px] font-black uppercase">5 Mnt</span>
        </button>

        {/* 3. Random Student Wheel */}
        <button
          onClick={handleLaunchRandomWheel}
          className="w-14 h-14 rounded-2xl bg-amber-500 hover:bg-amber-400 active:scale-90 text-slate-950 flex flex-col items-center justify-center gap-0.5 shadow-md transition cursor-pointer"
          title="Roda Acak Siswa"
        >
          <Dices size={22} />
          <span className="text-[9px] font-black uppercase">Giliran</span>
        </button>

        {/* 4. Curriculum-aware lesson planner */}
        <button
          type="button"
          onClick={() => setIsLessonOpen(true)}
          className="w-14 h-14 rounded-2xl bg-slate-800 hover:bg-slate-700 active:scale-90 text-sun flex flex-col items-center justify-center gap-0.5 shadow-md transition cursor-pointer"
          title="Rencana Pelajaran (Kurikulum Merdeka)"
          aria-label="Rencana Pelajaran"
        >
          <BookOpen size={22} />
          <span className="text-[9px] font-black uppercase">Rencana</span>
        </button>

        {/* 5. Reset Viewport Camera */}
        <button
          onClick={handleResetCamera}
          className="w-14 h-14 rounded-2xl bg-slate-800 hover:bg-slate-700 active:scale-90 text-slate-200 flex flex-col items-center justify-center gap-0.5 shadow-md transition cursor-pointer"
          title="Pusatkan Layar"
        >
          <Compass size={22} />
          <span className="text-[9px] font-black uppercase">Pusat</span>
        </button>
      </div>
    </div>
    {planner}
    </>
  );
};
