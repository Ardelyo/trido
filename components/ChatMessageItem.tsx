import React, { useState, useEffect, useRef, useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import { Copy, Check, Volume2, VolumeX, Sparkles, User, Terminal, ThumbsUp, ThumbsDown, Zap, Pin, Pencil } from 'lucide-react';
import { ChatMessage } from '../types';
import { toast } from '../utils/toast';
import { submitLogFeedback } from '../services/aiService';
import { useStore, GREETING_TEXT } from '../store';
import { useTranslation } from '../utils/translations';
import gsap from 'gsap';
import { AgentActivity, SourceList } from './AgentActivity';

interface ChatMessageItemProps {
  message: ChatMessage;
  isLatest: boolean;
  isThinking: boolean;
}

export const ChatMessageItem: React.FC<ChatMessageItemProps> = ({
  message,
  isLatest,
  isThinking
}) => {
  const { t, language } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const isModel = message.role === 'model';
  const [copied, setCopied] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [rated, setRated] = useState<'good' | 'bad' | null>(null);

  // GSAP Smooth Entrance Animation
  useEffect(() => {
    if (containerRef.current) {
      gsap.fromTo(
        containerRef.current,
        {
          opacity: 0,
          y: isModel ? 14 : 10,
          scale: 0.96,
        },
        {
          opacity: 1,
          y: 0,
          scale: 1,
          duration: 0.4,
          ease: 'power2.out',
        }
      );
    }
  }, []);

  const aiPref = useStore(state => state.aiPreference);
  const selOllama = useStore(state => state.selectedOllamaModel);
  const selGemini = useStore(state => state.selectedGeminiModel);
  const selVertex = useStore(state => state.selectedVertexModel);

  const displayModel = useMemo(() => {
    if (message.model) return message.model;
    if (aiPref === 'ollama') return selOllama || 'gemma4:e2b';
    if (aiPref === 'vertex') return selVertex || 'gemini-3.8-flash';
    return selGemini || 'gemini-3.8-flash';
  }, [message.model, aiPref, selOllama, selGemini, selVertex]);
  
  // Real-time typewriter streaming state
  const [displayedLength, setDisplayedLength] = useState<number>(() => {
    // If not the latest message or not from model, display immediately
    return !isModel || !isLatest || message.agentRun ? message.text.length : 0;
  });
  const [isStreaming, setIsStreaming] = useState<boolean>(() => {
    return isModel && isLatest && !message.agentRun && message.text.length > 0;
  });
  const fullText = message.text || '';
  const animFrameRef = useRef<number | null>(null);

  const isAgentReply = !!message.agentRun;
  useEffect(() => {
    if (!isModel || !isLatest || isAgentReply) {
      setDisplayedLength(fullText.length);
      setIsStreaming(false);
      return;
    }

    // If message text updated while streaming or brand new
    let currentIdx = 0;
    setIsStreaming(true);

    const step = () => {
      // Stream in fast chunks (4-8 chars per frame for ultra-fast, responsive feel)
      currentIdx = Math.min(currentIdx + 6, fullText.length);
      setDisplayedLength(currentIdx);

      if (currentIdx < fullText.length) {
        animFrameRef.current = requestAnimationFrame(step);
      } else {
        setIsStreaming(false);
      }
    };

    animFrameRef.current = requestAnimationFrame(step);

    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [fullText, isModel, isLatest, isAgentReply]);

  const displayedText = useMemo(() => {
    if (!isModel) return fullText;
    if (!isStreaming) return fullText;
    return fullText.slice(0, displayedLength);
  }, [fullText, displayedLength, isModel, isStreaming]);

  const handleSkipStream = () => {
    if (isStreaming) {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      setDisplayedLength(fullText.length);
      setIsStreaming(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(fullText);
      setCopied(true);
      toast.success('Pesan disalin ke clipboard');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Gagal menyalin pesan');
    }
  };

  const handlePinToBoard = () => {
    try {
      const zoom = useStore.getState().zoom || 1;
      const vpt = useStore.getState().viewportTransform || [1, 0, 0, 1, 0, 0];
      const centerX = Math.round((-vpt[4] + (typeof window !== 'undefined' ? window.innerWidth / 2 : 960)) / zoom);
      const centerY = Math.round((-vpt[5] + (typeof window !== 'undefined' ? window.innerHeight / 2 : 540)) / zoom);

      const id = `ai_note_${Date.now()}`;
      const titleSnippet = fullText.slice(0, 32).replace(/[#*`_~]/g, '').trim();

      useStore.getState().updateDomElement(id, {
        id,
        html: '<div>Catatan AI</div>',
        componentType: 'DOCUMENT_PAGE',
        config: {
          title: `📌 Catatan AI: ${titleSnippet || 'Penjelasan Ringkas'}`,
          markdown: fullText,
          model: displayModel
        },
        x: centerX,
        y: centerY,
        width: 520,
        height: 420,
        scaleX: 1,
        scaleY: 1,
        rotation: 0,
        zIndex: 20
      });

      const event = new CustomEvent('addCanvasPlaceholder', { detail: { id, x: centerX, y: centerY, width: 520, height: 420 } });
      window.dispatchEvent(event);

      toast.success('📌 Respons AI berhasil ditempel ke papan tulis!');
    } catch {
      toast.error('Gagal menempel respons ke papan');
    }
  };

  const handleSpeakToggle = () => {
    if (!('speechSynthesis' in window)) {
      toast.error('Fitur Text-to-Speech tidak didukung di browser ini.');
      return;
    }

    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
      return;
    }

    window.speechSynthesis.cancel();
    // Clean markdown symbols for cleaner TTS voice
    const cleanText = fullText
      .replace(/[*#`_~\[\]]/g, '')
      .replace(/https?:\/\/\S+/g, '')
      .trim();

    if (!cleanText) return;

    const langLocaleMap: Record<string, string> = {
      id: 'id-ID', en: 'en-US', ar: 'ar-SA', zh: 'zh-CN', fr: 'fr-FR',
      ru: 'ru-RU', es: 'es-ES', ja: 'ja-JP', ko: 'ko-KR', de: 'de-DE', pt: 'pt-BR'
    };
    const targetLocale = langLocaleMap[language] || 'id-ID';
    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.lang = targetLocale;
    utterance.rate = 1.05;

    // Pick matching language voice if available
    const voices = window.speechSynthesis.getVoices();
    const matchedVoice = voices.find(v => v.lang.toLowerCase().startsWith(language.toLowerCase()));
    if (matchedVoice) utterance.voice = matchedVoice;

    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);

    window.speechSynthesis.speak(utterance);
    setIsSpeaking(true);
  };

  if (!isModel) {
    return (
      <div ref={containerRef} className="flex flex-col items-end group w-full will-change-transform">
        <div className="flex items-center gap-1.5 mb-1 mr-1">
          <span className="text-xs font-semibold text-ink/60">{t('you', 'Anda')}</span>
          <div className="w-5 h-5 rounded-full bg-trido/10 flex items-center justify-center text-trido">
            <User size={12} />
          </div>
        </div>
        <div className="bg-trido/10 text-ink border border-trido/15 rounded-sheet rounded-tr-sm px-5 py-3.5 max-w-[88%] text-base leading-relaxed select-text">
          {fullText}
        </div>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="flex flex-col items-start group w-full will-change-transform" onClick={handleSkipStream}>
      <div className="flex items-center justify-between w-full mb-1 ml-1 px-1">
        <div className="flex items-center gap-1.5">
          <div className="w-5 h-5 rounded-md bg-trido flex items-center justify-center p-0.5 shadow-2xs">
            <svg viewBox="0 0 24 24" className="w-3 h-3" fill="none">
              <path d="M7 4.5v15l4.2-4.1 2.9 5.1 2.4-1.3-2.9-5H19L7 4.5Z" fill="#fff" stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" />
            </svg>
          </div>
          <span className="text-xs font-bold text-ink">{t('assistant', 'Asisten')}</span>
          {message.tokens && (
            <span className="text-xs font-mono text-ink/60 flex items-center gap-0.5" title={`Model: ${displayModel}`}>
              <Zap size={10} className="text-amber-500" /> {message.tokens} tok
              {message.latencyMs && ` • ${(message.latencyMs / 1000).toFixed(1)}s`}
            </span>
          )}
          {isStreaming && (
            <span className="text-xs text-emerald-600 font-semibold animate-pulse flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> realtime
            </span>
          )}
        </div>

        {/* Action icons */}
        <div className="flex items-center gap-1 opacity-70 group-hover:opacity-100 transition-opacity">
          {message.telemetryId && (
            <div className="flex items-center gap-0.5 mr-1 border-r border-ink/15 pr-1.5">
              <button
                type="button"
                onClick={async (e) => {
                  e.stopPropagation();
                  const previous = rated;
                  setRated('good');
                  try {
                    await submitLogFeedback(message.telemetryId!, 'good');
                    toast.success('Terima kasih, masukan Anda dicatat.');
                  } catch (err) {
                    // Revert optimistic state so the user can retry
                    setRated(previous);
                    toast.error('Gagal mengirim feedback. Coba lagi nanti.');
                  }
                }}
                className={`grid place-items-center size-(--hit) rounded-full transition-colors ${
                  rated === 'good' ? 'bg-emerald-100 text-emerald-700' : 'text-ink/60 hover:text-emerald-600 hover:bg-ink/5'
                }`}
                title="Jawaban bagus" aria-label="Jawaban bagus"
              >
                <ThumbsUp size={16} />
              </button>
              <button
                type="button"
                onClick={async (e) => {
                  e.stopPropagation();
                  const previous = rated;
                  setRated('bad');
                  try {
                    await submitLogFeedback(message.telemetryId!, 'bad');
                    toast.success('Terima kasih, masukan Anda dicatat.');
                  } catch (err) {
                    // Revert optimistic state so the user can retry
                    setRated(previous);
                    toast.error('Gagal mengirim feedback. Coba lagi nanti.');
                  }
                }}
                className={`grid place-items-center size-(--hit) rounded-full transition-colors ${
                  rated === 'bad' ? 'bg-rose-100 text-rose-700' : 'text-ink/60 hover:text-rose-600 hover:bg-ink/5'
                }`}
                title="Jawaban kurang tepat" aria-label="Jawaban kurang tepat"
              >
                <ThumbsDown size={16} />
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleSpeakToggle();
            }}
            title={isSpeaking ? "Hentikan bacaan" : "Bacakan"} aria-label={isSpeaking ? "Hentikan bacaan" : "Bacakan"}
            className={`grid place-items-center size-(--hit) rounded-full transition-colors ${isSpeaking ? 'bg-trido/10 text-trido' : 'text-ink/60 hover:text-ink/75 hover:bg-ink/5'}`}
          >
            {isSpeaking ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleCopy();
            }}
            title="Salin" aria-label="Salin"
            className="grid place-items-center size-(--hit) rounded-full text-ink/60 hover:text-ink/75 hover:bg-ink/5 transition-colors"
          >
            {copied ? <Check size={16} className="text-emerald-600" /> : <Copy size={16} />}
          </button>

          {/* Pin a server-AI answer to the board. Not on the greeting (nothing to pin) and not on agent
              replies (the agent already put its work on the board). */}
          {!message.agentRun && message.text !== GREETING_TEXT && fullText.trim().length > 60 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handlePinToBoard();
            }}
            title="Tempel jawaban ini ke papan"
            className="flex items-center gap-1.5 min-h-(--hit) px-3 rounded-full text-sm font-semibold bg-trido/10 hover:bg-trido text-trido hover:text-white transition-colors cursor-pointer"
          >
            <Pin size={14} className="rotate-45" />
            <span className="hidden sm:inline">Tempel ke papan</span>
          </button>
          )}
        </div>
      </div>

      <div className="bg-white text-ink border border-slate-200/80 shadow-[0_4px_24px_rgba(0,0,0,0.04)] rounded-sheet rounded-tl-sm p-4 lg:p-5 max-w-[95%] w-full overflow-hidden transition-all select-text">
        {message.agentRun && <AgentActivity run={message.agentRun} />}
        {message.agentRun?.status === 'running' && !fullText ? null : (
        <div className="chat-markdown prose prose-slate max-w-none text-base leading-relaxed">
          <ReactMarkdown
            remarkPlugins={[remarkMath, remarkGfm]}
            rehypePlugins={[rehypeKatex]}
            components={{
              h1: ({ node, ...props }) => (
                <h1 className="text-lg font-bold text-ink mt-2 mb-2 pb-1 border-b border-ink/10" {...props} />
              ),
              h2: ({ node, ...props }) => (
                <h2 className="text-base font-bold text-ink mt-2 mb-1.5" {...props} />
              ),
              h3: ({ node, ...props }) => (
                <h3 className="text-base font-bold text-ink mt-1.5 mb-1" {...props} />
              ),
              p: ({ node, ...props }) => (
                <p className="mb-2 last:mb-0 leading-relaxed text-ink/85" {...props} />
              ),
              ul: ({ node, ...props }) => (
                <ul className="list-disc list-outside pl-5 my-2 space-y-1 text-ink/85" {...props} />
              ),
              ol: ({ node, ...props }) => (
                <ol className="list-decimal list-outside pl-5 my-2 space-y-1 text-ink/85" {...props} />
              ),
              li: ({ node, ...props }) => (
                <li className="leading-relaxed" {...props} />
              ),
              blockquote: ({ node, ...props }) => (
                <blockquote className="border-l-4 border-trido/50 bg-trido/2 pl-3 py-1 my-2 italic text-ink/75 rounded-r-lg" {...props} />
              ),
              table: ({ node, ...props }) => (
                <div className="my-3 overflow-x-auto rounded-xl border border-ink/15 shadow-xs">
                  <table className="w-full text-xs text-left" {...props} />
                </div>
              ),
              thead: ({ node, ...props }) => (
                <thead className="bg-ink/3 text-ink/85 border-b border-ink/15 font-bold" {...props} />
              ),
              th: ({ node, ...props }) => (
                <th className="px-3 py-2 text-xs" {...props} />
              ),
              td: ({ node, ...props }) => (
                <td className="px-3 py-2 border-b border-ink/10 last:border-0" {...props} />
              ),
              code: ({ node, inline, className, children, ...props }: any) => {
                const isInline = inline || (!className && !String(children).includes('\n'));
                if (isInline) {
                  return (
                    <code className="bg-ink/5 text-trido-deep px-1.5 py-0.5 rounded-md font-mono text-sm font-semibold border border-slate-200/60" {...props}>
                      {children}
                    </code>
                  );
                }
                const match = /language-(\w+)/.exec(className || '');
                const lang = match ? match[1] : '';
                return (
                  <div className="my-3 rounded-2xl overflow-hidden bg-ink border border-ink/70 shadow-md">
                    <div className="flex items-center justify-between px-3.5 py-1.5 bg-slate-800/80 border-b border-slate-700/60 text-ink/60 text-xs font-mono">
                      <div className="flex items-center gap-1.5">
                        <Terminal size={12} className="text-trido/70" />
                        <span>{lang || 'code'}</span>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigator.clipboard.writeText(String(children).replace(/\n$/, ''));
                          toast.success('Kode disalin!');
                        }}
                        className="flex items-center gap-1 hover:text-white transition-colors cursor-pointer px-1.5 py-0.5 rounded bg-slate-700/60 hover:bg-ink/80 text-xs"
                      >
                        <Copy size={11} /> Salin
                      </button>
                    </div>
                    <pre className="p-3.5 overflow-x-auto text-xs font-mono text-trido/20 leading-relaxed">
                      <code className={className} {...props}>
                        {children}
                      </code>
                    </pre>
                  </div>
                );
              },
              a: ({ node, href, children, ...props }: any) => {
                const cite = typeof href === 'string' ? /^#cite-(\d+)$/.exec(href) : null;
                if (cite) {
                  const src = message.sources?.[Number(cite[1]) - 1];
                  const chip = 'no-underline align-super ml-0.5 inline-flex items-center justify-center min-w-[1.1rem] h-[1.1rem] px-1 rounded-full text-xs font-bold';
                  return src?.url
                    ? <a href={src.url} target="_blank" rel="noopener noreferrer" title={src.title} onClick={(e) => e.stopPropagation()} className={`${chip} bg-trido text-white`}>{cite[1]}</a>
                    : <span title={src?.title} className={`${chip} bg-trido/15 text-trido`}>{cite[1]}</span>;
                }
                return <a href={href} className="text-trido hover:text-trido-deep underline font-semibold" target="_blank" rel="noopener noreferrer" {...props}>{children}</a>;
              },
              strong: ({ node, ...props }) => (
                <strong className="font-bold text-ink" {...props} />
              )
            }}
          >
            {(message.sources?.length ? displayedText.replace(/\[(\d{1,2})\](?!\()/g, '[$1](#cite-$1)') : displayedText) || (isStreaming ? '▋' : '*Pesan kosong*')}
          </ReactMarkdown>
          {(isStreaming || (message.agentRun?.status === 'running' && fullText)) && (
            <span className="inline-block w-2 h-4 ml-0.5 bg-trido rounded-xs animate-pulse align-middle" />
          )}
        </div>
        )}
      </div>

      {message.sources && message.sources.length > 0 && <SourceList sources={message.sources} />}

      {message.edits && message.edits.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mt-2 max-w-[95%]" aria-label="Perubahan pada papan">
          {message.edits.map((e, i) => (
            <span key={i} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200/80 text-xs font-semibold">
              <Pencil size={10} /> {e}
            </span>
          ))}
        </div>
      )}
    </div>
  );
};
