import React from 'react';
import { motion } from 'motion/react';
import { Sparkles, WifiOff, Cloud, HardDrive, AlertTriangle, Settings } from 'lucide-react';

interface AiStatusBadgeProps {
  status: {
    mode?: 'gemini' | 'ollama' | 'vertex' | 'unavailable';
    text: string;
    detail: string;
    color: string;
    dot: string;
    action?: string | null;
  };
  onPullModel: () => void;
  onClick?: () => void;
}

export const AiStatusBadge: React.FC<AiStatusBadgeProps> = ({ status, onPullModel, onClick }) => {
  const isOffline = status.mode === 'ollama' || status.text.toLowerCase().includes('offline');

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex items-center gap-1 ${status.color} backdrop-blur pl-1 pr-1.5 rounded-full border shadow-xs transition-all group relative hover:shadow-sm select-none`}
    >
      <button
        type="button"
        onClick={onClick}
        title={`${status.text}: ${status.detail} (Klik untuk pengaturan)`}
        aria-label={`${status.text}. ${status.detail}. Buka pengaturan AI`}
        className="flex items-center gap-2.5 min-h-11 px-2.5 rounded-full cursor-pointer"
      >
        {/* Icon Badge */}
        <span className="flex items-center justify-center shrink-0" aria-hidden="true">
          {isOffline ? (
            <span className="p-0.5 text-emerald-800"><WifiOff size={13} className="stroke-[2.5]" /></span>
          ) : status.mode === 'vertex' ? (
            <span className="p-0.5 text-purple-800"><Sparkles size={13} className="stroke-[2.5]" /></span>
          ) : status.mode === 'gemini' ? (
            <span className="p-0.5 text-blue-800"><Cloud size={13} className="stroke-[2.5]" /></span>
          ) : (
            <span className="p-0.5 text-amber-800"><AlertTriangle size={13} className="stroke-[2.5]" /></span>
          )}
        </span>

        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className={`w-1.5 h-1.5 rounded-full ${status.dot}`} />
          <span className="font-bold text-xs tracking-tight">{status.text}</span>
        </span>
      </button>

      {status.action === 'PULL_MODEL' && (
        <button
          type="button"
          onClick={onPullModel}
          className="ml-1 bg-amber-700 hover:bg-amber-800 text-white px-3 min-h-11 rounded-full text-xs font-black tracking-tight transition-all active:scale-95 cursor-pointer shadow-sm"
        >
          Unduh Model
        </button>
      )}

      {status.action === 'OPEN_SETTINGS' && (
        <button
          type="button"
          onClick={onClick}
          className="ml-1 bg-amber-700 hover:bg-amber-800 text-white px-3 min-h-11 rounded-full text-xs font-bold transition-all active:scale-95 cursor-pointer flex items-center gap-1 shadow-sm"
        >
          <Settings size={12} aria-hidden="true" /> Opsi Ollama
        </button>
      )}
    </div>
  );
};
