/**
 * Trido Hands-Free Ambient Classroom Listener Hook
 * Enables hands-free ambient classroom voice interaction for teachers (Pak Damar Standard).
 *
 * Every command MUST start with the wake word ("Trido", "Hey Trido"), except while the teacher holds the
 * talk key (startTalk/endTalk). Examples:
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
 */

import { useState, useRef, useEffect, useCallback } from 'react';
import { useStore } from '../store';
import { toast } from '../utils/toast';
import { sounds } from '../utils/sounds';
import { createLogger } from '../utils/logger';
import { getAiAuthHeaders } from '../services/aiService';
import {
  parseAmbientCommand, saysTrido, stripWakeWord, hasWakeWord,
  PendingConfirm, CONFIRM_WINDOW_MS, type AmbientCommand,
} from './ambientCommands';
import { announce, answerWaiting, interpretAndRun, runAppCommand, sendToAssistant, undoLast, useVoice } from '../services/voice';
import { boardCanvas } from '../services/boardCanvas';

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
  pendingRef: { current: PendingConfirm } = defaultPendingRef,
  /** Said with the talk key held: meant for Trido, so never dropped as overheard talk. */
  held = false
): HandsFreeCommandResult {
  // Trido may be waiting for a bare "ya" or "batal".
  if (pendingRef.current?.action !== 'CLEAR_CANVAS' && answerWaiting(rawText, held)) return { matched: true, action: 'ANSWER' };

  const { command, pending } = parseAmbientCommand(rawText, pendingRef.current);
  pendingRef.current = pending;
  return runCommand(command, held);
}

function runCommand(command: AmbientCommand, held = false): HandsFreeCommandResult {
  const store = useStore.getState();

  switch (command.kind) {
    case 'wake': {
      sounds.play('pop');
      announce('Ya? Sebutkan perintahnya.');
      return { matched: true, action: 'WAKE' };
    }
    case 'timer': {
      placeWidget(`timer_${Date.now()}`, 'TIMER', { seconds: command.seconds, mode: 'TIMER', startedAt: Date.now() }, 320, 380);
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
      const wheel = Object.values(store.domElements).find((el) => el.componentType === 'SPIN_WHEEL');
      if (wheel) store.updateDomElement(wheel.id, { config: { ...(wheel.config as object), spinAt: Date.now() } });
      else placeWidget(`wheel_${Date.now()}`, 'SPIN_WHEEL', { title: 'Giliran Menjawab Siswa', spinAt: Date.now() }, 440, 480);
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
      boardCanvas()?.setViewportTransform([1, 0, 0, 1, 0, 0]);
      store.setViewport(1, [1, 0, 0, 1, 0, 0]);
      sounds.play('success');
      toast.success('🧭 Hands-Free: Tampilan kanvas dipusatkan!');
      return { matched: true, action: 'RESET_VIEWPORT' };
    }
    case 'confirm_request': {
      sounds.play('pop');
      const how = held ? 'Tahan Alt kanan lalu bilang "ya"' : 'Ucapkan "ya"';
      toast.warning(`🧹 Hapus seluruh papan? ${how} dalam ${Math.round(CONFIRM_WINDOW_MS / 1000)} detik untuk mengonfirmasi.`);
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
      undoLast();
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
      sendToAssistant(command.prompt, command.chatText);
      sounds.play('pop');
      return { matched: true, action: 'AI_ASSISTANT', detail: command.prompt };
    }
    case 'unknown': {
      void interpretAndRun(command.prompt, command.chatText, runCommand, held);
      return { matched: true, action: 'INTERPRETING', detail: command.prompt };
    }
    default: {
      const action = runAppCommand(command);
      // Ambient chatter without the wake word is ignored.
      return action ? { matched: true, action } : { matched: false, action: 'UNKNOWN' };
    }
  }
}

// Faster-Whisper slice transcription fallback for environments without Web Speech API
const transcribeAudioSnippet = async (audioBlob: Blob): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = async () => {
      try {
        const base64Audio = reader.result as string;
        if (!base64Audio || base64Audio.length < 500) {
          resolve('');
          return;
        }

        const res = await fetch('/api/ai/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getAiAuthHeaders() },
          body: JSON.stringify({
            base64Audio,
            language: useStore.getState().language || 'id',
            model: 'tiny',
            mode: 'faster_whisper'
          })
        });

        if (!res.ok) {
          resolve('');
          return;
        }

        const data = await res.json();
        resolve(data.text?.trim() || '');
      } catch (err) {
        logger.warn('[Ambient Listener] Snippet transcription error', err);
        resolve('');
      }
    };
    reader.onerror = () => reject(new Error('FileReader failed'));
    reader.readAsDataURL(audioBlob);
  });
};

const FATAL_RECOGNITION_ERRORS = ['not-allowed', 'service-not-allowed', 'audio-capture'];
/** How long to wait for the last words after the talk key is let go. */
const TALK_FLUSH_MS = 5000;

const speechRecognition = (): any =>
  typeof window === 'undefined' ? null : (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

function configure(recognition: any): void {
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 5;
  const locales: Record<string, string> = {
    id: 'id-ID', en: 'en-US', ar: 'ar-SA', zh: 'zh-CN', fr: 'fr-FR',
    ru: 'ru-RU', es: 'es-ES', ja: 'ja-JP', ko: 'ko-KR', de: 'de-DE', pt: 'pt-BR'
  };
  recognition.lang = locales[useStore.getState().language || 'id'] || 'id-ID';
}

/** The browser's best guess, unless only another guess has the name in it. */
function bestGuess(result: any): string {
  const guesses: string[] = Array.from(result as ArrayLike<{ transcript?: string }>, (g) => g?.transcript || '');
  const top = guesses[0] || '';
  return saysTrido(top) ? top : guesses.find(saysTrido) || top;
}

/** What is being said while the talk key is held. `own` is null when "Hey Trido" lends its microphone. */
interface Talk {
  own: any;
  heard: string[];
  interim: string;
  released: boolean;
  timer?: ReturnType<typeof setTimeout>;
}
const MAX_CONSECUTIVE_RESTART_FAILURES = 5;
const QUICK_END_MS = 1000;

export interface UseAmbientListenerOptions {
  onTranscriptDetected?: (transcript: string) => void;
  sliceIntervalMs?: number;
}

export function useAmbientListener(options: UseAmbientListenerOptions = {}) {
  const { sliceIntervalMs = 5000 } = options;
  const isHandsFreeListening = useStore((s) => s.isHandsFreeListening);
  const setHandsFreeListening = useStore((s) => s.setHandsFreeListening);
  const setLastVoiceCommand = useStore((s) => s.setLastVoiceCommand);

  const [isProcessingSnippet, setIsProcessingSnippet] = useState(false);
  const [interimCaption, setInterimCaption] = useState('');

  const speechRecognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  /** Holds the per-segment stop timer of the Whisper fallback (a timeout, cleared with clearTimeout/Interval). */
  const intervalTimerRef = useRef<any>(null);
  const restartTimerRef = useRef<any>(null);
  const isAmbientActiveRef = useRef(isHandsFreeListening);
  const startingRef = useRef(false);
  const startGenerationRef = useRef(0);
  const isProcessingSnippetRef = useRef(false);
  const pendingConfirmRef = useRef<PendingConfirm>(null);
  const restartFailuresRef = useRef(0);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const talkRef = useRef<Talk | null>(null);
  const [isTalking, setIsTalking] = useState(false);

  const collect = useCallback((talk: Talk, event: any) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; ++i) {
      const text = bestGuess(event.results[i]).trim();
      if (!event.results[i].isFinal) interim += `${text} `;
      else if (text) talk.heard.push(text);
    }
    talk.interim = interim.trim();
    setInterimCaption([...talk.heard, talk.interim].join(' ').trim());
  }, []);

  /** Closes a held-key turn; `run` carries out what was said. */
  const finishTalk = useCallback((run: boolean) => {
    const talk = talkRef.current;
    if (!talk) return;
    talkRef.current = null;
    clearTimeout(talk.timer);
    if (talk.own) {
      talk.own.onresult = null;
      talk.own.onerror = null;
      talk.own.onend = null;
      try { talk.own.abort?.(); } catch {} // never leave its microphone on
    }
    setIsTalking(false);
    setInterimCaption('');
    if (!run) return;
    const said = [...talk.heard, talk.interim].join(' ').trim();
    const request = stripWakeWord(said) ?? said;
    if (!said) {
      announce('Tidak terdengar apa-apa. Kalau browser meminta mikrofon, tekan Izinkan, lalu tahan Alt kanan lagi.');
      return;
    }
    if (!request) {
      announce('Sebutkan perintahnya sambil menahan Alt kanan.');
      return;
    }
    useStore.getState().setLastVoiceCommand(said);
    const { matched } = matchAndExecuteHandsFreeCommand(`trido ${request}`, pendingConfirmRef, true);
    if (!matched) announce(`Terdengar "${said}", belum ada perintah yang bisa dijalankan.`);
    optionsRef.current.onTranscriptDetected?.(said);
  }, []);

  const cancelTalk = useCallback(() => {
    const talk = talkRef.current;
    if (!talk) return;
    const lost = talk.heard.length > 0 || !!talk.interim;
    const borrowed = talk.own ? null : speechRecognitionRef.current;
    finishTalk(false);
    try { borrowed?.abort?.(); } catch {}
    if (lost) announce('Dibatalkan karena tombol lain atau pindah jendela. Tahan Alt kanan lagi.');
  }, [finishTalk]);

  /** The talk key went down: listen, with no wake word needed. */
  const startTalk = useCallback(() => {
    if (talkRef.current) {
      if (!talkRef.current.released) return;
      finishTalk(true); // the last turn is still closing: run what it has, then listen again
    }
    const SpeechRecognition = speechRecognition();
    if (!SpeechRecognition) {
      announce('Browser ini tidak bisa mengenali suara. Pakai Chrome atau Edge.');
      return;
    }
    if (useStore.getState().isVoiceListening) {
      announce('Selesaikan dikte dulu, lalu tahan Alt kanan lagi.');
      return;
    }
    const talk: Talk = { own: null, heard: [], interim: '', released: false };
    if (!(isAmbientActiveRef.current && speechRecognitionRef.current)) {
      const recognition = new SpeechRecognition();
      configure(recognition);
      recognition.onresult = (event: any) => collect(talk, event);
      recognition.onerror = (e: any) => {
        if (e?.error === 'no-speech' || e?.error === 'aborted') return;
        announce(e?.error === 'network'
          ? 'Pengenalan suara perlu internet. Coba lagi.'
          : 'Mikrofon tidak bisa dipakai. Periksa izinnya di browser.');
        finishTalk(false);
      };
      // The browser also ends a session by itself after a silence: carry on while the key is down.
      recognition.onend = () => {
        if (talk.released) finishTalk(true);
        else try { recognition.start(); } catch {}
      };
      talk.own = recognition;
    }
    talkRef.current = talk;
    try {
      talk.own?.start();
    } catch (err) {
      logger.warn('[Ambient Listener] talk key could not start the microphone', err);
      finishTalk(false);
      announce('Mikrofon tidak bisa dihidupkan.');
      return;
    }
    setIsTalking(true);
    sounds.play('mic_on');
  }, [collect, finishTalk]);

  /** The talk key was let go: collect the last words, then act. */
  const endTalk = useCallback(() => {
    const talk = talkRef.current;
    if (!talk || talk.released) return;
    talk.released = true;
    talk.timer = setTimeout(() => finishTalk(true), TALK_FLUSH_MS);
    try { (talk.own ?? speechRecognitionRef.current)?.stop(); } catch {}
  }, [finishTalk]);

  /** Stops every microphone resource without touching UI/state. Safe to call repeatedly and on unmount. */
  const teardown = useCallback(() => {
    cancelTalk();
    isAmbientActiveRef.current = false;
    startGenerationRef.current += 1; // cancels a start() that is still awaiting getUserMedia
    pendingConfirmRef.current = null;
    defaultPendingRef.current = null;

    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    if (intervalTimerRef.current) {
      clearTimeout(intervalTimerRef.current);
      intervalTimerRef.current = null;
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

    const recorder = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      try { if (recorder.state !== 'inactive') recorder.stop(); } catch {}
    }

    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) {
      try { stream.getTracks().forEach((t) => t.stop()); } catch {}
    }

    audioChunksRef.current = [];
  }, [cancelTalk]);

  /** Single entry point for a final transcript, whichever engine produced it. */
  const handleTranscript = useCallback((transcript: string) => {
    setLastVoiceCommand(transcript);
    const { matched } = matchAndExecuteHandsFreeCommand(transcript, pendingConfirmRef);
    // Never silent about a sentence. A single word is classroom noise, and a request waiting to be
    // sent keeps its own message on screen.
    const sentence = transcript.trim().split(/\s+/).length > 1;
    if (!matched && sentence && !hasWakeWord(transcript) && !useVoice.getState().pending) {
      const heard = transcript.length > 60 ? `${transcript.slice(0, 60)}…` : transcript;
      announce(`Terdengar "${heard}", belum dijalankan. Awali dengan "Trido", atau tahan Alt kanan.`);
    }
    optionsRef.current.onTranscriptDetected?.(transcript);
  }, [setLastVoiceCommand]);

  const stopAmbient = useCallback((opts: { silent?: boolean } = {}) => {
    teardown();
    setHandsFreeListening(false);
    setInterimCaption('');
    if (!opts.silent) {
      sounds.play('mic_off');
      toast.info('Mode Bebas Genggam Dinonaktifkan');
    }
  }, [teardown, setHandsFreeListening]);

  // The store flag is the source of truth: if anything flips it off, the microphone must really stop.
  useEffect(() => {
    if (!isHandsFreeListening && (speechRecognitionRef.current || mediaRecorderRef.current || streamRef.current)) {
      teardown();
    }
  }, [isHandsFreeListening, teardown]);

  const processSegment = useCallback(async (audioBlob: Blob) => {
    if (isProcessingSnippetRef.current) return; // one transcription at a time; drop overlapping segments
    if (audioBlob.size < 2000) return;

    isProcessingSnippetRef.current = true;
    setIsProcessingSnippet(true);
    try {
      const transcript = await transcribeAudioSnippet(audioBlob);
      if (transcript && transcript.length > 3 && isAmbientActiveRef.current) {
        logger.info('[Ambient Listener] Faster-Whisper detected', { length: transcript.length });
        handleTranscript(transcript);
      }
    } catch (err) {
      logger.warn('[Ambient Listener] Segment processing failed', err);
    } finally {
      isProcessingSnippetRef.current = false;
      setIsProcessingSnippet(false);
    }
  }, [handleTranscript]);

  /**
   * Whisper fallback: record one self-contained segment per slice (a new MediaRecorder each time) so every
   * blob carries its own container header instead of only the first chunk of a long recording.
   */
  const startSegment = useCallback((stream: MediaStream) => {
    const run = (): void => {
      if (!isAmbientActiveRef.current) return;
      const chunks: Blob[] = [];
      const mimeType = typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.('audio/webm')
        ? 'audio/webm'
        : undefined;
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        if (isAmbientActiveRef.current && streamRef.current === stream) {
          try {
            run();
          } catch (err) {
            logger.error('[Ambient Listener] Could not start next recording segment', err);
            toast.error('Perekaman suara berhenti tiba-tiba.');
            stopAmbient({ silent: true });
            return;
          }
        }
        void processSegment(blob);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      intervalTimerRef.current = setTimeout(() => {
        try { if (recorder.state !== 'inactive') recorder.stop(); } catch {}
      }, sliceIntervalMs);
    };
    run();
  }, [processSegment, sliceIntervalMs, stopAmbient]);

  const startRecognition = useCallback((SpeechRecognition: any) => {
    const recognition = new SpeechRecognition();
    configure(recognition);

    let startedAt = Date.now();
    let gotResult = false;

    recognition.onresult = (event: any) => {
      gotResult = true;
      restartFailuresRef.current = 0;
      if (talkRef.current && !talkRef.current.own) {
        collect(talkRef.current, event);
        return;
      }
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; ++i) {
        const transcript = bestGuess(event.results[i]);
        if (event.results[i].isFinal) {
          const final = transcript.trim();
          if (final.length >= 2) { // "ya" has two letters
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
      if (talkRef.current && !talkRef.current.own && talkRef.current.released) finishTalk(true);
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
  }, [handleTranscript, stopAmbient, collect, finishTalk]);

  const startAmbient = useCallback(async () => {
    if (startingRef.current || isAmbientActiveRef.current) return; // double-start guard
    startingRef.current = true;
    cancelTalk();
    const generation = ++startGenerationRef.current;
    restartFailuresRef.current = 0;
    pendingConfirmRef.current = null;

    try {
      const SpeechRecognition = speechRecognition();

      if (SpeechRecognition) {
        // 1. Real-time continuous Web Speech API
        isAmbientActiveRef.current = true;
        startRecognition(SpeechRecognition);
      } else {
        // 2. Whisper fallback: background media stream, one recorder per slice
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          }
        });
        if (generation !== startGenerationRef.current) {
          // stopped/unmounted while the permission prompt was open
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        isAmbientActiveRef.current = true;
        try {
          startSegment(stream);
        } catch (err) {
          // MediaRecorder construction/start failed: do not leave the microphone light on.
          stream.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
          throw err;
        }
      }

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
  }, [startRecognition, startSegment, teardown, setHandsFreeListening, cancelTalk]);

  const toggleAmbient = useCallback(() => {
    if (useStore.getState().isHandsFreeListening || isAmbientActiveRef.current) {
      stopAmbient();
    } else {
      void startAmbient();
    }
  }, [startAmbient, stopAmbient]);

  // Unmount: the microphone must never outlive the component (and must not auto-restart).
  useEffect(() => {
    return () => {
      teardown();
      if (useStore.getState().isHandsFreeListening) useStore.getState().setHandsFreeListening(false);
    };
  }, [teardown]);

  return {
    isAmbientActive: isHandsFreeListening,
    isProcessingSnippet,
    interimCaption,
    startAmbient,
    stopAmbient,
    toggleAmbient,
    isTalking,
    startTalk,
    endTalk,
    cancelTalk
  };
}

export default useAmbientListener;
