import React, { useEffect, useRef, useState } from 'react';
import { clear as clearIdb } from 'idb-keyval';
import { Cpu, Database, Download, Eye, EyeOff, Mic, Monitor, Settings as SettingsIcon, Trash2 } from 'lucide-react';
import { Screen } from './ui/Screen';
import { Button, IconButton, buttonClass } from './ui/Button';
import { Choice, Field, Group, SwitchRow, inputClass } from './ui/Form';
import { useStore } from '../store';
import { toast } from '../utils/toast';
import { useTranslation, SUPPORTED_LANGUAGES } from '../utils/translations';
import { SupportedLanguage } from '../types';
import { getTelemetryDownloadUrl, getAiAuthHeaders } from '../services/aiService';
import { useAiStatus } from '../hooks/useAiStatus';
import { useAiStatusView } from '../services/aiStatus';
import { useDensity } from '../services/density';
import { AgentSettingsSection } from './AgentSettingsSection';
import { AGENT_PROVIDERS, useAgentConfig } from '../services/agentConfig';
import { useDefaultAi } from '../services/agentConfig';
import { SERVER_AI_MODELS } from '../constants';
import { isLocalApp } from '../utils/electron';

interface SettingsViewProps {
  onClose: () => void;
}

type SettingsTab = 'ai' | 'suara' | 'tampilan' | 'data';

const TABS: Array<{ id: SettingsTab; label: string; icon: React.ReactNode }> = [
  { id: 'ai', label: 'Asisten AI', icon: <Cpu size={16} /> },
  { id: 'suara', label: 'Suara & akses', icon: <Mic size={16} /> },
  { id: 'tampilan', label: 'Tampilan', icon: <Monitor size={16} /> },
  { id: 'data', label: 'Data Anda', icon: <Database size={16} /> },
];

const GEMINI_MODELS = ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-2.5-flash', 'gemini-2.5-pro'];
const SERVER_MODEL_TIERS = [['hemat', 'Hemat'], ['seimbang', 'Seimbang'], ['pintar', 'Paling pintar']] as const;
const current = (model?: string) => (!model || model === 'gemini-3.7-flash' ? 'gemini-3.8-flash' : model);

/** Settings take effect as they are changed: there is no Save button to forget. */
const keep = (key: string, value: string) => {
  try { localStorage.setItem(key, value); } catch { /* private mode: this visit only */ }
};

/** The one local model Ollama's registry has for this; the "trido-*" ones are built from scripts/. */
const DOWNLOADABLE = 'gemma4:e2b';

export const SettingsView: React.FC<SettingsViewProps> = ({ onClose }) => {
  const { t } = useTranslation();
  const {
    aiPreference, setAiPreference,
    geminiApiKey, setGeminiApiKey,
    ollamaBaseUrl, setOllamaBaseUrl,
    selectedGeminiModel, setSelectedGeminiModel,
    selectedOllamaModel, setSelectedOllamaModel,
    selectedVertexModel, setSelectedVertexModel,
    theme, toggleTheme,
    userName, setUserName,
    language, setLanguage,
    transcribeMode, setTranscribeMode,
    experimentalConfig, setExperimentalConfig,
    isAssistiveMode, toggleAssistiveMode,
  } = useStore();
  const agents = useAgentConfig();
  const local = isLocalApp();
  const density = useDensity((s) => s.density);
  const toggleDensity = useDensity((s) => s.toggleDensity);
  const status = useAiStatusView((s) => s.status);
  const siteAi = useDefaultAi((s) => s.available);
  const installed = useAiStatus().ollamaStatus?.models || [];
  const ollamaUrl = ollamaBaseUrl || 'http://localhost:11434';
  const hasModel = installed.some((m) => m === selectedOllamaModel || m.startsWith(selectedOllamaModel.split(':')[0]));

  const [tab, setTab] = useState<SettingsTab>('ai');
  const [showKey, setShowKey] = useState(false);
  const [sound, setSound] = useState(() => localStorage.getItem('trido_sound') !== 'off');
  const [isPullingModel, setIsPullingModel] = useState(false);
  const [pullProgress, setPullProgress] = useState<{ status: string; completed?: number; total?: number; percent?: number | null; error?: string } | null>(null);
  // Cancel the download stream when Settings closes.
  const pullAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => pullAbortRef.current?.abort(), []);

  const experiment = (key: 'smoothInkingEnabled' | 'visualTimerEnabled' | 'jevModeEnabled') => {
    const next = { ...experimentalConfig, [key]: !experimentalConfig[key] };
    setExperimentalConfig(next);
    keep('trido_experimental_config', JSON.stringify(next));
  };

  const handlePullModel = async () => {
    pullAbortRef.current?.abort();
    const ctrl = new AbortController();
    pullAbortRef.current = ctrl;
    const { signal } = ctrl;

    setIsPullingModel(true);
    setPullProgress({ status: 'Memulai pengunduhan model...' });
    setSelectedOllamaModel(DOWNLOADABLE);
    keep('selected_ollama_model', DOWNLOADABLE);

    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    try {
      const response = await fetch('/api/ai/pull-model', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'text/event-stream',
          ...getAiAuthHeaders()
        },
        signal,
        body: JSON.stringify({
          model: DOWNLOADABLE,
          ollamaUrl: ollamaUrl,
          stream: true
        })
      });

      if (!response.ok || !response.body) {
        throw new Error(`Server merespon ${response.status}: ${response.statusText}`);
      }

      reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finished = false;

      while (!finished && !signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const jsonStr = line.replace(/^data:\s*/, '').trim();
          if (!jsonStr) continue;

          let data: any;
          try {
            data = JSON.parse(jsonStr);
          } catch {
            continue;
          }
          if (signal.aborted) return;

          if (data.error) {
            setPullProgress({ status: 'Gagal', error: data.error });
            toast.error(data.error);
            finished = true;
            break;
          }

          setPullProgress(data);

          if (data.status === 'success' || data.completed === true) {
            toast.success(`Model ${selectedOllamaModel} sudah terunduh.`);
            finished = true;
            break;
          }
        }
      }

      if (signal.aborted) return;
    } catch (err: any) {
      if (signal.aborted || err?.name === 'AbortError') return;
      setPullProgress({ status: 'Gagal', error: err.message || 'Gagal terhubung' });
      toast.error('Gagal mengunduh model: ' + (err.message || ''));
    } finally {
      // Always release the stream (early returns / errors / unmount) so the server can stop pulling
      try { await reader?.cancel(); } catch { /* already closed */ }
      if (!signal.aborted) setIsPullingModel(false);
    }
  };

  const handleClearAllData = async () => {
    if (!window.confirm(t('clearDataConfirm', 'Hapus semua data lokal termasuk sesi tersimpan dan kunci API? Tindakan ini tidak bisa dibatalkan.'))) return;
    // Sessions (student boards) live in IndexedDB: wipe it too, otherwise they survive on shared PCs
    try { await clearIdb(); } catch (err) { console.warn('IndexedDB clear failed:', err); }
    try {
      const dbs = await (indexedDB as any).databases?.();
      if (Array.isArray(dbs)) {
        dbs.forEach((db: { name?: string }) => { if (db?.name) indexedDB.deleteDatabase(db.name); });
      }
    } catch { /* databases() unsupported */ }
    try { localStorage.clear(); } catch { /* ignore */ }
    try { sessionStorage.clear(); } catch { /* ignore */ }
    toast.success(t('clearDataSuccess', 'Semua data lokal telah dihapus. Memuat ulang...'));
    setTimeout(() => window.location.reload(), 800);
  };

  const usesOllama = aiPreference === 'ollama' || aiPreference === 'auto';
  const usesGemini = aiPreference === 'gemini' || aiPreference === 'auto';
  const usesVertex = aiPreference === 'vertex';

  // What to do next, said for the screen the teacher is already on.
  const providerName = AGENT_PROVIDERS.find((p) => p.id === agents.provider)?.name ?? 'penyedia';
  const statusLine = status.ready
    ? `${status.detail || status.text}${status.mode === 'agent' && agents.provider !== 'trido' ? ' Tekan "Uji koneksi" untuk memastikan kuncinya benar.' : ''}`
    : typeof navigator !== 'undefined' && !navigator.onLine ? status.detail
      : !agents.enabled ? 'Tim agen sedang dimatikan. Nyalakan di bagian Lanjutan.'
        : agents.provider === 'trido' ? 'AI Trido sedang tidak tersedia. Pilih penyedia lain di bawah, lalu tempel kuncinya.'
          : agents.provider === 'custom' ? 'Isi kunci, alamat penyedia, dan model di bawah.'
            : `Tempel kunci ${providerName} di bawah.`;
  const showSiteModel = agents.provider === 'trido' && siteAi === true;
  // The public website has no backup AI, so there is only something to show if a switch needs undoing.
  const showAdvanced = local || showSiteModel || !agents.enabled || aiPreference === 'ollama';

  return (
    <Screen
      title={t('settingsTitle', 'Pengaturan')}
      subtitle="Perubahan langsung berlaku"
      icon={<SettingsIcon size={20} />}
      tabs={TABS}
      tab={tab}
      onTab={(id) => setTab(id as SettingsTab)}
      onClose={onClose}
    >
      <div className="space-y-4">
        {tab === 'ai' && (
          <>
            <div role="status" className="flex items-start gap-3 rounded-sheet bg-white p-5 sm:p-6">
              <span aria-hidden className={`mt-1.5 size-3 shrink-0 rounded-full ${status.ready ? 'bg-emerald-600' : 'bg-amber-500'}`} />
              <div>
                <p className="font-display text-lg font-bold text-ink">{status.ready ? 'Asisten siap dipakai' : 'Asisten belum siap'}</p>
                <p className="mt-0.5 text-sm leading-relaxed text-ink/65">{statusLine}</p>
              </div>
            </div>

            <AgentSettingsSection />

            {showAdvanced && (
            <details className="rounded-sheet bg-white px-5 sm:px-6">
              <summary className="flex min-h-14 cursor-pointer items-center font-display text-base font-bold text-ink">{local ? 'Lanjutan: AI cadangan dan tanpa internet' : 'Lanjutan'}</summary>
              <div className="space-y-5 pb-6">
                {showSiteModel && (
                  <>
                    <Field label="Model AI Trido" hint="Otomatis: Flash-Lite untuk perintah, Flash untuk menyusun pelajaran dan soal. Makin pintar modelnya, makin cepat jatah harian habis.">
                      {(id) => (
                        <select id={id} className={inputClass} value={agents.serverModel} onChange={(e) => agents.setConfig({ serverModel: e.target.value })}>
                          <option value="">Otomatis</option>
                          {SERVER_MODEL_TIERS.map(([tier, title]) => (
                            <optgroup key={tier} label={title}>
                              {SERVER_AI_MODELS.filter((m) => m.tier === tier && !(m.retires && Date.now() >= Date.parse(m.retires))).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                            </optgroup>
                          ))}
                        </select>
                      )}
                    </Field>
                    <Choice label="Waktu berpikir" value={agents.serverEffort} options={[['', 'Otomatis'], ['low', 'Cepat'], ['medium', 'Lebih teliti'], ['high', 'Paling teliti']]} onChange={(serverEffort) => agents.setConfig({ serverEffort })} />
                  </>
                )}
                {(local || !agents.enabled) && (
                  <SwitchRow label="Pakai tim agen di Asisten" hint={local ? 'Kalau mati, Asisten memakai AI cadangan di bawah.' : 'Harus menyala supaya Asisten bisa menjawab.'} on={agents.enabled} onToggle={() => agents.setConfig({ enabled: !agents.enabled })} />
                )}
                {!local && aiPreference === 'ollama' && (
                  <div>
                    <p className="mb-2 text-sm text-ink/65">Mode tanpa internet masih aktif, dan itu tidak jalan di situs web.</p>
                    <Button onClick={() => { setAiPreference('auto'); keep('ai_preference', 'auto'); }}>Pakai AI lewat internet</Button>
                  </div>
                )}
                {local && (
                  <>
                <Choice
                  label="AI cadangan"
                  value={aiPreference}
                  options={[['auto', 'Otomatis'], ['ollama', 'Di komputer ini (Ollama)'], ['gemini', 'Gemini'], ['vertex', 'Vertex']]}
                  onChange={(v) => { setAiPreference(v); keep('ai_preference', v); }}
                />

                {usesOllama && (
                  <>
                    <Field label="Alamat Ollama">
                      {(id) => <input id={id} className={inputClass} value={ollamaUrl} onChange={(e) => { setOllamaBaseUrl(e.target.value); keep('ollama_base_url', e.target.value); }} />}
                    </Field>
                    <Field label="Model di komputer ini">
                      {(id) => (
                        <select id={id} className={inputClass} value={selectedOllamaModel} onChange={(e) => { setSelectedOllamaModel(e.target.value); keep('selected_ollama_model', e.target.value); }}>
                          {!installed.includes(DOWNLOADABLE) && <option value={DOWNLOADABLE}>Gemma 4 ringan (bisa diunduh di sini)</option>}
                          {selectedOllamaModel !== DOWNLOADABLE && !installed.includes(selectedOllamaModel) && <option value={selectedOllamaModel}>{selectedOllamaModel} (belum terpasang)</option>}
                          {installed.map((m) => <option key={m} value={m}>{m} (terpasang)</option>)}
                        </select>
                      )}
                    </Field>
                    {hasModel ? (
                      <p className="text-sm font-semibold text-emerald-800">Model sudah terpasang.</p>
                    ) : (
                      <div>
                        <Button onClick={handlePullModel} disabled={isPullingModel} icon={<Download size={16} />}>Unduh Gemma 4 ringan</Button>
                        {pullProgress && (
                          <div className="mt-2" role="status">
                            <div className="h-2 overflow-hidden rounded-full bg-ink/10">
                              <div className="h-full rounded-full bg-trido" style={{ width: `${pullProgress.percent || 5}%` }} />
                            </div>
                            <p className="mt-1 text-sm text-ink/65">{pullProgress.error || pullProgress.status}{pullProgress.percent ? ` ${pullProgress.percent}%` : ''}</p>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}

                {usesGemini && (
                  <Field label="Kunci Gemini untuk server">
                    {(id) => (
                      <div className="flex items-center gap-1">
                        <input id={id} type={showKey ? 'text' : 'password'} autoComplete="off" className={`${inputClass} font-mono`} value={geminiApiKey} placeholder="AIza…" onChange={(e) => { setGeminiApiKey(e.target.value); keep('gemini_api_key', e.target.value); }} />
                        <IconButton label={showKey ? 'Sembunyikan kunci' : 'Tampilkan kunci'} icon={showKey ? <EyeOff size={18} /> : <Eye size={18} />} onClick={() => setShowKey(!showKey)} />
                      </div>
                    )}
                  </Field>
                )}
                {(usesGemini || usesVertex) && (
                  <Field label="Model cloud">
                    {(id) => (
                      <select
                        id={id}
                        className={inputClass}
                        value={current(usesVertex ? selectedVertexModel : selectedGeminiModel)}
                        onChange={(e) => {
                          if (usesVertex) { setSelectedVertexModel(e.target.value); keep('selected_vertex_model', e.target.value); }
                          else { setSelectedGeminiModel(e.target.value); keep('selected_gemini_model', e.target.value); }
                        }}
                      >
                        {GEMINI_MODELS.map((m) => <option key={m} value={m}>{m}</option>)}
                      </select>
                    )}
                  </Field>
                )}
                  </>
                )}
              </div>
            </details>
            )}
          </>
        )}

        {tab === 'suara' && (
          <>
            <Group title="Suara" hint={(window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
              ? 'Tekan tombol mik di bawah papan, bicara, lalu diam sebentar: terkirim sendiri. Atau tahan Alt kanan di keyboard untuk memberi perintah. Ucapan dikenali oleh browser ini.'
              : 'Browser ini tidak bisa mengenali suara. Pakai Chrome atau Edge, atau ketik perintahnya.'}>
              {/* Only the desktop or locally run app can recognise speech by itself. */}
              {local && (
                <Choice
                  label="Mengenali ucapan"
                  hint="Di perangkat ini bekerja tanpa internet. Bawaan browser lebih ringan."
                  value={transcribeMode}
                  options={[['faster_whisper', 'Di perangkat ini'], ['webspeech', 'Bawaan browser']]}
                  onChange={(v) => { setTranscribeMode(v); keep('trido_transcribe_mode', v); }}
                />
              )}
              <SwitchRow label="Bunyi saat Trido bekerja" on={sound} onToggle={() => { keep('trido_sound', sound ? 'off' : 'on'); setSound(!sound); }} />
            </Group>
            <Group title="Mudah dilihat dan disentuh">
              <SwitchRow label="Mode Kelas" hint="Huruf dan tombol lebih besar, untuk mengajar jauh dari layar. Saat Mengajar, mode ini menyala sendiri." on={density === 'kelas'} onToggle={toggleDensity} />
              <SwitchRow label="Tombol bantu besar" hint="Tombol besar di sudut layar untuk presensi, timer, dan roda acak, tanpa gerakan halus." on={isAssistiveMode} onToggle={toggleAssistiveMode} />
            </Group>
          </>
        )}

        {tab === 'tampilan' && (
          <>
            <Group title="Tampilan">
              <Field label={t('interfaceLanguage', 'Bahasa aplikasi dan Asisten')}>
                {(id) => (
                  <select id={id} className={inputClass} value={language} onChange={(e) => setLanguage(e.target.value as SupportedLanguage)}>
                    {SUPPORTED_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.nativeName}</option>)}
                  </select>
                )}
              </Field>
              <Choice label={t('theme', 'Warna papan')} value={theme === 'dark' ? 'dark' : 'light'} options={[['light', t('light', 'Terang')], ['dark', t('dark', 'Gelap')]]} onChange={(v) => { if (v !== theme) toggleTheme(); }} />
            </Group>
            <Group title="Menulis dan alat">
              <SwitchRow label="Ubah diagram yang sudah ada" hint="Permintaan perbaikan mengubah diagram di papan, bukan membuat salinan baru." on={experimentalConfig.jevModeEnabled !== false} onToggle={() => experiment('jevModeEnabled')} />
              <SwitchRow label="Haluskan tulisan tangan" on={!!experimentalConfig.smoothInkingEnabled} onToggle={() => experiment('smoothInkingEnabled')} />
              <SwitchRow label="Timer berbentuk lingkaran" hint="Sisa waktu terlihat dari belakang kelas." on={!!experimentalConfig.visualTimerEnabled} onToggle={() => experiment('visualTimerEnabled')} />
            </Group>
          </>
        )}

        {tab === 'data' && (
          <>
            <Group title="Profil">
              <Field label={t('yourName', 'Nama guru')} hint="Tampil di papan yang Anda bagikan.">
                {(id) => <input id={id} className={inputClass} value={userName} onChange={(e) => { setUserName(e.target.value); keep('trido_user_name', e.target.value); }} />}
              </Field>
            </Group>
            {local && (
            <Group title="Catatan pemakaian" hint="Apa yang dikerjakan di papan, untuk arsip sekolah.">
              <div className="flex flex-wrap gap-2">
                <a href={getTelemetryDownloadUrl('csv')} download className={buttonClass('secondary')}><Download size={16} /> Unduh untuk Excel</a>
                <a href={getTelemetryDownloadUrl('json')} download className={buttonClass('ghost')}>Unduh JSON</a>
              </div>
            </Group>
            )}
            <Group title="Privasi" hint="Papan, daftar kelas, dan kunci AI disimpan di perangkat ini. Saat AI dipakai, permintaan Anda dan isi papan yang relevan dikirim ke Google (Gemini) atau penyedia yang Anda pilih; presensi hanya dikirim sebagai jumlah, tanpa nama. Suara dikenali oleh layanan pembuat browser. Jangan menulis data pribadi siswa dalam permintaan.">
              <a href="https://github.com/Ardelyo/trido/blob/main/docs/PRIVASI.md" target="_blank" rel="noreferrer" className={buttonClass('ghost')}>Baca selengkapnya</a>
            </Group>
            <Group title="Hapus data di perangkat ini" hint="Menghapus semua papan tersimpan dan kunci AI. Tidak bisa dibatalkan.">
              <Button onClick={handleClearAllData} icon={<Trash2 size={16} />} className="border-rose-300 text-rose-700 hover:bg-rose-50">{t('clearAllLocalData', 'Hapus semua data')}</Button>
            </Group>
            <p className="px-2 text-sm leading-relaxed text-ink/65">
              Trido 1.0.0. Copyright © 2026 TRIDO by Ardellio Satria Anindito. All rights reserved. Hak Cipta Terdaftar Kementerian Hukum Republik Indonesia.
            </p>
          </>
        )}
      </div>
    </Screen>
  );
};
