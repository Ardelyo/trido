import React, { useState, useEffect, useRef, useCallback, useId, useLayoutEffect } from 'react';
import { clear as clearIdb } from 'idb-keyval';
import { motion, AnimatePresence } from 'motion/react';
import {
  X, Key, Cpu, Globe, Moon, Sun, User, Save, CheckCircle2,
  Eye, EyeOff, ExternalLink, Wifi, WifiOff, Zap, Shield, HardDrive,
  ChevronRight, RotateCcw, Trash2, Volume2, VolumeX, Info,
  Mic, Radio, Upload, Sparkles, Database, FileSpreadsheet, Download,
  Shapes, Users, Flame, Workflow, HeartHandshake, AlertCircle, Accessibility
} from 'lucide-react';
import { useStore } from '../store';
import { toast } from '../utils/toast';
import { useTranslation, SUPPORTED_LANGUAGES } from '../utils/translations';
import { SupportedLanguage } from '../types';
import { getTelemetryDownloadUrl, getAiAuthHeaders } from '../services/aiService';
import { useAiStatus } from '../hooks/useAiStatus';
import { useDialog, useDialogIds } from './a11y/Modal';
import { tabKeys } from './a11y/tabKeys';
import SyncSettings from './SyncSettings';
import { useA11yLabels } from './a11y/labels';
import {
  loadA11ySettings, subscribeA11ySettings, updateA11ySettings, UI_SCALES, type A11ySettings, type UiScale,
} from './a11y/a11ySettings';
import {
  getVoiceEnginePref, setVoiceEnginePref, resolveVoiceEngine, describeVoiceEngine, type VoiceEnginePref
} from '../hooks/offlineVoice';

// Local copy (translations.ts is owned elsewhere): hands-free voice engine strings.
const VOICE_ENGINE_TEXT = {
  id: {
    title: 'Mesin Suara Bebas Genggam (Wake Word "Trido")',
    subtitle: 'Pilih cara mikrofon kelas dikenali saat mode Bebas Genggam aktif',
    field: 'Mesin pengenalan suara',
    auto: 'Otomatis',
    autoDesc: 'Offline jika AI = Ollama atau browser tidak mendukung; selain itu browser',
    browser: 'Browser (cloud)',
    browserDesc: 'Web Speech API. Di Chrome, audio dikirim ke layanan cloud Google',
    offline: 'Offline (di perangkat)',
    offlineDesc: 'Deteksi suara di perangkat, transkripsi lewat Whisper lokal (butuh Ollama + Faster-Whisper)',
    inUse: 'Akan dipakai saat ini:',
    privacy: 'Privasi: hanya mesin Offline dengan AI Ollama yang menjaga audio tetap di perangkat; mesin Browser dan penyedia cloud dapat mengirim audio keluar.'
  },
  en: {
    title: 'Hands-free voice engine (wake word "Trido")',
    subtitle: 'Choose how the classroom microphone is recognised in hands-free mode',
    field: 'Speech recognition engine',
    auto: 'Automatic',
    autoDesc: 'Offline when AI = Ollama or the browser lacks support; browser otherwise',
    browser: 'Browser (cloud)',
    browserDesc: 'Web Speech API. In Chrome the audio is sent to a Google cloud service',
    offline: 'Offline (on device)',
    offlineDesc: 'On-device voice detection, transcription via local Whisper (needs Ollama + Faster-Whisper)',
    inUse: 'Will be used now:',
    privacy: 'Privacy: only the Offline engine with Ollama AI keeps audio on the device; the Browser engine and cloud providers may send audio out.'
  }
} as const;

interface SettingsViewProps {
  onClose: () => void;
}

type SettingsTab = 'ai' | 'features' | 'audio' | 'language' | 'access' | 'data';
const SETTINGS_TAB_IDS: readonly SettingsTab[] = ['ai', 'features', 'audio', 'language', 'access', 'data'];

const Section: React.FC<{ title: string; subtitle?: string; children: React.ReactNode }> = ({ title, subtitle, children }) => (
  <div className="bg-white rounded-sheet border border-slate-200/70 shadow-xs overflow-hidden">
    <div className="px-6 py-4 border-b border-slate-100 bg-slate-50/50">
      <h3 className="font-display font-extrabold text-ink text-sm tracking-tight">{title}</h3>
      {subtitle && <p className="text-xs text-slate-600 font-medium mt-0.5">{subtitle}</p>}
    </div>
    <div className="p-6 space-y-4">{children}</div>
  </div>
);

const Field: React.FC<{ label: string; hint?: string; children: React.ReactNode }> = ({ label, hint, children }) => {
  const base = useId();
  const labelId = `${base}-label`;
  const hintId = `${base}-hint`;
  const ref = useRef<HTMLDivElement>(null);
  // Programmatic label association for whatever control the field wraps (input / select / textarea),
  // also when it is nested inside a layout wrapper. Skips controls that already carry their own name.
  useLayoutEffect(() => {
    const control = ref.current?.querySelector<HTMLElement>('input:not([type="hidden"]), select, textarea');
    if (!control) return;
    const named = control.getAttribute('aria-label') || control.getAttribute('aria-labelledby') || (control as HTMLInputElement).labels?.length;
    if (!named) control.setAttribute('aria-labelledby', labelId);
    if (hint && !control.getAttribute('aria-describedby')) control.setAttribute('aria-describedby', hintId);
  });
  return (
    <div ref={ref} className="space-y-1.5">
      <label id={labelId} className="block text-[11px] font-extrabold text-slate-600 uppercase tracking-widest">{label}</label>
      {children}
      {hint && <p id={hintId} className="text-[11px] text-slate-600 font-medium leading-relaxed">{hint}</p>}
    </div>
  );
};

const inputCls = "w-full bg-slate-50 border border-slate-200 rounded-xl py-2.5 px-3.5 text-sm font-semibold text-ink placeholder:text-slate-500 focus:outline-none focus:border-trido focus:ring-4 focus:ring-trido/10 transition-all";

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
    voiceConfig, setVoiceConfig,
    experimentalConfig, setExperimentalConfig,
    isAssistiveMode, toggleAssistiveMode,
  } = useStore();

  const [activeTab, setActiveTab] = useState<SettingsTab>('ai');
  const { titleId, descId } = useDialogIds();
  const dialog = useDialog({ open: true, onClose, labelledBy: titleId, describedBy: descId });
  const a11y = useA11yLabels();
  const [a11ySettings, setA11ySettings] = useState<A11ySettings>(() => loadA11ySettings());
  useEffect(() => subscribeA11ySettings(setA11ySettings), []);

  // Local state — only commit to store/localStorage on Save
  const [localKey, setLocalKey] = useState(geminiApiKey);
  const [localOllamaUrl, setLocalOllamaUrl] = useState(ollamaBaseUrl || 'http://localhost:11434');
  const [localGeminiModel, setLocalGeminiModel] = useState(() => {
    return (!selectedGeminiModel || selectedGeminiModel === 'gemini-3.7-flash') ? 'gemini-3.8-flash' : selectedGeminiModel;
  });
  const [localOllamaModel, setLocalOllamaModel] = useState(selectedOllamaModel);
  const [localVertexModel, setLocalVertexModel] = useState(() => {
    return (!selectedVertexModel || selectedVertexModel === 'gemini-3.7-flash') ? 'gemini-3.8-flash' : selectedVertexModel;
  });
  const [localTranscribeMode, setLocalTranscribeMode] = useState(transcribeMode);
  const [localVoiceEngine, setLocalVoiceEngine] = useState<VoiceEnginePref>(getVoiceEnginePref);
  const [localVoiceConfig, setLocalVoiceConfig] = useState(voiceConfig);
  const [localExpConfig, setLocalExpConfig] = useState(experimentalConfig);
  const [localName, setLocalName] = useState(userName);
  const [localAiPref, setLocalAiPref] = useState(aiPreference);
  const [localLang, setLocalLang] = useState(language);
  const [showKey, setShowKey] = useState(false);
  const liveAiStatus = useAiStatus();
  const detectedOllamaModels = liveAiStatus.ollamaStatus?.models || [];
  const [saved, setSaved] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(() => localStorage.getItem('trido_sound') !== 'off');

  // AI status probe
  const [aiStatus, setAiStatus] = useState<'checking' | 'online' | 'offline' | null>(null);

  // Model Pull Streaming Progress State
  const [isPullingModel, setIsPullingModel] = useState(false);
  const [pullProgress, setPullProgress] = useState<{
    status: string;
    completed?: number;
    total?: number;
    percent?: number | null;
    error?: string;
  } | null>(null);

  const isModelInstalled = detectedOllamaModels.some(m => 
    m === localOllamaModel || m.startsWith(localOllamaModel.split(':')[0])
  );

  // Cancel the pull stream when Settings closes (otherwise the reader loop keeps running and setting state)
  const pullAbortRef = useRef<AbortController | null>(null);
  const probeAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => {
    pullAbortRef.current?.abort();
    probeAbortRef.current?.abort();
  }, []);

  const handleProbe = useCallback(async () => {
    probeAbortRef.current?.abort();
    const ctrl = new AbortController();
    probeAbortRef.current = ctrl;
    setAiStatus('checking');
    try {
      const res = await fetch('/api/ai/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAiAuthHeaders() },
        signal: ctrl.signal,
        body: JSON.stringify({
          // Only ship the Gemini key when a Gemini route can actually use it
          geminiApiKey: localAiPref === 'gemini' || localAiPref === 'auto' ? localKey : undefined,
          ollamaBaseUrl: localOllamaUrl,
          selectedOllamaModel: localOllamaModel,
          aiPreference: localAiPref
        })
      });
      const data = await res.json();
      if (ctrl.signal.aborted) return;
      setAiStatus(data.online !== false && data.mode !== 'unavailable' ? 'online' : 'offline');
    } catch {
      if (ctrl.signal.aborted) return;
      setAiStatus('offline');
    }
  }, [localKey, localOllamaUrl, localOllamaModel, localAiPref]);

  // Debounced probe: typing a key / URL must not fire one request per keystroke
  useEffect(() => {
    const id = setTimeout(() => { void handleProbe(); }, 500);
    return () => {
      clearTimeout(id);
      probeAbortRef.current?.abort();
    };
  }, [handleProbe]);

  const handlePullModel = async () => {
    pullAbortRef.current?.abort();
    const ctrl = new AbortController();
    pullAbortRef.current = ctrl;
    const { signal } = ctrl;

    setIsPullingModel(true);
    setPullProgress({ status: 'Memulai pengunduhan model...' });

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
          model: localOllamaModel,
          ollamaUrl: localOllamaUrl,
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
            toast.success(`Model ${localOllamaModel} berhasil diunduh dan terkalibrasi!`);
            finished = true;
            void handleProbe();
            break;
          }
        }
      }

      if (signal.aborted) return;
      if (!finished) void handleProbe();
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

  const handleSave = () => {
    setGeminiApiKey(localKey);
    setOllamaBaseUrl(localOllamaUrl);
    setSelectedGeminiModel(localGeminiModel);
    setSelectedOllamaModel(localOllamaModel);
    setSelectedVertexModel(localVertexModel);
    setTranscribeMode(localTranscribeMode);
    setVoiceEnginePref(localVoiceEngine);
    setVoiceConfig(localVoiceConfig);
    setExperimentalConfig(localExpConfig);
    setUserName(localName);
    setAiPreference(localAiPref);
    setLanguage(localLang);
    localStorage.setItem('gemini_api_key', localKey);
    localStorage.setItem('ollama_base_url', localOllamaUrl);
    localStorage.setItem('selected_gemini_model', localGeminiModel);
    localStorage.setItem('selected_ollama_model', localOllamaModel);
    localStorage.setItem('selected_vertex_model', localVertexModel);
    localStorage.setItem('trido_transcribe_mode', localTranscribeMode);
    localStorage.setItem('trido_voice_config', JSON.stringify(localVoiceConfig));
    localStorage.setItem('trido_experimental_config', JSON.stringify(localExpConfig));
    localStorage.setItem('trido_user_name', localName);
    localStorage.setItem('ai_preference', localAiPref);
    localStorage.setItem('trido_sound', soundEnabled ? 'on' : 'off');
    setSaved(true);
    toast.success(t('saved', 'Pengaturan berhasil disimpan') + '!');
    setTimeout(() => setSaved(false), 2000);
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

  const isGeminiMode = localAiPref === 'gemini' || localAiPref === 'auto';
  const isOllamaMode = localAiPref === 'ollama' || localAiPref === 'auto';
  const isVertexMode = localAiPref === 'vertex' || localAiPref === 'auto';

  const TABS: { id: SettingsTab; label: string; icon: any }[] = [
    { id: 'ai', label: 'Kecerdasan AI', icon: Cpu },
    { id: 'features', label: 'Fitur Smartboard', icon: Sparkles },
    { id: 'audio', label: 'Audio & Inklusif', icon: Mic },
    { id: 'language', label: 'Bahasa & Tema', icon: Globe },
    { id: 'access', label: a11y.accessibility, icon: Accessibility },
    { id: 'data', label: 'Data & Hak Cipta', icon: Database },
  ];

  return (
    <motion.div
      ref={dialog.ref}
      {...dialog.props}
      initial={{ opacity: 0, y: 20, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 20, scale: 0.99 }}
      transition={{ type: 'spring', damping: 25, stiffness: 220 }}
      className="absolute inset-0 z-40 bg-[#f8fafc] flex flex-col overflow-hidden font-sans"
    >
      {/* Header */}
      <div className="h-20 lg:h-22 px-6 lg:px-12 flex justify-between items-center bg-white border-b border-slate-200/80 shrink-0">
        <div>
          <h2 id={titleId} className="font-display text-xl lg:text-2xl font-black text-ink tracking-tight">{t('settingsTitle', 'Pengaturan')}</h2>
          <p id={descId} className="text-xs lg:text-sm font-semibold text-slate-600 mt-0.5">{t('settingsSubtitle', 'Konfigurasi AI cerdas, fitur kelas, dan preferensi smartboard')}</p>
        </div>
        <div className="flex items-center gap-3">
          <motion.button
            whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.98 }}
            type="button"
            onClick={handleSave}
            className="flex items-center gap-2 px-5 min-h-11 py-2.5 bg-trido text-white rounded-xl font-bold text-sm shadow-md shadow-trido/20 hover:bg-trido-deep transition-colors cursor-pointer"
          >
            <AnimatePresence mode="wait">
              {saved ? (
                <motion.span key="saved" initial={{ scale: 0 }} animate={{ scale: 1 }} className="flex items-center gap-2">
                  <CheckCircle2 size={16} /> {t('saved', 'Tersimpan')}
                </motion.span>
              ) : (
                <motion.span key="save" className="flex items-center gap-2">
                  <Save size={16} /> {t('save', 'Simpan')}
                </motion.span>
              )}
            </AnimatePresence>
          </motion.button>
          <button
            type="button"
            onClick={onClose}
            aria-label={a11y.close}
            title={a11y.close}
            className="w-11 h-11 flex items-center justify-center rounded-xl bg-slate-100 text-slate-600 hover:bg-slate-200 transition-colors cursor-pointer"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Modern Horizontal Navigation Tabs */}
      <div className="bg-white border-b border-slate-200/80 px-6 lg:px-12 shrink-0">
        <div role="tablist" aria-label={t('settingsTitle', 'Pengaturan')} className="flex items-center gap-2 overflow-x-auto py-2.5 custom-scrollbar">
          {TABS.map(tab => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`settings-tab-${tab.id}`}
                aria-selected={isActive}
                aria-controls="settings-panel"
                tabIndex={isActive ? 0 : -1}
                onKeyDown={tabKeys(SETTINGS_TAB_IDS, activeTab, (v) => setActiveTab(v))}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-4 min-h-11 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'bg-trido text-white shadow-sm shadow-trido/20'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-ink'
                }`}
              >
                <Icon size={15} aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable Content */}
      <div id="settings-panel" role="tabpanel" aria-labelledby={`settings-tab-${activeTab}`} className="flex-1 overflow-y-auto p-6 lg:p-10 custom-scrollbar">
        <div className="max-w-3xl mx-auto space-y-6">

          {/* ════════ TAB 1: KECERDASAN AI ════════ */}
          {activeTab === 'ai' && (
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-6">
              {/* Panduan Cepat Pemula & Pengingat Penting Model Trido / API Key */}
              <div className="bg-white rounded-sheet border-2 border-trido/20 p-5 shadow-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="px-3 py-1 rounded-full bg-sun text-ink text-[11px] font-black uppercase tracking-wider">
                      Penting untuk Pengguna
                    </span>
                    <span className="text-xs font-extrabold text-ink">
                      Unduh Model Lokal Trido atau Gunakan Kunci API Pribadi Anda
                    </span>
                  </div>
                  <span className="text-[10px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-trido/10 text-trido">
                    trido-model:latest • trido-gemma:2b
                  </span>
                </div>
                <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200/90 text-[11.5px] font-semibold text-amber-950 leading-relaxed">
                  ⚠️ <strong>Catatan Server Demo (gemma4good):</strong> Akses Cloud Demo bawaan saat ini diaktifkan untuk kemudahan evaluasi & uji coba, namun <strong>tidak akan gratis selamanya</strong>. Untuk penggunaan kelas sehari-hari tanpa batas, silakan pilih salah satu dari 2 opsi mandiri di bawah ini:
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3.5 rounded-2xl bg-paper/40 border border-ink/10">
                    <div className="font-black text-ink mb-1">1. Unduh Model Lokal Trido (100% Gratis Selamanya)</div>
                    <p className="text-slate-600 font-medium leading-relaxed">
                      Pilih <strong>🏠 Ollama Lokal</strong> di bawah, lalu klik <strong>Unduh & Kalibrasi Model Lokal Otomatis (`trido-model:latest` / `trido-gemma:2b`)</strong>. Berjalan 100% offline di laptop Anda tanpa biaya & tanpa internet.
                    </p>
                  </div>
                  <div className="p-3.5 rounded-2xl bg-trido/5 border border-trido/15">
                    <div className="font-black text-trido mb-1">2. Gunakan Kunci API Google AI Studio Pribadi</div>
                    <p className="text-slate-600 font-medium leading-relaxed">
                      Pilih <strong>✨ Gemini Cloud</strong>, buat <strong>Kunci API (`GEMINI_API_KEY`)</strong> gratis milik Anda sendiri di <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer" className="text-trido underline font-bold">aistudio.google.com/apikey</a>, tempel di bawah, lalu klik <strong>Simpan</strong>.
                    </p>
                  </div>
                </div>
              </div>

              <Section title={t('aiConfig', 'Penyedia Model AI (Dualitas Lokal & Cloud)')} subtitle={t('aiConfigSubtitle', 'Pilih antara mode offline privat lokal (Ollama) atau mode cloud berkecepatan tinggi')}>
                
                {/* AI Mode Selector */}
                <Field label={t('aiMode', 'Mode AI')}>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {([
                      { val: 'ollama', label: '🏠 Ollama Lokal', desc: '100% Offline & Privat' },
                      { val: 'auto', label: '⚡ Otomatis', desc: 'Pilih yang tersedia' },
                      { val: 'gemini', label: '✨ Gemini Cloud', desc: 'Google AI Studio' },
                      { val: 'vertex', label: '🌐 Vertex Cloud', desc: 'Google Enterprise' },
                    ] as const).map(opt => (
                      <button
                        key={opt.val}
                        onClick={() => setLocalAiPref(opt.val)}
                        className={`p-3 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                          localAiPref === opt.val
                            ? 'border-trido bg-trido/3 shadow-xs'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className={`font-bold text-xs ${localAiPref === opt.val ? 'text-trido-deep' : 'text-ink'}`}>
                          {opt.label}
                        </div>
                        <div className="text-[10px] text-slate-500 font-medium mt-0.5 leading-tight">
                          {opt.desc}
                        </div>
                      </button>
                    ))}
                  </div>
                </Field>

                {/* Status Indicator */}
                <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200/80 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className={`w-2.5 h-2.5 rounded-full ${
                      aiStatus === 'online' ? 'bg-emerald-500' : aiStatus === 'checking' ? 'bg-amber-500 animate-pulse' : 'bg-rose-500'
                    }`} />
                    <span className="text-xs font-bold text-slate-700">
                      {aiStatus === 'online' ? 'Layanan AI Terhubung & Siap' : aiStatus === 'checking' ? 'Memeriksa koneksi...' : 'Layanan AI Tidak Terhubung'}
                    </span>
                  </div>
                  <button
                    onClick={handleProbe}
                    className="text-[11px] font-bold text-trido hover:text-trido-deep hover:underline cursor-pointer"
                  >
                    Uji Ulang Koneksi
                  </button>
                </div>

                {/* Ollama Section */}
                {isOllamaMode && (
                  <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="font-extrabold text-xs text-ink flex items-center gap-2">
                        <HardDrive size={15} className="text-emerald-600" />
                        Konfigurasi Model Lokal (Ollama)
                      </div>
                      <span className="text-[10px] font-black px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800">
                        100% Offline
                      </span>
                    </div>

                    <Field label="URL Server Ollama" hint="Default URL Ollama pada mesin lokal (http://localhost:11434)">
                      <input
                        type="text"
                        value={localOllamaUrl}
                        onChange={e => setLocalOllamaUrl(e.target.value)}
                        placeholder="http://localhost:11434"
                        className={inputCls}
                      />
                    </Field>

                    <Field label="Pilihan Model Ollama Terdaftar" hint="Model lokal yang digunakan untuk eksekusi perintah dan visualisasi smartboard">
                      <select
                        value={localOllamaModel}
                        onChange={e => setLocalOllamaModel(e.target.value)}
                        className={inputCls}
                      >
                        <optgroup label="Model Rekomendasi Trido">
                          <option value="trido-model:latest">trido-model:latest (Flagship 9B - 256K Context & Multimodal Vision)</option>
                          <option value="trido-gemma:2b">trido-gemma:2b (Gemma 4 E2B - Ringan, Cepat & Hemat VRAM)</option>
                        </optgroup>
                        {detectedOllamaModels.length > 0 && (
                          <optgroup label="Model Lain Terdeteksi di Laptop">
                            {detectedOllamaModels.map(m => (
                              <option key={m} value={m}>{m} (Lokal Terpasang)</option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                    </Field>

                    {/* Model Status & 1-Click Pull/Calibration Card */}
                    {isModelInstalled ? (
                      <div className="p-3.5 bg-emerald-50 rounded-2xl border border-emerald-200/80 flex items-center justify-between">
                        <div className="flex items-center gap-2.5 text-xs font-bold text-emerald-900">
                          <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
                          <span>Model <code>{localOllamaModel}</code> Terpasang & Siap Digunakan Secara Offline</span>
                        </div>
                        <span className="text-[10px] font-mono font-black bg-white px-2.5 py-0.5 rounded-full border border-emerald-300 text-emerald-700 shadow-2xs">
                          Siap 100%
                        </span>
                      </div>
                    ) : (
                      <div className="p-4 bg-amber-50/90 rounded-2xl border border-amber-200 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0 shadow-2xs">
                              <AlertCircle size={18} />
                            </div>
                            <div>
                              <div className="font-extrabold text-xs text-amber-950">
                                Model Belum Terpasang di Komputer Ini
                              </div>
                              <p className="text-[11px] text-amber-800 font-medium leading-relaxed mt-0.5">
                                Untuk menggunakan smartboard secara 100% offline tanpa internet, unduh dan kalibrasi model lokal Trido langsung ke Ollama dengan 1 klik.
                              </p>
                            </div>
                          </div>
                        </div>

                        {/* Download Trigger or Active Streaming Progress Bar */}
                        {!isPullingModel && !pullProgress && (
                          <button
                            type="button"
                            onClick={handlePullModel}
                            className="w-full py-2.5 px-4 bg-trido hover:bg-ink text-white text-xs font-bold rounded-xl transition-all shadow-xs flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <Download size={14} className="text-sun" />
                            <span>Unduh & Kalibrasi Model Lokal Otomatis (1-Klik)</span>
                          </button>
                        )}

                        {(isPullingModel || pullProgress) && (
                          <div className="p-3.5 bg-white rounded-xl border border-amber-300 space-y-2.5 font-sans shadow-2xs">
                            <div className="flex items-center justify-between text-xs font-bold text-ink">
                              <span className="flex items-center gap-2">
                                <span className="w-2.5 h-2.5 rounded-full bg-trido animate-ping" />
                                <span className="capitalize">{pullProgress?.status || 'Mengunduh model...'}</span>
                              </span>
                              <span className="font-mono text-trido">
                                {pullProgress?.percent !== null && pullProgress?.percent !== undefined ? `${pullProgress.percent}%` : 'Memproses...'}
                              </span>
                            </div>

                            {/* Animated Progress Bar */}
                            <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden relative border border-slate-200">
                              <div
                                className="h-full bg-trido rounded-full transition-all duration-300"
                                style={{ width: `${Math.max(5, pullProgress?.percent || (isPullingModel ? 25 : 0))}%` }}
                              />
                            </div>

                            <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono">
                              <span>Model: {localOllamaModel}</span>
                              {pullProgress?.total ? (
                                <span>
                                  {(pullProgress.completed ? (pullProgress.completed / 1024 / 1024).toFixed(0) : '0')} MB / {(pullProgress.total / 1024 / 1024).toFixed(0)} MB
                                </span>
                              ) : (
                                <span>Menyiapkan layer...</span>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Gemini / Vertex Cloud Section */}
                {(isGeminiMode || isVertexMode) && (
                  <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-4">
                    <div className="font-extrabold text-xs text-ink flex items-center gap-2">
                      <Sparkles size={15} className="text-trido" />
                      Konfigurasi Cloud Frontier (Google AI)
                    </div>

                    {isGeminiMode && (
                      <Field label="Google AI Studio API Key" hint="Kunci API Gemini untuk mode cloud publik (tersimpan aman di browser lokal Anda)">
                        <div className="relative">
                          <input
                            type={showKey ? "text" : "password"}
                            value={localKey}
                            onChange={e => setLocalKey(e.target.value)}
                            placeholder="AIzaSy..."
                            className={`${inputCls} pr-10`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowKey(!showKey)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                          >
                            {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                          </button>
                        </div>
                      </Field>
                    )}

                    <Field label="Model Cloud Aktif">
                      <select
                        value={isVertexMode ? localVertexModel : localGeminiModel}
                        onChange={e => isVertexMode ? setLocalVertexModel(e.target.value) : setLocalGeminiModel(e.target.value)}
                        className={inputCls}
                      >
                        <option value="gemini-3.8-flash">gemini-3.8-flash (Frontier Ultra-Fast Multimodal)</option>
                        <option value="gemini-2.5-flash">gemini-2.5-flash</option>
                        <option value="gemini-2.5-pro">gemini-2.5-pro</option>
                      </select>
                    </Field>
                  </div>
                )}
              </Section>
            </motion.div>
          )}

          {/* ════════ TAB 2: FITUR CERDAS SMARTBOARD (CORE ENGINE) ════════ */}
          {activeTab === 'features' && (
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-6">
              <Section
                title="✨ Fitur Cerdas Smartboard (Core Engine)"
                subtitle="Kemampuan bawaan papan tulis: Diagram Mermaid, Jev System 1 Reflex, Inking Halus, Timer Visual, Presensi, dan Otomasi Multi-Task"
              >
                <div className="p-3.5 bg-trido/5 rounded-2xl border border-trido/16 flex items-center gap-3">
                  <div className="w-8 h-8 rounded-xl bg-trido text-white flex items-center justify-center shrink-0 shadow-xs">
                    <Sparkles size={16} />
                  </div>
                  <div>
                    <h5 className="text-xs font-black text-ink">
                      Seluruh Fitur Smartboard Aktif Penuh (Full Production Core)
                    </h5>
                    <p className="text-[11px] text-trido-deep font-medium leading-tight mt-0.5">
                      Trido dirancang dengan kemampuan spasial lengkap: mutasi in-place, formula LaTeX KaTeX, presensi kelas, dan pembuatan materi otomatis tanpa batas.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  {/* 1. Mermaid.js Diagram */}
                  <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200/80 flex flex-col justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-ink flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-trido" />
                        Mermaid Diagram & Mindmap
                      </div>
                      <p className="text-[11px] text-slate-500 leading-relaxed mt-1">
                        Peta konsep dan diagram alur dirender murni dalam format SVG tajam dengan zoom, pan, dan ekspor instan.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setLocalExpConfig({ ...localExpConfig, mermaidEnabled: !localExpConfig.mermaidEnabled })}
                      className={`py-1.5 px-3 rounded-xl text-[11px] font-bold border transition flex items-center justify-between cursor-pointer ${
                        localExpConfig.mermaidEnabled
                          ? 'bg-trido/5 border-trido/30 text-trido-deep'
                          : 'bg-white border-slate-200 text-slate-400'
                      }`}
                    >
                      <span>Status Engine</span>
                      <span>{localExpConfig.mermaidEnabled ? 'Aktif ✓' : 'Nonaktif ✕'}</span>
                    </button>
                  </div>

                  {/* 2. Jev-Mode System 1 Reflex */}
                  <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200/80 flex flex-col justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-ink flex items-center gap-1.5">
                        <Zap size={14} className="text-amber-500" />
                        Jev-Mode (System 1 Reflex & In-Place Mutation)
                      </div>
                      <p className="text-[11px] text-slate-500 leading-relaxed mt-1">
                        Pengambilan keputusan sub-15ms: mengunci pengeditan diagram in-place agar tidak menduplikasi widget saat guru meminta revisi.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setLocalExpConfig({ ...localExpConfig, jevModeEnabled: !localExpConfig.jevModeEnabled })}
                      className={`py-1.5 px-3 rounded-xl text-[11px] font-bold border transition flex items-center justify-between cursor-pointer ${
                        localExpConfig.jevModeEnabled
                          ? 'bg-amber-50 border-amber-300 text-amber-700'
                          : 'bg-white border-slate-200 text-slate-400'
                      }`}
                    >
                      <span>Status Jev-Mode</span>
                      <span>{localExpConfig.jevModeEnabled ? 'Aktif ✓' : 'Nonaktif ✕'}</span>
                    </button>
                  </div>

                  {/* 3. Smooth Inking */}
                  <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200/80 flex flex-col justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-ink flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-trido" />
                        Smooth Inking (Goresan Halus)
                      </div>
                      <p className="text-[11px] text-slate-500 leading-relaxed mt-1">
                        Goresan pena realistis dengan interpolasi kurva halus berujung lancip (tapering) untuk smartboard sentuh.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setLocalExpConfig({ ...localExpConfig, smoothInkingEnabled: !localExpConfig.smoothInkingEnabled })}
                      className={`py-1.5 px-3 rounded-xl text-[11px] font-bold border transition flex items-center justify-between cursor-pointer ${
                        localExpConfig.smoothInkingEnabled
                          ? 'bg-trido/5 border-trido/30 text-trido-deep'
                          : 'bg-white border-slate-200 text-slate-400'
                      }`}
                    >
                      <span>Status Inking</span>
                      <span>{localExpConfig.smoothInkingEnabled ? 'Aktif ✓' : 'Nonaktif ✕'}</span>
                    </button>
                  </div>

                  {/* 4. Visual Pie Timer */}
                  <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200/80 flex flex-col justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-ink flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-emerald-600" />
                        Visual Countdown Timer
                      </div>
                      <p className="text-[11px] text-slate-500 leading-relaxed mt-1">
                        Timer lingkaran visual interaktif untuk manajemen fokus kelas dan pengerjaan tugas siswa.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setLocalExpConfig({ ...localExpConfig, visualTimerEnabled: !localExpConfig.visualTimerEnabled })}
                      className={`py-1.5 px-3 rounded-xl text-[11px] font-bold border transition flex items-center justify-between cursor-pointer ${
                        localExpConfig.visualTimerEnabled
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                          : 'bg-white border-slate-200 text-slate-400'
                      }`}
                    >
                      <span>Status Timer</span>
                      <span>{localExpConfig.visualTimerEnabled ? 'Aktif ✓' : 'Nonaktif ✕'}</span>
                    </button>
                  </div>

                  {/* 5. Smart Presensi */}
                  <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200/80 flex flex-col justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-ink flex items-center gap-1.5">
                        <Users size={14} className="text-trido" />
                        Presensi & Absensi Kelas
                      </div>
                      <p className="text-[11px] text-slate-500 leading-relaxed mt-1">
                        Widget kehadiran siswa interaktif di kanvas dengan rekapitulasi Hadir, Izin, Sakit, Alpa, dan persentase.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setLocalExpConfig({ ...localExpConfig, attendanceEnabled: !localExpConfig.attendanceEnabled })}
                      className={`py-1.5 px-3 rounded-xl text-[11px] font-bold border transition flex items-center justify-between cursor-pointer ${
                        localExpConfig.attendanceEnabled
                          ? 'bg-trido/5 border-trido/30 text-trido-deep'
                          : 'bg-white border-slate-200 text-slate-400'
                      }`}
                    >
                      <span>Status Presensi</span>
                      <span>{localExpConfig.attendanceEnabled ? 'Aktif ✓' : 'Nonaktif ✕'}</span>
                    </button>
                  </div>

                  {/* 6. Multi-Task Orchestration */}
                  <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200/80 flex flex-col justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-ink flex items-center gap-1.5">
                        <Workflow size={14} className="text-violet-600" />
                        Orkestrasi Alur Multi-Tasking
                      </div>
                      <p className="text-[11px] text-slate-500 leading-relaxed mt-1">
                        Memungkinkan AI mengeksekusi instruksi majemuk (Absensi + Timer + Mindmap + Rumus LaTeX) dalam satu putaran simultan.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setLocalExpConfig({ ...localExpConfig, autoTaskAutomation: !localExpConfig.autoTaskAutomation })}
                      className={`py-1.5 px-3 rounded-xl text-[11px] font-bold border transition flex items-center justify-between cursor-pointer ${
                        localExpConfig.autoTaskAutomation
                          ? 'bg-violet-50 border-violet-300 text-violet-700'
                          : 'bg-white border-slate-200 text-slate-400'
                      }`}
                    >
                      <span>Status Multi-Task</span>
                      <span>{localExpConfig.autoTaskAutomation ? 'Aktif ✓' : 'Nonaktif ✕'}</span>
                    </button>
                  </div>
                </div>
              </Section>
            </motion.div>
          )}

          {/* ════════ TAB 3: AUDIO & AKSESIBILITAS INKLUSIF ════════ */}
          {activeTab === 'audio' && (
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-6">
              <Section title="🎙️ Speech-to-Text (STT) & Transkripsi Offline" subtitle="Pengenalan suara guru otomatis untuk kendali papan tulis tanpa mengetik">
                <Field label="Mesin Transkripsi Suara (Speech-to-Text)">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setLocalTranscribeMode('faster_whisper')}
                      className={`p-3 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                        localTranscribeMode === 'faster_whisper'
                          ? 'border-trido bg-trido/3'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="font-bold text-xs text-ink flex items-center gap-1.5">
                        <Mic size={14} className="text-emerald-600" />
                        Faster-Whisper (100% Offline Lokal)
                      </div>
                      <div className="text-[10px] text-slate-500 font-medium mt-0.5">
                        CTranslate2 INT8, VAD peredam bising, mendukung 99+ bahasa offline
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setLocalTranscribeMode('webspeech')}
                      className={`p-3 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                        localTranscribeMode === 'webspeech'
                          ? 'border-trido bg-trido/3'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="font-bold text-xs text-ink flex items-center gap-1.5">
                        <Sparkles size={14} className="text-trido" />
                        Web Speech Standard
                      </div>
                      <div className="text-[10px] text-slate-500 font-medium mt-0.5">
                        Engine perekam audio bawaan browser standar
                      </div>
                    </button>
                  </div>
                </Field>
              </Section>

              {(() => {
                const vt = VOICE_ENGINE_TEXT[localLang === 'en' ? 'en' : 'id'];
                const effective = describeVoiceEngine(resolveVoiceEngine(localVoiceEngine, localAiPref), localAiPref);
                const options: { val: VoiceEnginePref; label: string; desc: string }[] = [
                  { val: 'auto', label: vt.auto, desc: vt.autoDesc },
                  { val: 'browser', label: vt.browser, desc: vt.browserDesc },
                  { val: 'offline', label: vt.offline, desc: vt.offlineDesc }
                ];
                return (
                  <Section title={`🗣️ ${vt.title}`} subtitle={vt.subtitle}>
                    <Field label={vt.field}>
                      <div role="radiogroup" aria-label={vt.field} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {options.map(o => (
                          <button
                            key={o.val}
                            type="button"
                            role="radio"
                            aria-checked={localVoiceEngine === o.val}
                            onClick={() => setLocalVoiceEngine(o.val)}
                            className={`p-3 min-h-[44px] rounded-2xl border-2 text-left transition-all cursor-pointer ${
                              localVoiceEngine === o.val ? 'border-trido bg-trido/3' : 'border-slate-200 bg-white hover:border-slate-300'
                            }`}
                          >
                            <div className="font-bold text-xs text-ink">{o.label}</div>
                            <div className="text-[10px] text-slate-500 font-medium mt-0.5">{o.desc}</div>
                          </button>
                        ))}
                      </div>
                    </Field>
                    <p className="text-[11px] font-semibold text-slate-600">{vt.inUse} {effective.label}</p>
                    <p className="text-[11px] text-slate-500 font-medium leading-relaxed">{vt.privacy}</p>
                  </Section>
                );
              })()}

              <Section
                title="♿ Aksesibilitas & Mode Guru Inklusif (Pak Damar Suite)"
                subtitle="Dermaga tombol sentuh besar untuk guru dan siswa dengan keterbatasan motorik fisik"
              >
                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <HeartHandshake size={20} className={isAssistiveMode ? 'text-amber-600' : 'text-slate-400'} />
                    <div>
                      <div className="font-bold text-xs text-ink">
                        Large-Target Assistive Dock (56px)
                      </div>
                      <div className="text-[11px] text-slate-500 font-medium mt-0.5">
                        Menampilkan dermaga tombol besar di sudut layar untuk presensi, timer, dan roda acak tanpa gerakan motorik halus.
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleAssistiveMode()}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer transition ${
                      isAssistiveMode
                        ? 'bg-amber-100 border-amber-300 text-amber-800'
                        : 'bg-white border-slate-200 text-slate-500'
                    }`}
                  >
                    {isAssistiveMode ? 'Aktif ✓' : 'Nonaktif ✕'}
                  </button>
                </div>
              </Section>
            </motion.div>
          )}

          {/* ════════ TAB 4: BAHASA & TEMA ════════ */}
          {activeTab === 'language' && (
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-6">
              <Section title="🌐 Bahasa & Internasionalisasi (UN & Global Languages)" subtitle="Dukungan 6 bahasa resmi PBB serta bahasa nasional dan regional">
                <Field label={t('interfaceLanguage', 'Bahasa Antarmuka & Dialog AI')}>
                  <select
                    value={localLang}
                    onChange={e => setLocalLang(e.target.value as SupportedLanguage)}
                    className={inputCls}
                  >
                    <optgroup label="United Nations (UN) Official Languages">
                      {SUPPORTED_LANGUAGES.filter(l => l.isUN).map(l => (
                        <option key={l.code} value={l.code}>
                          {l.flag} {l.nativeName} ({l.name}) - UN Official
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Global & Regional Languages">
                      {SUPPORTED_LANGUAGES.filter(l => !l.isUN).map(l => (
                        <option key={l.code} value={l.code}>
                          {l.flag} {l.nativeName} ({l.name})
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </Field>
              </Section>

              <Section title={t('appearance', 'Tampilan & Suara')} subtitle="Tema kanvas dan efek audio interaksi">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Field label={t('theme', 'Tema Kanvas')}>
                    <div className="flex bg-slate-50 p-1.5 rounded-2xl gap-1 border border-slate-200/80">
                      <button
                        type="button"
                        aria-pressed={theme === 'light'}
                        onClick={() => theme === 'dark' && toggleTheme()}
                        className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-xl font-bold text-xs transition-all cursor-pointer ${theme === 'light' ? 'bg-white shadow-xs text-trido' : 'text-slate-500 hover:text-slate-700'}`}
                      >
                        <Sun size={15} /> {t('light', 'Terang')}
                      </button>
                      <button
                        type="button"
                        aria-pressed={theme === 'dark'}
                        onClick={() => theme === 'light' && toggleTheme()}
                        className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-xl font-bold text-xs transition-all cursor-pointer ${theme === 'dark' ? 'bg-white shadow-xs text-trido' : 'text-slate-500 hover:text-slate-700'}`}
                      >
                        <Moon size={15} /> {t('dark', 'Gelap')}
                      </button>
                    </div>
                  </Field>

                  <Field label={t('aiSoundEffects', 'Efek Suara Audio')}>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={soundEnabled}
                      onClick={() => setSoundEnabled(v => !v)}
                      className={`flex items-center justify-center gap-2 py-2.5 rounded-xl border-2 font-bold text-xs transition-all w-full cursor-pointer ${soundEnabled ? 'border-emerald-500 bg-emerald-50 text-emerald-800' : 'border-slate-200 text-slate-500 bg-white'}`}
                    >
                      {soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
                      {soundEnabled ? t('soundEnabled', 'Suara Interaksi Aktif') : t('soundDisabled', 'Suara Nonaktif')}
                    </button>
                  </Field>
                </div>
              </Section>
            </motion.div>
          )}

          {/* ════════ TAB: AKSESIBILITAS ════════ */}
          {activeTab === 'access' && (
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-6">
              <Section title={a11y.accessibility} subtitle={a11y.accessibilityHint}>
                <div role="radiogroup" aria-label={a11y.uiScale} className="space-y-2">
                  <div className="text-[11px] font-extrabold text-slate-600 uppercase tracking-widest" aria-hidden="true">{a11y.uiScale}</div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {UI_SCALES.map((scale: UiScale) => {
                      const label = scale === 100 ? a11y.uiScaleNormal : scale === 125 ? a11y.uiScaleLarge : a11y.uiScaleXLarge;
                      const on = a11ySettings.uiScale === scale;
                      return (
                        <button
                          key={scale}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          tabIndex={on ? 0 : -1}
                          onClick={() => updateA11ySettings({ uiScale: scale })}
                          onKeyDown={(e) => {
                            const i = UI_SCALES.indexOf(a11ySettings.uiScale);
                            const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
                            if (!dir) return;
                            e.preventDefault();
                            const next = UI_SCALES[(i + dir + UI_SCALES.length) % UI_SCALES.length];
                            updateA11ySettings({ uiScale: next });
                            requestAnimationFrame(() => (e.currentTarget.parentElement?.querySelector('[aria-checked="true"]') as HTMLElement | null)?.focus());
                          }}
                          className={`min-h-11 px-4 py-2.5 rounded-xl border-2 text-xs font-bold transition-all cursor-pointer ${on ? 'border-trido bg-trido/5 text-trido' : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'}`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div role="radiogroup" aria-label={a11y.contrast} className="space-y-2">
                  <div className="text-[11px] font-extrabold text-slate-600 uppercase tracking-widest" aria-hidden="true">{a11y.contrast}</div>
                  <p className="text-[11px] text-slate-600 font-medium">{a11y.contrastHint}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {([['system', a11y.contrastSystem, null], ['on', a11y.contrastOn, true], ['off', a11y.contrastOff, false]] as const).map(([key, label, value]) => {
                      const on = a11ySettings.highContrast === value;
                      return (
                        <button
                          key={key}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          onClick={() => updateA11ySettings({ highContrast: value })}
                          className={`min-h-11 px-4 py-2.5 rounded-xl border-2 text-xs font-bold transition-all cursor-pointer ${on ? 'border-trido bg-trido/5 text-trido' : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'}`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={a11ySettings.singleKeyShortcuts}
                    aria-describedby="single-key-hint"
                    onClick={() => updateA11ySettings({ singleKeyShortcuts: !a11ySettings.singleKeyShortcuts })}
                    className={`flex items-center justify-center gap-2 min-h-11 px-4 py-2.5 rounded-xl border-2 font-bold text-xs transition-all w-full cursor-pointer ${a11ySettings.singleKeyShortcuts ? 'border-emerald-600 bg-emerald-50 text-emerald-900' : 'border-slate-300 text-slate-700 bg-white'}`}
                  >
                    {a11y.singleKey}: {a11ySettings.singleKeyShortcuts ? a11y.contrastOn : a11y.contrastOff}
                  </button>
                  <p id="single-key-hint" className="text-[11px] text-slate-600 font-medium">{a11y.singleKeyHint}</p>
                </div>
              </Section>
            </motion.div>
          )}

          {/* ════════ TAB 5: DATA & HAK CIPTA ════════ */}
          {activeTab === 'data' && (
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-6">
              <SyncSettings />
              <Section title="💾 Profil Guru & Identitas Kelas" subtitle="Nama pengguna yang dicantumkan pada sesi papan tulis">
                <Field label={t('yourName', 'Nama Pengajar / Fasilitator')}>
                  <div className="relative">
                    <User size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={localName}
                      onChange={e => setLocalName(e.target.value)}
                      placeholder="Nama Guru"
                      className={`${inputCls} pl-10`}
                    />
                  </div>
                </Field>
              </Section>

              <Section
                title="📊 Telemetri & Analisis Sesi Pembelajaran"
                subtitle="Ekspor log riwayat aksi, estimasi token, latensi, dan statistik interaksi siswa"
              >
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200/80 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Database size={16} className="text-trido" />
                      <span className="font-extrabold text-ink text-xs">Live Analytics & Offline Telemetry</span>
                    </div>
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-trido/10 text-trido-deep">
                      gemma4good-494311
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Aktivitas papan tulis (kuis, pemanggilan alat visual, token, estimasi biaya, dan masukan pengalaman guru) tercatat dan dapat diunduh langsung untuk arsip sekolah.
                  </p>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <a
                      href={getTelemetryDownloadUrl('csv')}
                      download
                      className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 text-white font-bold text-xs hover:bg-emerald-700 transition-colors shadow-xs"
                    >
                      <Download size={13} /> Unduh Data (CSV / Excel)
                    </a>
                    <a
                      href={getTelemetryDownloadUrl('json')}
                      download
                      className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 font-bold text-xs hover:bg-slate-50 transition-colors"
                    >
                      <Download size={13} /> Unduh Data (JSON)
                    </a>
                  </div>
                </div>
              </Section>

              <Section title="⚖️ Hak Cipta & Informasi Resmi Trido">
                <div className="p-4 bg-slate-50 border border-slate-200/80 rounded-2xl text-[11px] leading-relaxed text-slate-600 font-medium space-y-1">
                  <div className="font-black text-ink text-xs">TRIDO 2026</div>
                  <div className="font-bold text-ink">Hak Cipta Terdaftar Kementerian Hukum Republik Indonesia</div>
                  <div className="text-[10px] text-slate-400">(Ministry of Law, Republic of Indonesia)</div>
                  <div className="text-[10px] text-slate-500 font-semibold pt-1">Copyright © 2026 TRIDO by Ardellio Satria Anindito. All rights reserved.</div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs font-bold text-slate-500 pt-1">
                  <div className="bg-slate-50 rounded-xl p-3 border border-slate-200/60">
                    <div className="text-ink font-black text-sm">v1.0.0 Production</div>
                    <div className="text-[11px] text-slate-400 font-medium">Versi Aplikasi</div>
                  </div>
                  <div className="bg-slate-50 rounded-xl p-3 border border-slate-200/60">
                    <div className="text-ink font-black text-sm">Trido AI Spatial Core</div>
                    <div className="text-[11px] text-slate-400 font-medium">Engine Cerdas</div>
                  </div>
                </div>
              </Section>

              {/* Danger Zone */}
              <div className="bg-rose-50/60 border border-rose-200 border-dashed rounded-sheet p-5 space-y-2">
                <h3 className="font-display text-[11px] font-black text-rose-600 uppercase tracking-widest">{t('dangerZone', 'Zona Berbahaya')}</h3>
                <button
                  onClick={handleClearAllData}
                  className="flex items-center justify-center gap-2 w-full px-4 py-2.5 bg-white text-rose-600 font-bold text-xs rounded-xl border border-rose-200 hover:bg-rose-600 hover:text-white transition-all cursor-pointer shadow-2xs"
                >
                  <Trash2 size={14} /> {t('clearAllLocalData', 'Hapus Semua Data Lokal & Reset')}
                </button>
              </div>
            </motion.div>
          )}

        </div>
      </div>
    </motion.div>
  );
};
