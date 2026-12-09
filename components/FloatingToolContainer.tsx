import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, GripVertical, Maximize2, Minimize2 } from 'lucide-react';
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

export const FloatingToolContainer: React.FC<FloatingToolContainerProps> = ({ 
  title, isOpen, onClose, children, icon: Icon, 
  defaultPosition = { x: 100, y: 100 },
  width: preferredWidth = 340,
  height: preferredHeight = 500
}) => {
  // Clamp to the viewport so tools never spill off-screen on phones (no-op on desktop).
  const width = typeof window !== 'undefined' ? Math.min(preferredWidth, window.innerWidth - 24) : preferredWidth;
  const height = typeof window !== 'undefined' ? Math.min(preferredHeight, window.innerHeight - 100) : preferredHeight;
  // On wide screens start clear of the sidebar (it ends near 276 px), not on top of it.
  const minLeft = typeof window !== 'undefined' && window.innerWidth >= 1024 ? 296 : 16;
  const safeLeft = typeof window !== 'undefined' ? Math.min(Math.max(minLeft, defaultPosition.x), Math.max(16, window.innerWidth - width - 20)) : defaultPosition.x;
  const safeTop = typeof window !== 'undefined' ? Math.min(Math.max(60, defaultPosition.y), Math.max(60, window.innerHeight - height - 20)) : defaultPosition.y;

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
          style={{ 
            width, 
            maxHeight: 'calc(100dvh - 80px)',
            height,
            top: safeTop,
            left: safeLeft,
          }}
          className="fixed z-[60] bg-white rounded-sheet shadow-float border-2 border-trido/15 overflow-hidden flex flex-col pointer-events-auto"
        >
          {/* Header */}
          <div className="h-12 bg-slate-50/80 backdrop-blur-md border-b border-slate-200/80 flex items-center justify-between px-4 cursor-grab active:cursor-grabbing shrink-0 select-none">
             <div className="flex items-center gap-2.5">
                <div className="w-7 h-7 rounded-full bg-trido flex items-center justify-center text-white shadow-xs">
                   <Icon size={14} />
                </div>
                <span className="text-sm font-bold text-ink tracking-tight">{title}</span>
             </div>
             <div className="flex items-center gap-1">
                <button 
                  onClick={onClose}
                  className="w-7 h-7 flex items-center justify-center text-ink/60 hover:text-rose-600 hover:bg-rose-50 rounded-full transition-colors cursor-pointer"
                  title="Tutup"
                >
                  <X size={15} strokeWidth={2.5} />
                </button>
             </div>
          </div>

          {/* Content */}
          <div className="flex-1 overflow-y-auto overflow-x-hidden relative flex flex-col">
             {children}
          </div>

          {/* Grip Indicator */}
          <div className="absolute right-1 bottom-1 w-3.5 h-3.5 cursor-nwse-resize opacity-25 pointer-events-none">
             <svg viewBox="0 0 10 10" className="fill-slate-400">
               <path d="M10 10H8V8H10V10ZM10 6H8V4H10V6ZM6 10H4V8H6V10ZM6 6H4V4H6V6ZM10 2H8V0H10V2ZM2 10H0V8H2V10Z" />
             </svg>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
