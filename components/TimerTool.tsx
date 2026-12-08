import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Play, Pause, RotateCcw, Clock, Timer as TimerIcon, StopCircle, Bell, Eye, Volume2 } from 'lucide-react';
import { toast } from '../utils/toast';
import { useTranslation } from '../utils/translations';
import { announce } from './a11y/announce';
import { getA11yLabels } from './a11y/labels';
import { useStore } from '../store';
import { parseTimerConfig, computeTimeLeft, hasExpired, computeElapsedSeconds, type TimerMode } from '../utils/timerMath';

interface TimerToolProps {
  config?: any;
}

type Mode = TimerMode;

function playChime() {
  try {
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const now = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(659.25, now);
    gain1.gain.setValueAtTime(0.3, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.8);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.8);

    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(783.99, now + 0.25);
    gain2.gain.setValueAtTime(0.3, now + 0.25);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 1.2);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.25);
    osc2.stop(now + 1.2);
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 1500);
  } catch {}
}

export const TimerTool: React.FC<TimerToolProps> = ({ config }) => {
  const { t, language } = useTranslation();
  const experimentalConfig = useStore(state => state.experimentalConfig);
  // Never throws on malformed/undefined config (persisted AI widgets can carry anything)
  const parsedConfig = parseTimerConfig(config);
  // Primitive snapshots: the sync effect below must only react to real value changes,
  // not to a fresh `config={{...}}` object identity on every parent render.
  const cfgMode = parsedConfig.mode;
  const cfgSeconds = parsedConfig.seconds;
  const cfgIsActive = parsedConfig.isActive;
  const cfgAlarmAt = parsedConfig.alarmAt;
  const cfgVisualPie = parsedConfig.isVisualPie;

  const [mode, setMode] = useState<Mode>(cfgMode || 'TIMER');

  // States
  const [totalSeconds, setTotalSeconds] = useState<number>(cfgSeconds || 300);
  const [timeLeft, setTimeLeft] = useState<number>(cfgSeconds || 300);
  const [stopwatchTime, setStopwatchTime] = useState(0);
  const [isActive, setIsActive] = useState(false);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [alarmTime, setAlarmTime] = useState(cfgAlarmAt || '');
  const [isAlarmActive, setIsAlarmActive] = useState(false);
  const [isVisualPie, setIsVisualPie] = useState(!!(experimentalConfig?.enabled && experimentalConfig?.visualTimerEnabled));
  // Bumped whenever the timer is externally reset/retargeted so a running countdown re-anchors its end time
  const [runId, setRunId] = useState(0);

  const timeLeftRef = useRef(timeLeft);
  timeLeftRef.current = timeLeft;
  const stopwatchRef = useRef(stopwatchTime);
  stopwatchRef.current = stopwatchTime;
  const totalSecondsRef = useRef(totalSeconds);
  totalSecondsRef.current = totalSeconds;
  const alarmFiredRef = useRef(false);

  // Sync when config updates dynamically from AI (only when an actual value changed)
  useEffect(() => {
    if (cfgMode) setMode(cfgMode);
    if (cfgSeconds !== undefined) {
      setTotalSeconds(cfgSeconds);
      setTimeLeft(cfgSeconds);
      setRunId(r => r + 1);
    }
    if (cfgIsActive !== undefined) setIsActive(cfgIsActive);
    if (cfgAlarmAt) {
      setAlarmTime(cfgAlarmAt);
      setIsAlarmActive(true);
    }
    if (cfgVisualPie !== undefined) setIsVisualPie(cfgVisualPie);
  }, [cfgMode, cfgSeconds, cfgIsActive, cfgAlarmAt, cfgVisualPie]);

  // Clock Update + wall-clock alarm
  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentTime(new Date());

      // Check Alarm
      if (mode === 'ALARM' && isAlarmActive && alarmTime) {
        const now = new Date();
        const [hours, minutes] = alarmTime.split(':').map(Number);
        if (
          now.getHours() === hours &&
          now.getMinutes() === minutes &&
          now.getSeconds() < 2
        ) {
          playChime();
          announce(t('timerAlarmRinging', '⏰ Alarm berbunyi! Waktunya telah tiba!'), 'assertive');
          toast.warning(t('timerAlarmRinging', '⏰ Alarm berbunyi! Waktunya telah tiba!'));
          setIsAlarmActive(false);
        }
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [mode, isAlarmActive, alarmTime, t]);

  // Countdown / stopwatch: derived from timestamps so throttled background ticks never drift
  useEffect(() => {
    if (!isActive) return;

    if (mode === 'TIMER') {
      let remaining = timeLeftRef.current;
      if (remaining <= 0) {
        remaining = totalSecondsRef.current;
        setTimeLeft(remaining);
      }
      const endAt = Date.now() + remaining * 1000;
      alarmFiredRef.current = false;
      const id = setInterval(() => {
        const now = Date.now();
        setTimeLeft(computeTimeLeft(endAt, now));
        if (hasExpired(endAt, now) && !alarmFiredRef.current) {
          alarmFiredRef.current = true;
          clearInterval(id);
          setIsActive(false);
          playChime();
          announce(getA11yLabels(language).timerDone, 'assertive');
          toast.success('Waktu habis! Sesi selesai.');
        }
      }, 250);
      return () => clearInterval(id);
    }

    if (mode === 'STOPWATCH') {
      const baseMs = stopwatchRef.current * 1000;
      const startedAt = Date.now();
      const id = setInterval(() => {
        setStopwatchTime(computeElapsedSeconds(baseMs, startedAt, Date.now()));
      }, 250);
      return () => clearInterval(id);
    }
  }, [isActive, mode, runId]);

  const formatTime = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return `${h > 0 ? h.toString().padStart(2, '0') + ':' : ''}${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const reset = () => {
    setIsActive(false);
    if (mode === 'TIMER') setTimeLeft(totalSeconds);
    if (mode === 'STOPWATCH') setStopwatchTime(0);
    setRunId(r => r + 1);
  };

  const progressFraction = totalSeconds > 0 ? Math.max(0, Math.min(1, timeLeft / totalSeconds)) : 0;
  const radius = 68;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - progressFraction);

  const getProgressColor = () => {
    if (progressFraction > 0.5) return '#10b981'; // Emerald
    if (progressFraction > 0.2) return '#f59e0b'; // Amber
    return '#ef4444'; // Red
  };

  return (
    <div className="flex flex-col h-full bg-white font-sans overflow-hidden">
      {/* Tabs */}
      <div role="tablist" aria-label="Mode jam" className="flex border-b border-slate-100 bg-slate-50/50">
        {(['CLOCK', 'TIMER', 'STOPWATCH', 'ALARM'] as Mode[]).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => setMode(m)}
            className={`flex-1 py-2 text-[10px] font-black uppercase tracking-widest transition-all ${
              mode === m ? 'text-trido bg-white border-b-2 border-trido' : 'text-slate-400 hover:text-slate-600'
            }`}
          >
            {m}
          </button>
        ))}
      </div>

      {/* Main Display */}
      <div className="flex-1 flex flex-col items-center justify-center p-6 bg-slate-50/50">
        <AnimatePresence mode="wait">
          <motion.div
            key={mode}
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -10 }}
            className="flex flex-col items-center w-full"
          >
            {mode === 'CLOCK' && (
              <div className="text-center">
                <div className="text-5xl font-black text-ink tracking-tighter font-mono">
                  {currentTime.toLocaleTimeString(language === 'en' ? 'en-US' : 'id-ID', { hour12: false })}
                </div>
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-2">
                  {currentTime.toLocaleDateString(language === 'en' ? 'en-US' : 'id-ID', { weekday: 'long', day: 'numeric', month: 'long' })}
                </div>
              </div>
            )}

            {mode === 'TIMER' && (
              <div className="flex flex-col items-center">
                {isVisualPie ? (
                  <div className="relative w-44 h-44 flex items-center justify-center my-2">
                    <svg className="w-full h-full -rotate-90" viewBox="0 0 160 160">
                      {/* Background Ring */}
                      <circle
                        cx="80"
                        cy="80"
                        r={radius}
                        fill="transparent"
                        stroke="#f1f5f9"
                        strokeWidth="12"
                      />
                      {/* Animated Progress Ring */}
                      <circle
                        cx="80"
                        cy="80"
                        r={radius}
                        fill="transparent"
                        stroke={getProgressColor()}
                        strokeWidth="12"
                        strokeDasharray={circumference}
                        strokeDashoffset={strokeDashoffset}
                        strokeLinecap="round"
                        style={{ transition: 'stroke-dashoffset 0.8s ease, stroke 0.5s ease' }}
                      />
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                      <div className={`text-3xl font-black font-mono tracking-tight ${timeLeft === 0 ? 'text-rose-500 animate-pulse' : 'text-ink'}`}>
                        {formatTime(timeLeft)}
                      </div>
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">
                        Time Timer
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className={`text-6xl font-black tracking-tighter font-mono ${timeLeft === 0 ? 'text-rose-500 animate-pulse' : 'text-ink'}`}>
                    {formatTime(timeLeft)}
                  </div>
                )}

                <div className="mt-3 flex items-center gap-3">
                  <button
                    type="button"
                    aria-pressed={isVisualPie}
                    onClick={() => setIsVisualPie(!isVisualPie)}
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border transition flex items-center gap-1.5 cursor-pointer ${
                      isVisualPie
                        ? 'bg-trido/5 border-trido/20 text-trido'
                        : 'bg-white border-slate-200 text-slate-500 hover:text-slate-700'
                    }`}
                    title="Beralih Mode Visual Lingkaran"
                  >
                    <Eye size={12} aria-hidden="true" /> {isVisualPie ? 'Mode Visual' : 'Mode Angka'}
                  </button>
                </div>

                {/* Classroom Presets */}
                <div className="flex flex-wrap items-center justify-center gap-1 mt-2.5">
                  <button
                    type="button"
                    aria-label="Setel 25 menit"
                    onClick={() => { setIsActive(false); setTotalSeconds(1500); setTimeLeft(1500); }}
                    className="px-2 py-0.5 rounded-lg bg-slate-100 hover:bg-trido/5 hover:text-trido text-[10px] font-bold text-slate-600 transition cursor-pointer"
                  >
                    🍅 25m
                  </button>
                  <button
                    type="button"
                    aria-label="Setel 10 menit"
                    onClick={() => { setIsActive(false); setTotalSeconds(600); setTimeLeft(600); }}
                    className="px-2 py-0.5 rounded-lg bg-slate-100 hover:bg-trido/5 hover:text-trido text-[10px] font-bold text-slate-600 transition cursor-pointer"
                  >
                    🗣️ 10m
                  </button>
                  <button
                    type="button"
                    aria-label="Setel 5 menit"
                    onClick={() => { setIsActive(false); setTotalSeconds(300); setTimeLeft(300); }}
                    className="px-2 py-0.5 rounded-lg bg-slate-100 hover:bg-trido/5 hover:text-trido text-[10px] font-bold text-slate-600 transition cursor-pointer"
                  >
                    🎤 5m
                  </button>
                  <button
                    type="button"
                    aria-label="Setel 3 menit"
                    onClick={() => { setIsActive(false); setTotalSeconds(180); setTimeLeft(180); }}
                    className="px-2 py-0.5 rounded-lg bg-slate-100 hover:bg-trido/5 hover:text-trido text-[10px] font-bold text-slate-600 transition cursor-pointer"
                  >
                    ⚖️ 3m
                  </button>
                  <button
                    type="button"
                    aria-label="Setel 1 menit"
                    onClick={() => { setIsActive(false); setTotalSeconds(60); setTimeLeft(60); }}
                    className="px-2 py-0.5 rounded-lg bg-slate-100 hover:bg-trido/5 hover:text-trido text-[10px] font-bold text-slate-600 transition cursor-pointer"
                  >
                    ⚡ 1m
                  </button>
                </div>

                <div className="mt-5 flex gap-4">
                  <button type="button" aria-label={isActive ? 'Jeda' : 'Mulai'} onClick={() => setIsActive(!isActive)} className={`w-12 h-12 rounded-full flex items-center justify-center shadow-lg transition-all active:scale-90 ${isActive ? 'bg-amber-500 hover:bg-amber-600' : 'bg-emerald-500 hover:bg-emerald-600'} text-white`}>
                    {isActive ? <Pause size={20} aria-hidden="true" /> : <Play size={20} className="ml-1" aria-hidden="true" />}
                  </button>
                  <button type="button" aria-label="Atur ulang" onClick={reset} className="w-12 h-12 rounded-full flex items-center justify-center bg-slate-200 hover:bg-slate-300 text-slate-600 shadow-lg transition-all active:scale-90">
                    <RotateCcw size={20} aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            {mode === 'STOPWATCH' && (
              <div className="flex flex-col items-center">
                <div className="text-6xl font-black tracking-tighter text-ink font-mono">
                  {formatTime(stopwatchTime)}
                </div>
                <div className="mt-6 flex gap-4">
                  <button type="button" aria-label={isActive ? 'Jeda' : 'Mulai'} onClick={() => setIsActive(!isActive)} className={`w-12 h-12 rounded-full flex items-center justify-center shadow-lg transition-all active:scale-90 ${isActive ? 'bg-amber-500 hover:bg-amber-600' : 'bg-emerald-500 hover:bg-emerald-600'} text-white`}>
                    {isActive ? <Pause size={20} aria-hidden="true" /> : <Play size={20} className="ml-1" aria-hidden="true" />}
                  </button>
                  <button type="button" aria-label="Atur ulang" onClick={reset} className="w-12 h-12 rounded-full flex items-center justify-center bg-slate-200 hover:bg-slate-300 text-slate-600 shadow-lg transition-all active:scale-90">
                    <RotateCcw size={20} aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            {mode === 'ALARM' && (
              <div className="flex flex-col items-center w-full max-w-[200px]">
                <Bell size={40} aria-hidden="true" className={`mb-4 ${isAlarmActive ? 'text-trido animate-bounce' : 'text-slate-300'}`} />
                <input
                  type="time"
                  aria-label="Waktu alarm"
                  value={alarmTime}
                  onChange={(e) => setAlarmTime(e.target.value)}
                  className="w-full text-2xl font-black text-center border-b-2 border-slate-200 focus:border-trido/50 outline-none py-2 bg-transparent text-ink"
                />
                <button
                  onClick={() => setIsAlarmActive(!isAlarmActive)}
                  className={`mt-6 w-full py-3 rounded-xl font-bold transition-all shadow-md active:scale-95 ${
                    isAlarmActive ? 'bg-rose-500 text-white' : 'bg-trido text-white'
                  }`}
                >
                  {isAlarmActive ? t('cancelAlarm', 'BATALKAN ALARM') : t('setAlarm', 'SETEL ALARM')}
                </button>
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Decorative footer */}
      <div className="p-3 bg-slate-50 border-t border-slate-100 flex items-center justify-center gap-2">
         <div className="w-1 h-1 rounded-full bg-slate-300" />
         <div className="w-1 h-1 rounded-full bg-slate-300" />
         <div className="w-1 h-1 rounded-full bg-slate-300" />
      </div>
    </div>
  );
};
