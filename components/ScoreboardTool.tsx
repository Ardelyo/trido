import React, { useState, useEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import { Trophy, Plus, Minus, RotateCcw, Sparkles } from 'lucide-react';
import { toast } from '../utils/toast';

interface TeamRecord {
  id: string | number;
  name: string;
  score: number;
  color: string;
}

interface ScoreboardProps {
  config?: {
    title?: string;
    teams?: { name: string; score?: number }[];
  };
  /** Keep the scores with the board. Without it (the floating tool) they are kept on this device. */
  onChange?: (patch: { teams: { name: string; score: number }[] }) => void;
}

const SAVED_KEY = 'trido_scoreboard';
const savedTeams = (): { name: string; score?: number }[] | undefined => {
  try { return JSON.parse(localStorage.getItem(SAVED_KEY) || 'null') || undefined; } catch { return undefined; }
};

const TEAM_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4'];
const toRecords = (teams: { name: string; score?: number }[]): TeamRecord[] =>
  teams.map((t, idx) => ({ id: idx + 1, name: t.name, score: t.score || 0, color: TEAM_COLORS[idx % TEAM_COLORS.length] }));

const DEFAULT_TEAMS: TeamRecord[] = [
  { id: 1, name: 'Kelompok 1 (Garuda)', score: 0, color: '#3b82f6' },
  { id: 2, name: 'Kelompok 2 (Rajawali)', score: 0, color: '#10b981' },
  { id: 3, name: 'Kelompok 3 (Elang)', score: 0, color: '#f59e0b' },
  { id: 4, name: 'Kelompok 4 (Kancil)', score: 0, color: '#8b5cf6' }
];

export const ScoreboardTool: React.FC<ScoreboardProps> = ({ config, onChange }) => {
  const [teams, setTeams] = useState<TeamRecord[]>(() => {
    const source = config?.teams?.length ? config.teams : onChange ? undefined : savedTeams();
    return source?.length ? toRecords(source) : DEFAULT_TEAMS;
  });

  // A score changed elsewhere (AI, voice) shows here too.
  useEffect(() => {
    if (config?.teams?.length) setTeams(toRecords(config.teams));
  }, [config?.teams]);

  // Keep every change the teacher makes, but not the starting values.
  const started = useRef(teams);
  useEffect(() => {
    if (teams === started.current) return;
    const plain = teams.map(({ name, score }) => ({ name, score }));
    if (!onChange) {
      try { localStorage.setItem(SAVED_KEY, JSON.stringify(plain)); } catch { /* storage blocked */ }
    } else if (JSON.stringify(plain) !== JSON.stringify(config?.teams)) {
      onChange({ teams: plain });
    }
  }, [teams]);

  const title = config?.title || 'Papan Skor & Poin Kelompok';

  const playScoreSound = () => {
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, ctx.currentTime); // C5
      osc.frequency.exponentialRampToValueAtTime(659.25, ctx.currentTime + 0.1); // E5
      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.3);
    } catch {}
  };

  const updateScore = (id: string | number, delta: number) => {
    setTeams(prev => prev.map(t => {
      if (t.id === id) {
        const newScore = Math.max(0, t.score + delta);
        if (newScore >= 50 && t.score < 50) {
          confetti({ particleCount: 50, spread: 60 });
          toast.success(`🎉 ${t.name} mencapai 50 poin!`);
        }
        return { ...t, score: newScore };
      }
      return t;
    }));
    playScoreSound();
  };

  const resetAll = () => {
    setTeams(prev => prev.map(t => ({ ...t, score: 0 })));
    toast.success('Papan skor di-reset ke 0');
  };

  return (
    <div className="flex flex-col h-full bg-ink/3 font-sans select-none text-ink overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 bg-white border-b border-slate-200/90 text-xs shrink-0 shadow-xs">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-600 flex items-center justify-center">
            <Trophy size={16} />
          </div>
          <div>
            <h4 className="font-display font-extrabold text-ink text-sm tracking-tight">{title}</h4>
            <span className="text-xs text-ink/60 font-bold">{teams.length} Kelompok Bertanding</span>
          </div>
        </div>

        <button
          onClick={resetAll}
          className="p-1.5 rounded-lg text-ink/60 hover:text-ink/75 hover:bg-ink/5 transition cursor-pointer"
          title="Reset Semua Skor"
        >
          <RotateCcw size={14} />
        </button>
      </div>

      {/* Teams Grid */}
      <div className="flex-1 overflow-auto p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 custom-scrollbar">
        {teams.map(team => (
          <div
            key={team.id}
            className="bg-white rounded-2xl border border-ink/15 p-4 shadow-xs flex flex-col justify-between gap-3 relative overflow-hidden"
          >
            <div
              className="absolute top-0 left-0 right-0 h-1.5"
              style={{ backgroundColor: team.color }}
            />

            <div className="flex items-start justify-between gap-2 pt-1">
              <span className="font-extrabold text-sm text-ink line-clamp-1">
                {team.name}
              </span>
              <span
                className="font-bold text-2xl font-mono tracking-tight"
                style={{ color: team.color }}
              >
                {team.score}
              </span>
            </div>

            {/* Score Increment Buttons */}
            <div className="grid grid-cols-4 gap-1.5 pt-2 border-t border-ink/10">
              <button
                onClick={() => updateScore(team.id, -5)}
                className="py-1 rounded-lg bg-ink/5 hover:bg-rose-50 text-ink/75 hover:text-rose-600 text-xs font-bold transition cursor-pointer"
                title="-5 Poin"
              >
                -5
              </button>
              <button
                onClick={() => updateScore(team.id, 1)}
                className="py-1 rounded-lg bg-ink/5 hover:bg-trido/5 text-ink/75 hover:text-trido text-xs font-bold transition cursor-pointer"
                title="+1 Poin"
              >
                +1
              </button>
              <button
                onClick={() => updateScore(team.id, 5)}
                className="py-1 rounded-lg bg-ink/5 hover:bg-emerald-50 text-ink/75 hover:text-emerald-600 text-xs font-bold transition cursor-pointer"
                title="+5 Poin"
              >
                +5
              </button>
              <button
                onClick={() => updateScore(team.id, 10)}
                className="py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition cursor-pointer shadow-2xs"
                title="+10 Poin"
              >
                +10
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
