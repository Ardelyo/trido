import type { AiPreference, ExperimentalConfig, SupportedLanguage, TranscribeMode, VoiceConfig } from '../../types';

export const getInitialAiPreference = (): AiPreference => {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return 'vertex';
  const saved = localStorage.getItem('ai_preference');
  return (saved === 'gemini' || saved === 'ollama' || saved === 'vertex' || saved === 'auto') 
    ? (saved as AiPreference) 
    : 'vertex';
};

export const getInitialGeminiApiKey = (): string => {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return '';
  return localStorage.getItem('gemini_api_key') || '';
};

export const getInitialOllamaBaseUrl = (): string => {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return '';
  return localStorage.getItem('ollama_base_url') || '';
};

export const getInitialSelectedGeminiModel = (): string => {
  if (typeof window === 'undefined') return 'gemini-3.8-flash';
  const saved = localStorage.getItem('selected_gemini_model');
  if (!saved || saved === 'gemini-3.7-flash') return 'gemini-3.8-flash';
  return saved;
};

export const getInitialSelectedOllamaModel = (): string => {
  if (typeof window === 'undefined') return 'trido-model:latest';
  const saved = localStorage.getItem('selected_ollama_model');
  if (!saved || saved === 'gemma:2b' || saved === 'gemma2:2b' || saved === 'gemma4:e2b' || saved === 'qwen2.5:7b') {
    return 'trido-model:latest';
  }
  return saved;
};

export const getInitialSelectedVertexModel = (): string => {
  if (typeof window === 'undefined') return 'gemini-3.8-flash';
  const saved = localStorage.getItem('selected_vertex_model');
  if (!saved || saved === 'gemini-3.7-flash') return 'gemini-3.8-flash';
  return saved;
};

export const getInitialLanguage = (): SupportedLanguage => {
  if (typeof window === 'undefined') return 'id';
  const saved = localStorage.getItem('trido_language') as SupportedLanguage;
  const validLanguages: SupportedLanguage[] = ['id', 'en', 'ar', 'zh', 'fr', 'ru', 'es', 'ja', 'ko', 'de', 'pt'];
  return (saved && validLanguages.includes(saved)) ? saved : 'id';
};

export const getInitialUserName = (): string => {
  if (typeof window === 'undefined') return 'Guru';
  return localStorage.getItem('trido_user_name') || 'Guru';
};

export const getInitialTranscribeMode = (): TranscribeMode => {
  if (typeof window === 'undefined') return 'faster_whisper';
  const saved = localStorage.getItem('trido_transcribe_mode') as TranscribeMode;
  if (saved === 'faster_whisper' || saved === 'record_gemini' || saved === 'gemini_live' || saved === 'upload_audio' || saved === 'webspeech') return saved;
  return 'faster_whisper';
};

export const defaultVoiceConfig: VoiceConfig = {
  autoStopSeconds: 0, // 0 = manual continuous recording (no arbitrary 10s deadline cutoff)
  autoSubmit: true,
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: true,
  audioQuality: 'high',
  language: 'id-ID',
  silenceDetectionTimeout: 2.5
};

export const getInitialVoiceConfig = (): VoiceConfig => {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return defaultVoiceConfig;
  try {
    const saved = localStorage.getItem('trido_voice_config');
    if (saved) {
      const parsed = JSON.parse(saved);
      // Hard enforce continuous manual recording (0) - eliminate legacy 10s cutoff
      return { ...defaultVoiceConfig, ...parsed, autoStopSeconds: 0 };
    }
  } catch {}
  return defaultVoiceConfig;
};

export const defaultExperimentalConfig: ExperimentalConfig = {
  enabled: true,
  markmapEnabled: true,
  mermaidEnabled: true,
  smoothInkingEnabled: true,
  visualTimerEnabled: true,
  smartShapesEnabled: true,
  attendanceEnabled: true,
  breakTheLimitAi: true,
  autoTaskAutomation: true,
  jevModeEnabled: true
};

export const getInitialExperimentalConfig = (): ExperimentalConfig => {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return defaultExperimentalConfig;
  try {
    const saved = localStorage.getItem('trido_experimental_config');
    if (saved) return { ...defaultExperimentalConfig, ...JSON.parse(saved) };
  } catch {}
  return defaultExperimentalConfig;
};
