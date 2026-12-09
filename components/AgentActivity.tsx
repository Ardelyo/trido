import React, { useState } from 'react';
import { Button } from './ui/Button';
import {
  BookOpen, Globe2, ScanEye, PenLine, GraduationCap, ClipboardCheck, HeartHandshake, Image as ImageIcon,
  Timer, Volume2, Undo2, FilePlus2, Check, X, Ban, Loader2, ChevronDown, Network, ExternalLink, Sparkles,
} from 'lucide-react';
import type { AgentRun, AgentStep, SourceRef } from '../types';

const AGENT_STYLE: Record<string, { icon: React.ReactNode; tint: string }> = {
  lesson_designer: { icon: <GraduationCap size={13} />, tint: 'bg-sun/25 text-ink' },
  assessment_designer: { icon: <ClipboardCheck size={13} />, tint: 'bg-trido/10 text-trido' },
  inclusion_coach: { icon: <HeartHandshake size={13} />, tint: 'bg-rose-50 text-rose-600' },
};

function stepIcon(step: AgentStep): React.ReactNode {
  if (step.kind === 'agent' && step.agent) return AGENT_STYLE[step.agent]?.icon ?? <Sparkles size={13} />;
  const l = step.label;
  if (l.startsWith('Mencari sumber')) return <Globe2 size={13} />;
  if (l.startsWith('Mencari')) return <BookOpen size={13} />;
  if (l.startsWith('Membaca papan')) return <ScanEye size={13} />;
  if (l.startsWith('Menampilkan gambar')) return <ImageIcon size={13} />;
  if (l.startsWith('Memasang timer') || l.startsWith('Memasang stopwatch')) return <Timer size={13} />;
  if (l.startsWith('Membacakan')) return <Volume2 size={13} />;
  if (l.startsWith('Membatalkan')) return <Undo2 size={13} />;
  if (l.startsWith('Menambah halaman') || l.startsWith('Membuka papan')) return <FilePlus2 size={13} />;
  return <PenLine size={13} />;
}

function StatusMark({ status }: { status: AgentStep['status'] }) {
  switch (status) {
    case 'running': return <Loader2 size={13} className="animate-spin text-trido" aria-label="sedang berjalan" />;
    case 'done': return <Check size={13} className="text-emerald-600" aria-label="selesai" />;
    case 'cancelled': return <Ban size={13} className="text-ink/60" aria-label="dibatalkan guru" />;
    case 'refused': return <X size={13} className="text-amber-600" aria-label="ditolak papan" />;
    default: return <X size={13} className="text-rose-500" aria-label="gagal" />;
  }
}

const STATUS_NOTE: Partial<Record<AgentStep['status'], string>> = {
  cancelled: 'dibatalkan',
  refused: 'ditolak papan',
  error: 'gagal',
};

/** Live list of what the agent network did for one reply: specialists and board actions. */
export const AgentActivity: React.FC<{ run: AgentRun }> = ({ run }) => {
  const running = run.status === 'running';
  const [open, setOpen] = useState(false);
  const expanded = running || open;
  const steps = run.steps;
  const agents = Array.from(new Set(steps.filter((s) => s.kind === 'agent').map((s) => s.agent!)));
  const writes = steps.filter((s) => s.kind === 'tool' && s.status === 'done' && !/^(Membaca|Mencari)/.test(s.label)).length;

  return (
    <div className="w-full rounded-2xl border border-trido/10 bg-gradient-to-b from-trido/[0.04] to-white overflow-hidden mb-2">
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); if (!running) setOpen((v) => !v); }}
        className="w-full flex items-center gap-2 px-3 py-2 text-left"
        aria-expanded={expanded}
      >
        <span className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${running ? 'bg-trido text-white' : 'bg-trido/10 text-trido'}`}>
          <Network size={13} />
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-xs font-bold text-ink leading-tight">
            {running ? 'Tim agen sedang bekerja' : run.status === 'error' ? 'Tim agen berhenti' : 'Tim agen selesai'}
          </span>
          <span className="block text-xs text-ink/65 font-medium truncate">
            {steps.length === 0 && running ? 'Memahami permintaan…' : `${steps.length} langkah${writes ? ` · ${writes} perubahan di papan` : ''}${run.provider ? ` · ${run.provider}` : ''}`}
          </span>
        </span>
        {agents.length > 0 && (
          <span className="flex -space-x-1.5" aria-hidden>
            {agents.map((a) => (
              <span key={a} className={`w-5 h-5 rounded-full ring-2 ring-white flex items-center justify-center ${AGENT_STYLE[a]?.tint || 'bg-ink/5 text-ink/65'}`}>
                {AGENT_STYLE[a]?.icon}
              </span>
            ))}
          </span>
        )}
        {!running && steps.length > 0 && (
          <ChevronDown size={14} className={`text-ink/60 transition-transform ${expanded ? 'rotate-180' : ''}`} />
        )}
      </button>

      {expanded && steps.length > 0 && (
        <ol className="px-3 pb-2.5 space-y-1" aria-live="polite">
          {steps.map((step) => (
            <li key={step.id} className={`flex items-center gap-2 text-xs ${step.kind === 'agent' ? 'pt-0.5' : 'pl-2'}`}>
              <span className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 ${
                step.kind === 'agent' ? (AGENT_STYLE[step.agent || '']?.tint || 'bg-ink/5 text-ink/65') : 'bg-white border border-ink/15 text-ink/65'
              }`}>
                {stepIcon(step)}
              </span>
              <span className="flex-1 min-w-0 line-clamp-2 break-words">
                <span className={`${step.kind === 'agent' ? 'font-bold text-ink' : 'font-semibold text-ink/85'}`}>{step.label}</span>
                {step.detail && <span className="text-ink/60 font-medium"> · {step.detail}</span>}
                {STATUS_NOTE[step.status] && <span className="text-ink/60 font-medium"> ({STATUS_NOTE[step.status]})</span>}
              </span>
              <StatusMark status={step.status} />
            </li>
          ))}
        </ol>
      )}
    </div>
  );
};

/** Numbered sources the agents read, under a reply. */
export const SOURCES_SHOWN = 3;

export const SourceList: React.FC<{ sources: SourceRef[] }> = ({ sources }) => {
  const [all, setAll] = React.useState(false);
  const shown = all ? sources : sources.slice(0, SOURCES_SHOWN);
  const hidden = sources.length - shown.length;
  return (
  <div className="mt-2 w-full max-w-[95%]" aria-label="Sumber">
    <div className="text-sm font-semibold text-ink/65 mb-1 ml-1">Sumber</div>
    <ol className="flex flex-wrap gap-1.5">
      {shown.map((s, i) => {
        const inner = (
          <>
            <span className="size-5 rounded-full bg-trido text-white text-xs font-bold flex items-center justify-center shrink-0">{i + 1}</span>
            <span className="truncate max-w-[180px] font-semibold text-ink">{s.title}</span>
            <span className="truncate max-w-[120px] text-ink/60">{s.site}</span>
            {s.url && <ExternalLink size={10} className="text-ink/60 shrink-0" />}
          </>
        );
        const cls = 'inline-flex items-center gap-1.5 min-h-(--hit) pl-1.5 pr-3 rounded-full bg-white border border-ink/15 text-sm max-w-full';
        return (
          <li key={`${s.title}-${i}`} className="max-w-full">
            {s.url ? (
              <a href={s.url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className={`${cls} hover:border-trido/40 hover:bg-trido/[0.03] transition-colors`} title={`${s.title} · ${s.site}`}>
                {inner}
              </a>
            ) : (
              <span className={cls} title={`${s.title} · ${s.site}`}>{inner}</span>
            )}
          </li>
        );
      })}
      {hidden > 0 && (
        <li>
          <Button variant="ghost" onClick={(e) => { e.stopPropagation(); setAll(true); }} className="text-trido">
            +{hidden} sumber lain
          </Button>
        </li>
      )}
    </ol>
  </div>
  );
};
