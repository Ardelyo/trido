import React, { useEffect, useRef, useState } from 'react';
import { Clock, Download, HelpCircle, Home, MoreHorizontal, Presentation, Settings, Share2 } from 'lucide-react';
import { useStore } from '../../store';
import { useScreens, type ScreenName } from '../../services/screens';
import { useDensity } from '../../services/density';
import { useTranslation } from '../../utils/translations';
import { SidebarItem } from '../SidebarItem';
import { IconButton } from '../ui/Button';

/** Everything that is not part of the lesson flow lives in this one menu. */
export const AppMenu: React.FC<{ onLanding?: () => void }> = ({ onLanding }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const openScreen = useScreens((s) => s.openScreen);
  const density = useDensity((s) => s.density);
  const toggleDensity = useDensity((s) => s.toggleDensity);
  const userName = useStore((s) => s.userName);
  const setUserName = useStore((s) => s.setUserName);
  const [name, setName] = useState(userName);

  useEffect(() => {
    if (!open) return;
    setName(useStore.getState().userName);
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', esc); };
  }, [open]);

  const go = (screen: ScreenName) => () => { setOpen(false); openScreen(screen); };
  const save = () => { if (name.trim()) setUserName(name.trim()); };

  return (
    <div ref={root} className="relative">
      <IconButton label={t('menu', 'Menu')} variant="secondary" aria-expanded={open} icon={<MoreHorizontal size={20} />} onClick={() => setOpen(!open)} />
      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-72 rounded-surface border border-ink/10 bg-white p-2 shadow-float">
          <nav className="space-y-0.5">
            <SidebarItem icon={Clock} label={t('history', 'Riwayat Sesi')} onClick={go('history')} />
            <SidebarItem icon={Download} label={t('exportImport', 'Ekspor & Impor')} onClick={go('export')} />
            <SidebarItem icon={Share2} label={t('share', 'Bagikan')} onClick={go('share')} />
            <SidebarItem icon={Settings} label={t('settings', 'Pengaturan')} onClick={go('settings')} />
            <SidebarItem icon={HelpCircle} label={t('userGuide', 'Panduan Guru')} onClick={go('guide')} />
            <SidebarItem icon={Presentation} label="Mode Kelas" pressed={density === 'kelas'} onClick={toggleDensity} />
            {onLanding && <SidebarItem icon={Home} label={t('aboutHome', 'Beranda / Info')} onClick={onLanding} />}
          </nav>
          <form className="mt-2 border-t border-ink/10 px-2 pt-3 pb-1" onSubmit={(e) => { e.preventDefault(); save(); setOpen(false); }}>
            <label htmlFor="teacher-name" className="block text-xs font-semibold text-ink/65">Nama guru</label>
            <input id="teacher-name" value={name} onChange={(e) => setName(e.target.value)} onBlur={save}
              className="mt-1 min-h-(--hit) w-full rounded-control border border-ink/15 px-3 text-sm text-ink outline-none focus-visible:ring-2 focus-visible:ring-sun" />
          </form>
        </div>
      )}
    </div>
  );
};
