import React, { useState } from 'react';
import { Network, Eye, EyeOff, ExternalLink, Trash2, CheckCircle2, AlertCircle, Loader2, GraduationCap, ClipboardCheck, HeartHandshake, Sparkles } from 'lucide-react';
import { AGENT_PROVIDERS, resolveAgentSetup, testAgentConnection, useAgentConfig } from '../services/agentConfig';
import { useStore } from '../store';

const AGENTS = [
  { icon: <Sparkles size={14} />, name: 'Asisten Trido', role: 'Mengerjakan papan dan membagi tugas', tint: 'bg-trido text-white' },
  { icon: <GraduationCap size={14} />, name: 'Perancang Pelajaran', role: 'Alur pelajaran Kurikulum Merdeka', tint: 'bg-sun/30 text-ink' },
  { icon: <ClipboardCheck size={14} />, name: 'Perancang Asesmen', role: 'Kuis per level Bloom', tint: 'bg-trido/10 text-trido' },
  { icon: <HeartHandshake size={14} />, name: 'Pendamping Inklusi', role: 'Diferensiasi dan aksesibilitas', tint: 'bg-rose-50 text-rose-600' },
];

const inputCls = 'w-full bg-slate-50 border border-slate-200 rounded-xl py-2.5 px-3.5 text-sm font-semibold text-ink placeholder:text-slate-400 focus:outline-none focus:border-trido focus:ring-4 focus:ring-trido/10 transition-all';

/** Settings for the open agentic web agent team: provider, the teacher's own key, web sources. */
export const AgentSettingsSection: React.FC = () => {
  const cfg = useAgentConfig();
  const geminiKey = useStore((s) => s.geminiApiKey);
  const [showKey, setShowKey] = useState(false);
  const [test, setTest] = useState<{ state: 'idle' | 'running' | 'ok' | 'fail'; message?: string }>({ state: 'idle' });
  const preset = AGENT_PROVIDERS.find((p) => p.id === cfg.provider) || AGENT_PROVIDERS[0];
  const setup = resolveAgentSetup(cfg);
  const reusesGeminiKey = cfg.provider === 'gemini' && !cfg.apiKey.trim() && !!geminiKey.trim();

  const status = !cfg.enabled
    ? { tone: 'bg-slate-100 text-slate-500', text: 'Nonaktif: Asisten memakai AI server' }
    : setup
      ? { tone: 'bg-emerald-50 text-emerald-700', text: setup.isDefault ? 'Siap · AI Trido (tanpa kunci)' : `Siap · ${setup.providerName}` }
      : { tone: 'bg-sun/25 text-ink', text: 'Butuh kunci AI' };

  const runTest = async () => {
    if (!setup) return;
    setTest({ state: 'running' });
    const r = await testAgentConnection(setup);
    setTest({ state: r.ok ? 'ok' : 'fail', message: r.message });
  };

  return (
    <div className="bg-white rounded-sheet border border-trido/20 shadow-xs overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-100 bg-gradient-to-r from-trido/[0.06] to-transparent flex items-start gap-3">
        <span className="w-9 h-9 rounded-xl bg-trido text-white flex items-center justify-center shrink-0"><Network size={18} /></span>
        <div className="flex-1 min-w-0">
          <h3 className="font-display font-extrabold text-ink text-sm tracking-tight">Agen Kelas · Open Agentic Web</h3>
          <p className="text-xs text-slate-500 font-medium mt-0.5">Tim agen Trido berjalan di browser Anda. Tanpa kunci, AI Trido yang menjawab (ada batas harian). Dengan kunci Anda sendiri, kunci itu hanya dikirim ke penyedia yang Anda pilih, tidak ke server Trido.</p>
        </div>
        <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap ${status.tone}`}>{status.text}</span>
      </div>

      <div className="p-6 space-y-5">
        <div className="grid grid-cols-2 gap-2">
          {AGENTS.map((a) => (
            <div key={a.name} className="flex items-center gap-2.5 p-2.5 rounded-xl border border-slate-100 bg-slate-50/60">
              <span className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${a.tint}`}>{a.icon}</span>
              <span className="min-w-0">
                <span className="block text-[12px] font-bold text-ink truncate">{a.name}</span>
                <span className="block text-[10.5px] text-slate-500 font-medium truncate">{a.role}</span>
              </span>
            </div>
          ))}
        </div>

        <label className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 cursor-pointer">
          <span>
            <span className="block text-[13px] font-bold text-ink">Pakai Agen Kelas di Asisten</span>
            <span className="block text-[11.5px] text-slate-500 font-medium">Kalau mati, Asisten memakai AI server Trido seperti biasa.</span>
          </span>
          <input type="checkbox" className="w-5 h-5 accent-[#1550aa]" checked={cfg.enabled} onChange={(e) => cfg.setConfig({ enabled: e.target.checked })} />
        </label>

        <div className="space-y-1.5">
          <div className="text-[11px] font-extrabold text-slate-500 uppercase tracking-widest">Penyedia AI</div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2" role="radiogroup" aria-label="Penyedia AI">
            {AGENT_PROVIDERS.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={cfg.provider === p.id}
                onClick={() => { cfg.setConfig({ provider: p.id, model: '', router: '' }); setTest({ state: 'idle' }); }}
                className={`text-left p-2.5 rounded-xl border transition-all ${cfg.provider === p.id ? 'border-trido bg-trido/[0.05] ring-2 ring-trido/15' : 'border-slate-200 hover:border-slate-300'}`}
              >
                <span className="block text-[12.5px] font-bold text-ink">{p.name}</span>
                <span className="block text-[10.5px] text-slate-500 font-medium leading-snug">{p.note}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold text-slate-500 uppercase tracking-widest">Kunci API {preset.name} <span className="normal-case tracking-normal font-semibold text-slate-400">(opsional)</span></span>
            {preset.keyUrl && (
              <a href={preset.keyUrl} target="_blank" rel="noopener noreferrer" className="text-[11px] font-bold text-trido inline-flex items-center gap-1 hover:underline">
                Buat kunci <ExternalLink size={11} />
              </a>
            )}
          </div>
          <div className="relative">
            <input
              type={showKey ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              value={cfg.apiKey}
              placeholder={reusesGeminiKey ? 'Memakai kunci Gemini dari pengaturan AI di bawah' : preset.keyHint || 'Kunci API'}
              onChange={(e) => { cfg.setConfig({ apiKey: e.target.value }); setTest({ state: 'idle' }); }}
              className={`${inputCls} pr-20 font-mono`}
            />
            <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
              <button type="button" onClick={() => setShowKey((v) => !v)} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100" aria-label={showKey ? 'Sembunyikan kunci' : 'Tampilkan kunci'}>
                {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
              {cfg.apiKey && (
                <button type="button" onClick={() => { cfg.setConfig({ apiKey: '' }); setTest({ state: 'idle' }); }} className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50" aria-label="Hapus kunci dari browser ini">
                  <Trash2 size={15} />
                </button>
              )}
            </div>
          </div>
          <p className="text-[11px] text-slate-400 font-medium leading-relaxed">Kosongkan untuk memakai AI Trido (gratis, ada batas harian). Kunci Anda tersimpan di browser ini saja dan bisa dihapus dengan tombol tempat sampah. Pakai kunci dengan batas belanja rendah.</p>
        </div>

        <details className="group rounded-xl border border-slate-200 px-3.5 py-2.5">
          <summary className="cursor-pointer text-[12px] font-bold text-slate-600 select-none">Model dan alamat penyedia (lanjutan)</summary>
          <div className="grid sm:grid-cols-2 gap-3 mt-3">
            <label className="space-y-1">
              <span className="text-[10.5px] font-extrabold text-slate-500 uppercase tracking-widest">Model</span>
              <input className={inputCls} value={cfg.model} placeholder={preset.model || 'nama-model'} onChange={(e) => cfg.setConfig({ model: e.target.value })} />
            </label>
            <label className="space-y-1">
              <span className="text-[10.5px] font-extrabold text-slate-500 uppercase tracking-widest">Alamat (base URL)</span>
              <input className={inputCls} value={cfg.router} placeholder={preset.router || 'https://…/v1'} onChange={(e) => cfg.setConfig({ router: e.target.value })} />
            </label>
          </div>
        </details>

        <div className="space-y-1.5">
          <div className="text-[11px] font-extrabold text-slate-500 uppercase tracking-widest">Sumber web untuk fakta (Wikipedia)</div>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Sumber web">
            {([['ask', 'Tanya dulu'], ['always', 'Selalu izinkan'], ['off', 'Matikan']] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={cfg.webSearch === value}
                onClick={() => cfg.setConfig({ webSearch: value })}
                className={`py-2 rounded-xl border text-[12px] font-bold transition-all ${cfg.webSearch === value ? 'border-trido bg-trido/[0.05] text-trido' : 'border-slate-200 text-slate-600 hover:border-slate-300'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-slate-400 font-medium leading-relaxed">Agen mencari fakta di id.wikipedia.org dan en.wikipedia.org, lalu mencantumkan sumbernya. Yang dikirim hanya kata kunci pencarian.</p>
        </div>

        <div className="space-y-1.5">
          <div className="text-[11px] font-extrabold text-slate-500 uppercase tracking-widest">Pratinjau pelajaran</div>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Pratinjau pelajaran">
            {([['ask', 'Tampilkan dulu'], ['always', 'Langsung pasang']] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={cfg.lessonPreview === value}
                onClick={() => cfg.setConfig({ lessonPreview: value })}
                className={`py-2 rounded-xl border text-[12px] font-bold transition-all ${cfg.lessonPreview === value ? 'border-trido bg-trido/[0.05] text-trido' : 'border-slate-200 text-slate-600 hover:border-slate-300'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-slate-400 font-medium leading-relaxed">Sebelum satu pelajaran penuh (Memahami, Mengaplikasi, Merefleksi, dan kuis) dipasang di papan, Anda melihat ringkasannya dulu.</p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={!setup || test.state === 'running'}
            onClick={runTest}
            className="px-4 py-2.5 rounded-xl text-[13px] font-bold text-white bg-trido hover:bg-trido-deep disabled:opacity-40 disabled:pointer-events-none inline-flex items-center gap-2"
          >
            {test.state === 'running' && <Loader2 size={14} className="animate-spin" />} Uji koneksi
          </button>
          {test.message && (
            <span className={`text-[12px] font-semibold inline-flex items-center gap-1.5 ${test.state === 'ok' ? 'text-emerald-700' : 'text-rose-600'}`}>
              {test.state === 'ok' ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />} {test.message}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
