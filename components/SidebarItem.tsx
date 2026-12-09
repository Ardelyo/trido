import React from 'react';
import { motion } from 'motion/react';
import { LucideIcon } from 'lucide-react';
import { spring } from '../design/motion';

interface SidebarItemProps {
  icon: LucideIcon;
  label: string;
  /** This is the screen being shown: the single filled pill in the sidebar. */
  active?: boolean;
  /** A setting that is on or off (not a screen): shows a switch, never the filled pill. */
  pressed?: boolean;
  onClick?: () => void;
}

export const SidebarItem: React.FC<SidebarItemProps> = ({ icon: Icon, label, active = false, pressed, onClick }) => {
  const isToggle = pressed !== undefined;
  return (
    <motion.button
      whileHover={{ scale: 1.025 }}
      whileTap={{ scale: 0.975 }}
      onClick={onClick}
      aria-pressed={isToggle ? pressed : undefined}
      aria-current={active ? 'page' : undefined}
      className={`relative flex items-center gap-3 w-full min-h-(--hit) px-4 rounded-full transition-colors cursor-pointer select-none ${
        active ? 'text-white font-semibold' : 'text-ink/70 hover:text-ink hover:bg-ink/5 font-medium'
      }`}
    >
      {active && (
        <motion.span
          layoutId="active-sidebar-pill"
          className="absolute inset-0 rounded-full bg-trido shadow-float"
          transition={spring.snappy}
        />
      )}
      <Icon className={`relative z-10 size-5 shrink-0 transition-colors ${active ? 'text-sun' : 'text-trido/80'}`} />
      <span className="relative z-10 text-sm flex-1 text-left">{label}</span>
      {isToggle && (
        <span
          aria-hidden
          className={`relative z-10 h-6 w-10 shrink-0 rounded-full border transition-colors ${pressed ? 'bg-trido border-trido' : 'bg-white border-ink/25'}`}
        >
          <span className={`absolute top-0.5 size-4.5 rounded-full transition-all ${pressed ? 'left-[1.1rem] bg-sun' : 'left-0.5 bg-ink/40'}`} />
        </span>
      )}
    </motion.button>
  );
};
