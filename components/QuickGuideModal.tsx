import React, { useState } from 'react';
import { Accessibility, HelpCircle, LayoutGrid, Mic, Play, Wrench } from 'lucide-react';
import { useStore } from '../store';
import { Screen } from './ui/Screen';
import { Button } from './ui/Button';
import { GUIDE, type GuideSection } from './guideContent';

interface QuickGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSamplePromptClick?: (prompt: string) => void;
}

const ICONS: Record<GuideSection['id'], React.ComponentType<{ size?: number }>> = {
  mulai: Play,
  suara: Mic,
  papan: LayoutGrid,
  alat: Wrench,
  akses: Accessibility,
};

/** "Cara pakai": what a teacher wants to do, and how. No feature catalogue. */
export const QuickGuideModal: React.FC<QuickGuideModalProps> = ({ isOpen, onClose, onSamplePromptClick }) => {
  const isIndo = useStore((s) => s.language) !== 'en';
  const [tab, setTab] = useState<GuideSection['id']>('mulai');
  if (!isOpen) return null;

  const sections = GUIDE[isIndo ? 'id' : 'en'];
  const section = sections.find((s) => s.id === tab) ?? sections[0];

  return (
    <Screen
      title={isIndo ? 'Cara pakai Trido' : 'How to use Trido'}
      subtitle={isIndo ? 'Pilih yang ingin Anda lakukan' : 'Pick what you want to do'}
      icon={<HelpCircle size={20} />}
      tabs={sections.map(({ id, title }) => {
        const Icon = ICONS[id];
        return { id, label: title, icon: <Icon size={16} /> };
      })}
      tab={section.id}
      onTab={(id) => setTab(id as GuideSection['id'])}
      onClose={onClose}
    >
      <ol className="space-y-3">
        {section.steps.map((step) => (
          <li key={step.task} className="flex flex-col sm:flex-row sm:items-center gap-3 p-4 bg-white border border-ink/10 rounded-surface">
            <div className="flex-1 min-w-0">
              <h3 className="font-display font-bold text-base">{step.task}</h3>
              <p className="text-sm text-ink/75 leading-relaxed mt-0.5">{step.how}</p>
              {step.say && <p className="text-sm font-semibold text-trido mt-1.5">“{step.say}”</p>}
            </div>
            {step.tryPrompt && onSamplePromptClick && (
              <Button
                onClick={() => { onSamplePromptClick(step.tryPrompt!); onClose(); }}
                className="self-start sm:self-center"
              >
                {isIndo ? 'Coba' : 'Try it'}
              </Button>
            )}
          </li>
        ))}
      </ol>
    </Screen>
  );
};

export default QuickGuideModal;
