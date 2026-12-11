import React, { useEffect, useState } from 'react';
import {
  Accessibility, ArrowLeftRight, Ear, Eraser, Hand, HelpCircle, Highlighter, LayoutGrid, ListOrdered, Menu,
  MessageSquare, Mic, Pencil, Presentation, Undo2,
} from 'lucide-react';
import { useStore } from '../store';
import { useTeaching } from '../services/teaching';
import { Screen } from './ui/Screen';
import { Button } from './ui/Button';
import { GUIDE, type GuideSection, type GuideStep } from './guideContent';

interface QuickGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSamplePromptClick?: (prompt: string) => void;
}

type Icon = React.ComponentType<{ size?: number }>;

const TAB_ICONS: Record<GuideSection['id'], Icon> = {
  alur: ListOrdered,
  ajar: Presentation,
  suara: Mic,
  papan: LayoutGrid,
  akses: Accessibility,
};

const STEP_ICONS: Record<NonNullable<GuideStep['icon']>, Icon> = {
  pen: Pencil, highlight: Highlighter, erase: Eraser, select: Hand, ask: MessageSquare,
  arrows: ArrowLeftRight, undo: Undo2, tools: LayoutGrid, voice: Ear, menu: Menu,
};

/** "Cara pakai": what a teacher wants to do, and how. No feature catalogue. */
export const QuickGuideModal: React.FC<QuickGuideModalProps> = ({ isOpen, onClose, onSamplePromptClick }) => {
  const isIndo = useStore((s) => s.language) !== 'en';
  const [tab, setTab] = useState<GuideSection['id']>('alur');

  // Opened in the middle of a class, it starts at the buttons on the screen right now.
  useEffect(() => {
    if (isOpen) setTab(useTeaching.getState().phase === 'mengajar' ? 'ajar' : 'alur');
  }, [isOpen]);

  if (!isOpen) return null;

  const sections = GUIDE[isIndo ? 'id' : 'en'];
  const section = sections.find((s) => s.id === tab) ?? sections[0];
  const List = section.ordered ? 'ol' : 'ul';

  return (
    <Screen
      title={isIndo ? 'Cara pakai Trido' : 'How to use Trido'}
      subtitle={isIndo ? 'Pilih yang ingin Anda lakukan' : 'Pick what you want to do'}
      icon={<HelpCircle size={20} />}
      tabs={sections.map(({ id, title }) => {
        const TabIcon = TAB_ICONS[id];
        return { id, label: title, icon: <TabIcon size={16} /> };
      })}
      tab={section.id}
      onTab={(id) => setTab(id as GuideSection['id'])}
      onClose={onClose}
    >
      <List className="divide-y divide-ink/10 rounded-sheet bg-white px-5 sm:px-6">
        {section.steps.map((step, i) => {
          const StepIcon = step.icon && STEP_ICONS[step.icon];
          return (
            <li key={step.task} className="flex flex-wrap items-start gap-x-4 gap-y-3 py-5 sm:flex-nowrap">
              {(StepIcon || section.ordered) && (
                <span aria-hidden className={`grid size-11 shrink-0 place-items-center rounded-full font-display text-base font-bold ${section.ordered ? 'bg-trido text-white' : 'bg-ink/5 text-ink'}`}>
                  {StepIcon ? <StepIcon size={20} /> : i + 1}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <h3 className="font-display text-base font-bold text-ink">{step.task}</h3>
                <p className="mt-0.5 max-w-[62ch] text-base leading-relaxed text-ink/75">{step.how}</p>
                {step.say && <p className="mt-1.5 text-base font-semibold text-trido">“{step.say}”</p>}
              </div>
              {step.tryPrompt && onSamplePromptClick && (
                <Button onClick={() => { onSamplePromptClick(step.tryPrompt!); onClose(); }}>{isIndo ? 'Coba' : 'Try it'}</Button>
              )}
            </li>
          );
        })}
      </List>
    </Screen>
  );
};

export default QuickGuideModal;
