import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X } from 'lucide-react';
import { useTeaching } from '../services/teaching';
import { IconButton } from './ui/Button';
import { spring } from '../design/motion';

interface FloatingToolContainerProps {
  title: string;
  isOpen: boolean;
  onClose: () => void;
  children: React.ReactNode;
  icon: any;
  defaultPosition?: { x: number, y: number };
  width?: number;
  height?: number;
}

/** Room kept free for the header above and the board bar (or teaching dock) below. */
const HEADER = 76;
const BOTTOM_BAR = 128;

/**
 * Opens a tool panel low on one side, where a teacher standing at the board can reach it and where
 * it covers the least of the lesson. Later panels step inwards so none hides another completely.
 */
function placePanel(preferredWidth: number, preferredHeight: number, order: number) {
  if (typeof window === 'undefined') return { width: preferredWidth, height: preferredHeight, left: 16, top: HEADER };
  const width = Math.min(preferredWidth, window.innerWidth - 24);
  const height = Math.min(preferredHeight, window.innerHeight - HEADER - BOTTOM_BAR);
  const step = (order % 4) * 40;
  const onLeft = useTeaching.getState().phase === 'mengajar' && useTeaching.getState().swapped;
  const left = onLeft ? 16 + step : Math.max(12, window.innerWidth - width - 16 - step);
  const top = Math.max(HEADER, window.innerHeight - height - BOTTOM_BAR);
  return { width, height, left, top };
}

export const FloatingToolContainer: React.FC<FloatingToolContainerProps> = ({ 
  title, isOpen, onClose, children, icon: Icon, 
  defaultPosition = { x: 100, y: 100 },
  width: preferredWidth = 340,
  height: preferredHeight = 500
}) => {
  const { width, height, left: safeLeft, top: safeTop } = placePanel(preferredWidth, preferredHeight, Math.round(defaultPosition.x / 50));

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          drag
          dragMomentum={false}
          dragElastic={0}
          dragConstraints={{ 
            left: 10, 
            top: 50, 
            right: typeof window !== 'undefined' ? Math.max(50, window.innerWidth - width - 20) : 1000, 
            bottom: typeof window !== 'undefined' ? Math.max(50, window.innerHeight - height - 20) : 1000 
          }}
          initial={{ opacity: 0, scale: 0.92, y: 14 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.92, y: 10 }}
          transition={spring.smooth}
          style={{ width, height, top: safeTop, left: safeLeft }}
          data-tool-panel=""
          role="dialog"
          aria-label={title}
          className="fixed z-[60] flex flex-col overflow-hidden rounded-sheet border border-ink/10 bg-white shadow-float pointer-events-auto"
        >
          {/* Header: also the handle to drag it by */}
          <div className="flex shrink-0 cursor-grab items-center justify-between gap-2 border-b border-ink/10 py-1.5 pl-4 pr-1.5 select-none active:cursor-grabbing">
            <h2 className="flex min-w-0 items-center gap-2.5 font-display text-base font-bold text-ink">
              <Icon size={18} className="shrink-0 text-trido" />
              <span className="truncate">{title}</span>
            </h2>
            <IconButton label="Tutup" icon={<X size={20} />} onClick={onClose} />
          </div>

          {/* Content */}
          <div className="flex-1 overflow-y-auto overflow-x-hidden relative flex flex-col">
             {children}
          </div>

        </motion.div>
      )}
    </AnimatePresence>
  );
};
