import React, { useState, useEffect, useRef } from 'react';
import { useStore } from '../store';
import { 
  Save, HardDrive, FileJson, FilePlus, ChevronDown, Check,
  History, Settings, Sparkles, Clock, ArrowRight, CornerDownLeft, Download
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useTranslation } from '../utils/translations';
import { toast } from '../utils/toast';
import { downloadFile } from '../utils/smartExport';
import { tween } from '../design/motion';

interface SaveMenuProps {
  onExportClick: () => void;
}

export const SaveMenu: React.FC<SaveMenuProps> = ({ onExportClick }) => {
  const { t } = useTranslation();
  const { 
    currentSessionId, sessions, pages, currentPageIndex, 
    domElements, activeMindmapNodes, saveCurrentSession, 
    createNewSession, toggleHistory 
  } = useStore();
  
  const [isOpen, setIsOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);
  const [isSavedDone, setIsSavedDone] = useState(false);
  
  const menuRef = useRef<HTMLDivElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (currentSessionId) {
      const session = sessions.find(s => s.id === currentSessionId);
      if (session) {
        setTitle(session.title || 'Papan Tanpa Judul');
        setLastSavedTime(new Date(session.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      }
    } else {
      setTitle('Papan Pelajaran');
    }
  }, [currentSessionId, sessions, isOpen]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Quick save to browser local database (IndexedDB)
  const handleSaveToDb = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setIsSaving(true);
    try {
      await saveCurrentSession(title);
      setIsSaving(false);
      setIsSavedDone(true);
      const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setLastSavedTime(timeStr);
      toast.success(`Papan "${title}" berhasil disimpan di memori laptop.`);
      setTimeout(() => setIsSavedDone(false), 2500);
    } catch (err: any) {
      setIsSaving(false);
      toast.error('Gagal menyimpan ke database lokal: ' + (err.message || ''));
    }
  };

  // Download project file (.trido) directly to disk
  const handleSaveToDisk = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    try {
      const exportData = {
        app: 'trido',
        version: '1.0.0',
        exportedAt: Date.now(),
        title: title || 'Papan Proyek',
        pages: pages,
        currentPageIndex,
        domElements,
        messages: useStore.getState().messages,
        lessonPlan: useStore.getState().lessonPlan
      };

      const safeName = (title || 'papan_trido').toLowerCase().replace(/[^a-z0-9_-]/g, '_');
      downloadFile(JSON.stringify(exportData, null, 2), `${safeName}_${Date.now()}.trido.json`, 'application/json');
      toast.success(`Berkas cadangan "${safeName}.trido" berhasil disimpan ke laptop!`);
      setIsOpen(false);
    } catch (err: any) {
      toast.error('Gagal menyimpan berkas ke laptop.');
    }
  };

  const handleNewSession = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (title || currentSessionId) {
      saveCurrentSession(title).then(() => {
        createNewSession();
        setIsOpen(false);
        toast.info('Papan tulis baru telah disiapkan.');
      });
    } else {
      createNewSession();
      setIsOpen(false);
      toast.info('Papan tulis baru telah disiapkan.');
    }
  };

  return (
    <div
      className="relative font-sans"
      ref={menuRef}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && isOpen) {
          e.stopPropagation();
          setIsOpen(false);
          menuRef.current?.querySelector<HTMLElement>('button[aria-haspopup]:not([aria-hidden])')?.focus();
        }
      }}
    >
      {/* Top Bar Trigger Button */}
      <button 
        type="button"
        onClick={() => setIsOpen(!isOpen)} 
        aria-haspopup="true"
        aria-expanded={isOpen}
        aria-controls="save-menu-panel"
        className="hidden sm:flex items-center gap-2 px-4 min-h-11 py-2.5 text-sm font-semibold text-slate-700 hover:text-ink border border-slate-200/80 bg-white/80 hover:bg-white backdrop-blur rounded-full transition-all shadow-xs active:scale-95 cursor-pointer"
        title="Simpan sesi papan tulis ke penyimpanan lokal (Ctrl+S)"
      >
        <Save size={16} className={isSaving ? "animate-pulse text-trido" : isSavedDone ? "text-emerald-600" : "text-trido"} /> 
        <span className="hidden md:inline">{isSavedDone ? 'Tersimpan' : t('save', 'Simpan')}</span>
        <ChevronDown size={14} aria-hidden="true" className={`text-slate-500 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {/* Mobile view simple trigger button */}
      <button 
        type="button"
        onClick={() => setIsOpen(!isOpen)} 
        aria-haspopup="true"
        aria-expanded={isOpen}
        aria-controls="save-menu-panel"
        aria-label="Menu simpan"
        className="flex sm:hidden w-11 h-11 items-center justify-center text-slate-700 hover:text-ink border border-slate-200/80 bg-white/80 hover:bg-white backdrop-blur rounded-full transition-all shadow-xs active:scale-95 cursor-pointer"
        title="Simpan"
      >
        <Save size={18} aria-hidden="true" className="text-trido" />
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            id="save-menu-panel"
            role="group"
            aria-label="Menu simpan dan riwayat"
            initial={{ opacity: 0, y: 10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.95 }}
            transition={tween.fast}
            className="absolute right-0 top-full mt-2 w-80 bg-white rounded-sheet shadow-2xl border border-slate-200 z-50 overflow-hidden"
          >
            {/* Header: Title Editor */}
            <div className="p-4 border-b border-slate-100 bg-slate-50/70 space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor="save-menu-title" className="text-[10px] font-black uppercase tracking-wider text-slate-600">
                  Nama Papan Pembelajaran
                </label>
                {lastSavedTime && (
                  <span className="text-[10px] text-slate-500 font-mono flex items-center gap-1">
                    <Clock size={10} /> {lastSavedTime}
                  </span>
                )}
              </div>

              <div className="flex items-center bg-white border border-slate-300 rounded-xl px-3 py-1.5 focus-within:border-trido focus-within:ring-2 focus-within:ring-trido/15 transition-all">
                <input
                  ref={titleInputRef}
                  id="save-menu-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ketik judul materi papan..."
                  className="w-full text-xs font-bold text-ink outline-hidden bg-transparent"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveToDb();
                  }}
                />
              </div>
            </div>

            {/* Save Options */}
            <div className="p-2.5 space-y-1.5 text-xs">
              {/* Option 1: Save to Browser DB */}
              <button 
                type="button"
                onClick={handleSaveToDb}
                disabled={isSaving}
                className="w-full flex items-center justify-between p-2.5 min-h-11 rounded-2xl hover:bg-slate-50 border border-transparent hover:border-slate-200 transition-all cursor-pointer text-left group"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-xl bg-trido/5 text-trido flex items-center justify-center shrink-0">
                    <HardDrive size={16} />
                  </div>
                  <div>
                    <div className="font-extrabold text-ink flex items-center gap-1.5">
                      <span>Simpan ke Database Laptop</span>
                      {isSavedDone && <Check size={13} className="text-emerald-600" />}
                    </div>
                    <div className="text-[10px] text-slate-500 font-medium">
                      IndexedDB otomatis • Cepat dibuka kembali
                    </div>
                  </div>
                </div>
                <span className="text-[10px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">
                  Ctrl+S
                </span>
              </button>

              {/* Option 2: Download .trido file to local disk */}
              <button 
                type="button"
                onClick={handleSaveToDisk}
                className="w-full flex items-center justify-between p-2.5 min-h-11 rounded-2xl hover:bg-slate-50 border border-transparent hover:border-slate-200 transition-all cursor-pointer text-left group"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                    <FileJson size={16} />
                  </div>
                  <div>
                    <div className="font-extrabold text-ink">
                      Unduh Berkas Proyek (.trido)
                    </div>
                    <div className="text-[10px] text-slate-500 font-medium">
                      Simpan fisik ke Flashdisk / Dokumen guru
                    </div>
                  </div>
                </div>
              </button>

              {/* Option 3: Export Hub (PNG, PDF, SVG, Preview) */}
              <button 
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  onExportClick();
                }}
                className="w-full flex items-center justify-between p-2.5 min-h-11 rounded-2xl hover:bg-slate-50 border border-transparent hover:border-slate-200 transition-all cursor-pointer text-left group"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-xl bg-trido/5 text-trido flex items-center justify-center shrink-0">
                    <Download size={16} />
                  </div>
                  <div>
                    <div className="font-extrabold text-ink">
                      Pusat Ekspor Gambar & PDF
                    </div>
                    <div className="text-[10px] text-slate-500 font-medium">
                      PNG (1x/2x/4K), PDF A4, SVG & Pratinjau
                    </div>
                  </div>
                </div>
                <ArrowRight size={14} className="text-slate-500" />
              </button>

              <div className="h-px w-full bg-slate-100 my-1" />

              {/* Option 3: View History */}
              <button 
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  toggleHistory();
                }}
                className="w-full flex items-center justify-between p-2.5 min-h-11 rounded-2xl hover:bg-trido/4 border border-transparent hover:border-trido/20 transition-all cursor-pointer text-left text-slate-700 hover:text-trido"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                    <History size={16} />
                  </div>
                  <div>
                    <div className="font-extrabold text-ink">
                      Buka Riwayat Papan
                    </div>
                    <div className="text-[10px] text-slate-500 font-medium">
                      Tersimpan {sessions.length} sesi pembelajaran
                    </div>
                  </div>
                </div>
                <ArrowRight size={14} className="text-slate-500" />
              </button>

              {/* Option 4: New Whiteboard */}
              <button 
                type="button"
                onClick={handleNewSession}
                className="w-full flex items-center gap-3 p-2.5 min-h-11 rounded-2xl hover:bg-slate-50 border border-transparent hover:border-slate-200 transition-all cursor-pointer text-left text-slate-700 font-bold"
              >
                <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                  <FilePlus size={16} />
                </div>
                <span>Buat Papan Tulis Baru</span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default SaveMenu;
