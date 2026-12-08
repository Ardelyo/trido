import React, { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { useFocusTrap } from './useFocusTrap';
import { spring, tween } from '../../design/motion';

interface DialogPanelProps {
  onClose: () => void;
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  className: string;
  initialFocus?: string;
  role?: 'dialog' | 'alertdialog';
  children: React.ReactNode;
}

/** The dialog surface itself: role, aria-modal, labelling, focus trap + restore, Escape. */
const DialogPanel: React.FC<DialogPanelProps> = ({
  onClose, label, labelledBy, describedBy, className, initialFocus, role = 'dialog', children,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, true, { onEscape: onClose, initialFocus });
  return (
    <motion.div
      ref={ref}
      role={role}
      aria-modal="true"
      aria-label={label}
      aria-labelledby={label ? undefined : labelledBy}
      aria-describedby={describedBy}
      tabIndex={-1}
      initial={{ opacity: 0, scale: 0.9, y: 16 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.94, y: 8 }}
      transition={spring.snappy}
      className={className}
    >
      {children}
    </motion.div>
  );
};

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  /** Accessible name when the dialog has no visible heading. */
  label?: string;
  /** id of the visible heading (preferred). Use `useId()` and put the id on the title element. */
  labelledBy?: string;
  describedBy?: string;
  role?: 'dialog' | 'alertdialog';
  /** CSS selector inside the dialog for the first focus target (default: first focusable control). */
  initialFocus?: string;
  /** Close when the backdrop is clicked (default true). */
  dismissOnBackdrop?: boolean;
  zIndex?: number;
  /** Class names for the dialog panel (positioning is handled by the wrapper). */
  panelClassName?: string;
  children: React.ReactNode;
}

/**
 * Shared accessible modal: backdrop + centred panel with `role="dialog" aria-modal`, labelled, focus moved in on
 * open and restored on close, Tab trapped, Escape closes. Mount-on-open via AnimatePresence.
 */
export const Modal: React.FC<ModalProps> = ({
  open, onClose, label, labelledBy, describedBy, role, initialFocus,
  dismissOnBackdrop = true, zIndex = 150, panelClassName = '', children,
}) => {
  const modal = (
  <AnimatePresence>
    {open && (
      <div className="fixed inset-0 flex items-center justify-center p-4 pointer-events-auto font-sans" style={{ zIndex }}>
        <motion.div
          aria-hidden="true"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={tween.fast}
          className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs"
          onClick={dismissOnBackdrop ? onClose : undefined}
        />
        <DialogPanel
          onClose={onClose}
          label={label}
          labelledBy={labelledBy}
          describedBy={describedBy}
          role={role}
          initialFocus={initialFocus}
          className={`relative ${panelClassName}`}
        >
          {children}
        </DialogPanel>
      </div>
    )}
  </AnimatePresence>
  );
  // Portal to <body>: a dialog opened from inside a transformed / z-indexed / pointer-events-none ancestor
  // must still cover the whole app and receive input.
  return typeof document === 'undefined' ? modal : createPortal(modal, document.body);
};

/** Stable ids for a dialog's title / description. */
export const useDialogIds = () => {
  const base = useId();
  return { titleId: `${base}-title`, descId: `${base}-desc` };
};

/**
 * For bespoke dialogs that keep their own markup: spread `props` on the dialog panel (a `motion.div` or `div`)
 * and attach `ref`. Gives role/aria-modal/labelling plus focus-in, Tab trap, Escape and focus restore.
 *
 *   const { ref, props } = useDialog({ open, onClose, labelledBy: titleId });
 *   <motion.div ref={ref} {...props}>
 */
export const useDialog = ({
  open, onClose, labelledBy, label, describedBy, initialFocus, role = 'dialog',
}: {
  open: boolean;
  onClose: () => void;
  labelledBy?: string;
  label?: string;
  describedBy?: string;
  initialFocus?: string;
  role?: 'dialog' | 'alertdialog';
}) => {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, open, { onEscape: onClose, initialFocus });
  return {
    ref,
    props: {
      role,
      'aria-modal': true as const,
      'aria-label': label,
      'aria-labelledby': label ? undefined : labelledBy,
      'aria-describedby': describedBy,
      tabIndex: -1,
    },
  };
};
