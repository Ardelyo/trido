import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { X } from 'lucide-react';
import { Button, IconButton } from './Button';
import { tween } from '../../design/motion';

/**
 * The one way Trido shows a page on top of the board (Pengaturan, Ekspor, Panduan, Bagikan,
 * Riwayat): the whole window, the same title bar, tabs in the same place, Esc to go back.
 */
export interface ScreenTab {
  id: string;
  label: string;
  icon?: React.ReactNode;
}

interface ScreenProps {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  tabs?: ScreenTab[];
  tab?: string;
  onTab?: (id: string) => void;
  /** Buttons that belong to the whole page (Save, Import…), shown next to Close. */
  actions?: React.ReactNode;
  /** A wider column, for card grids. */
  wide?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const Screen: React.FC<ScreenProps> = ({ title, subtitle, icon, tabs, tab, onTab, actions, wide, onClose, children }) => {
  const titleId = useId();
  const root = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    root.current?.focus();

    const onKey = (e: KeyboardEvent) => {
      // A confirm dialog above this page owns the keyboard.
      if (document.querySelector('[role="alertdialog"]')) return;
      if (e.key === 'Escape' && !e.defaultPrevented) {
        // In a field, the first Esc only leaves the field: closing would drop what was typed.
        const field = (e.target as HTMLElement | null)?.closest?.('input, textarea, select') as HTMLElement | null;
        if (field) { field.blur(); root.current?.focus(); return; }
        close.current();
        return;
      }
      if (e.key !== 'Tab' || !root.current) return;
      const items = Array.from(root.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const at = document.activeElement;
      if (e.shiftKey && (at === first || at === root.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      opener?.focus?.();
    };
  }, []);

  return createPortal(
    <motion.div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={tween.fast}
      className="fixed inset-0 z-[100] flex flex-col bg-paper text-ink font-sans outline-none"
    >
      <header className="shrink-0 flex items-center gap-3 px-4 lg:px-6 py-3 bg-white border-b border-ink/10">
        {icon && <span className="hidden sm:grid place-items-center size-(--hit) shrink-0 rounded-control bg-trido text-white">{icon}</span>}
        <div className="flex-1 min-w-0">
          <h2 id={titleId} className="font-display font-extrabold text-lg leading-tight truncate">{title}</h2>
          {subtitle && <p className="text-sm text-ink/65 truncate">{subtitle}</p>}
        </div>
        {actions}
        <IconButton label="Tutup" variant="secondary" icon={<X size={18} />} onClick={onClose} />
      </header>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {tabs && (
          <div role="tablist" aria-label={title} className="shrink-0 grid grid-cols-2 sm:flex sm:flex-wrap lg:flex-nowrap lg:flex-col gap-1 p-2 lg:p-4 lg:w-60 lg:overflow-y-auto bg-white border-b lg:border-b-0 lg:border-r border-ink/10">
            {tabs.map((t) => (
              <Button
                key={t.id}
                role="tab"
                aria-selected={t.id === tab}
                variant={t.id === tab ? 'primary' : 'ghost'}
                icon={t.icon}
                onClick={() => onTab?.(t.id)}
                className="shrink-0 justify-start rounded-control"
              >
                {t.label}
              </Button>
            ))}
          </div>
        )}
        <div role={tabs ? 'tabpanel' : undefined} className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
          <div className={`w-full mx-auto p-4 lg:p-8 ${wide ? 'max-w-6xl' : 'max-w-4xl'}`}>{children}</div>
        </div>
      </div>
    </motion.div>,
    document.body,
  );
};
