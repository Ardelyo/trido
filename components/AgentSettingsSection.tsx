import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, ExternalLink, Eye, EyeOff, Loader2, Trash2 } from 'lucide-react';
import { AGENT_PROVIDERS, resolveAgentSetup, testAgentConnection, useAgentConfig, type AgentProviderId } from '../services/agentConfig';
import { useStore } from '../store';
import { Button, IconButton } from './ui/Button';
import { Choice, Field, Group, inputClass } from './ui/Form';

/** The teacher's own AI key, and how the agents behave while preparing a lesson. */
export const AgentSettingsSection: React.FC = () => {
  const cfg = useAgentConfig();
  const geminiKey = useStore((s) => s.geminiApiKey);
  const [showKey, setShowKey] = useState(false);
  const [test, setTest] = useState<{ state: 'idle' | 'running' | 'ok' | 'fail'; message?: string }>({ state: 'idle' });
  const preset = AGENT_PROVIDERS.find((p) => p.id === cfg.provider) || AGENT_PROVIDERS[0];
  const setup = resolveAgentSetup(cfg);
  const reusesGeminiKey = cfg.provider === 'gemini' && !cfg.apiKey.trim() && !!geminiKey.trim();
  const edit = (patch: Parameters<typeof cfg.setConfig>[0]) => { cfg.setConfig(patch); setTest({ state: 'idle' }); };

  const runTest = async () => {
    if (!setup) return;
    setTest({ state: 'running' });
    const r = await testAgentConnection(setup);
    setTest({ state: r.ok ? 'ok' : 'fail', message: r.message });
  };

  return (
    <>
      <Group title="Kunci AI Anda" hint="Boleh dikosongkan di situs Trido: AI Trido yang menjawab, gratis dengan batas harian. Kunci Anda hanya tersimpan di browser ini dan hanya dikirim ke penyedia yang Anda pilih.">
        <Field label="Penyedia" hint={preset.note}>
          {(id) => (
            <select id={id} className={inputClass} value={cfg.provider} onChange={(e) => edit({ provider: e.target.value as AgentProviderId, model: '', router: '' })}>
              {AGENT_PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
        </Field>
        <Field label="Kunci">
          {(id) => (
            <div className="flex items-center gap-1">
              <input
                id={id}
                type={showKey ? 'text' : 'password'}
                autoComplete="off"
                spellCheck={false}
                value={cfg.apiKey}
                placeholder={reusesGeminiKey ? 'Memakai kunci Gemini dari bagian Lanjutan' : preset.keyHint || 'Tempel kunci di sini'}
                onChange={(e) => edit({ apiKey: e.target.value })}
                className={`${inputClass} font-mono`}
              />
              <IconButton label={showKey ? 'Sembunyikan kunci' : 'Tampilkan kunci'} icon={showKey ? <EyeOff size={18} /> : <Eye size={18} />} onClick={() => setShowKey((v) => !v)} />
              {cfg.apiKey && <IconButton label="Hapus kunci dari browser ini" icon={<Trash2 size={18} />} onClick={() => edit({ apiKey: '' })} />}
            </div>
          )}
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={!setup || test.state === 'running'} onClick={runTest} icon={test.state === 'running' ? <Loader2 size={16} className="animate-spin" /> : undefined}>Uji koneksi</Button>
          {preset.keyUrl && (
            <a href={preset.keyUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-(--hit) items-center gap-1.5 text-sm font-semibold text-trido hover:underline">
              Cara mendapat kunci <ExternalLink size={14} />
            </a>
          )}
          {test.message && (
            <span role="status" className={`inline-flex items-center gap-1.5 text-sm font-semibold ${test.state === 'ok' ? 'text-emerald-800' : 'text-rose-700'}`}>
              {test.state === 'ok' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />} {test.message}
            </span>
          )}
        </div>
      </Group>

      <Group title="Saat menyiapkan pelajaran">
        <Choice
          label="Mencari fakta di Wikipedia"
          hint="Yang dikirim hanya kata kunci pencarian, dan sumbernya dicantumkan di kartu."
          value={cfg.webSearch}
          options={[['ask', 'Tanya dulu'], ['always', 'Selalu boleh'], ['off', 'Jangan']]}
          onChange={(webSearch) => cfg.setConfig({ webSearch })}
        />
        <Choice
          label="Sebelum pelajaran dipasang di papan"
          value={cfg.lessonPreview}
          options={[['ask', 'Tunjukkan ringkasannya dulu'], ['always', 'Langsung pasang']]}
          onChange={(lessonPreview) => cfg.setConfig({ lessonPreview })}
        />
      </Group>
    </>
  );
};
