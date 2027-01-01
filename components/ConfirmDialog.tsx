import React, { useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { AlertTriangle, HelpCircle } from 'lucide-react';
import { useTranslation } from '../utils/translations';
import { spring, tween } from '../design/motion';
import { listenForDialog } from '../services/voiceUi';

interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  message: string;
  onConfirm: () => void;
  onCancel: () => void;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmVariant?: 'danger' | 'primary';
  /** Optional label/value rows shown under the message. */
  details?: Array<[string, string]>;
  /** Optional third button (for example "always allow"). */
  alwaysLabel?: string;
  onAlways?: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen, title, message,
  onConfirm, onCancel,
  confirmLabel,
  cancelLabel,
  confirmVariant = 'danger',
  details,
  alwaysLabel,
  onAlways,
}) => {
  const { t } = useTranslation();
  const resolvedConfirm = confirmLabel || t('confirm', 'Konfirmasi');
  const resolvedCancel = cancelLabel || t('cancel', 'Batal');

  // Newest handlers for the voice and keyboard answers, without re-registering on every render.
  const answers = useRef({ onConfirm, onCancel });
  answers.current = { onConfirm, onCancel };
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isOpen) return;
    const before = document.activeElement as HTMLElement | null;
    const buttons = () => Array.from(box.current?.querySelectorAll('button') ?? []);
    // Focus starts on the safe answer.
    buttons()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); answers.current.onCancel(); return; }
      if (e.key !== 'Tab') return;
      const all = buttons();
      if (!all.length) return;
      e.preventDefault();
      const at = all.indexOf(document.activeElement as HTMLButtonElement);
      all[(at + (e.shiftKey ? all.length - 1 : 1)) % all.length].focus();
    };
    window.addEventListener('keydown', onKey, true);
    const stop = listenForDialog({ yes: () => answers.current.onConfirm(), no: () => answers.current.onCancel() });
    return () => {
      window.removeEventListener('keydown', onKey, true);
      stop();
      before?.focus?.();
    };
  }, [isOpen]);

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={tween.fast}
            className="fixed inset-0 bg-slate-900/25 backdrop-blur-sm z-[150]"
            onClick={onCancel}
          />
          {/* Dialog */}
          <motion.div
            ref={box}
            role="alertdialog"
            aria-modal="true"
            aria-label={title}
            initial={{ opacity: 0, scale: 0.88, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.92, y: 10 }}
            transition={spring.snappy}
            className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-[151] bg-white rounded-sheet p-6 shadow-2xl shadow-black/10 w-[380px] max-w-[calc(100vw-2rem)] max-h-[85vh] overflow-y-auto border border-ink/10"
          >
            <div className="flex items-start gap-4 mb-6">
              <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                confirmVariant === 'danger' ? 'bg-rose-50' : 'bg-trido/5'
              }`}>
                {confirmVariant === 'danger'
                  ? <AlertTriangle size={20} className="text-rose-500" />
                  : <HelpCircle size={20} className="text-trido" />}
              </div>
              <div>
                <h3 className="font-display font-bold text-ink text-base leading-tight mb-1.5">{title}</h3>
                <p className="text-sm text-ink/65 font-medium leading-relaxed whitespace-pre-line">{message}</p>
                {details && details.length > 0 && (
                  <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 rounded-xl bg-paper border border-ink/10 px-3 py-2.5 text-sm">
                    {details.map(([label, value]) => (
                      <React.Fragment key={label}>
                        <dt className="text-ink/65 font-semibold">{label}</dt>
                        {/* A long value (the words about to be sent) gets its own readable line. */}
                        <dd className={value.length > 28 ? 'col-span-2 -mt-1 break-words text-ink' : 'text-right font-bold text-ink'}>{value}</dd>
                      </React.Fragment>
                    ))}
                  </dl>
                )}
              </div>
            </div>
            <p className="mb-3 text-sm text-ink/65">Bisa dijawab dengan suara: “Trido, ya” atau “batal”.</p>
            <div className="flex flex-wrap gap-2.5 justify-end">
              <button
                onClick={onCancel}
                className="px-5 py-2.5 rounded-xl text-sm font-bold text-ink/75 bg-ink/5 hover:bg-ink/10 transition-colors active:scale-95"
              >
                {resolvedCancel}
              </button>
              {alwaysLabel && onAlways && (
                <button
                  onClick={onAlways}
                  className="px-5 py-2.5 rounded-xl text-sm font-bold text-trido bg-trido/5 hover:bg-trido/10 transition-colors active:scale-95"
                >
                  {alwaysLabel}
                </button>
              )}
              <button
                onClick={onConfirm}
                className={`px-5 py-2.5 rounded-xl text-sm font-bold text-white transition-all active:scale-95 shadow-md ${
                  confirmVariant === 'danger'
                    ? 'bg-rose-500 hover:bg-rose-600 shadow-rose-200'
                    : 'bg-trido hover:bg-trido-deep shadow-trido/20'
                }`}
              >
                {resolvedConfirm}
              </button>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
};
