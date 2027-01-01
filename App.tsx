import { AiResultBar } from './components/AiResultBar';
import { PlanScreen } from './components/lesson/PlanScreen';
import { AppHeader } from './components/lesson/AppHeader';
import { LessonPanel, SectionBar, useOutline } from './components/lesson/LessonOutline';
import { useSectionFocus } from './components/lesson/useSectionFocus';
import { TeachChrome } from './components/lesson/TeachChrome';
import { LessonSummary } from './components/lesson/LessonSummary';
import { useTeaching } from './services/teaching';
import { isLessonPage, hasCards } from './services/lesson';
import { AiSuggestionChips } from './components/AiSuggestionChips';
import { isElectronEnv, getElectron } from './utils/electron';
import React, { useRef, useState, useEffect, useMemo } from 'react';
import { CanvasManager } from './components/CanvasManager';
import { ChatInterface } from './components/ChatInterface';
import { useGeminiBrain } from './hooks/useGeminiBrain';
import { FileUploadButton } from './components/FileUploadButton';
import { AttachedDocumentBadge } from './components/AttachedDocumentBadge';
import { ShareDialog } from './components/ShareDialog';
import { useScreens } from './services/screens';
import { VoiceHost } from './components/VoiceHost';
import { ExportDialog } from './components/ExportDialog';
import { ToolOverlay } from './components/ToolOverlay';
import { AssistiveDock } from './components/AssistiveDock';
import { HistoryView } from './components/HistoryView';
import { SettingsView } from './components/SettingsView';
import { QuickGuideModal } from './components/QuickGuideModal';
import { GsapInteractionEffects } from './components/GsapInteractionEffects';
import { useSocketSync } from './hooks/useSocketSync';
import { useAiStatus } from './hooks/useAiStatus';
import { motion, AnimatePresence } from 'motion/react';
import {
  Share2, Users, LayoutDashboard, Home, Square, Layers, FileText,
  Image as ImageIcon, File, History, Settings, Mic, Monitor, Share, Download, Sparkles,
  CheckCircle2, ChevronDown, ChevronRight, Keyboard, Menu,
  Clock, CheckSquare, PencilRuler, ShieldCheck, HelpCircle, User,
  MoreHorizontal, Plus, X, Check, Pencil, Send, Trash2, Archive, Database, Network, Presentation, Play
} from 'lucide-react';
import { Button, IconButton } from './components/ui/Button';
import { ChatMessageItem } from './components/ChatMessageItem';
import { Logo } from './components/landing/shared';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from './store';
import { toast } from './utils/toast';
import { getAiAuthHeaders } from './services/aiService';
import { ToastContainer } from './components/Toast';
import { useTranslation } from './utils/translations';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ProcessingStatusHud } from './components/ProcessingStatusHud';
import { useDensity } from './services/density';
import { spring } from './design/motion';
import { installAgenticBoard } from './services/agenticBoard';
import { AgentConfirmHost } from './components/AgentConfirmHost';
import { useAgentConfig, resolveAgentSetup, useDefaultAi, probeDefaultAi } from './services/agentConfig';
import { agentIsActive, deriveAiStatus, useAiStatusView } from './services/aiStatus';

const App: React.FC = () => {
  const { t } = useTranslation();
  const canvasRef = useRef<any>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const [, setReady] = useState(false);
  // One full-screen page at a time (settings, export, guide, share, history); null = the board.
  const openedScreen = useScreens((s) => s.screen);
  const openScreen = useScreens((s) => s.openScreen);
  const closeScreen = useScreens((s) => s.closeScreen);

  // Agent mode: the teacher's own key runs Trido's agent network (Settings > Agen Kelas).
  const agentCfg = useAgentConfig();
  const geminiKeyForAgents = useStore((st) => st.geminiApiKey);
  const defaultAiAvailable = useDefaultAi((st) => st.available);
  const agentSetup = useMemo(() => resolveAgentSetup(agentCfg), [agentCfg, geminiKeyForAgents, defaultAiAvailable]);
  // Ask the server whether its default AI is on; ask again when the teacher returns to the tab
  // (the server may have been starting, or the setting changed).
  useEffect(() => {
    void probeDefaultAi();
    const again = () => { if (useDefaultAi.getState().available !== true) void probeDefaultAi(true); };
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, []);

  // Expose the board to the open agentic web runtime (public/site-actions.js).
  useEffect(() => { installAgenticBoard(canvasRef); }, []);

  // Phones and small tablets: the lesson panel slides over the board.
  const [isPanelOpen, setPanelOpen] = useState(false);
  const [isWide, setWide] = useState(() => typeof window === 'undefined' || window.innerWidth >= 1024);

  const { roomId, isViewer } = useSocketSync(canvasRef);
  const loadSessions = useStore((s) => s.loadSessions);

  // Per-field subscription (shallow): the old bare useStore() re-rendered the whole App on every cursor frame.
  const {
    messages, isAiDrawerOpen, toggleAiDrawer,
    language, chatInputText, setChatInputText, lastUploadedImage,
    attachedDocument,
    userName, setUserName,
    pages, currentPageIndex, switchPage, addPage, isThinking, isActing,
    abortTask, isVoiceListening, interimInputText, activeTool
  } = useStore(useShallow((s) => ({
    messages: s.messages, isAiDrawerOpen: s.isAiDrawerOpen, toggleAiDrawer: s.toggleAiDrawer,
    language: s.language, chatInputText: s.chatInputText, setChatInputText: s.setChatInputText,
    lastUploadedImage: s.lastUploadedImage,
    attachedDocument: s.attachedDocument,
    userName: s.userName, setUserName: s.setUserName,
    pages: s.pages, currentPageIndex: s.currentPageIndex, switchPage: s.switchPage, addPage: s.addPage,
    isThinking: s.isThinking, isActing: s.isActing,
    abortTask: s.abortTask, isVoiceListening: s.isVoiceListening, interimInputText: s.interimInputText,
    activeTool: s.activeTool,
  })));

  // Desktop (.exe): announce auto-updates downloaded in the background
  useEffect(() => {
    return getElectron()?.onUpdateStatus?.(({ state, version }) => {
      toast.info(state === 'ready'
        ? `Pembaruan Trido v${version} siap dan akan terpasang saat aplikasi ditutup.`
        : `Pembaruan Trido v${version} sedang diunduh…`);
    });
  }, []);

  useEffect(() => {
    void loadSessions().then(() => useStore.getState().restoreLastBoard());
  }, []); // Only run once on mount

  useEffect(() => {
    if ((import.meta as any).env?.DEV || (typeof process !== 'undefined' && process.env.NODE_ENV === 'development')) {
      import('./utils/debugHelpers').then(({ attachDebugTools }) => attachDebugTools());
    }
  }, []);

  useEffect(() => {
    const handleResize = () => {
      setWide(window.innerWidth >= 1024);
      if (window.innerWidth >= 1024) setPanelOpen(false);
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    if (chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isThinking]);

  useEffect(() => {
    if (isAiDrawerOpen && chatEndRef.current) {
      setTimeout(() => {
        chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 100);
    }
  }, [isAiDrawerOpen]);

  const { processUserPrompt } = useGeminiBrain();

  // Rencanakan, Siapkan, Mengajar, Ringkasan: one board, four sets of controls.
  const teachPhase = useTeaching((s) => s.phase);
  const openEditor = useTeaching((s) => s.openEditor);
  const planning = teachPhase === 'rencanakan' && !isViewer;
  const teaching = teachPhase === 'mengajar' && !isViewer;
  const sections = useOutline();
  const focusedCard = useSectionFocus(sections, !isViewer);
  const lessonReady = hasCards(sections);
  const onLesson = useStore((s) => isLessonPage(sections, s.currentPageIndex));
  const lessonTopic = useStore((s) => s.lessonPlan?.topic);
  const sessionTitle = useStore((s) => s.sessions.find((x) => x.id === s.currentSessionId)?.title);
  const lessonTitle = sections.find((s) => s.lesson)?.lesson || lessonTopic || sessionTitle || sections.find((s) => s.cardId)?.title || t('whiteboard', 'Papan Tulis');

  // A prepared lesson opens with the Asisten beside it, once. A blank board stays just a board.
  const offeredAssistant = useRef(false);
  useEffect(() => {
    if (teachPhase !== 'siapkan' || isViewer || !onLesson || offeredAssistant.current) return;
    offeredAssistant.current = true;
    if (window.innerWidth >= 1200 && !useStore.getState().isAiDrawerOpen) toggleAiDrawer();
  }, [teachPhase, isViewer, onLesson]);

  // Said on the first screen: move to the board, where the answer appears.
  useEffect(() => {
    const show = () => {
      if (useTeaching.getState().phase !== 'rencanakan') return;
      openEditor();
      if (!useStore.getState().isAiDrawerOpen) toggleAiDrawer();
    };
    window.addEventListener('execute-voice-prompt', show);
    return () => window.removeEventListener('execute-voice-prompt', show);
  }, [openEditor, toggleAiDrawer]);

  const askAssistant = async (prompt: string) => {
    if (useTeaching.getState().phase === 'rencanakan') openEditor();
    if (!useStore.getState().isAiDrawerOpen) toggleAiDrawer();
    if (useStore.getState().isThinking) { setChatInputText(prompt); return; }
    useStore.getState().addMessage({ role: 'user', text: prompt });
    await processUserPrompt(prompt, canvasRef);
  };
  const aiStatus = useAiStatus();
  const [isBrowserOnline, setIsBrowserOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);

  useEffect(() => {
    const handleOnline = () => setIsBrowserOnline(true);
    const handleOffline = () => setIsBrowserOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const isWeb = typeof window !== 'undefined' &&
    !isElectronEnv() &&
    !['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname) &&
    !window.location.hostname.endsWith('.local') &&
    !['3000', '3030', '5173'].includes(window.location.port);

  const navigateToLanding = () => {
    if (typeof window !== 'undefined') {
      try {
        window.history.pushState({ tridoView: 'landing' }, '', '/');
        window.dispatchEvent(new PopStateEvent('popstate'));
      } catch {
        window.location.href = '/';
      }
    }
  };

  const pullOllamaModel = async () => {
    try {
      const res = await fetch('/api/ai/pull-model', { method: 'POST', headers: { ...getAiAuthHeaders() } });
      if (res.ok) {
        toast.info(t('downloadingBackground', 'Proses pengunduhan model dimulai di latar belakang. Silakan tunggu beberapa menit.'));
      } else {
        toast.error(t('failedDownload', 'Gagal memulai pengunduhan model.'));
      }
    } catch (e) {
      toast.error(t('failedDownload', 'Gagal memulai pengunduhan model.'));
    }
  };

  // One status for the whole app (header badge and chat drawer read the same value).
  const selectedGeminiModel = useStore((st) => st.selectedGeminiModel);
  const selectedVertexModel = useStore((st) => st.selectedVertexModel);
  const selectedOllamaModel = useStore((st) => st.selectedOllamaModel);
  const aiPreferenceForStatus = useStore((st) => st.aiPreference);
  const agentForStatus = useMemo(
    () => (agentIsActive(agentSetup, aiPreferenceForStatus, isBrowserOnline) ? agentSetup : null),
    [agentSetup, aiPreferenceForStatus, isBrowserOnline],
  );
  const statusConfig = useMemo(() => deriveAiStatus({
    server: {
      mode: aiStatus.mode,
      model: aiStatus.model,
      reason: aiStatus.reason,
      ollamaOnline: aiStatus.ollamaStatus?.online,
      ollamaHasModel: aiStatus.ollamaStatus?.hasModel,
    },
    aiPreference: aiPreferenceForStatus,
    isOnline: isBrowserOnline,
    selectedGeminiModel, selectedVertexModel, selectedOllamaModel,
    agent: agentForStatus,
  }), [aiStatus.mode, aiStatus.model, aiStatus.reason, aiStatus.ollamaStatus?.online, aiStatus.ollamaStatus?.hasModel,
    aiPreferenceForStatus, isBrowserOnline, selectedGeminiModel, selectedVertexModel, selectedOllamaModel, agentForStatus]);
  useEffect(() => { useAiStatusView.getState().set(statusConfig); }, [statusConfig]);

  const handleCanvasReady = (ref: any) => {
    canvasRef.current = ref.current;
    setReady(true);
  };

  return (
    <div className="flex flex-col h-dvh w-full overflow-hidden bg-paper font-sans text-ink selection:bg-sun selection:text-ink">

      {/* VIEWER MODE (CINEMA MODE) */}
      {isViewer ? (
        <div className="flex-1 flex flex-col min-h-0 bg-[#f8fafc] relative overflow-hidden">
          {/* Minimal Viewer Header */}
          <div className="absolute top-6 left-6 z-50 flex items-center gap-3">
              <div className="flex items-center gap-2 bg-white/90 backdrop-blur-md px-4 py-2 rounded-2xl shadow-xl shadow-slate-200/50 border border-white">
                <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shadow-[0_0_8px_rgba(16,185,129,0.5)]" />
                <span className="text-[12px] font-black text-ink tracking-tight">{t('liveSession', 'Sesi Live')} {userName}</span>
              </div>
             <div className="flex items-center gap-1 bg-trido px-3 py-2 rounded-2xl shadow-lg shadow-trido/20 text-white border border-trido/50">
                <Users size={14} />
                <span className="text-[11px] font-bold tracking-tight">{t('checkSession', 'Cek Sesi')}: {roomId}</span>
             </div>
          </div>

          {/* Clean Whiteboard Stage */}
          <main className="flex-1 flex flex-col m-2 lg:m-4 rounded-[2.5rem] bg-white shadow-2xl border border-white relative overflow-hidden group">
             <div data-board-root className="absolute inset-0 z-10">
                <CanvasManager onCanvasReady={handleCanvasReady} />
             </div>
          </main>

          {/* Minimal Branding: EXACT LANDING PAGE LOGO */}
          <div className="absolute bottom-10 right-10 opacity-30 flex items-center gap-2 pointer-events-none select-none z-50">
             <Logo />
          </div>


          <AnimatePresence>
            {!canvasRef.current && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                className="absolute inset-0 flex flex-col items-center justify-center gap-5 bg-paper z-60 p-6"
              >
                <div className="bg-white border-2 border-ink/10 rounded-sheet px-8 py-7 shadow-xl flex flex-col items-center gap-4 max-w-md w-full text-center">
                  <div className="px-4 py-2 rounded-full border border-ink/10 bg-white flex items-center gap-2">
                    <Logo />
                    <span className="px-2.5 py-0.5 rounded-full bg-sun text-ink text-[10px] font-black uppercase tracking-wider">Live</span>
                  </div>
                  <div className="text-xs font-extrabold tracking-widest text-ink uppercase">
                    {t('connectingToBoard', 'Menghubungkan ke Papan')} {userName}...
                  </div>
                  <div className="w-full h-2 bg-paper rounded-full overflow-hidden relative">
                    <motion.div
                      initial={{ left: '-40%', width: '40%' }}
                      animate={{ left: '100%', width: '45%' }}
                      transition={{ duration: 1.1, repeat: Infinity, ease: [0.22, 1, 0.36, 1] }}
                      className="absolute inset-y-0 bg-trido rounded-full"
                    />
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      ) : (
        /* TEACHER MODE (FULL SUITE) */
        <>
          {!teaching && !planning && (
            <AppHeader
              title={lessonTitle}
              lessonReady={onLesson}
              onTogglePanel={() => setPanelOpen(!isPanelOpen)}
              onLanding={isWeb ? navigateToLanding : undefined}
            />
          )}

          {planning && (
            <PlanScreen
              onRun={askAssistant}
              onBoard={openEditor}
              current={lessonReady ? { title: lessonTitle } : null}
              onResume={async (id) => { await useStore.getState().loadSessionData(id); openEditor(); }}
              onOpenSettings={() => openScreen('settings')}
              onLanding={isWeb ? navigateToLanding : undefined}
            />
          )}

          {/* Outside the section below, so what the microphone does is seen on every screen. */}
          <VoiceHost planning={planning} />

          {/* LOWER SECTION */}
          <div inert={planning} className={`flex-1 flex min-h-0 relative overflow-hidden ${teaching ? '' : 'gap-3 p-2 lg:p-3'}`}>

            {/* Modals & Overlays */}
            <GsapInteractionEffects />
            <ShareDialog isOpen={openedScreen === 'share'} onClose={closeScreen} roomId={roomId} canvasRef={canvasRef} />
            <ExportDialog isOpen={openedScreen === 'export'} onClose={closeScreen} canvasRef={canvasRef} />
            <QuickGuideModal 
              isOpen={openedScreen === 'guide'}
              onClose={closeScreen}
              onSamplePromptClick={(prompt) => {
                setChatInputText(prompt);
                openEditor();
                if (!isAiDrawerOpen) toggleAiDrawer();
              }}
            />
            <ToolOverlay />
            <AssistiveDock />

            {/* 2. LEFT: the lesson in order */}
            {!teaching && isPanelOpen && !isWide && <div onClick={() => setPanelOpen(false)} className="fixed inset-0 z-30 bg-ink/20" />}
            {!teaching && (isWide || isPanelOpen) && (
              <aside aria-label="Alur pelajaran" className={`flex shrink-0 flex-col overflow-hidden rounded-surface bg-white ${isWide ? 'w-60' : 'absolute inset-y-2 left-2 z-40 w-72 shadow-float'}`}>
                <LessonPanel onPick={() => setPanelOpen(false)} />
              </aside>
            )}

            {/* 3. CENTRE: the board, and under it the notes for the section being looked at */}
            <div className={`flex min-w-0 flex-1 flex-col ${teaching ? '' : 'gap-2'}`}>
            <main className={`@container relative flex min-h-0 flex-1 flex-col overflow-hidden bg-white ${teaching ? '' : 'rounded-surface'}`}>

               {/* Dot Grid Background */}
               <div
                 className="absolute inset-0 pointer-events-none opacity-50 z-0"
                 style={{
                   backgroundImage: 'radial-gradient(#94a3b8 1.5px, transparent 1.5px)',
                   backgroundSize: '24px 24px'
                 }}
               />

               {/* Canvas Container */}
               {/* One section on the board at a time, the same while preparing and teaching. */}
               {focusedCard && <style>{`[data-board-root] [data-widget-root]:not([data-card="${focusedCard}"]) { visibility: hidden; }`}</style>}
               <div data-board-root data-teaching={teaching || undefined} data-drawing={activeTool !== 'SELECT' || undefined} className="absolute inset-0 z-0 flex overflow-hidden">
                   <CanvasManager onCanvasReady={handleCanvasReady} />
               </div>

               {/* UI Overlay for Toolbar/Controls (mapped in ChatInterface) */}
               {canvasRef.current && (
                 <ChatInterface canvasRef={canvasRef} />
               )}

               {teaching && <TeachChrome title={lessonTitle} onAsk={askAssistant} />}
               {teachPhase === 'ringkasan' && <LessonSummary title={lessonTitle} onAsk={askAssistant} />}

               {openedScreen === 'history' && <HistoryView onClose={closeScreen} />}
               {openedScreen === 'settings' && <SettingsView onClose={closeScreen} />}

               {/* Loading State */}
               <AnimatePresence>
                 {!canvasRef.current && (
                   <motion.div
                     initial={{ opacity: 0 }}
                     animate={{ opacity: 1 }}
                     exit={{ opacity: 0 }}
                     className="absolute inset-0 flex flex-col items-center justify-center gap-5 bg-[#f8fafc]/80 backdrop-blur-sm z-10"
                   >
                     <div className="relative w-16 h-16">
                       <div className="absolute inset-0 border-4 border-trido/20 rounded-full"></div>
                       <div className="absolute inset-0 border-4 border-trido rounded-full border-t-transparent animate-spin"></div>
                     </div>
                     <div className="text-[13px] font-bold tracking-[0.2em] text-ink/75 uppercase">{t('loadingCanvas', 'Memuat Kanvas...')}</div>
                   </motion.div>
                 )}
               </AnimatePresence>
            </main>
            {!teaching && <SectionBar onAsk={askAssistant} />}
            </div>

            {/* 4. RIGHT: the Asisten, beside the board (over it on small screens and while teaching) */}
            <AnimatePresence>
              {isAiDrawerOpen && (
                <motion.aside
                  data-board-cover={isWide && !teaching ? undefined : 'right'}
                  initial={{ x: '100%', opacity: 0 }}
                  animate={{ x: 0, opacity: 1 }}
                  exit={{ x: '100%', opacity: 0 }}
                  transition={spring.smooth}
                  className={`flex flex-col overflow-hidden bg-white ${isWide && !teaching
                    ? 'w-80 xl:w-84 shrink-0 rounded-surface'
                    : `absolute right-2 z-50 w-[calc(100%-1rem)] sm:w-95 rounded-sheet border border-ink/10 shadow-float ${teaching ? 'top-4 bottom-28' : 'top-2 bottom-2'}`}`}
                >
                  {/* Header */}
                  <div className="h-16 lg:h-18 border-b border-ink/10 flex items-center justify-between px-5 font-sans bg-white/70">
                    <div className="flex items-center gap-3">
                        <span className="grid h-9 w-9 place-items-center rounded-xl bg-trido shrink-0 shadow-xs">
                          <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none">
                            <path
                              d="M7 4.5v15l4.2-4.1 2.9 5.1 2.4-1.3-2.9-5H19L7 4.5Z"
                              fill="#fff"
                              stroke="#fff"
                              strokeWidth="1.2"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </span>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-ink text-base">{t('assistant', 'Asisten')}</span>
                            <div className={`w-2 h-2 rounded-full ${statusConfig.dot}`} title={statusConfig.detail} />
                          </div>
                          <div className="text-xs text-ink/60 font-medium">
                            <span className={`inline-flex items-center gap-1 ${statusConfig.ready ? 'text-trido' : 'text-amber-800'}`}>
                              {statusConfig.mode === 'agent' && <Network size={11} />}
                              {statusConfig.text}
                            </span>
                          </div>
                        </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <IconButton
                        label={t('clearChatHistory', 'Bersihkan percakapan')}
                        onClick={() => {
                          useStore.getState().clearMessages();
                          toast.info(t('clearChatToast', 'Riwayat percakapan dibersihkan.'));
                        }}
                        icon={<Trash2 size={18} />}
                      />
                      <IconButton label={t('close', 'Tutup')} onClick={toggleAiDrawer} icon={<X size={20} />} />
                    </div>
                  </div>

                  {/* Chat Content */}
                  <div className="flex-1 overflow-y-auto px-4 py-5 space-y-4 custom-scrollbar scroll-smooth">
                    {/* Only when no AI is answering, and in plain words: the reason and one way out. */}
                    {!statusConfig.ready && (
                      <div role="status" className="p-4 rounded-surface bg-paper border border-ink/10 text-sm leading-relaxed text-ink flex flex-col gap-3">
                        <p>{statusConfig.detail}</p>
                        {statusConfig.action === 'PULL_MODEL' && <Button onClick={pullOllamaModel} className="self-start">Unduh model</Button>}
                        <Button onClick={() => openScreen('settings')} className="self-start">{language === 'id' ? 'Atur AI' : 'Set up AI'}</Button>
                      </div>
                    )}
                    {messages.length === 0 && (
                      <div className="h-full flex flex-col items-center justify-center text-center opacity-50 px-4">
                        <div className="w-16 h-16 rounded-sheet bg-ink/5 flex items-center justify-center mb-4">
                           <Sparkles size={28} className="text-ink/60" />
                        </div>
                        <p className="text-[15px] font-medium text-ink/65">{t('emptyChatPrompt', 'Tanyakan apapun atau unggah gambar untuk memulai percakapan dengan AI.')}</p>
                      </div>
                    )}
                    {messages.map((msg, i) => (
                      <motion.div
                        initial={{ opacity: 0, y: 10, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        key={msg.id ?? `msg-${i}`}
                        className="w-full"
                      >
                        <ChatMessageItem
                          message={msg}
                          isLatest={i === messages.length - 1}
                          isThinking={isThinking}
                        />
                      </motion.div>
                    ))}
                    {isThinking && messages[messages.length - 1]?.agentRun?.status !== 'running' && (
                      <div className="flex flex-col items-start w-full my-1">
                        <ProcessingStatusHud onCancel={abortTask} />
                      </div>
                    )}
                    <div ref={chatEndRef} />
                  </div>

                  {/* Input Bar */}
                  <div className="p-3 border-t border-ink/10 bg-white z-10 font-sans relative shrink-0">
                    <AttachedDocumentBadge className="mb-2" />

                    {/* Live Voice Mode Synchronization Banner inside Studio Drawer */}
                    {isVoiceListening && (
                      <div className="flex items-center justify-between gap-2 px-3.5 py-2 mb-2.5 rounded-full bg-trido text-white text-xs font-bold shadow-xs">
                        <div className="flex items-center gap-2 truncate">
                          <span className="w-2 h-2 rounded-full bg-sun animate-ping shrink-0" />
                          <span className="truncate">
                            {interimInputText
                              ? `${t('listeningTo', 'Mendengarkan')}: "${interimInputText}"`
                              : t('voiceListeningActive', 'Mode Suara Aktif — Silakan bicara...')}
                          </span>
                        </div>
                        <Button onClick={() => window.dispatchEvent(new Event('toggle-mic'))} className="shrink-0 border-0 bg-sun text-ink hover:bg-sun-soft">
                          {t('doneBtn', 'Selesai')}
                        </Button>
                      </div>
                    )}

                    {/* Result of the last AI turn: what changed + one-tap undo */}
                    <AiResultBar className="mb-2.5" />

                    {/* Contextual next-step suggestions */}
                    {!attachedDocument && !isThinking && (
                      <AiSuggestionChips
                        language={language}
                        className="mb-2.5"
                        onFill={(prompt) => setChatInputText(prompt)}
                        onSend={async (prompt) => {
                          useStore.getState().addMessage({ role: 'user', text: prompt });
                          await processUserPrompt(prompt, canvasRef);
                        }}
                      />
                    )}

                    {/* Quick Document Action Pills (Only when document is attached) */}
                    {attachedDocument && !isThinking && (
                      <div className="flex gap-2 overflow-x-auto no-scrollbar mb-2.5">
                        <Button
                          className="shrink-0 text-trido border-trido/20"
                          onClick={async () => {
                            const prompt = language === 'id'
                              ? `Tolong buatkan peta konsep (mindmap) terstruktur dan lengkap dari dokumen "${attachedDocument.name}" ini di whiteboard.`
                              : `Please create a structured and comprehensive mind map from the document "${attachedDocument.name}" on the whiteboard.`;
                            useStore.getState().addMessage({ role: 'user', text: prompt });
                            await processUserPrompt(prompt, canvasRef);
                          }}
                        >
                          <Network size={16} />
                          <span>{t('createMindmapBtn', 'Buat Peta Konsep')}</span>
                        </Button>
                        <Button
                          className="shrink-0 text-trido border-trido/20"
                          onClick={async () => {
                            const prompt = language === 'id'
                              ? `Tolong buatkan ringkasan materi akademik lengkap dari dokumen "${attachedDocument.name}" ini dan tampilkan sebagai catatan di whiteboard.`
                              : `Please create a comprehensive academic summary of the document "${attachedDocument.name}" and display it as a note on the whiteboard.`;
                            useStore.getState().addMessage({ role: 'user', text: prompt });
                            await processUserPrompt(prompt, canvasRef);
                          }}
                        >
                          <FileText size={16} />
                          <span>{t('summarizeDocBtn', 'Ringkas Materi')}</span>
                        </Button>
                        <Button
                          className="shrink-0 text-trido border-trido/20"
                          onClick={async () => {
                            const prompt = language === 'id'
                              ? `Tolong buatkan 5 soal kuis evaluasi pemahaman siswa berdasarkan isi dokumen "${attachedDocument.name}" ini.`
                              : `Please create a 5-question student comprehension quiz based on the document "${attachedDocument.name}".`;
                            useStore.getState().addMessage({ role: 'user', text: prompt });
                            await processUserPrompt(prompt, canvasRef);
                          }}
                        >
                          <HelpCircle size={16} />
                          <span>{t('createQuizBtn', 'Buat Kuis Interaktif')}</span>
                        </Button>
                      </div>
                    )}

                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (isThinking) return;
                        if (!chatInputText.trim() && !attachedDocument && !lastUploadedImage) return;
                        const defaultText = attachedDocument
                          ? (attachedDocument.category === 'image'
                              ? t('pleaseAnalyzeImage', 'Tolong analisa gambar ini.')
                              : t('pleaseAnalyzeDocument', 'Tolong analisa dokumen ini dan jelaskan poin-poin pentingnya di whiteboard.'))
                          : (lastUploadedImage ? t('pleaseAnalyzeImage', 'Tolong analisa gambar ini.') : '');
                        const text = chatInputText.trim() || defaultText;
                        setChatInputText('');
                        useStore.getState().addMessage({ role: 'user', text });
                        await processUserPrompt(text, canvasRef);
                      }}
                      className="flex items-end gap-1 w-full border border-ink/15 rounded-sheet p-1.5 bg-white focus-within:ring-2 focus-within:ring-sun focus-within:border-trido transition-colors"
                    >
                        <div className="flex items-center">
                          <FileUploadButton
                            className="grid place-items-center size-(--hit) rounded-full text-ink/65 hover:text-trido hover:bg-trido/5 transition-colors"
                            icon={<Plus size={20} />}
                            title={t('uploadFileOrImage', 'Unggah file / dokumen / gambar')}
                            disabled={isThinking}
                          />
                          <IconButton
                            label={isVoiceListening ? 'Hentikan & Kirim Suara' : t('switchToVoice', 'Bicara dengan Suara (Sinkron dengan Smartboard)')}
                            pressed={isVoiceListening}
                            disabled={isThinking}
                            onClick={() => window.dispatchEvent(new Event('toggle-mic'))}
                            className={isVoiceListening ? 'bg-rose-600 text-white hover:bg-rose-700 hover:text-white' : 'text-ink/65'}
                            icon={<Mic size={20} />}
                          />
                        </div>
                        <textarea
                          value={chatInputText}
                          onChange={(e) => {
                            setChatInputText(e.target.value);
                            e.target.style.height = 'auto';
                            e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              e.currentTarget.form?.requestSubmit();
                            }
                          }}
                          rows={1}
                          disabled={isThinking}
                          placeholder={isThinking 
                            ? 'Trido sedang bekerja…' 
                            : (attachedDocument 
                                ? (attachedDocument.category === 'pdf' 
                                    ? 'Tanya tentang PDF ini...' 
                                    : 'Tanya tentang dokumen ini...') 
                                : t('askSomething', 'Tanya sesuatu atau masukkan instruksi lengkap...'))}
                          className="flex-1 w-full bg-transparent border-none outline-none text-base text-ink placeholder-ink/60 px-2 py-[calc((var(--hit)-1.625rem)/2)] resize-none placeholder:truncate max-h-40 min-h-(--hit) leading-relaxed disabled:opacity-50 disabled:cursor-not-allowed overflow-y-auto"
                        />
                         <div>
                           {isThinking ? (
                             <IconButton
                               label="Hentikan"
                               onClick={abortTask}
                               icon={<Square size={16} className="fill-current" />}
                               className="bg-ink text-white hover:bg-ink/85 hover:text-white"
                             />
                           ) : (
                           <IconButton
                             type="submit"
                             variant="primary"
                             label={language === 'id' ? 'Kirim' : 'Send'}
                             disabled={!chatInputText.trim() && !attachedDocument && !lastUploadedImage}
                             icon={<Send size={18} />}
                           />
                           )}
                         </div>
                    </form>
                  </div>
                </motion.aside>
              )}
            </AnimatePresence>
          </div>
        </>
      )}
    </div>
  );
};

const Layout: React.FC = () => {
  return (
    <ErrorBoundary>
      <App />
      <ToastContainer />
      <AgentConfirmHost />
    </ErrorBoundary>
  );
};

export default Layout;
