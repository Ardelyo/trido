import { useState, useEffect, useRef } from 'react';
import { CONFIG } from '../constants';
import { useStore } from '../store';
import { geminiKeyForPreference, getAiAuthHeaders } from '../services/aiService';

export interface AiStatus {
  mode: 'gemini' | 'ollama' | 'vertex' | 'unavailable';
  model: string;
  online: boolean;
  reason?: string;
  checkedAt?: number;
  ollamaStatus?: { online: boolean; hasModel: boolean; models: string[]; activeModel?: string };
  geminiStatus?: { online: boolean; reason: string };
  vertexStatus?: { online: boolean; reason: string };
}

/** Wait this long after the last key/url/model change before hitting /api/ai/status. */
const STATUS_DEBOUNCE_MS = 500;

export const useAiStatus = () => {
  const aiPreference = useStore((s) => s.aiPreference);
  const geminiApiKey = useStore((s) => s.geminiApiKey);
  const ollamaBaseUrl = useStore((s) => s.ollamaBaseUrl);
  const selectedOllamaModel = useStore((s) => s.selectedOllamaModel);
  const selectedVertexModel = useStore((s) => s.selectedVertexModel);
  const selectedGeminiModel = useStore((s) => s.selectedGeminiModel);
  const [status, setStatus] = useState<AiStatus>({
    mode: 'unavailable',
    model: '',
    online: false
  });

  const hasCheckedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let inFlight: AbortController | null = null;
    let requestSeq = 0;

    const fetchStatus = async () => {
      // Abort whatever is still running and ignore any late response from it.
      inFlight?.abort();
      const controller = new AbortController();
      inFlight = controller;
      const seq = ++requestSeq;
      const isStale = () => cancelled || controller.signal.aborted || seq !== requestSeq;

      try {
        const apiUrl = (import.meta as any).env.VITE_API_URL || '';
        const res = await fetch(`${apiUrl}/api/ai/status`, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json', ...getAiAuthHeaders() },
          body: JSON.stringify({
            aiPreference,
            // Only sent when Gemini can actually be used (never for vertex/ollama).
            geminiApiKey: geminiKeyForPreference(aiPreference, geminiApiKey),
            ollamaBaseUrl,
            selectedOllamaModel,
            selectedVertexModel,
            selectedGeminiModel
          })
        });

        if (isStale()) return;
        if (res.ok) {
          const data = await res.json();
          if (isStale()) return;
          setStatus({ ...data, checkedAt: Date.now() });
        } else {
          setStatus(s => ({ ...s, online: false, mode: 'unavailable', reason: `http_${res.status}`, checkedAt: Date.now() }));
        }
      } catch (e: any) {
        if (isStale() || e?.name === 'AbortError') return;
        setStatus(s => ({ ...s, online: false, mode: 'unavailable', reason: 'network', checkedAt: Date.now() }));
      }
    };

    // Debounce (first check is immediate) so typing an API key / URL does not fire one request per keystroke.
    const debounce = setTimeout(() => {
      hasCheckedRef.current = true;
      void fetchStatus();
    }, hasCheckedRef.current ? STATUS_DEBOUNCE_MS : 0);
    const onConnectivityChange = () => { void fetchStatus(); };
    window.addEventListener('online', onConnectivityChange);
    window.addEventListener('offline', onConnectivityChange);
    const interval = setInterval(fetchStatus, CONFIG.ui.aiStatusPollIntervalMs);
    return () => {
      cancelled = true;
      clearTimeout(debounce);
      clearInterval(interval);
      inFlight?.abort();
      window.removeEventListener('online', onConnectivityChange);
      window.removeEventListener('offline', onConnectivityChange);
    };
  }, [aiPreference, selectedOllamaModel, selectedGeminiModel, selectedVertexModel, geminiApiKey, ollamaBaseUrl]);

  return status;
};
