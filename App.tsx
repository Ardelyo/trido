import { AiResultBar } from './components/AiResultBar';
import { BoardWelcome } from './components/BoardWelcome';
import { Stepper } from './components/lesson/Stepper';
import { LessonOutline, useOutline } from './components/lesson/LessonOutline';
import { TeachChrome } from './components/lesson/TeachChrome';
import { LessonSummary } from './components/lesson/LessonSummary';
import { useTeaching } from './services/teaching';
import { hasCards } from './services/lesson';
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
import { SaveMenu } from './components/SaveMenu';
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
import { SidebarItem } from './components/SidebarItem';
import { AiStatusBadge } from './components/AiStatusBadge';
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
  const [isEditingName, setIsEditingName] = useState(false);
  const [editNameValue, setEditNameValue] = useState('');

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

  // Responsive sidebar detection
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const density = useDensity((s) => s.density);
  const toggleDensity = useDensity((s) => s.toggleDensity);
  const [isMobileLayout, setIsMobileLayout] = useState(false);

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
    loadSessions();
  }, []); // Only run once on mount

  useEffect(() => {
    if ((import.meta as any).env?.DEV || (typeof process !== 'undefined' && process.env.NODE_ENV === 'development')) {
      import('./utils/debugHelpers').then(({ attachDebugTools }) => attachDebugTools());
    }
  }, []);

  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth < 1024;
      setIsMobileLayout(mobile);
      if (mobile) {
        setIsSidebarOpen(false);
      } else {
        setIsSidebarOpen(true);
      }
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

  // Siapkan, Mengajar, Ringkasan: one board, three sets of controls.
  const teachPhase = useTeaching((s) => s.phase);
  const lessonRunning = useTeaching((s) => s.running);
  const startTeaching = useTeaching((s) => s.start);
  const teaching = teachPhase === 'mengajar' && !isViewer;
  const sections = useOutline();
  const lessonReady = hasCards(sections);
  const lessonTopic = useStore((s) => s.lessonPlan?.topic);
  const sessionTitle = useStore((s) => s.sessions.find((x) => x.id === s.currentSessionId)?.title);
  const lessonTitle = sections.find((s) => s.lesson)?.lesson || lessonTopic || sessionTitle || sections.find((s) => s.cardId)?.title || t('whiteboard', 'Papan Tulis');
  const step = teachPhase === 'ringkasan' ? 3 : teachPhase === 'mengajar' ? 2 : lessonReady ? 1 : 0;

  const askAssistant = async (prompt: string) => {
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
          {/* 1. TOP BAR (HEADER) — leaves the screen while teaching */}
          {!teaching && <motion.header
            initial={{ y: -20, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
            className="h-16 lg:h-20 bg-white border-b border-ink/10 flex items-center justify-between px-3 sm:px-4 lg:px-6 shrink-0 z-20 relative gap-2 sm:gap-4 select-none"
          >
            {/* Left: menu and brand */}
            <div className="flex items-center gap-2 lg:gap-3 shrink-0 z-10">
              <IconButton
                label={t('menu', 'Menu')}
                variant="secondary"
                onClick={() => setIsSidebarOpen(!isSidebarOpen)}
                icon={<Menu size={20} />}
              />
              <div
                onClick={isWeb ? navigateToLanding : undefined}
                className={`flex items-center gap-2 bg-white px-3.5 py-1.5 rounded-full border border-ink/10 ${isWeb ? 'cursor-pointer hover:bg-ink/5 transition-colors' : ''}`}
                title={isWeb ? (language === 'id' ? 'Kembali ke Beranda' : 'Return to Landing Page') : undefined}
              >
                <Logo />
                <span className="hidden xl:inline ml-1 font-semibold text-sm pl-2.5 border-l border-ink/15 text-ink/70">AI Smartboard <span className="font-medium text-ink/60">Classroom</span></span>
              </div>
            </div>

            {/* Centre (xl and up): the four steps, or why no AI can answer. */}
            <div className="hidden xl:flex flex-1 items-center justify-center px-2 min-w-0">
              {statusConfig.ready || isAiDrawerOpen
                ? <Stepper current={step} />
                : <AiStatusBadge status={statusConfig} onPullModel={pullOllamaModel} onClick={() => openScreen('settings')} />}
            </div>

            {/* Right: one filled action (teach, once there is a lesson), the quiet ones, and you */}
            <div className="flex items-center justify-end gap-1.5 sm:gap-2 shrink-0 z-10">
              <Button pressed={isAiDrawerOpen} onClick={toggleAiDrawer} icon={<Sparkles size={16} />} className={isAiDrawerOpen ? 'border-trido text-trido' : ''}>
                <span className="hidden sm:inline">{t('assistant', 'Asisten')}</span>
              </Button>

              <Button variant={lessonReady ? 'primary' : 'secondary'} onClick={startTeaching} icon={<Play size={16} />} className="hidden sm:inline-flex">
                {lessonRunning ? 'Lanjut mengajar' : 'Mulai mengajar'}
              </Button>

              <Button variant="ghost" onClick={() => openScreen('share')} icon={<Share2 size={16} />} className="hidden md:inline-flex">
                {t('share', 'Bagikan')}
              </Button>

              <SaveMenu onExportClick={() => openScreen('export')} />

              <IconButton
                label={t('userMenu', 'Menu Pengguna')}
                variant="secondary"
                onClick={() => { setEditNameValue(userName); setIsEditingName(true); }}
                icon={<span className="font-semibold text-trido text-base">{userName.charAt(0).toUpperCase()}</span>}
              />
            </div>
          </motion.header>}

          {/* LOWER SECTION */}
          <div className={`flex-1 flex min-h-0 relative bg-transparent overflow-hidden ${teaching ? '' : 'p-2 lg:p-4 pt-0 gap-4'}`}>

            {/* Modals & Overlays */}
            <GsapInteractionEffects />
            <ShareDialog isOpen={openedScreen === 'share'} onClose={closeScreen} roomId={roomId} canvasRef={canvasRef} />
            <ExportDialog isOpen={openedScreen === 'export'} onClose={closeScreen} canvasRef={canvasRef} />
            <QuickGuideModal 
              isOpen={openedScreen === 'guide'}
              onClose={closeScreen}
              onSamplePromptClick={(prompt) => {
                setChatInputText(prompt);
                if (!isAiDrawerOpen) toggleAiDrawer();
              }}
            />
            <ToolOverlay />
            <AssistiveDock />
            <VoiceHost />

            {/* Mobile Sidebar Overlay */}
            <AnimatePresence>
              {isSidebarOpen && isMobileLayout && !teaching && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setIsSidebarOpen(false)}
                  className="fixed inset-0 bg-slate-900/20 backdrop-blur-sm z-30 lg:hidden"
                />
              )}
            </AnimatePresence>

            {/* 2. LEFT SIDEBAR (NAVIGATION) */}
            <AnimatePresence initial={false}>
              {isSidebarOpen && !teaching && (
                <motion.aside
                  initial={{ width: 0, opacity: 0, x: -20 }}
                  animate={{ width: '16.25rem', opacity: 1, x: 0 }}
                  exit={{ width: 0, opacity: 0, x: -20 }}
                  transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                  className="absolute lg:relative left-2 top-0 bottom-2 lg:left-0 lg:bottom-0 max-h-full bg-white/95 backdrop-blur-xl rounded-4xl flex flex-col z-40 lg:z-10 shrink-0 border border-white/80 shadow-[0_8px_30px_rgb(0,0,0,0.04)] overflow-hidden"
                >
                  <div className="w-65 h-full flex flex-col">
                    <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
                    <LessonOutline onAsk={askAssistant} onTeach={startTeaching} />
                    <nav
                      onClick={() => { if (isMobileLayout) setIsSidebarOpen(false); }}
                      className="px-4 py-5 space-y-1.5"
                    >
                      {/* 1. Whiteboard Core */}
                      <SidebarItem icon={Square} label={t('whiteboard', 'Papan Tulis')} active={openedScreen === null} onClick={closeScreen} />
                      {/* 2. History */}
                      <SidebarItem icon={Clock} label={t('history', 'Riwayat Sesi')} active={openedScreen === 'history'} onClick={() => openScreen('history')} />
                      {/* 3. Export & Import */}
                      <SidebarItem icon={Download} label={t('exportImport', 'Ekspor & Impor')} active={openedScreen === 'export'} onClick={() => openScreen('export')} />
                      {/* 4. Settings */}
                      <SidebarItem icon={Settings} label={t('settings', 'Pengaturan')} active={openedScreen === 'settings'} onClick={() => openScreen('settings')} />
                      {/* 5. Guide */}
                      <SidebarItem icon={HelpCircle} label={t('userGuide', 'Panduan Guru')} active={openedScreen === 'guide'} onClick={() => openScreen('guide')} />

                      {/* Kelas mode: bigger text and 56 px touch targets for the board used standing up. */}
                      <SidebarItem
                        icon={Presentation}
                        label="Mode Kelas"
                        pressed={density === 'kelas'}
                        onClick={toggleDensity}
                      />

                      {/* Mobile-only shortcuts for header actions hidden on small screens */}
                      <div className="sm:hidden">
                        <SidebarItem
                          icon={Share2}
                          label={t('share', 'Bagikan')}
                          active={false}
                          onClick={() => openScreen('share')}
                        />
                      </div>

                      {/* 6. Landing / About (Web Only) */}
                      {isWeb && (
                        <SidebarItem
                          icon={Home}
                          label={t('aboutHome', 'Beranda / Info')}
                          active={false}
                          onClick={navigateToLanding}
                        />
                      )}
                    </nav>
                    </div>

                    <div className="p-5 border-t border-slate-100/80 space-y-4 bg-slate-50/50">
                      <div className="flex items-center gap-3 px-2 py-2 rounded-2xl hover:bg-white hover:shadow-sm transition-all cursor-pointer group">
                        <div className="w-11 h-11 rounded-[1.1rem] shadow-sm bg-trido flex items-center justify-center text-white font-black text-lg shrink-0">
                          {userName.charAt(0).toUpperCase()}
                        </div>
                        <div className="flex-1 min-w-0">
                          {isEditingName ? (
                            <form 
                              onSubmit={(e) => { 
                                e.preventDefault(); 
                                if (editNameValue.trim()) setUserName(editNameValue); 
                                setIsEditingName(false); 
                              }}
                              className="flex items-center gap-1"
                            >
                              <input
                                autoFocus
                                value={editNameValue}
                                onChange={(e) => setEditNameValue(e.target.value)}
                                className="text-[14px] font-bold text-ink border-b border-trido/70 outline-none bg-transparent w-full"
                                onBlur={() => { if (editNameValue.trim()) setUserName(editNameValue); setIsEditingName(false); }}
                              />
                              <button type="submit" className="text-trido"><Check size={14} /></button>
                            </form>
                          ) : (
                            <div className="flex items-center gap-1.5" onClick={() => { setEditNameValue(userName); setIsEditingName(true); }}>
                              <div className="text-[14px] font-bold text-ink truncate">{userName}</div>
                              <Pencil size={12} className="text-ink/60 opacity-0 group-hover:opacity-100 transition-opacity" />
                            </div>
                          )}
                          <div className="text-[12px] text-ink/65 font-medium">{t('classTeacher', 'Pengajar Kelas')}</div>
                        </div>
                      </div>
                    </div>
                  </div>
                </motion.aside>
              )}
            </AnimatePresence>

            {/* 3 & 4. CANVAS AREA & VERTICAL TOOLBAR */}
            <main className={`@container flex-1 min-w-0 relative h-full bg-white overflow-hidden flex flex-col ${teaching ? '' : 'rounded-sheet lg:rounded-[2.5rem] border-2 border-trido/15 shadow-float'}`}>

               {/* Dot Grid Background */}
               <div
                 className="absolute inset-0 pointer-events-none opacity-50 z-0"
                 style={{
                   backgroundImage: 'radial-gradient(#94a3b8 1.5px, transparent 1.5px)',
                   backgroundSize: '24px 24px'
                 }}
               />

               {/* Canvas Container */}
               <div data-board-root data-teaching={teaching || undefined} data-drawing={activeTool !== 'SELECT' || undefined} className={`absolute inset-0 z-0 flex overflow-hidden ${teaching ? '' : 'rounded-4xl'}`}>
                   <CanvasManager onCanvasReady={handleCanvasReady} />
               </div>

               {/* Page Navigation Indicator */}
               {!teaching && <div className="absolute top-[4.75rem] right-3 @4xl:top-auto @4xl:right-auto @4xl:bottom-6 @4xl:left-6 z-10 flex items-center gap-1.5 p-1.5 max-w-[70%] overflow-x-auto @4xl:max-w-none @4xl:overflow-visible bg-white/95 backdrop-blur-xl rounded-full shadow-lg border-2 border-trido/15">
                {pages.map((_, idx) => (
                  <button
                    key={idx}
                    disabled={isThinking || isActing}
                    onClick={() => switchPage(idx)}
                    className={`min-w-[34px] h-8 px-2.5 rounded-full text-[13px] font-black transition-all cursor-pointer ${
                      isThinking || isActing ? 'opacity-50 cursor-not-allowed' : ''
                    } ${
                      currentPageIndex === idx 
                        ? 'bg-trido text-white shadow-sm ring-2 ring-sun' 
                        : 'text-ink/65 hover:bg-ink/5 hover:text-ink'
                    }`}
                  >
                    {idx + 1}
                  </button>
                ))}
                <div className="w-px h-4 bg-ink/15 mx-1" />
                <button 
                  disabled={isThinking || isActing}
                  onClick={() => addPage()}
                  className={`w-8 h-8 flex items-center justify-center rounded-full text-ink/65 transition-all cursor-pointer ${
                    isThinking || isActing ? 'opacity-50 cursor-not-allowed' : 'hover:bg-ink/5 hover:text-trido'
                  }`}
                  title={t('addNewPage', 'Tambah Halaman Baru')}
                >
                  <Plus size={16} strokeWidth={2.5} />
                </button>
              </div>}

               {/* UI Overlay for Toolbar/Controls (mapped in ChatInterface) */}
               {canvasRef.current && (
                 <>
                 <ChatInterface canvasRef={canvasRef} />
                 {!teaching && <BoardWelcome canvasRef={canvasRef} onOpenSettings={() => openScreen('settings')} onRun={askAssistant} />}
                 </>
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

            {/* AI Assistant Sidebar (Right) */}
            <AnimatePresence>
              {isAiDrawerOpen && (
                <motion.aside
                  data-board-cover="right"
                  initial={{ x: '100%', opacity: 0 }}
                  animate={{ x: 0, opacity: 1 }}
                  exit={{ x: '100%', opacity: 0 }}
                  transition={spring.smooth}
                  className={`absolute right-4 lg:right-8 ${teaching ? 'top-4 bottom-28' : 'top-4 lg:top-8 bottom-4 lg:bottom-8'} w-[calc(100%-2rem)] sm:w-95 bg-white rounded-sheet border border-ink/10 flex flex-col z-50 shadow-float overflow-hidden`}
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
