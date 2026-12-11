import React from 'react';
import { ChevronLeft, ListOrdered, MessageSquare, Play, Share2 } from 'lucide-react';
import { useStore } from '../../store';
import { useScreens } from '../../services/screens';
import { useTeaching } from '../../services/teaching';
import { useTranslation } from '../../utils/translations';
import { SaveMenu } from '../SaveMenu';
import { Button, IconButton } from '../ui/Button';
import { AppMenu } from './AppMenu';
import { Stepper } from './Stepper';

interface Props {
  title: string;
  lessonReady: boolean;
  /** Phones and small tablets: show or hide the lesson panel. */
  onTogglePanel: () => void;
  onLanding?: () => void;
}

/** Siapkan: where you are on the left and middle, what to do next on the right. */
export const AppHeader: React.FC<Props> = ({ title, lessonReady, onTogglePanel, onLanding }) => {
  const { t } = useTranslation();
  const openHome = useTeaching((s) => s.openHome);
  const startTeaching = useTeaching((s) => s.start);
  const running = useTeaching((s) => s.running);
  const drawerOpen = useStore((s) => s.isAiDrawerOpen);
  const toggleDrawer = useStore((s) => s.toggleAiDrawer);

  return (
    <header className="relative z-20 flex h-16 shrink-0 items-center gap-2 border-b border-ink/10 bg-white px-3 select-none lg:px-4">
      <IconButton label="Kembali ke awal" icon={<ChevronLeft size={22} />} onClick={openHome} />
      <IconButton label="Alur pelajaran" icon={<ListOrdered size={20} />} onClick={onTogglePanel} className="lg:hidden" />
      <div className="min-w-0 flex-1 lg:flex-none lg:w-44 xl:w-52">
        <h1 className="hidden sm:block truncate font-display text-base font-bold leading-tight text-ink">{title}</h1>
        <p className="hidden sm:block truncate text-xs text-ink/65">{lessonReady ? 'Periksa, lalu ajarkan' : 'Papan bebas'}</p>
      </div>
      <div className="hidden min-w-0 flex-1 justify-center lg:flex">
        <Stepper current={1} />
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <SaveMenu onExportClick={() => useScreens.getState().openScreen('export')} />
        <IconButton label={t('share', 'Bagikan')} icon={<Share2 size={18} />} onClick={() => useScreens.getState().openScreen('share')} className="hidden sm:inline-flex" />
        <Button variant="ghost" aria-label={t('assistant', 'Asisten')} pressed={drawerOpen} icon={<MessageSquare size={18} />} onClick={toggleDrawer} className={`px-3 ${drawerOpen ? 'bg-trido/10 text-trido' : ''}`}>
          <span className="hidden xl:inline">{t('assistant', 'Asisten')}</span>
        </Button>
        <AppMenu onLanding={onLanding} />
        <Button variant={lessonReady ? 'primary' : 'secondary'} onClick={startTeaching} icon={<Play size={16} />} aria-label={running ? 'Lanjut mengajar' : 'Mulai mengajar'}>
          <span className="hidden sm:inline">{running ? 'Lanjut mengajar' : 'Mulai mengajar'}</span>
        </Button>
      </div>
    </header>
  );
};
