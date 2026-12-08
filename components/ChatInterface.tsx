import { AiResultBar } from './AiResultBar';
import { useActionProgress } from '../hooks/useActionProgress';
import { computeFitTransform, clampZoom, ZOOM_STEP } from '../utils/canvasView';
import { getBoardContentBoundingBox } from '../utils/smartExport';
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useStore } from '../store';
import { useGeminiBrain } from '../hooks/useGeminiBrain';
import { CreatorTool } from '../types';
import { motion, AnimatePresence } from 'motion/react';
import { AiServiceError, getAiAuthHeaders } from '../services/aiService';
import {
  MousePointer2, Pencil, Type, Square, Circle, Trash2, Triangle, PaintBucket,
  Mic, Image as ImageIcon, Send, Layers, ChevronUp, ChevronDown, X, AlertCircle,
  Activity, Cpu, MessageSquare, Sun, Moon, Minus, Plus, Maximize, ChevronLeft, ChevronRight, Undo2, Redo2, Sparkles, Network, Star,
  Square as StopIcon,
  CircleStop,
  Loader2,
  FileText, Clock, MoreHorizontal, PencilRuler, HelpCircle, Users, Settings, CheckSquare
} from 'lucide-react';
import { AudioVisualizer } from './AudioVisualizer';
import { FileUploadButton } from './FileUploadButton';
import { AttachedDocumentBadge } from './AttachedDocumentBadge';
import { DrawingToolbar } from './DrawingToolbar';
import { sounds } from '../utils/sounds';
import { useTranslation } from '../utils/translations';
import { toast } from '../utils/toast';
import { useAiStatus } from '../hooks/useAiStatus';
import { spring } from '../design/motion';
import { useA11yLabels } from './a11y/labels';

interface ChatInterfaceProps {
  canvasRef: React.MutableRefObject<any>;
}

export const ChatInterface: React.FC<ChatInterfaceProps> = ({ canvasRef }) => {
  const { t, language } = useTranslation();
  const [input, setInput] = useState('');
  const [interimInput, setInterimInput] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [micPermission, setMicPermission] = useState<'prompt' | 'granted' | 'denied'>('prompt');
  const [speechSupported, setSpeechSupported] = useState(true);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [showTranscript, setShowTranscript] = useState(true);
  const [recordingMethod, setRecordingMethod] = useState<'webspeech' | 'mediarecorder'>('webspeech');

  const transcriptBufferRef = useRef('');
  const interimBufferRef = useRef('');
  const isListeningRef = useRef(isListening);
  const isTranscribingRef = useRef(false);
  // Always points at the latest handlers so long-lived window listeners never call stale closures
  const latestHandlersRef = useRef<{
    toggleListening: () => void | Promise<void>;
    handleSubmitInternal: (text: string) => void | Promise<void>;
  } | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [lastShape, setLastShape] = useState<CreatorTool>('RECTANGLE');

  const autoStopTimerRef = useRef<NodeJS.Timeout | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioUploadInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (autoStopTimerRef.current) {
        clearTimeout(autoStopTimerRef.current);
        autoStopTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    isListeningRef.current = isListening;
  }, [isListening]);

  useEffect(() => {
    isTranscribingRef.current = isTranscribing;
  }, [isTranscribing]);

  const {
    isThinking, isActing, actionQueue, logs,
    lastUploadedImage, setLastUploadedImage, abortTask, zoom, setViewport,
    isCreatorMode, toggleCreatorMode, activeTool, setActiveTool, setBrushColor, brushColor,
    removeDomElement, agentMessage, theme, toggleTheme, undoCanvas, redoCanvas, inputMode, setInputMode,
    isShapeFilled, setShapeFilled,
    fontFamily, setFontFamily, fontSize, setFontSize,
    pages, currentPageIndex, switchPage, addPage, removePage,
    isAiDrawerOpen, isViewerUrl,
    toggleTimer, toggleCalculator, toggleNotes, toggleQuiz,
    toggleUnitConverter, togglePeriodicTable, toggleAttendance, toggleTodoList, toggleBoardSettings,
    transcribeMode, selectedVertexModel, selectedGeminiModel, selectedOllamaModel, geminiApiKey, voiceConfig,
    aiPreference
  } = useStore();

  const liveAiStatus = useAiStatus();
  const progress = useActionProgress();
  const currentActionLabel = useStore(s => s.currentAction);
  const isOfflineMode = aiPreference === 'ollama' || liveAiStatus.mode === 'ollama';
  const activeModelDisplay = isOfflineMode
    ? (selectedOllamaModel || (liveAiStatus.mode === 'ollama' ? liveAiStatus.model : 'trido-model:latest') || 'trido-model:latest')
    : (aiPreference === 'vertex' || liveAiStatus.mode === 'vertex')
    ? (selectedVertexModel || 'Vertex AI')
    : (selectedGeminiModel || 'Gemini Cloud');

  const handleAudioFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsTranscribing(true);
    setVoiceNotice('Mengunggah & mentranskripsikan audio...');
    try {
      const reader = new FileReader();
      reader.onloadend = async () => {
        try {
          const base64Audio = reader.result as string;
          const storeState = useStore.getState();
          const response = await fetch('/api/ai/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...getAiAuthHeaders() },
            body: JSON.stringify({
              base64Audio,
              selectedVertexModel: storeState.selectedVertexModel,
              selectedGeminiModel: storeState.selectedGeminiModel,
              selectedOllamaModel: storeState.selectedOllamaModel,
              language: storeState.language || 'id',
              geminiApiKey: storeState.geminiApiKey,
              aiPreference: storeState.aiPreference
            })
          });

          if (!response.ok) throw new Error(`Transkripsi gagal: ${response.statusText}`);
          const data = await response.json();
          if (data.text && data.text.trim()) {
            if (voiceConfig.autoSubmit) {
              handleSubmitInternal(data.text.trim());
            } else {
              setInput(data.text.trim());
              useStore.getState().setChatInputText(data.text.trim());
              if (!isAiDrawerOpen) useStore.getState().toggleAiDrawer();
              toast.info('Hasil transkripsi dimasukkan ke kolom input.');
            }
          } else {
            setVoiceNotice('Tidak ada ucapan terdeteksi dalam audio.');
          }
        } catch (err: any) {
          setVoiceNotice('Gagal mentranskripsi: ' + (err.message || String(err)));
        } finally {
          setIsTranscribing(false);
        }
      };
      reader.readAsDataURL(file);
    } catch {
      setIsTranscribing(false);
      setVoiceNotice('Gagal membaca file audio.');
    } finally {
      if (e.target) e.target.value = '';
    }
  };

  const handleZoom = (direction: 'in' | 'out' | 'reset') => {
    if (!canvasRef.current) return;
    const canvas = canvasRef.current;

    if (direction === 'reset') {
      // "Paskan ke Layar": fit all content (falls back to 100% on an empty board)
      const fit = computeFitTransform(
        getBoardContentBoundingBox(canvas, useStore.getState().domElements),
        canvas.width, canvas.height,
      );
      canvas.setViewportTransform(fit.transform);
      setViewport(fit.zoom, [...fit.transform]);
      return;
    }

    const newZoom = clampZoom(direction === 'in' ? canvas.getZoom() * ZOOM_STEP : canvas.getZoom() / ZOOM_STEP);
    canvas.zoomToPoint({ x: canvas.width / 2, y: canvas.height / 2 }, newZoom);
    setViewport(canvas.getZoom(), [...canvas.viewportTransform]);
  };
  const { processUserPrompt } = useGeminiBrain();

  const recognitionRef = useRef<any>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const [audioVolume, setAudioVolume] = useState(0);
  const [audioData, setAudioData] = useState<Uint8Array>(new Uint8Array(0));

  const startVisualizer = useCallback((stream: MediaStream) => {
    try {
      if (!audioContextRef.current || audioContextRef.current.state === 'closed') {
        audioContextRef.current = new AudioContext();
      }
      const context = audioContextRef.current;
      if (context.state === 'suspended') {
        context.resume();
      }
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 128; // Higher detail for visualizer
      source.connect(analyser);
      analyserRef.current = analyser;

      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);

      const updateVolume = () => {
        if (!analyserRef.current) return;
        analyserRef.current.getByteFrequencyData(dataArray);

        // Boost sensitivity for visualization
        const boostedData = new Uint8Array(dataArray.length);
        for(let i=0; i<dataArray.length; i++) {
          boostedData[i] = Math.min(255, dataArray[i] * 2);
        }
        setAudioData(boostedData);

        let sum = 0;
        for (let i = 0; i < bufferLength; i++) {
          sum += dataArray[i];
        }
        const average = sum / bufferLength;
        setAudioVolume(average);
        animationFrameRef.current = requestAnimationFrame(updateVolume);
      };

      updateVolume();
    } catch (e) {
      console.error("Visualizer setup failed:", e);
    }
  }, []);

  const stopVisualizer = useCallback(() => {
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      audioContextRef.current.close().then(() => {
        audioContextRef.current = null;
      }).catch(() => {});
    }
    if (audioStreamRef.current) {
      audioStreamRef.current.getTracks().forEach(track => track.stop());
      audioStreamRef.current = null;
    }
    setAudioVolume(0);
    setAudioData(new Uint8Array(0));
  }, []);

  useEffect(() => {
    return () => {
      stopVisualizer();
    };
  }, [stopVisualizer]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs, agentMessage]);

  const requestMicPermission = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach(track => track.stop());
      setMicPermission('granted');
      return true;
    } catch (err) {
      console.error("Mic permission error:", err);
      setMicPermission('denied');
      return false;
    }
  };

  useEffect(() => {
    // Check permission on mount if possible
    let permStatus: PermissionStatus | null = null;
    navigator.permissions?.query?.({ name: 'microphone' as any }).then(status => {
      permStatus = status;
      setMicPermission(status.state as any);
      status.onchange = () => setMicPermission(status.state as any);
    }).catch(() => {
      // Fallback if permissions API not supported
    });

    let rec: any = null;

    if (typeof window !== 'undefined') {
      const hasSpeechRecognition = 'webkitSpeechRecognition' in window || 'SpeechRecognition' in window;
      const hasMediaRecorder = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

      if (hasSpeechRecognition) {
        setRecordingMethod('webspeech');
        setSpeechSupported(true);
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        rec = new SpeechRecognition();
        recognitionRef.current = rec;
        rec.continuous = true; // Use continuous for better experience
        rec.interimResults = true;
        rec.lang = language === 'en' ? 'en-US' : 'id-ID';

        rec.onresult = (event: any) => {
          let finalTranscript = '';
          let interimTranscript = '';

          for (let i = event.resultIndex; i < event.results.length; ++i) {
            const result = event.results[i];
            if (result.isFinal) {
              finalTranscript += result[0].transcript;
            } else {
              interimTranscript += result[0].transcript;
            }
          }

          if (finalTranscript) {
            const trimmed = finalTranscript.trim();
            if (trimmed) {
              const currentBase = transcriptBufferRef.current;
              const updated = currentBase ? currentBase + ' ' + trimmed : trimmed;
              transcriptBufferRef.current = updated;
              setInput(updated);
              useStore.getState().setChatInputText(updated);
              interimBufferRef.current = '';
              setInterimInput('');
              useStore.getState().setInterimInputText('');
            }
          } else {
            interimBufferRef.current = interimTranscript;
            setInterimInput(interimTranscript);
            useStore.getState().setInterimInputText(interimTranscript);
          }
        };

        rec.onspeechend = () => {
          console.log("Speech ended detected");
        };

        rec.onstart = () => {
          console.log("Speech recognition started");
        };

        rec.onerror = (event: any) => {
          console.error("STT Error detailed:", event.error, event.message);
          if (event.error === 'network') {
            const msg = 'Pengenalan suara browser (Web Speech API) membutuhkan koneksi internet di Chrome/Windows. Saat offline, silakan ketik di kolom teks atau pilih template.';
            setVoiceNotice(msg);
            toast.warning(msg);
          } else if (event.error === 'not-allowed') {
            const msg = 'Izin mikrofon belum diberikan. Silakan izinkan akses mikrofon di peramban Anda.';
            setVoiceNotice(msg);
            toast.warning(msg);
            setMicPermission('denied');
          } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
            const msg = `Perekaman suara terhenti (${event.error}).`;
            setVoiceNotice(msg);
          }

          if (event.error !== 'no-speech' && event.error !== 'aborted') {
            // Stop auto-restart immediately (the ref lags a render behind the state)
            isListeningRef.current = false;
            setIsListening(false);
            stopVisualizer();
          }
        };

        rec.onend = () => {
          // Chrome SpeechRecognition natively stops after short silence (~8-10s).
          // Silently resume if user is still actively recording, preserving all previous text.
          if (isListeningRef.current && !isTranscribingRef.current) {
            try {
              rec.start();
            } catch(e) {
              // If already started or inactive, ignore
            }
          }
        };
      } else if (hasMediaRecorder) {
        setRecordingMethod('mediarecorder');
        setSpeechSupported(true);
        recognitionRef.current = null;
      } else {
        setSpeechSupported(false);
        recognitionRef.current = null;
      }
    }

    return () => {
      if (permStatus) permStatus.onchange = null;
      if (rec) {
        // Unmount / language change: never leave a live recogniser (and its auto-restart) behind
        const wasListening = isListeningRef.current;
        isListeningRef.current = false;
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.onstart = null;
        rec.onspeechend = null;
        try { rec.abort(); } catch { /* not started */ }
        if (recognitionRef.current === rec) recognitionRef.current = null;
        if (wasListening) {
          setIsListening(false);
          stopVisualizer();
        }
      }
    };
  }, [language, stopVisualizer]);

  // Keep local input synchronized with store.chatInputText and isListening with store.isVoiceListening
  const storeChatInputText = useStore(state => state.chatInputText);
  useEffect(() => {
    if (storeChatInputText !== input) {
      setInput(storeChatInputText);
    }
  }, [storeChatInputText]);

  useEffect(() => {
    useStore.getState().setVoiceListening(isListening);
  }, [isListening]);

  useEffect(() => {
    const handleStartMic = () => {
      if (!isListeningRef.current) void latestHandlersRef.current?.toggleListening();
    };
    const handleToggleMic = () => {
      void latestHandlersRef.current?.toggleListening();
    };
    const handleExecuteVoicePrompt = (e: Event) => {
      const customEvent = e as CustomEvent<{ prompt?: string }>;
      const promptText = customEvent.detail?.prompt?.trim();
      if (!promptText) return;
      // Voice commands must not stack on top of a running AI turn
      if (useStore.getState().isThinking) return;
      setInput(promptText);
      useStore.getState().setChatInputText(promptText);
      void latestHandlersRef.current?.handleSubmitInternal(promptText);
    };
    window.addEventListener('start-mic', handleStartMic);
    window.addEventListener('toggle-mic', handleToggleMic);
    window.addEventListener('execute-voice-prompt', handleExecuteVoicePrompt);
    return () => {
      window.removeEventListener('start-mic', handleStartMic);
      window.removeEventListener('toggle-mic', handleToggleMic);
      window.removeEventListener('execute-voice-prompt', handleExecuteVoicePrompt);
    };
  }, []);

  const toggleListening = async () => {
    if (transcribeMode === 'upload_audio') {
      audioUploadInputRef.current?.click();
      return;
    }

    const isWebSpeech = transcribeMode === 'webspeech';

    if (isListening) {
      if (autoStopTimerRef.current) {
        clearTimeout(autoStopTimerRef.current);
        autoStopTimerRef.current = null;
      }
      isListeningRef.current = false;
      setIsListening(false);
      sounds.play('mic_off');
      stopVisualizer();

      if (isWebSpeech) {
        recognitionRef.current?.stop();
        // Wait up to 600ms for final SpeechRecognition results to flush
        await new Promise(r => setTimeout(r, 600));
        const finalLocalTranscript = transcriptBufferRef.current.trim() || interimBufferRef.current.trim();
        if (finalLocalTranscript || useStore.getState().attachedDocument || useStore.getState().lastUploadedImage) {
          if (voiceConfig.autoSubmit) {
            handleSubmitInternal(finalLocalTranscript);
          } else {
            setInput(finalLocalTranscript);
            useStore.getState().setChatInputText(finalLocalTranscript);
            if (!isAiDrawerOpen) useStore.getState().toggleAiDrawer();
            toast.info('Hasil suara dimasukkan ke kolom input.');
          }
        }
        transcriptBufferRef.current = '';
        interimBufferRef.current = '';
        if (voiceConfig.autoSubmit) setInput('');
        setInterimInput('');
        if (voiceConfig.autoSubmit) useStore.getState().setChatInputText('');
        useStore.getState().setInterimInputText('');
      } else {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
          setIsTranscribing(true);
          mediaRecorderRef.current.stop();
        }
      }
    } else {
      if (isWebSpeech && !speechSupported) {
        const fallbackMessage = t('voiceUnsupported', 'Browser ini belum mendukung fitur pengenalan suara lokal (Web Speech API). Silakan gunakan kolom teks.');
        setVoiceNotice(fallbackMessage);
        if (!isAiDrawerOpen) useStore.getState().toggleAiDrawer();
        return;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        setVoiceNotice("Akses mikrofon tidak didukung di peramban ini.");
        return;
      }

      try {
        setVoiceNotice(null);
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: voiceConfig.echoCancellation,
            noiseSuppression: voiceConfig.noiseSuppression,
            autoGainControl: voiceConfig.autoGainControl
          }
        });
        audioStreamRef.current = stream;
        setMicPermission('granted');

        sounds.play('mic_on');
        isListeningRef.current = true;
        setIsListening(true);
        setInput('');
        setInterimInput('');
        transcriptBufferRef.current = '';
        interimBufferRef.current = '';

        startVisualizer(stream);

        if (isWebSpeech) {
          if (recognitionRef.current) {
            const targetLang = voiceConfig.language === 'en-US' ? 'en-US' : (voiceConfig.language === 'id-ID' ? 'id-ID' : (language === 'en' ? 'en-US' : 'id-ID'));
            recognitionRef.current.lang = targetLang;
            try { recognitionRef.current.stop(); } catch(e) {}

            setTimeout(() => {
              try {
                recognitionRef.current?.start();
              } catch(e) {
                setIsListening(false);
                stopVisualizer();
              }
            }, 100);
          }
        } else {
          chunksRef.current = [];
          let options = {};
          if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
            options = { mimeType: 'audio/webm;codecs=opus' };
          } else if (MediaRecorder.isTypeSupported('audio/webm')) {
            options = { mimeType: 'audio/webm' };
          } else if (MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')) {
            options = { mimeType: 'audio/ogg;codecs=opus' };
          } else if (MediaRecorder.isTypeSupported('audio/mp4')) {
            options = { mimeType: 'audio/mp4' };
          }

          const mediaRecorder = new MediaRecorder(stream, options);
          mediaRecorderRef.current = mediaRecorder;

          mediaRecorder.ondataavailable = (e) => {
            if (e.data && e.data.size > 0) {
              chunksRef.current.push(e.data);
            }
          };

          mediaRecorder.onstop = async () => {
            const blobType = mediaRecorder.mimeType || 'audio/webm';
            const audioBlob = new Blob(chunksRef.current, { type: blobType });
            
            if (audioStreamRef.current) {
              audioStreamRef.current.getTracks().forEach(track => track.stop());
              audioStreamRef.current = null;
            }

            const reader = new FileReader();
            reader.readAsDataURL(audioBlob);
            reader.onloadend = async () => {
              const storeState = useStore.getState() as any;
              try {
                const base64 = (reader.result as string).split(',')[1];
                const aiPreference = storeState.aiPreference || 'auto';
                const geminiApiKey = storeState.geminiApiKey || undefined;
                const ollamaBaseUrl = storeState.ollamaBaseUrl || undefined;

                const response = await fetch('/api/ai/transcribe', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', ...getAiAuthHeaders() },
                  body: JSON.stringify({ 
                    base64Audio: base64,
                    aiPreference,
                    geminiApiKey,
                    ollamaBaseUrl,
                    selectedVertexModel: storeState.selectedVertexModel,
                    selectedGeminiModel: storeState.selectedGeminiModel,
                    selectedOllamaModel: storeState.selectedOllamaModel,
                    language: storeState.language || 'id'
                  })
                });

                if (!response.ok) {
                  throw new Error(`Transcription failed: ${response.statusText}`);
                }

                const data = await response.json();
                if (data.text && data.text.trim()) {
                  if (voiceConfig.autoSubmit) {
                    handleSubmitInternal(data.text.trim());
                  } else {
                    setInput(data.text.trim());
                    useStore.getState().setChatInputText(data.text.trim());
                    if (!isAiDrawerOpen) useStore.getState().toggleAiDrawer();
                    toast.info('Hasil transkripsi dimasukkan ke kolom input.');
                  }
                }
              } catch (err: any) {
                console.error("Transcription error:", err);
                const isOfflineOllama = storeState.aiPreference === 'ollama' || (typeof navigator !== 'undefined' && !navigator.onLine);
                const fallbackNotice = isOfflineOllama
                  ? 'Transkripsi audio AI membutuhkan koneksi internet (Gemini Cloud Audio). Model Ollama lokal di laptop memproses teks dan tools secara offline. Silakan ketik perintah di kolom input.'
                  : `Gagal mentranskripsi suara: ${err.message || String(err)}`;
                setVoiceNotice(fallbackNotice);
                toast.warning(fallbackNotice);
              } finally {
                setIsTranscribing(false);
              }
            };
          };

          // Continuous recording: records uninterrupted until teacher explicitly clicks stop button
          mediaRecorder.start(transcribeMode === 'gemini_live' ? 3000 : undefined);

          // Clear any dangling auto-stop timer to prevent accidental cutoffs
          if (autoStopTimerRef.current) {
            clearTimeout(autoStopTimerRef.current);
            autoStopTimerRef.current = null;
          }
        }
      } catch (err) {
        setMicPermission('denied');
        setVoiceNotice("Mohon izinkan akses mikrofon, atau gunakan input teks.");
        if (!isAiDrawerOpen) useStore.getState().toggleAiDrawer();
      }
    }
  };

  const handleSendVoice = () => {
    if (autoStopTimerRef.current) {
      clearTimeout(autoStopTimerRef.current);
      autoStopTimerRef.current = null;
    }
    const isWebSpeech = transcribeMode === 'webspeech';
    if (isWebSpeech) {
      const finalInput = transcriptBufferRef.current.trim() || interimBufferRef.current.trim();
      if (finalInput || useStore.getState().attachedDocument || useStore.getState().lastUploadedImage) {
        handleSubmitInternal(finalInput);
        transcriptBufferRef.current = '';
        interimBufferRef.current = '';
        setInput('');
        setInterimInput('');
        useStore.getState().setChatInputText('');
        useStore.getState().setInterimInputText('');
      }

      if (isListening) {
        isListeningRef.current = false;
        setIsListening(false);
        recognitionRef.current?.stop();
        stopVisualizer();
      }
    } else {
      if (isListening) {
        isListeningRef.current = false;
        setIsListening(false);
        stopVisualizer();
        if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
          setIsTranscribing(true);
          mediaRecorderRef.current.stop();
        }
      }
    }
  };


  const handleCanvasImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const base64 = event.target?.result as string;
      useStore.getState().addLog(`Gambar dimasukkan ke kanvas: ${file.name}`);

      if (!window.fabric) {
        toast.error('Kanvas belum siap: pustaka fabric.js tidak termuat. Muat ulang aplikasi lalu coba lagi.');
        return;
      }
      if (canvasRef.current) {
        const canvas = canvasRef.current;
        window.fabric.Image.fromURL(base64, (img: any) => {
          const id = `img_${Date.now()}`;
          // Place at the centre of what the user currently sees: screen centre -> world via the inverse viewport transform
          let center = { x: (canvas.width || window.innerWidth) / 2, y: (canvas.height || window.innerHeight) / 2 };
          try {
            const vpt = canvas.viewportTransform || [1, 0, 0, 1, 0, 0];
            const inv = window.fabric.util.invertTransform(vpt);
            const p = window.fabric.util.transformPoint(center, inv);
            center = { x: p.x, y: p.y };
          } catch { /* keep screen centre */ }
          // Keep the image visually ~250px wide regardless of zoom
          img.scaleToWidth(250 / (canvas.getZoom?.() || 1));
          img.set({
            left: center.x, top: center.y, originX: 'center', originY: 'center', id: id,
            cornerColor: '#00f0ff', cornerSize: 10, transparentCorners: false
          });
          canvas.add(img);
          canvas.requestRenderAll();
        });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    handleSubmitInternal(input);
  };

  const handleSubmitInternal = async (text: string) => {
    const attachedDoc = useStore.getState().attachedDocument;
    const defaultPrompt = attachedDoc 
      ? (attachedDoc.category === 'image' 
          ? t('pleaseAnalyzeImage', 'Tolong analisa gambar ini.') 
          : t('pleaseAnalyzeDocument', 'Tolong analisa dokumen ini dan jelaskan poin-poin pentingnya di whiteboard.'))
      : (useStore.getState().lastUploadedImage ? t('pleaseAnalyzeImage', 'Tolong analisa gambar ini.') : '');
    const finalTxt = text.trim() || defaultPrompt;
    if (!finalTxt || useStore.getState().isThinking) return;
    setInput('');
    useStore.getState().addMessage({ role: 'user', text: finalTxt });
    await processUserPrompt(finalTxt, canvasRef);
  };

  latestHandlersRef.current = { toggleListening, handleSubmitInternal };

  const handleDeleteSelection = () => {
    if (!canvasRef.current) return;
    const canvas = canvasRef.current;
    const activeObjects = canvas.getActiveObjects();
    if (activeObjects.length > 0) {
      activeObjects.forEach((obj: any) => {
        canvas.remove(obj);
        if (obj.isDomPlaceholder) removeDomElement(obj.id);
      });
      canvas.discardActiveObject().requestRenderAll();
      useStore.getState().addLog(`Menghapus ${activeObjects.length} objek.`);
    }
  };

  const isBusy = isThinking || isActing || actionQueue.length > 0;

  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const a11y = useA11yLabels();

  const ToolBtn = ({ tool, icon: Icon, isAction, onClick, className = '' }: { tool?: CreatorTool, icon: any, isAction?: boolean, onClick?: () => void, className?: string }) => {
    const isActive = tool && activeTool === tool;
    return (
      <motion.button
        whileHover={{ scale: isActive ? 1.05 : 1.02, backgroundColor: isActive ? '' : 'rgb(241 245 249)' }}
        whileTap={{ scale: 0.92 }}
        onClick={() => {
          if (tool) setActiveTool(tool);
          if (onClick) onClick();
        }}
        className={`flex items-center justify-center w-9.5 h-9.5 lg:w-10.5 lg:h-10.5 rounded-xl lg:rounded-[1.1rem] transition-colors ${
          isActive
            ? 'text-white bg-trido shadow-[0_8px_16px_rgba(37,99,235,0.25)] ring-4 ring-trido/10'
            : 'text-slate-500 hover:text-trido'
        } ${className}`}
      >
        <Icon size={isActive ? 20 : 18} strokeWidth={isActive ? 2.5 : 2} />
      </motion.button>
    );
  };

  if (isViewerUrl) {
    return (
      <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
        <div className="absolute bottom-4 lg:bottom-6 left-1/2 -translate-x-1/2 pointer-events-auto z-40">
           <div className="bg-slate-900/80 backdrop-blur-md text-white text-[13px] font-medium px-4 py-2.5 rounded-2xl shadow-lg border border-white/10 flex items-center gap-3">
             <div className="w-2.5 h-2.5 bg-emerald-500 rounded-full animate-pulse shadow-[0_0_8px_rgba(16,185,129,0.5)]" />
             <span className="tracking-wide">{t('watchingTeacher', 'Anda sedang menonton layar guru')}</span>
           </div>
        </div>
      </div>
    );
  }

  return (
    <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden">

      {/* Left Drawing Toolbar */}
      <DrawingToolbar
        canvasRef={canvasRef}
        onImageUpload={() => document.getElementById('canvas-upload')?.click()}
        onDeleteSelection={handleDeleteSelection}
        onZoom={handleZoom}
      />
      <input id="canvas-upload" type="file" className="hidden" accept="image/*" aria-label={a11y.upload} tabIndex={-1} onChange={handleCanvasImageUpload} />

      {/* Mobile canvas controls (undo/redo/delete/zoom) — desktop uses the bottom-right cards */}
      <div role="toolbar" aria-label={a11y.canvasControls} data-a11y-primary="" className="@4xl:hidden pointer-events-auto absolute top-3 right-3 z-40 flex items-center gap-0.5 p-1 bg-white/95 backdrop-blur-xl rounded-full border-2 border-trido/15 shadow-lg">
        <button onClick={() => undoCanvas()} type="button" aria-label={a11y.undo} className="touch-target w-11 h-11 flex items-center justify-center text-slate-600 rounded-full active:bg-slate-100"><Undo2 size={18} aria-hidden="true" /></button>
        <button onClick={() => redoCanvas()} type="button" aria-label={a11y.redo} className="touch-target w-11 h-11 flex items-center justify-center text-slate-600 rounded-full active:bg-slate-100"><Redo2 size={18} aria-hidden="true" /></button>
        <button onClick={handleDeleteSelection} type="button" aria-label={a11y.deleteSelection} className="touch-target w-11 h-11 flex items-center justify-center text-slate-600 rounded-full active:bg-rose-50 active:text-rose-600"><Trash2 size={18} aria-hidden="true" /></button>
        <div className="w-px h-5 bg-slate-200 mx-0.5" />
        <button onClick={() => handleZoom('out')} type="button" aria-label={a11y.zoomOut} className="touch-target w-11 h-11 flex items-center justify-center text-slate-600 rounded-full active:bg-slate-100"><Minus size={18} aria-hidden="true" /></button>
        <button onClick={() => handleZoom('in')} type="button" aria-label={a11y.zoomIn} className="touch-target w-11 h-11 flex items-center justify-center text-slate-600 rounded-full active:bg-slate-100"><Plus size={18} aria-hidden="true" /></button>
        <button onClick={() => handleZoom('reset')} type="button" aria-label={a11y.zoomFit} className="touch-target w-11 h-11 flex items-center justify-center text-slate-600 rounded-full active:bg-slate-100"><Maximize size={18} aria-hidden="true" /></button>
      </div>

      {/* ====== BOTTOM CONTROLS ====== */}
      <div className="absolute bottom-[max(1rem,env(safe-area-inset-bottom))] lg:bottom-6 left-3 lg:left-6 right-3 lg:right-6 pointer-events-none flex flex-col @4xl:flex-row items-center @4xl:items-end @4xl:justify-between z-40 gap-4">

        {/* Left: Empty for flex space */}
        <div className="flex-1 hidden @4xl:block"></div>

        {/* Center: AI Status & Voice Control */}
        <div className="relative flex flex-col items-center gap-2">

          {/* Persistent Voice Notice / Error Banner */}
          <AnimatePresence>
            {voiceNotice && (
              <motion.div
                initial={{ opacity: 0, y: 8, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.95 }}
                role="status"
                className="pointer-events-auto w-[min(90vw,480px)] bg-amber-50/95 backdrop-blur-md rounded-2xl border border-amber-200/90 shadow-lg p-3 text-xs text-amber-900 flex items-start gap-2.5 z-50 mb-1"
              >
                <AlertCircle size={16} className="text-amber-600 shrink-0 mt-0.5" />
                <div className="flex-1 font-medium leading-relaxed">
                  {voiceNotice}
                </div>
                <button
                  onClick={() => setVoiceNotice(null)}
                  type="button"
                  aria-label={a11y.close}
                  className="text-amber-700 hover:text-amber-900 w-9 h-9 flex items-center justify-center rounded cursor-pointer transition-colors"
                  title={a11y.close}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Transcript bubble — expands UPWARD above the bar */}
          <AnimatePresence>
            {isListening && showTranscript && (input || interimInput || voiceNotice) && (
              <motion.div
                initial={{ opacity: 0, y: 10, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 10, scale: 0.95, pointerEvents: 'none' }}
                transition={spring.snappy}
                className="pointer-events-auto w-[min(88vw,520px)] bg-white/97 backdrop-blur-xl rounded-sheet shadow-[0_8px_32px_rgba(0,0,0,0.12)] border border-trido/10 p-4"
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-semibold text-trido uppercase tracking-wider flex items-center gap-1.5">
                    <span aria-hidden="true" className="w-1.5 h-1.5 bg-trido rounded-full animate-pulse" />
                    Transkripsi
                  </span>
                  <button
                    onClick={() => setShowTranscript(false)}
                    type="button"
                    aria-label={a11y.hideTranscript}
                    className="text-slate-500 hover:text-slate-700 transition-colors w-9 h-9 flex items-center justify-center"
                    title={a11y.hideTranscript}
                  >
                    <ChevronDown size={16} aria-hidden="true" />
                  </button>
                </div>
                <div className="max-h-36 overflow-y-auto">
                  <p className="text-[13.5px] leading-relaxed text-ink">
                    {input}
                    {interimInput && <span className="text-slate-400 italic"> {interimInput}</span>}
                    {voiceNotice && !input && !interimInput && <span className="text-amber-600">{voiceNotice}</span>}
                  </p>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Show-transcript button when collapsed */}
          <AnimatePresence>
            {isListening && !showTranscript && (input || interimInput) && (
              <motion.button
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                type="button"
                onClick={() => setShowTranscript(true)}
                className="pointer-events-auto min-h-[32px] text-[11px] font-semibold text-trido bg-trido/5 hover:bg-trido/10 border border-trido/20 px-3 py-1 rounded-full transition-colors flex items-center gap-1"
              >
                <ChevronUp size={12} aria-hidden="true" /> {a11y.showTranscript}
              </motion.button>
            )}
          </AnimatePresence>

          {/* What the AI just changed (+ undo) — sits right above the island */}
          {!isAiDrawerOpen && <AiResultBar />}

          {/* Voice island bar — stays compact, never stretches sideways */}
          <AnimatePresence>
            {!isAiDrawerOpen && (
              <motion.div
                 initial={{ opacity: 0, y: 20, scale: 0.95 }}
                 animate={{ opacity: 1, y: 0, scale: 1 }}
                 exit={{ opacity: 0, y: 20, scale: 0.95, pointerEvents: 'none' }}
                 transition={spring.snappy}
                 className="pointer-events-auto relative overflow-hidden flex items-center gap-2 sm:gap-3 px-2.5 sm:px-3 py-2.5 sm:py-3 max-w-[calc(100vw-1.5rem)] bg-white/95 backdrop-blur-xl rounded-sheet shadow-[0_20px_40px_rgb(0,0,0,0.08)] border border-white/80 origin-bottom"
              >
                 {progress.active && progress.total > 0 && (
                   <motion.div
                     aria-hidden
                     className="absolute left-0 bottom-0 h-[3px] bg-trido rounded-full"
                     initial={false}
                     animate={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
                     transition={spring.smooth}
                   />
                 )}
                 <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                    <div className={`flex items-center justify-center text-trido transition-all ${isListening ? '' : 'w-11 h-11 rounded-[1.2rem] bg-trido/4 border border-trido/10 shadow-sm'}`}>
                       {isListening ? <AudioVisualizer isListening={isListening} audioData={audioData} /> :
                        isThinking ? <Loader2 size={20} className="animate-spin" /> :
                        progress.active ? <Sparkles size={20} className="animate-pulse text-trido" /> :
                        isTranscribing ? <Activity size={20} className="animate-pulse" /> :
                        <Sparkles size={20} />}
                    </div>
                    <div className="flex flex-col min-w-0">
                       <span className="text-[13.5px] font-bold text-ink leading-tight whitespace-nowrap truncate max-w-[8.5rem] sm:max-w-none">
                         {progress.active && !isThinking ? `${t('applyingChanges', 'Menerapkan perubahan')}${progress.total > 1 ? ` ${progress.done + 1}/${progress.total}` : ''}` :
                          isThinking ? `${t('processingWithModel', 'Memproses dengan AI...')} (${activeModelDisplay})` :
                          isTranscribing ? t('transcribingVoice', 'Menerjemahkan...') :
                          isListening ? (speechSupported ? t('listening', 'Mendengarkan...') : t('recordingVoice', 'Merekam...')) :
                          voiceNotice ? '⚠️ Perhatian' :
                          t('allSystemsReady', 'Semua Sistem Siap')}
                       </span>
                       <span className="text-[11.5px] font-medium text-slate-600 flex items-center gap-1.5 mt-0.5 whitespace-nowrap truncate max-w-[8.5rem] sm:max-w-none">
                         {progress.active && !isThinking ? (
                            <span className="text-trido font-semibold">{currentActionLabel || 'Menyusun papan…'}</span>
                         ) : isListening || isThinking ? (
                            <span className="flex gap-1.5 items-center">
                              <span className={isOfflineMode ? "text-emerald-600 font-bold" : "text-trido font-bold"}>
                                {activeModelDisplay} • {isOfflineMode ? 'Mode Offline (Ollama)' : 'Cloud Realtime'}
                              </span>
                              <div className="flex gap-1">
                                <div className={`w-1.5 h-1.5 ${isOfflineMode ? 'bg-emerald-500' : 'bg-trido/50'} rounded-full animate-bounce`} />
                                <div className={`w-1.5 h-1.5 ${isOfflineMode ? 'bg-emerald-500' : 'bg-trido/50'} rounded-full animate-bounce`} style={{animationDelay: '0.1s'}} />
                                <div className={`w-1.5 h-1.5 ${isOfflineMode ? 'bg-emerald-500' : 'bg-trido/50'} rounded-full animate-bounce`} style={{animationDelay: '0.2s'}} />
                              </div>
                            </span>
                         ) : voiceNotice ? (
                            <span className="text-amber-500">{voiceNotice.slice(0, 40)}{voiceNotice.length > 40 ? '…' : ''}</span>
                         ) : speechSupported ? (
                            <span className="flex items-center gap-1.5 font-medium">
                              <span className={`w-2 h-2 rounded-full ${isOfflineMode ? 'bg-emerald-500' : 'bg-trido/50'}`} />
                              <span>{activeModelDisplay}</span>
                              <span className="text-slate-400 hidden sm:inline">•</span>
                              <span className={`hidden sm:inline ${isOfflineMode ? 'text-emerald-600 font-semibold' : 'text-slate-500'}`}>
                                {isOfflineMode ? '100% Offline' : t('standbyMode', 'Mode Siaga')}
                              </span>
                            </span>
                         ) : t('limitedVoiceDesc', 'Gunakan teks')}
                       </span>
                    </div>
                 </div>

                 <div className="flex items-center gap-1 sm:gap-1.5 border-l-2 border-slate-200/60 pl-2 sm:pl-4 shrink-0">
                    <AttachedDocumentBadge compact className="mr-2" />
                    <FileUploadButton
                      className="w-11 h-11 flex items-center justify-center text-slate-500 hover:text-trido hover:bg-trido/5 rounded-[1.2rem] transition-colors active:scale-95"
                      icon={<Plus size={22} aria-hidden="true" />}
                      title={t('uploadFileOrImage', 'Unggah file / dokumen / gambar')}
                    />

                    <button
                      type="button"
                      onClick={() => { setShowTranscript(true); toggleListening(); }}
                      disabled={isTranscribing || isThinking}
                      aria-pressed={isListening}
                      aria-label={isListening ? a11y.micStop : (speechSupported ? a11y.micStart : t('recordVoiceForTranscription', 'Rekam suara'))}
                      title={speechSupported ? t('startVoiceInput', 'Mulai input suara') : t('recordVoiceForTranscription', 'Rekam suara')}
                      className={`w-12 h-12 flex items-center justify-center rounded-[1.3rem] text-white shadow-lg transition-all duration-300 ${isListening ? 'bg-red-500 shadow-red-500/25 animate-pulse scale-105 ring-4 ring-red-500/10' : 'bg-trido shadow-trido/30 hover:scale-105 hover:bg-trido/50'} disabled:opacity-50 disabled:pointer-events-none active:scale-95 shrink-0`}
                    >
                      <Mic size={20} aria-hidden="true" />
                    </button>

                    {(isThinking || isActing || actionQueue.length > 0) && (
                      <button
                        type="button"
                        aria-label={a11y.cancelProcess}
                        onClick={() => abortTask()}
                        className="w-12 h-12 flex items-center justify-center bg-rose-50 text-red-500 rounded-[1.3rem] hover:bg-red-100 hover:text-red-600 transition-all font-bold group active:scale-95 border border-red-100 shrink-0"
                        title={t('cancelProcess', 'Batalkan Proses')}
                      >
                        <Square size={16} aria-hidden="true" className="fill-current group-hover:scale-90 transition-transform" />
                      </button>
                    )}
                 </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Right: Zoom Controls & History Controls */}
        <div className="pointer-events-auto flex-1 hidden @4xl:flex justify-end gap-3">
           {/* Sleek History & Action Card */}
           <motion.div
             role="toolbar"
             aria-label={a11y.undo + ' / ' + a11y.redo}
             data-a11y-primary=""
             initial={{ opacity: 0, y: 20 }}
             animate={{ opacity: 1, y: 0 }}
             transition={{ duration: 0.5, delay: 0.05 }}
             className="flex items-center gap-1 px-2.5 py-1.5 bg-white/95 backdrop-blur-xl rounded-full border border-slate-200/80 shadow-[0_20px_40px_rgb(0,0,0,0.08)]"
           >
             <button
               type="button"
               onClick={() => undoCanvas()}
               title={a11y.undo}
               aria-label={a11y.undo}
               className="w-11 h-11 flex items-center justify-center text-slate-500 hover:text-trido hover:bg-slate-50 rounded-xl transition-colors active:scale-90"
             >
               <Undo2 size={16} aria-hidden="true" />
             </button>
             <button
               type="button"
               onClick={() => redoCanvas()}
               title={a11y.redo}
               aria-label={a11y.redo}
               className="w-11 h-11 flex items-center justify-center text-slate-500 hover:text-trido hover:bg-slate-50 rounded-xl transition-colors active:scale-90"
             >
               <Redo2 size={16} aria-hidden="true" />
             </button>
             <div className="w-px h-5 bg-slate-200/80 mx-1.5" />
             <button
               type="button"
               onClick={handleDeleteSelection}
               title={a11y.deleteSelection}
               aria-label={a11y.deleteSelection}
               className="w-11 h-11 flex items-center justify-center text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors active:scale-90"
             >
               <Trash2 size={16} aria-hidden="true" />
             </button>
           </motion.div>

           {/* Zoom Controls Card */}
           <motion.div
             role="group"
             aria-label={a11y.zoomLevel}
             data-a11y-primary=""
             initial={{ opacity: 0, y: 20 }}
             animate={{ opacity: 1, y: 0 }}
             transition={{ duration: 0.5, delay: 0.1 }}
             className="flex items-center gap-1.5 px-3 py-2 bg-white/95 backdrop-blur-xl rounded-sheet shadow-[0_20px_40px_rgb(0,0,0,0.08)] border border-white/80"
           >
             <button type="button" onClick={() => handleZoom('out')} aria-label={a11y.zoomOut} title={a11y.zoomOut} className="w-11 h-11 flex items-center justify-center text-slate-600 hover:text-ink hover:bg-slate-100 rounded-[1.1rem] transition-colors active:scale-95">
               <Minus size={18} aria-hidden="true" />
             </button>
             <span role="status" aria-label={`${a11y.zoomLevel} ${Math.round(zoom * 100)}%`} className="text-[13.5px] font-extrabold text-slate-700 min-w-14 text-center tracking-tight">
                {Math.round(zoom * 100)}%
             </span>
             <button type="button" onClick={() => handleZoom('in')} aria-label={a11y.zoomIn} title={a11y.zoomIn} className="w-11 h-11 flex items-center justify-center text-slate-600 hover:text-ink hover:bg-slate-100 rounded-[1.1rem] transition-colors active:scale-95">
               <Plus size={18} aria-hidden="true" />
             </button>
             <div className="w-0.5 h-5 bg-slate-200/80 mx-1.5 rounded-full" />
             <button type="button" onClick={() => handleZoom('reset')} aria-label={a11y.zoomFit} className="w-11 h-11 flex items-center justify-center text-slate-600 hover:text-ink hover:bg-slate-100 rounded-[1.1rem] transition-colors active:scale-95" title={a11y.zoomFit}>
               <Maximize size={18} aria-hidden="true" />
             </button>
           </motion.div>
        </div>

        {/* Hidden Audio File Input for Audio Upload Transcribe */}
        <input
          ref={audioUploadInputRef}
          type="file"
          accept="audio/mp3,audio/wav,audio/webm,audio/ogg,audio/m4a,audio/*"
          aria-label={a11y.upload}
          tabIndex={-1}
          className="hidden"
          onChange={handleAudioFileUpload}
        />
      </div>
    </div>
  );
};
