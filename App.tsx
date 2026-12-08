import { AiResultBar } from './components/AiResultBar';
import { AiSuggestionChips } from './components/AiSuggestionChips';
import { isElectronEnv, getElectron } from './utils/electron';
import React, { useRef, useState, useEffect } from 'react';
import { CanvasManager } from './components/CanvasManager';
import { ChatInterface } from './components/ChatInterface';
import { useGeminiBrain } from './hooks/useGeminiBrain';
import { FileUploadButton } from './components/FileUploadButton';
import { AttachedDocumentBadge } from './components/AttachedDocumentBadge';
import { ShareDialog } from './components/ShareDialog';
import { ExportDialog } from './components/ExportDialog';
import { ToolOverlay } from './components/ToolOverlay';
import { AssistiveDock } from './components/AssistiveDock';
import { HistoryView } from './components/HistoryView';
import { SettingsView } from './components/SettingsView';
import { QuickGuideModal } from './components/QuickGuideModal';
import { GsapInteractionEffects } from './components/GsapInteractionEffects';
import { SaveMenu } from './components/SaveMenu';
import { useSocketSync } from './hooks/useSocketSync';
import { StudentJoinGate } from './components/student/StudentJoinGate';
import { StudentQuizPanel } from './components/student/StudentQuizPanel';
import { useAiStatus } from './hooks/useAiStatus';
import { motion, AnimatePresence } from 'motion/react';
import {
  Share2, Users, LayoutDashboard, Home, Square, Layers, FileText,
  Image as ImageIcon, File, History, Settings, Mic, Monitor, Share, Download, Sparkles,
  CheckCircle2, ChevronDown, ChevronRight, Keyboard, Menu,
  Clock, CheckSquare, PencilRuler, ShieldCheck, HelpCircle, User,
  MoreHorizontal, Plus, X, Check, Pencil, Send, Trash2, Archive, Database, Network
} from 'lucide-react';
import { SidebarItem } from './components/SidebarItem';
import { AiStatusBadge } from './components/AiStatusBadge';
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
import { spring } from './design/motion';
import { LiveAnnouncer } from './components/a11y/LiveAnnouncer';
import { AiStatusAnnouncer } from './components/a11y/AiStatusAnnouncer';
import { announce } from './components/a11y/announce';
import { useA11yLabels } from './components/a11y/labels';
import { applyA11ySettings, loadA11ySettings } from './components/a11y/a11ySettings';
import { SUPPORTED_LANGUAGES } from './utils/translations';

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const App: React.FC = () => {
  const { t } = useTranslation();
  const a11y = useA11yLabels();
  const canvasRef = useRef<any>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const chatInputRef = useRef<HTMLTextAreaElement>(null);
  const assistantButtonRef = useRef<HTMLButtonElement>(null);
  const [isEditingNameFocusKey, setNameFocusKey] = useState(0);
  const [, setReady] = useState(false);
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [isEditingName, setIsEditingName] = useState(false);
  const [editNameValue, setEditNameValue] = useState('');

  // Responsive sidebar detection
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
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
    abortTask, isVoiceListening, interimInputText
  } = useStore(useShallow((s) => ({
    messages: s.messages, isAiDrawerOpen: s.isAiDrawerOpen, toggleAiDrawer: s.toggleAiDrawer,
    language: s.language, chatInputText: s.chatInputText, setChatInputText: s.setChatInputText,
    lastUploadedImage: s.lastUploadedImage,
    attachedDocument: s.attachedDocument,
    userName: s.userName, setUserName: s.setUserName,
    pages: s.pages, currentPageIndex: s.currentPageIndex, switchPage: s.switchPage, addPage: s.addPage,
    isThinking: s.isThinking, isActing: s.isActing,
    abortTask: s.abortTask, isVoiceListening: s.isVoiceListening, interimInputText: s.interimInputText,
  })));

  // <html lang / dir> follows the UI language so screen readers pick the right voice (WCAG 3.1.1)
  useEffect(() => {
    const info = SUPPORTED_LANGUAGES.find((l) => l.code === language);
    document.documentElement.lang = language || 'id';
    document.documentElement.dir = info?.dir ?? 'ltr';
  }, [language]);

  // Voice-first: say out loud (screen reader) when the microphone turns on/off
  const voiceMounted = useRef(false);
  useEffect(() => {
    if (!voiceMounted.current) { voiceMounted.current = true; return; }
    announce(isVoiceListening ? a11y.voiceOn : a11y.voiceOff);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isVoiceListening]);

  // Persisted accessibility preferences (UI scale, high contrast); "follow system" tracks prefers-contrast live.
  useEffect(() => {
    applyA11ySettings(loadA11ySettings());
    const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-contrast: more)') : null;
    const onChange = () => applyA11ySettings(loadA11ySettings());
    mq?.addEventListener?.('change', onChange);
    return () => mq?.removeEventListener?.('change', onChange);
  }, []);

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
      chatEndRef.current.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }
  }, [messages, isThinking]);

  useEffect(() => {
    if (isAiDrawerOpen && chatEndRef.current) {
      setTimeout(() => {
        chatEndRef.current?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
      }, 100);
    }
  }, [isAiDrawerOpen]);

  // Chat drawer is a non-modal complementary region: focus the message box when it opens, return focus to the
  // "Asisten" button when it closes (only if focus was inside the drawer, so mouse users are not affected).
  const drawerWasOpen = useRef(false);
  useEffect(() => {
    if (isAiDrawerOpen) {
      drawerWasOpen.current = true;
      const timer = setTimeout(() => chatInputRef.current?.focus({ preventScroll: true }), 120);
      return () => clearTimeout(timer);
    }
    if (drawerWasOpen.current) {
      drawerWasOpen.current = false;
      const active = document.activeElement;
      if (!active || active === document.body) assistantButtonRef.current?.focus({ preventScroll: true });
    }
  }, [isAiDrawerOpen]);

  const { processUserPrompt } = useGeminiBrain();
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

  const getStatusConfig = () => {
    const storeState = useStore.getState();
    const isUsingOllama = aiStatus.mode === 'ollama' || storeState.aiPreference === 'ollama';

    // 1. Explicit Ollama mode OR browser is offline but local Ollama is ready
    if (isUsingOllama || (!isBrowserOnline && aiStatus.ollamaStatus?.online && aiStatus.ollamaStatus?.hasModel)) {
      const activeModel = storeState.selectedOllamaModel || aiStatus.ollamaStatus?.activeModel || aiStatus.model || 'trido-model:latest';
      return {
        mode: 'ollama' as const,
        text: !isBrowserOnline ? 'Mode Offline (Ollama Aktif)' : t('modeLuring', 'Mode Offline (Ollama)'),
        detail: `Ollama: ${activeModel} • Tanpa Internet & 100% Privat`,
        color: 'text-emerald-800 bg-emerald-100/90 border-emerald-300',
        dot: 'bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.5)]',
        statusColor: 'text-emerald-600',
        action: null
      };
    }

    // 2. Browser is offline and local Ollama is NOT running / ready
    if (!isBrowserOnline) {
      return {
        mode: 'unavailable' as const,
        text: t('modeOfflineWarning', 'Offline (Gunakan Opsi Ollama)'),
        detail: 'Internet terputus. Klik di sini untuk mengaktifkan opsi Ollama lokal di laptop.',
        color: 'text-amber-800 bg-amber-100/90 border-amber-300',
        dot: 'bg-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.5)] animate-pulse',
        statusColor: 'text-amber-600',
        action: 'OPEN_SETTINGS'
      };
    }

    if (aiStatus.mode === 'gemini') {
      const activeModel = storeState.selectedGeminiModel || (aiStatus.model === 'gemini-3.7-flash' ? 'gemini-3.8-flash' : aiStatus.model) || 'gemini-3.8-flash';
      return {
        mode: 'gemini' as const,
        text: t('modeCloud', 'Mode Cloud'),
        detail: `Gemini: ${activeModel}`,
        color: 'text-trido-deep bg-trido/8 border-trido/10',
        dot: 'bg-trido/50 shadow-[0_0_10px_rgba(59,130,246,0.5)]',
        statusColor: 'text-trido',
        action: null
      };
    }
    if (aiStatus.mode === 'vertex') {
      const activeModel = storeState.selectedVertexModel || (aiStatus.model === 'gemini-3.7-flash' ? 'gemini-3.8-flash' : aiStatus.model) || 'gemini-3.8-flash';
      return {
        mode: 'vertex' as const,
        text: t('modeCloudVertex', 'Mode Cloud (Vertex AI)'),
        detail: `Vertex: ${activeModel}`,
        color: 'text-purple-700 bg-purple-100/80 border-purple-200/50',
        dot: 'bg-purple-500 shadow-[0_0_10px_rgba(168,85,247,0.5)]',
        statusColor: 'text-purple-600',
        action: null
      };
    }

    // Unavailable cases
    if (aiStatus.ollamaStatus?.online && !aiStatus.ollamaStatus?.hasModel) {
      return {
        mode: 'unavailable' as const,
        text: t('localModelMissing', 'Model Lokal Hilang'),
        detail: t('localModelMissingDetail', 'Ollama aktif tapi model belum diunduh'),
        color: 'text-amber-700 bg-amber-100/80 border-amber-200/50',
        dot: 'bg-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.5)] animate-pulse',
        statusColor: 'text-amber-600',
        action: 'PULL_MODEL'
      };
    }

    return {
      mode: 'unavailable' as const,
      text: t('aiUnavailable', 'AI Tidak Tersedia'),
      detail: aiStatus.reason === 'invalid_key' ? t('invalidApiKey', 'Kunci API perlu diperiksa') : aiStatus.reason === 'missing_project' ? t('missingProject', 'Project ID Vertex belum diatur') : t('notConnected', 'Gemini/Ollama/Vertex belum terhubung'),
      color: 'text-amber-700 bg-amber-100/80 border-amber-200/50',
      dot: 'bg-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.5)]',
      statusColor: 'text-amber-600',
      action: 'OPEN_SETTINGS'
    };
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

  const statusConfig = getStatusConfig();

  const handleCanvasReady = (ref: any) => {
    canvasRef.current = ref.current;
    setReady(true);
  };

  const isHistoryOpen = useStore((s) => s.isHistoryOpen);
  const toggleHistory = useStore((s) => s.toggleHistory);

  return (
    <div className="flex flex-col h-dvh w-full overflow-hidden bg-paper font-sans text-ink selection:bg-sun selection:text-ink">
      <a
        href="#main-content"
        className="skip-link"
        onClick={(e) => {
          e.preventDefault();
          const main = document.getElementById('main-content');
          main?.focus({ preventScroll: false });
        }}
      >
        {a11y.skipToContent}
      </a>

      {/* VIEWER MODE (CINEMA MODE) */}
      {isViewer ? (
        <div className="flex-1 flex flex-col min-h-0 bg-[#f8fafc] relative overflow-hidden">
          {/* Minimal Viewer Header */}
          <div role="status" className="absolute top-6 left-6 z-50 flex items-center gap-3">
              <div className="flex items-center gap-2 bg-white/90 backdrop-blur-md px-4 py-2 rounded-2xl shadow-xl shadow-slate-200/50 border border-white">
                <div aria-hidden="true" className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shadow-[0_0_8px_rgba(16,185,129,0.5)]" />
                <span className="text-[12px] font-black text-ink tracking-tight">{t('liveSession', 'Sesi Live')} {userName}</span>
              </div>
             <div className="flex items-center gap-1 bg-trido px-3 py-2 rounded-2xl shadow-lg shadow-trido/20 text-white border border-trido/50">
                <Users size={14} aria-hidden="true" />
                <span className="text-[11px] font-bold tracking-tight">{t('checkSession', 'Cek Sesi')}: {roomId}</span>
             </div>
          </div>

          {/* Clean Whiteboard Stage */}
          <main id="main-content" tabIndex={-1} aria-label={a11y.boardLandmark} className="flex-1 flex flex-col m-2 lg:m-4 rounded-[2.5rem] bg-white shadow-2xl border border-white relative overflow-hidden group">
             <h1 className="sr-only">{a11y.appName}</h1>
             <div data-board-root className="absolute inset-0 z-10">
                <CanvasManager onCanvasReady={handleCanvasReady} />
             </div>
          </main>

          {/* Minimal Branding: EXACT LANDING PAGE LOGO */}
          <div className="absolute bottom-10 right-10 opacity-30 flex items-center gap-2 pointer-events-none select-none z-50">
             <Logo />
          </div>

          {/* Student mode: nickname gate + live quiz panel (viewer role only) */}
          <StudentJoinGate />
          <StudentQuizPanel />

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
          {/* 1. TOP BAR (HEADER) */}
          <motion.header
            initial={{ y: -20, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
            className="h-16 lg:h-20 bg-white/80 backdrop-blur-xl border-b border-ink/10 flex items-center justify-between px-3 sm:px-4 lg:px-6 shrink-0 z-20 relative gap-2 sm:gap-4 select-none shadow-xs"
          >
            <h1 className="sr-only">{a11y.appName}</h1>
            {/* Left Section: Menu & Brand */}
            <div className="flex items-center gap-2 lg:gap-3 shrink-0 z-10">
              <motion.button 
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                type="button"
                onClick={() => setIsSidebarOpen(!isSidebarOpen)} 
                aria-label={a11y.menu}
                title={a11y.menu}
                aria-expanded={isSidebarOpen}
                aria-controls="app-sidebar"
                className="w-11 h-11 rounded-full bg-white/80 hover:bg-white text-slate-700 hover:text-trido border border-slate-200/80 shadow-xs flex items-center justify-center transition-all cursor-pointer"
              >
                <Menu size={20} aria-hidden="true" />
              </motion.button>
              {/* Logo & Product Name: EXACT LANDING PAGE LOGO */}
              {React.createElement(
                isWeb ? 'button' : 'div',
                {
                  ...(isWeb ? { type: 'button', onClick: navigateToLanding, 'aria-label': a11y.back, title: a11y.back } : {}),
                  className: `flex items-center gap-2 bg-white/90 backdrop-blur-md px-3.5 py-1.5 min-h-11 rounded-full shadow-xs border border-slate-200/80 ${isWeb ? 'cursor-pointer hover:bg-white transition-all' : ''}`,
                },
                <Logo />,
                <span className="hidden xl:inline ml-1 font-semibold text-[13px] pl-2.5 border-l border-slate-300 text-slate-600" aria-hidden="true">Digital <span className="font-medium text-slate-500">Classroom</span></span>,
              )}
            </div>

            {/* Center Section: Mode Indicator (In-flow flex child, NEVER overlaps with buttons) */}
            <div className="hidden md:flex flex-1 items-center justify-center px-2 min-w-0 pointer-events-auto">
              <AiStatusBadge status={statusConfig} onPullModel={pullOllamaModel} onClick={() => setIsSettingsOpen(true)} />
            </div>

            {/* Right Section: Actions */}
            <div className="flex items-center justify-end gap-1.5 sm:gap-2 shrink-0 z-10">
              {/* Asisten Button */}
              <motion.button
                ref={assistantButtonRef}
                type="button"
                whileHover={{ scale: 1.04 }}
                whileTap={{ scale: 0.96 }}
                onClick={toggleAiDrawer}
                aria-expanded={isAiDrawerOpen}
                aria-controls="ai-drawer"
                aria-label={t('assistant', 'Asisten')}
                className={`min-h-11 flex items-center gap-2 px-3.5 sm:px-5 py-2.5 text-sm font-bold rounded-full transition-all shadow-xs cursor-pointer ${
                  isAiDrawerOpen 
                    ? 'bg-trido text-white shadow-trido/30 ring-4 ring-trido/15' 
                    : 'text-trido bg-white hover:bg-slate-50 border border-trido/25'
                }`}
              >
                <Sparkles size={16} aria-hidden="true" /> <span className="hidden sm:inline" aria-hidden="true">{t('assistant', 'Asisten')}</span>
              </motion.button>

              <motion.button 
                whileHover={{ scale: 1.04 }}
                whileTap={{ scale: 0.96 }}
                type="button"
                onClick={() => setIsShareOpen(true)} 
                aria-label={t('share', 'Bagikan')}
                aria-haspopup="dialog"
                className="hidden sm:flex min-h-11 items-center gap-1.5 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:text-ink border border-slate-200/80 bg-white/80 hover:bg-white backdrop-blur rounded-full transition-all shadow-xs cursor-pointer"
              >
                <Share2 size={16} aria-hidden="true" /> <span className="hidden lg:inline" aria-hidden="true">{t('share', 'Bagikan')}</span>
              </motion.button>

              <SaveMenu onExportClick={() => setIsExportOpen(true)} />

              {/* Panduan Penggunaan / Help Center Button */}
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                type="button"
                onClick={() => setIsGuideOpen(true)}
                aria-label={a11y.help}
                aria-haspopup="dialog"
                className="hidden sm:flex w-11 h-11 rounded-full bg-white/80 hover:bg-white border border-slate-200/80 items-center justify-center text-slate-600 hover:text-trido shadow-xs transition-all cursor-pointer"
                title={a11y.help}
              >
                <HelpCircle size={18} aria-hidden="true" />
              </motion.button>

              {/* User Avatar */}
              <motion.button 
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                type="button"
                className="w-11 h-11 rounded-full overflow-hidden border-2 border-white shadow-xs shrink-0 cursor-pointer" 
                title={a11y.userMenu} 
                aria-label={`${a11y.userMenu}: ${userName}`}
                onClick={() => { setEditNameValue(userName); setIsEditingName(true); setIsSidebarOpen(true); setNameFocusKey((k) => k + 1); }}
              >
                <div aria-hidden="true" className="w-full h-full bg-trido flex items-center justify-center text-white font-black text-sm">
                  {userName.charAt(0).toUpperCase()}
                </div>
              </motion.button>
            </div>
          </motion.header>

          {/* LOWER SECTION */}
          <div className="flex-1 flex min-h-0 relative bg-transparent p-2 lg:p-4 pt-0 gap-4 overflow-hidden">

            {/* Modals & Overlays */}
            <GsapInteractionEffects />
            <ShareDialog isOpen={isShareOpen} onClose={() => setIsShareOpen(false)} roomId={roomId} />
            <ExportDialog isOpen={isExportOpen} onClose={() => setIsExportOpen(false)} canvasRef={canvasRef} />
            <QuickGuideModal 
              isOpen={isGuideOpen} 
              onClose={() => setIsGuideOpen(false)} 
              onSamplePromptClick={(prompt) => {
                setChatInputText(prompt);
                if (!isAiDrawerOpen) toggleAiDrawer();
              }}
            />
            <ToolOverlay />
            <AssistiveDock />

            {/* Mobile Sidebar Overlay */}
            <AnimatePresence>
              {isSidebarOpen && isMobileLayout && (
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
              {isSidebarOpen && (
                <motion.aside
                  id="app-sidebar"
                  aria-label={a11y.sidebarLandmark}
                  initial={{ width: 0, opacity: 0, x: -20 }}
                  animate={{ width: 260, opacity: 1, x: 0 }}
                  exit={{ width: 0, opacity: 0, x: -20 }}
                  transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                  className="absolute lg:relative left-2 top-0 bottom-2 lg:left-0 lg:bottom-0 max-h-full bg-white/95 backdrop-blur-xl rounded-4xl flex flex-col z-40 lg:z-10 shrink-0 border border-white/80 shadow-[0_8px_30px_rgb(0,0,0,0.04)] overflow-hidden"
                >
                  <div className="w-65 h-full flex flex-col">
                    <nav
                      aria-label={a11y.navSidebar}
                      onClick={() => { if (isMobileLayout) setIsSidebarOpen(false); }}
                      className="flex-1 overflow-y-auto px-4 py-6 space-y-1.5 custom-scrollbar"
                    >
                      {/* 1. Whiteboard Core */}
                      <SidebarItem
                        icon={Square}
                        label={t('whiteboard', 'Papan Tulis')}
                        active={!isHistoryOpen && !isSettingsOpen && !isExportOpen}
                        onClick={() => {
                          if (isHistoryOpen) toggleHistory();
                          setIsSettingsOpen(false);
                          setIsExportOpen(false);
                        }}
                      />

                      {/* 2. History */}
                      <SidebarItem
                        icon={Clock}
                        label={t('history', 'Riwayat Sesi')}
                        active={isHistoryOpen}
                        onClick={() => {
                          toggleHistory();
                          setIsSettingsOpen(false);
                          setIsExportOpen(false);
                        }}
                      />

                      {/* 3. Export & Import */}
                      <SidebarItem
                        icon={Download}
                        label={t('exportImport', 'Ekspor & Impor')}
                        active={isExportOpen}
                        onClick={() => {
                          setIsExportOpen(true);
                          if (isHistoryOpen) toggleHistory();
                          setIsSettingsOpen(false);
                        }}
                      />

                      {/* 4. Settings */}
                      <SidebarItem
                        icon={Settings}
                        label={t('settings', 'Pengaturan')}
                        active={isSettingsOpen}
                        onClick={() => {
                          setIsSettingsOpen(v => !v);
                          if (isHistoryOpen) toggleHistory();
                          setIsExportOpen(false);
                          setIsGuideOpen(false);
                        }}
                      />

                      {/* 5. Guide */}
                      <SidebarItem
                        icon={HelpCircle}
                        label={t('userGuide', 'Panduan Guru')}
                        active={isGuideOpen}
                        onClick={() => {
                          setIsGuideOpen(true);
                          if (isHistoryOpen) toggleHistory();
                          setIsSettingsOpen(false);
                          setIsExportOpen(false);
                        }}
                      />

                      {/* Mobile-only shortcuts for header actions hidden on small screens */}
                      <div className="sm:hidden">
                        <SidebarItem
                          icon={Share2}
                          label={t('share', 'Bagikan')}
                          active={false}
                          onClick={() => setIsShareOpen(true)}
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

                    <div className="p-5 border-t border-slate-100/80 space-y-4 bg-slate-50/50">
                      <div className="flex items-center gap-3 px-2 py-2 rounded-2xl hover:bg-white hover:shadow-sm transition-all group">
                        <div aria-hidden="true" className="w-11 h-11 rounded-[1.1rem] shadow-sm bg-trido flex items-center justify-center text-white font-black text-lg shrink-0">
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
                                key={isEditingNameFocusKey}
                                aria-label={a11y.nameField}
                                value={editNameValue}
                                onChange={(e) => setEditNameValue(e.target.value)}
                                className="text-[14px] font-bold text-ink border-b border-trido/70 outline-none bg-transparent w-full"
                                onBlur={() => { if (editNameValue.trim()) setUserName(editNameValue); setIsEditingName(false); }}
                              />
                              <button type="submit" aria-label={a11y.saveName} title={a11y.saveName} className="text-trido min-w-11 min-h-11 flex items-center justify-center"><Check size={14} aria-hidden="true" /></button>
                            </form>
                          ) : (
                            <button
                              type="button"
                              aria-label={`${a11y.userMenu}: ${userName}`}
                              className="flex items-center gap-1.5 min-h-11 max-w-full text-left cursor-pointer"
                              onClick={() => { setEditNameValue(userName); setIsEditingName(true); }}
                            >
                              <span className="text-[14px] font-bold text-ink truncate">{userName}</span>
                              <Pencil size={12} aria-hidden="true" className="text-slate-500 opacity-60 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity shrink-0" />
                            </button>
                          )}
                          <div className="text-[12px] text-slate-500 font-medium">{t('classTeacher', 'Pengajar Kelas')}</div>
                        </div>
                      </div>
                    </div>
                  </div>
                </motion.aside>
              )}
            </AnimatePresence>

            {/* 3 & 4. CANVAS AREA & VERTICAL TOOLBAR */}
            <main id="main-content" tabIndex={-1} aria-label={a11y.boardLandmark} className="@container flex-1 min-w-0 relative h-full bg-white rounded-sheet lg:rounded-[2.5rem] border-2 border-trido/15 shadow-[0_16px_48px_rgba(10,26,58,0.08)] overflow-hidden flex flex-col">

               {/* Dot Grid Background */}
               <div
                 className="absolute inset-0 pointer-events-none opacity-50 z-0"
                 style={{
                   backgroundImage: 'radial-gradient(#94a3b8 1.5px, transparent 1.5px)',
                   backgroundSize: '24px 24px'
                 }}
               />

               {/* Canvas Container */}
               <div data-board-root className="absolute inset-0 z-0 flex rounded-4xl overflow-hidden">
                   <CanvasManager onCanvasReady={handleCanvasReady} />
               </div>

               {/* Page Navigation Indicator */}
               <div role="group" aria-label={a11y.pages} data-a11y-primary="" className="absolute top-[4.75rem] right-3 @4xl:top-auto @4xl:right-auto @4xl:bottom-6 @4xl:left-6 z-10 flex items-center gap-1.5 p-1.5 max-w-[70%] overflow-x-auto @4xl:max-w-none @4xl:overflow-visible bg-white/95 backdrop-blur-xl rounded-full shadow-lg border-2 border-trido/15">
                {pages.map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    disabled={isThinking || isActing}
                    onClick={() => switchPage(idx)}
                    aria-label={`${a11y.page} ${idx + 1}`}
                    aria-current={currentPageIndex === idx ? 'page' : undefined}
                    className={`min-w-[44px] h-11 px-2.5 rounded-full text-[13px] font-black transition-all cursor-pointer ${
                      isThinking || isActing ? 'opacity-50 cursor-not-allowed' : ''
                    } ${
                      currentPageIndex === idx 
                        ? 'bg-trido text-white shadow-sm ring-2 ring-sun' 
                        : 'text-slate-600 hover:bg-slate-100 hover:text-ink'
                    }`}
                  >
                    {idx + 1}
                  </button>
                ))}
                <div aria-hidden="true" className="w-px h-4 bg-ink/15 mx-1" />
                <button 
                  type="button"
                  disabled={isThinking || isActing}
                  onClick={() => addPage()}
                  aria-label={a11y.addPage}
                  className={`w-11 h-11 flex items-center justify-center rounded-full text-slate-600 transition-all cursor-pointer ${
                    isThinking || isActing ? 'opacity-50 cursor-not-allowed' : 'hover:bg-slate-100 hover:text-trido'
                  }`}
                  title={t('addNewPage', 'Tambah Halaman Baru')}
                >
                  <Plus size={16} strokeWidth={2.5} aria-hidden="true" />
                </button>
              </div>

               {/* UI Overlay for Toolbar/Controls (mapped in ChatInterface) */}
               {canvasRef.current && (
                 <ChatInterface canvasRef={canvasRef} />
               )}

               <AnimatePresence>
                 {isHistoryOpen && (
                   <HistoryView onClose={toggleHistory} />
                 )}
               </AnimatePresence>

               <AnimatePresence>
                 {isSettingsOpen && (
                   <SettingsView onClose={() => setIsSettingsOpen(false)} />
                 )}
               </AnimatePresence>

               {/* Loading State */}
               <AnimatePresence>
                 {!canvasRef.current && (
                   <motion.div
                     role="status"
                     initial={{ opacity: 0 }}
                     animate={{ opacity: 1 }}
                     exit={{ opacity: 0 }}
                     className="absolute inset-0 flex flex-col items-center justify-center gap-5 bg-[#f8fafc]/80 backdrop-blur-sm z-10"
                   >
                     <div className="relative w-16 h-16">
                       <div className="absolute inset-0 border-4 border-trido/20 rounded-full"></div>
                       <div className="absolute inset-0 border-4 border-trido rounded-full border-t-transparent animate-spin"></div>
                     </div>
                     <div className="text-[13px] font-bold tracking-[0.2em] text-slate-600 uppercase">{t('loadingCanvas', 'Memuat Kanvas...')}</div>
                   </motion.div>
                 )}
               </AnimatePresence>
            </main>

            {/* AI Assistant Sidebar (Right) */}
            <AnimatePresence>
              {isAiDrawerOpen && (
                <motion.aside
                  id="ai-drawer"
                  aria-label={a11y.assistantLandmark}
                  onKeyDown={(e: React.KeyboardEvent) => {
                    if (e.key === 'Escape' && !e.defaultPrevented) {
                      e.preventDefault();
                      toggleAiDrawer();
                    }
                  }}
                  initial={{ x: '100%', opacity: 0 }}
                  animate={{ x: 0, opacity: 1 }}
                  exit={{ x: '100%', opacity: 0 }}
                  transition={spring.smooth}
                  className={`absolute right-4 lg:right-8 top-4 lg:top-8 bottom-4 lg:bottom-8 w-[calc(100%-2rem)] sm:w-95 bg-white/95 backdrop-blur-2xl rounded-4xl border border-white flex flex-col z-50 shadow-[0_20px_60px_rgba(0,0,0,0.12)] overflow-hidden`}
                >
                  {/* Header */}
                  <div className="h-16 lg:h-18 border-b border-slate-100 flex items-center justify-between px-5 font-sans bg-white/70">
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
                            <h2 className="font-extrabold text-ink text-[15px]">{t('assistant', 'Asisten')}</h2>
                            <div role="img" aria-label={statusConfig.text} className={`w-2 h-2 rounded-full ${statusConfig.dot}`} title={statusConfig.text} />
                          </div>
                          <div className="text-[11px] text-slate-500 font-semibold tracking-tight">
                            {statusConfig.mode === 'ollama' ? t('modeLuring', 'Mode Offline (Ollama)') : t('modeCloud', 'Mode Cloud')}
                          </div>
                        </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          useStore.getState().clearMessages();
                          toast.info(t('clearChatToast', 'Riwayat percakapan dibersihkan.'));
                        }}
                        title={t('clearChatHistory', 'Bersihkan percakapan')}
                        aria-label={t('clearChatHistory', a11y.clearChat)}
                        className="text-slate-500 hover:text-rose-600 bg-slate-50 hover:bg-rose-50 w-11 h-11 flex items-center justify-center rounded-2xl transition-colors active:scale-95 cursor-pointer"
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                      <button type="button" onClick={toggleAiDrawer} aria-label={a11y.close} title={a11y.close} className="text-slate-500 hover:text-slate-700 bg-slate-50 hover:bg-slate-100 w-11 h-11 flex items-center justify-center rounded-2xl transition-colors active:scale-95 cursor-pointer">
                        <X size={18} strokeWidth={2.5} aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {/* Chat Content */}
                  <div
                    role="log"
                    aria-live="off"
                    aria-label={a11y.chatLog}
                    tabIndex={0}
                    className="flex-1 overflow-y-auto px-4 py-5 space-y-4 custom-scrollbar scroll-smooth"
                  >
                    {/* Reminder Pill for Demo Cloud / Trido Local Models & Personal API Key */}
                    <div className="p-3 rounded-2xl bg-paper/50 border border-ink/10 text-[11.5px] leading-relaxed text-ink flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-black text-trido flex items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-full bg-sun text-ink text-[10px] font-black uppercase">AI</span>
                          {language === 'id' ? 'Model Lokal Trido & Kunci API' : 'Trido Local Models & API Key'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setIsSettingsOpen(true)}
                          className="text-[10.5px] font-extrabold text-trido underline cursor-pointer min-h-[24px] px-1"
                        >
                          {t('settings', 'Pengaturan')} →
                        </button>
                      </div>
                      <p className="text-slate-600 font-medium">
                        {language === 'id' ? (
                          <>Server Cloud Demo (<code className="font-mono text-[10.5px]">gemma4good</code>) tidak gratis selamanya. Anda dapat mengunduh <strong>Model Lokal Trido (<code className="font-mono text-[10.5px]">trido-model:latest</code> / <code className="font-mono text-[10.5px]">trido-gemma:2b</code>)</strong> via Ollama atau memakai <strong>API Key Google AI Studio</strong> pribadi di Pengaturan.</>
                        ) : (
                          <>The Cloud Demo server (<code className="font-mono text-[10.5px]">gemma4good</code>) will not be free forever. You can download <strong>Trido Local Models (<code className="font-mono text-[10.5px]">trido-model:latest</code> / <code className="font-mono text-[10.5px]">trido-gemma:2b</code>)</strong> via Ollama or use your own <strong>Google AI Studio API Key</strong> in Settings.</>
                        )}
                      </p>
                    </div>
                    {messages.length === 0 && (
                      <div className="h-full flex flex-col items-center justify-center text-center px-4">
                        <div aria-hidden="true" className="w-16 h-16 rounded-sheet bg-slate-100 flex items-center justify-center mb-4">
                           <Sparkles size={28} className="text-slate-500" />
                        </div>
                        <p className="text-[15px] font-medium text-slate-600">{t('emptyChatPrompt', 'Tanyakan apapun atau unggah gambar untuk memulai percakapan dengan AI.')}</p>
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
                    {isThinking && (
                      <div className="flex flex-col items-start w-full my-1">
                        <ProcessingStatusHud onCancel={abortTask} />
                      </div>
                    )}
                    <div ref={chatEndRef} />
                  </div>

                  {/* Input Bar */}
                  <div className="p-4 lg:p-5 border-t border-slate-100 bg-white/90 backdrop-blur-xl shadow-[0_-10px_40px_rgba(0,0,0,0.03)] z-10 font-sans relative shrink-0">
                    <AttachedDocumentBadge className="mb-2" />

                    {/* Live Voice Mode Synchronization Banner inside Studio Drawer */}
                    {isVoiceListening && (
                      <div role="status" className="flex items-center justify-between gap-2 px-3.5 py-2 mb-2.5 rounded-full bg-trido text-white text-xs font-bold shadow-xs">
                        <div className="flex items-center gap-2 truncate">
                          <span className="w-2 h-2 rounded-full bg-sun animate-ping shrink-0" />
                          <span className="truncate">
                            {interimInputText
                              ? `${t('listeningTo', 'Mendengarkan')}: "${interimInputText}"`
                              : t('voiceListeningActive', 'Mode Suara Aktif — Silakan bicara...')}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => window.dispatchEvent(new Event('toggle-mic'))}
                          className="px-3 min-h-[32px] rounded-full bg-sun text-ink text-[11px] font-black shrink-0 cursor-pointer"
                        >
                          {t('doneBtn', 'Selesai')}
                        </button>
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
                      <div className="flex flex-wrap gap-1.5 mb-2.5">
                        <button
                          type="button"
                          onClick={async () => {
                            const prompt = language === 'id'
                              ? `Tolong buatkan peta konsep (mindmap) terstruktur dan lengkap dari dokumen "${attachedDocument.name}" ini di whiteboard.`
                              : `Please create a structured and comprehensive mind map from the document "${attachedDocument.name}" on the whiteboard.`;
                            useStore.getState().addMessage({ role: 'user', text: prompt });
                            await processUserPrompt(prompt, canvasRef);
                          }}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-trido/5 hover:bg-trido/10 text-trido border border-trido/16 text-xs font-bold transition-all cursor-pointer active:scale-95 shadow-2xs"
                        >
                          <Network size={12} />
                          <span>{t('createMindmapBtn', '🌳 Buat Peta Konsep')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const prompt = language === 'id'
                              ? `Tolong buatkan ringkasan materi akademik lengkap dari dokumen "${attachedDocument.name}" ini dan tampilkan sebagai catatan di whiteboard.`
                              : `Please create a comprehensive academic summary of the document "${attachedDocument.name}" and display it as a note on the whiteboard.`;
                            useStore.getState().addMessage({ role: 'user', text: prompt });
                            await processUserPrompt(prompt, canvasRef);
                          }}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-trido/5 hover:bg-trido/10 text-trido-deep border border-trido/16 text-xs font-bold transition-all cursor-pointer active:scale-95 shadow-2xs"
                        >
                          <FileText size={12} />
                          <span>{t('summarizeDocBtn', '📝 Ringkas Materi')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const prompt = language === 'id'
                              ? `Tolong buatkan 5 soal kuis evaluasi pemahaman siswa berdasarkan isi dokumen "${attachedDocument.name}" ini.`
                              : `Please create a 5-question student comprehension quiz based on the document "${attachedDocument.name}".`;
                            useStore.getState().addMessage({ role: 'user', text: prompt });
                            await processUserPrompt(prompt, canvasRef);
                          }}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200/80 text-xs font-bold transition-all cursor-pointer active:scale-95 shadow-2xs"
                        >
                          <HelpCircle size={12} />
                          <span>{t('createQuizBtn', '❓ Buat Kuis Interaktif')}</span>
                        </button>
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
                      className="flex items-end gap-2 w-full border-[1.5px] border-slate-200 rounded-sheet p-1.5 bg-slate-50/50 focus-within:bg-white focus-within:ring-4 focus-within:ring-trido/50/10 focus-within:border-trido/70 transition-all shadow-inner"
                    >
                        <div className="flex items-center pb-0.5">
                          <FileUploadButton
                            className="text-slate-500 hover:text-trido transition-colors p-2.5 rounded-[1.1rem] hover:bg-trido/5 ml-0.5 active:scale-95 min-w-11 min-h-11 flex items-center justify-center"
                            icon={<Plus size={20} aria-hidden="true" />}
                            title={t('uploadFileOrImage', 'Unggah file / dokumen / gambar')}
                            disabled={isThinking}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              window.dispatchEvent(new Event('toggle-mic'));
                            }}
                            disabled={isThinking}
                            aria-pressed={isVoiceListening}
                            aria-label={isVoiceListening ? a11y.micStop : a11y.micStart}
                            className={`transition-all p-2.5 min-w-11 min-h-11 flex items-center justify-center rounded-full active:scale-95 cursor-pointer ${
                              isVoiceListening
                                ? 'bg-red-600 text-white animate-pulse shadow-sm'
                                : 'text-slate-500 hover:text-trido hover:bg-trido/5'
                            } ${isThinking ? 'opacity-40 pointer-events-none' : ''}`}
                            title={isVoiceListening ? 'Hentikan & Kirim Suara' : t('switchToVoice', 'Bicara dengan Suara (Sinkron dengan Smartboard)')}
                          >
                            <Mic size={20} aria-hidden="true" />
                          </button>
                        </div>
                        <textarea
                          ref={chatInputRef}
                          aria-label={a11y.chatInput}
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
                            ? t('tridoIsThinking', 'Trido sedang berpikir...') 
                            : (attachedDocument 
                                ? (attachedDocument.category === 'pdf' 
                                    ? 'Tanya tentang PDF ini...' 
                                    : 'Tanya tentang dokumen ini...') 
                                : t('askSomething', 'Tanya sesuatu atau masukkan instruksi lengkap...'))}
                          className="flex-1 w-full bg-transparent border-none outline-none text-[14.5px] font-semibold text-ink placeholder-slate-500 px-2 py-2 resize-none max-h-40 min-h-[38px] leading-relaxed disabled:opacity-50 disabled:cursor-not-allowed overflow-y-auto"
                        />
                         <div className="pb-0.5">
                           <button
                             type="submit"
                             aria-label={a11y.send}
                             title={a11y.send}
                             disabled={isThinking || (!chatInputText.trim() && !attachedDocument && !lastUploadedImage)}
                             className={`p-3 min-w-11 min-h-11 flex items-center justify-center rounded-[1.2rem] transition-all duration-200 mr-0.5 ${isThinking ? 'bg-slate-100 text-slate-400 scale-95 pointer-events-none opacity-50' : (chatInputText.trim() || attachedDocument || lastUploadedImage ? 'bg-trido text-white shadow-lg shadow-trido/30 active:scale-90 scale-100' : 'bg-slate-100 text-slate-400 scale-95 pointer-events-none')}`}
                           >
                             <Send size={18} aria-hidden="true" />
                           </button>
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
      <LiveAnnouncer />
      <AiStatusAnnouncer />
    </ErrorBoundary>
  );
};

export default Layout;
