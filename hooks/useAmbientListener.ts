/**
 * Trido Hands-Free Ambient Classroom Listener Hook
 * Enables hands-free ambient classroom voice interaction for teachers (Pak Damar Standard).
 *
 * Every command MUST start with the wake word ("Trido", "Tri do", "Hey Trido"). Examples:
 *  - "Trido, buka timer 5 menit"
 *  - "Trido, presensi siswa"
 *  - "Trido, acak giliran" (Spin wheel)
 *  - "Trido, buka kalkulator"
 *  - "Trido, buka kuis"
 *  - "Trido, pusatkan layar"
 *  - "Trido, bersihkan papan"  -> asks for a spoken "ya" within 8 seconds before wiping
 *  - "Trido, buat peta konsep [topik]"
 *
 * Parsing lives in ./ambientCommands (pure + unit tested).
 *
 * Two speech engines (persisted preference `trido_voice_engine`: auto | browser | offline):
 *  - browser: Web Speech API. In Chrome this streams the microphone audio to a cloud service.
 *  - offline: on-device capture + VAD (./offlineVoice); only detected speech segments are transcribed through
 *    /api/ai/transcribe, i.e. by the local Faster-Whisper model when the AI provider is Ollama.
 * `auto` picks offline when the provider is Ollama or the browser has no SpeechRecognition.
 */

import { useState, useRef, useEffect, useCallback } from 'react';
import { useStore } from '../store';
import { toast } from '../utils/toast';
import { sounds } from '../utils/sounds';
import { createLogger } from '../utils/logger';
import { parseAmbientCommand, PendingConfirm, CONFIRM_WINDOW_MS } from './ambientCommands';
import {
  startOfflineVoice,
  getVoiceEnginePref,
  resolveVoiceEngine,
  describeVoiceEngine,
  VOICE_ENGINE_EVENT,
  VOICE_ENGINE_KEY,
  type OfflineVoiceHandle,
  type OfflineVoiceState,
  type VoiceEngine,
  type VoiceEnginePref
} from './offlineVoice';

const logger = createLogger('ambient-listener');

export interface HandsFreeCommandResult {
  matched: boolean;
  action: string;
  detail?: string;
}

/** Shared pending-confirmation state for callers that do not pass their own ref. */
const defaultPendingRef: { current: PendingConfirm } = { current: null };

function placeWidget(id: string, componentType: string, config: Record<string, any>, width: number, height: number) {
  const store = useStore.getState();
  store.updateDomElement(id, {
    id,
    html: `<div>${componentType}</div>`,
    componentType,
    config,
    x: 960,
    y: 540,
    width,
    height,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    zIndex: 15
  });
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('addCanvasPlaceholder', {
      detail: { id, x: 960, y: 540, width, height }
    }));
  }
}

export function matchAndExecuteHandsFreeCommand(
  rawText: string,
  pendingRef: { current: PendingConfirm } = defaultPendingRef
): HandsFreeCommandResult {
  const store = useStore.getState();
  const { command, pending } = parseAmbientCommand(rawText, pendingRef.current);
  const hadPending = pendingRef.current !== null;
  pendingRef.current = pending;

  switch (command.kind) {
    case 'timer': {
      placeWidget(`timer_${Date.now()}`, 'TIMER', { seconds: command.seconds, mode: 'TIMER' }, 320, 380);
      sounds.play('success');
      toast.success(`⏱️ Hands-Free: Timer ${command.label} aktif di papan!`);
      return { matched: true, action: 'TIMER', detail: command.label };
    }
    case 'attendance': {
      store.toggleAttendance();
      sounds.play('success');
      toast.success('👥 Hands-Free: Daftar Presensi Siswa dibuka!');
      return { matched: true, action: 'ATTENDANCE' };
    }
    case 'spin_wheel': {
      placeWidget(`wheel_${Date.now()}`, 'SPIN_WHEEL', { title: 'Giliran Menjawab Siswa' }, 440, 480);
      sounds.play('success');
      toast.success('🎲 Hands-Free: Roda Acak Siswa aktif!');
      return { matched: true, action: 'SPIN_WHEEL' };
    }
    case 'calculator': {
      store.toggleCalculator();
      sounds.play('success');
      toast.success('🧮 Hands-Free: Kalkulator Sains dibuka!');
      return { matched: true, action: 'CALCULATOR' };
    }
    case 'quiz': {
      store.toggleQuiz();
      sounds.play('success');
      toast.success('❓ Hands-Free: Kuis Interaktif dibuka!');
      return { matched: true, action: 'QUIZ' };
    }
    case 'reset_viewport': {
      store.setViewport(1, [1, 0, 0, 1, 0, 0]);
      sounds.play('success');
      toast.success('🧭 Hands-Free: Tampilan kanvas dipusatkan!');
      return { matched: true, action: 'RESET_VIEWPORT' };
    }
    case 'confirm_request': {
      sounds.play('pop');
      toast.warning(`🧹 Hapus seluruh papan? Ucapkan "ya" dalam ${Math.round(CONFIRM_WINDOW_MS / 1000)} detik untuk mengonfirmasi.`);
      return { matched: true, action: 'CONFIRM_CLEAR_CANVAS' };
    }
    case 'confirmed': {
      window.dispatchEvent(new CustomEvent('clearCanvas'));
      sounds.play('pop');
      toast.info('🧹 Hands-Free: Papan tulis dibersihkan!');
      return { matched: true, action: 'CLEAR_CANVAS' };
    }
    case 'cancelled': {
      toast.info('Pembersihan papan dibatalkan.');
      return { matched: true, action: 'CLEAR_CANVAS_CANCELLED' };
    }
    case 'undo': {
      store.undoCanvas();
      sounds.play('pop');
      return { matched: true, action: 'UNDO' };
    }
    case 'redo': {
      store.redoCanvas();
      sounds.play('pop');
      return { matched: true, action: 'REDO' };
    }
    case 'add_page': {
      store.addPage();
      sounds.play('success');
      toast.success('📄 Hands-Free: Halaman baru ditambahkan!');
      return { matched: true, action: 'ADD_PAGE' };
    }
    case 'ai': {
      store.setChatInputText(command.chatText);
      if (!store.isAiDrawerOpen) store.toggleAiDrawer();
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('execute-voice-prompt', { detail: { prompt: command.prompt } }));
      }
      sounds.play('pop');
      toast.info(`💡 Hands-Free: Meneruskan ke AI Smartboard: "${command.prompt.slice(0, 36)}..."`);
      return { matched: true, action: 'AI_ASSISTANT', detail: command.prompt };
    }
    default:
      // A silently expired confirmation needs no feedback; ambient chatter without the wake word is ignored.
      void hadPending;
      return { matched: false, action: 'UNKNOWN' };
  }
}

const FATAL_RECOGNITION_ERRORS = ['not-allowed', 'service-not-allowed', 'audio-capture'];
const MAX_CONSECUTIVE_RESTART_FAILURES = 5;
const QUICK_END_MS = 1000;

export interface UseAmbientListenerOptions {
  onTranscriptDetected?: (transcript: string) => void;
  /** @deprecated No longer used: segmentation is done by the on-device VAD (utils/vad.ts). */
  sliceIntervalMs?: number;
}

export function useAmbientListener(options: UseAmbientListenerOptions = {}) {
  const isHandsFreeListening = useStore((s) => s.isHandsFreeListening);
  const setHandsFreeListening = useStore((s) => s.setHandsFreeListening);
  const setLastVoiceCommand = useStore((s) => s.setLastVoiceCommand);

  const [isProcessingSnippet, setIsProcessingSnippet] = useState(false);
  const [interimCaption, setInterimCaption] = useState('');
  const aiPreference = useStore((s) => s.aiPreference);
  const [enginePref, setEnginePref] = useState<VoiceEnginePref>(getVoiceEnginePref);
  /** The engine that is actually running (null while stopped). */
  const [activeEngine, setActiveEngine] = useState<VoiceEngine | null>(null);

  const speechRecognitionRef = useRef<any>(null);
  const offlineRef = useRef<OfflineVoiceHandle | null>(null);
  const restartTimerRef = useRef<any>(null);
  const isAmbientActiveRef = useRef(isHandsFreeListening);
  const startingRef = useRef(false);
  const startGenerationRef = useRef(0);
  const pendingConfirmRef = useRef<PendingConfirm>(null);
  const restartFailuresRef = useRef(0);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  /** Stops every microphone resource without touching UI/state. Safe to call repeatedly and on unmount. */
  const teardown = useCallback(() => {
    isAmbientActiveRef.current = false;
    startGenerationRef.current += 1; // cancels a start() that is still awaiting getUserMedia
    pendingConfirmRef.current = null;
    defaultPendingRef.current = null;

    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }

    const recognition = speechRecognitionRef.current;
    speechRecognitionRef.current = null;
    if (recognition) {
      // Detach handlers first: an `onend` firing after stop() must NOT restart the recogniser.
      recognition.onend = null;
      recognition.onresult = null;
      recognition.onerror = null;
      try { recognition.stop(); } catch {}
      try { recognition.abort?.(); } catch {}
    }

    const offline = offlineRef.current;
    offlineRef.current = null;
    if (offline) {
      try { offline.stop(); } catch { /* idempotent */ }
    }
  }, []);

  /** Single entry point for a final transcript, whichever engine produced it. */
  const handleTranscript = useCallback((transcript: string) => {
    setLastVoiceCommand(transcript);
    matchAndExecuteHandsFreeCommand(transcript, pendingConfirmRef);
    optionsRef.current.onTranscriptDetected?.(transcript);
  }, [setLastVoiceCommand]);

  const stopAmbient = useCallback((opts: { silent?: boolean } = {}) => {
    teardown();
    setHandsFreeListening(false);
    setInterimCaption('');
    setIsProcessingSnippet(false);
    setActiveEngine(null);
    if (!opts.silent) {
      sounds.play('mic_off');
      toast.info('Mode Bebas Genggam Dinonaktifkan');
    }
  }, [teardown, setHandsFreeListening]);

  // The store flag is the source of truth: if anything flips it off, the microphone must really stop.
  useEffect(() => {
    if (!isHandsFreeListening && (speechRecognitionRef.current || offlineRef.current)) {
      teardown();
    }
  }, [isHandsFreeListening, teardown]);

  /** Offline engine: on-device VAD + local transcription (see ./offlineVoice). */
  const startOffline = useCallback(async (generation: number): Promise<boolean> => {
    const handle = await startOfflineVoice({
      onSegmentText: (text) => {
        if (!isAmbientActiveRef.current) return;
        const transcript = text.trim();
        if (transcript.length >= 2) { // "ya" / "no" must reach the confirmation step; the wake-word gate still protects everything else
          logger.info('[Ambient Listener] Offline voice segment transcribed', { length: transcript.length });
          handleTranscript(transcript);
        }
      },
      onState: (state: OfflineVoiceState) => {
        setIsProcessingSnippet(state === 'transcribing');
        if (state === 'speech') setInterimCaption('Mendengar…');
        else if (state === 'transcribing') setInterimCaption('Memproses suara…');
        else setInterimCaption('');
      },
      onFatalError: () => {
        toast.error('Pengenalan suara offline berhenti (mikrofon terputus atau server transkripsi gagal).');
        stopAmbient({ silent: true });
      }
    });
    if (generation !== startGenerationRef.current) {
      // stopped/unmounted while the permission prompt was open
      handle.stop();
      return false;
    }
    offlineRef.current = handle;
    return true;
  }, [handleTranscript, stopAmbient]);

  const startRecognition = useCallback((SpeechRecognition: any) => {
    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    const langLocaleMap: Record<string, string> = {
      id: 'id-ID', en: 'en-US', ar: 'ar-SA', zh: 'zh-CN', fr: 'fr-FR',
      ru: 'ru-RU', es: 'es-ES', ja: 'ja-JP', ko: 'ko-KR', de: 'de-DE', pt: 'pt-BR'
    };
    const activeLang = useStore.getState().language || 'id';
    recognition.lang = langLocaleMap[activeLang] || 'id-ID';

    let startedAt = Date.now();
    let gotResult = false;

    recognition.onresult = (event: any) => {
      gotResult = true;
      restartFailuresRef.current = 0;
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; ++i) {
        const transcript = event.results[i][0]?.transcript || '';
        if (event.results[i].isFinal) {
          const final = transcript.trim();
          if (final.length >= 2) { // keep spoken "ya" (confirmation) from being dropped
            setInterimCaption('');
            handleTranscript(final);
          }
        } else {
          interim += transcript;
        }
      }
      if (interim) setInterimCaption(interim);
    };

    recognition.onerror = (e: any) => {
      const code = e?.error;
      logger.warn('[Ambient Listener] WebSpeech error:', code);
      if (FATAL_RECOGNITION_ERRORS.includes(code)) {
        // Permission denied / no microphone: restarting would just spin forever.
        isAmbientActiveRef.current = false;
        toast.error(code === 'audio-capture'
          ? 'Mikrofon tidak ditemukan. Mode Bebas Genggam dimatikan.'
          : 'Izin mikrofon ditolak. Mode Bebas Genggam dimatikan.');
        stopAmbient({ silent: true });
      }
    };

    const scheduleRestart = () => {
      restartTimerRef.current = setTimeout(() => {
        restartTimerRef.current = null;
        if (!isAmbientActiveRef.current || speechRecognitionRef.current !== recognition) return;
        try {
          startedAt = Date.now();
          gotResult = false;
          recognition.start();
        } catch (err) {
          restartFailuresRef.current += 1;
          logger.warn('[Ambient Listener] recognition.start() failed', err);
          if (restartFailuresRef.current >= MAX_CONSECUTIVE_RESTART_FAILURES) {
            toast.error('Mikrofon tidak bisa dihidupkan ulang. Mode Bebas Genggam dimatikan.');
            stopAmbient({ silent: true });
          } else {
            scheduleRestart();
          }
        }
      }, 250);
    };

    recognition.onend = () => {
      if (!isAmbientActiveRef.current || speechRecognitionRef.current !== recognition) return;
      // Sessions that die almost immediately without any result count as failures (e.g. network/service errors).
      if (!gotResult && Date.now() - startedAt < QUICK_END_MS) {
        restartFailuresRef.current += 1;
        if (restartFailuresRef.current >= MAX_CONSECUTIVE_RESTART_FAILURES) {
          toast.error('Pengenalan suara terus gagal. Mode Bebas Genggam dimatikan.');
          stopAmbient({ silent: true });
          return;
        }
      }
      // Keep continuous hands-free active seamlessly
      scheduleRestart();
    };

    speechRecognitionRef.current = recognition;
    recognition.start();
  }, [handleTranscript, stopAmbient]);

  const startAmbient = useCallback(async () => {
    if (startingRef.current || isAmbientActiveRef.current) return; // double-start guard
    startingRef.current = true;
    const generation = ++startGenerationRef.current;
    restartFailuresRef.current = 0;
    pendingConfirmRef.current = null;

    try {
      const SpeechRecognition = typeof window !== 'undefined' && ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
      const engine = resolveVoiceEngine(getVoiceEnginePref(), useStore.getState().aiPreference, !!SpeechRecognition);

      if (engine === 'browser' && SpeechRecognition) {
        // 1. Real-time continuous Web Speech API
        isAmbientActiveRef.current = true;
        startRecognition(SpeechRecognition);
      } else {
        // 2. On-device capture + VAD + (local) Whisper
        const started = await startOffline(generation);
        if (!started) return;
        isAmbientActiveRef.current = true;
      }
      setActiveEngine(engine);

      setHandsFreeListening(true);
      sounds.play('mic_on');
      toast.info('🎙️ Mode Bebas Genggam (Hands-Free) Aktif — Ucapkan "Trido, ..."');
    } catch (err) {
      logger.error('[Ambient Listener] Failed to start microphone', err);
      teardown();
      toast.error('Gagal mengakses mikrofon untuk Mode Bebas Genggam.');
      setHandsFreeListening(false);
    } finally {
      startingRef.current = false;
    }
  }, [startRecognition, startOffline, teardown, setHandsFreeListening]);

  const toggleAmbient = useCallback(() => {
    if (useStore.getState().isHandsFreeListening || isAmbientActiveRef.current) {
      stopAmbient();
    } else {
      void startAmbient();
    }
  }, [startAmbient, stopAmbient]);

  // Keep the engine preference in sync with the Settings screen (same tab: custom event; other tabs: storage).
  useEffect(() => {
    const sync = () => setEnginePref(getVoiceEnginePref());
    const onStorage = (e: StorageEvent) => { if (!e.key || e.key === VOICE_ENGINE_KEY) sync(); };
    window.addEventListener(VOICE_ENGINE_EVENT, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(VOICE_ENGINE_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  // Unmount: the microphone must never outlive the component (and must not auto-restart).
  useEffect(() => {
    return () => {
      teardown();
      if (useStore.getState().isHandsFreeListening) useStore.getState().setHandsFreeListening(false);
    };
  }, [teardown]);

  // While running, report the engine really in use; otherwise the one a start would pick.
  const voiceEngine: VoiceEngine = isHandsFreeListening && activeEngine
    ? activeEngine
    : resolveVoiceEngine(enginePref, aiPreference);
  const engineInfo = describeVoiceEngine(voiceEngine, aiPreference);

  return {
    isAmbientActive: isHandsFreeListening,
    voiceEngine,
    voiceEngineLabel: engineInfo.label,
    voiceEngineIsLocal: engineInfo.local,
    isProcessingSnippet,
    interimCaption,
    startAmbient,
    stopAmbient,
    toggleAmbient
  };
}

export default useAmbientListener;
