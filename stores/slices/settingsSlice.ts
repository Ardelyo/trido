import type { StateCreator } from 'zustand';
import type { AppStore, SettingsSlice } from './types';
import type { SmartboardLayoutMode } from '../../types';
import { defaultVoiceConfig, getInitialAiPreference, getInitialGeminiApiKey, getInitialLanguage, getInitialOllamaBaseUrl, getInitialSelectedGeminiModel, getInitialSelectedOllamaModel, getInitialSelectedVertexModel, getInitialTranscribeMode, getInitialUserName, getInitialVoiceConfig, getInitialExperimentalConfig } from './settingsDefaults';

export const createSettingsSlice: StateCreator<AppStore, [], [], SettingsSlice> = (set, get) => ({
  inputMode: 'voice',
  transcribeMode: getInitialTranscribeMode(),
  setTranscribeMode: (mode) => {
    localStorage.setItem('trido_transcribe_mode', mode);
    set({ transcribeMode: mode });
  },
  voiceConfig: getInitialVoiceConfig(),
  setVoiceConfig: (partial) => {
    const updated = { ...get().voiceConfig, ...partial, autoStopSeconds: 0 };
    localStorage.setItem('trido_voice_config', JSON.stringify(updated));
    set({ voiceConfig: updated });
  },
  experimentalConfig: getInitialExperimentalConfig(),
  setExperimentalConfig: (partial) => {
    const updated = { ...get().experimentalConfig, ...partial };
    localStorage.setItem('trido_experimental_config', JSON.stringify(updated));
    set({ experimentalConfig: updated });
  },
  smartboardLayoutMode: (typeof window !== 'undefined' && (localStorage.getItem('trido_layout_mode') as SmartboardLayoutMode)) || 'dock',
  setSmartboardLayoutMode: (mode) => {
    if (typeof window !== 'undefined') {
      try { localStorage.setItem('trido_layout_mode', mode); } catch {}
    }
    set({ smartboardLayoutMode: mode });
  },
  isAssistiveMode: typeof window !== 'undefined' && localStorage.getItem('trido_assistive_mode') === 'true',
  toggleAssistiveMode: (enabled) => set((state) => {
    const nextVal = enabled !== undefined ? enabled : !state.isAssistiveMode;
    if (typeof window !== 'undefined') localStorage.setItem('trido_assistive_mode', String(nextVal));
    return { isAssistiveMode: nextVal };
  }),
  userName: getInitialUserName(),
  setUserName: (name) => {
    const trimmed = name.trim() || 'Guru';
    localStorage.setItem('trido_user_name', trimmed);
    set({ userName: trimmed });
  },

  language: getInitialLanguage(),
  setLanguage: (lang) => {
    localStorage.setItem('trido_language', lang);
    set({ language: lang });
  },

  aiPreference: getInitialAiPreference(),
  setAiPreference: (pref) => {
    localStorage.setItem('ai_preference', pref);
    set({ aiPreference: pref });
  },

  geminiApiKey: getInitialGeminiApiKey(),
  setGeminiApiKey: (key) => {
    localStorage.setItem('gemini_api_key', key);
    set({ geminiApiKey: key });
  },

  ollamaBaseUrl: getInitialOllamaBaseUrl(),
  setOllamaBaseUrl: (url) => {
    localStorage.setItem('ollama_base_url', url);
    set({ ollamaBaseUrl: url });
  },

  selectedGeminiModel: getInitialSelectedGeminiModel(),
  setSelectedGeminiModel: (model) => {
    localStorage.setItem('selected_gemini_model', model);
    set({ selectedGeminiModel: model });
  },

  selectedOllamaModel: getInitialSelectedOllamaModel(),
  setSelectedOllamaModel: (model) => {
    localStorage.setItem('selected_ollama_model', model);
    set({ selectedOllamaModel: model });
  },

  selectedVertexModel: getInitialSelectedVertexModel(),
  setSelectedVertexModel: (model) => {
    localStorage.setItem('selected_vertex_model', model);
    set({ selectedVertexModel: model });
  },
  setInputMode: (mode) => set({ inputMode: mode }),
});
